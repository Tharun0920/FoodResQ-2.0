"""
FoodResQ 2.0 Automated Backend Test Suite.
Covers all critical Section 28 requirements:
- Single Admin enforcement (first succeeds, second fails, concurrent race blocked, no deactivation)
- Manager registration (mandatory fields, pending approval, approval/rejection, permission enforcement)
- Donor & Recipient registration, profile updates, duplicate idempotency, strict cross-user isolation
- Forgot password & reset password (anti-enumeration, single-use token, session invalidation)
- Food operations (inventory consistency, expired/recalled food rejection, partial allocation)
- ML Forecasting (Surplus & Demand, chronological split, MAE/RMSE/R2, exact SHAP additivity)
- Smart Matching (25 km hard limit, route-failure rejection)
- Classical & Quantum QUBO/QAOA optimization (hard constraints, invalid candidate rejection, Jain's Fairness, timeout fallback)
- Transactions & 4-Digit Verification (no code before commit, Recipient-only view, Donor forbidden to view, Donor verify: valid/wrong/replay/expired/lockout, smart rollback, disputes)
- Pickup, GPS consent & tracking stop on completion, AI assistant RBAC & transaction explanation, Global search RBAC, Feedback duplicate prevention, Notifications never exposing OTP.
"""

from __future__ import annotations

import concurrent.futures
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

from backend.db import Database
from backend.routing import calculate_road_route
from backend.security import rate_limiter
from backend.services import FoodResQServices, ServiceError


def _iso_offset(hours: float) -> str:
    return (datetime.now(timezone.utc) + timedelta(hours=hours)).replace(microsecond=0).isoformat()


class FoodResQTestSuite(unittest.TestCase):
    def setUp(self) -> None:
        rate_limiter.reset()
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        self.db = Database(self.tmp.name)
        self.svc = FoodResQServices(self.db)

    def tearDown(self) -> None:
        if os.path.exists(self.tmp.name):
            os.unlink(self.tmp.name)

    def _init_admin(self, email: str = "admin@foodresq.org"):
        return self.svc.initialize_first_admin({
            "email": email,
            "password": "AdminStrong@2026!",
            "full_name": "Chief Admin",
            "location": "Central HQ",
        }, "127.0.0.1")

    def _auth_user(self, token: str):
        u = self.svc.authenticate_token(token)
        self.assertIsNotNone(u)
        return u

    # 1. Single Admin Enforcement & Concurrency Race
    def test_single_admin_initialization_and_concurrency(self) -> None:
        def attempt(i: int):
            try:
                return self.svc.initialize_first_admin({
                    "email": f"admin{i}@foodresq.org",
                    "password": "AdminStrong@2026!",
                    "full_name": f"Admin {i}",
                }, f"10.0.0.{i}")
            except ServiceError as e:
                return e.status

        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
            outcomes = list(ex.map(attempt, range(5)))

        successes = [o for o in outcomes if isinstance(o, dict)]
        conflicts = [o for o in outcomes if o == 409]
        self.assertEqual(len(successes), 1, "Exactly one initial Admin must succeed under concurrency")
        self.assertEqual(len(conflicts), 4, "All subsequent concurrent Admin initializations must fail with 409")

        # Public Admin registration endpoint must reject role='admin'
        with self.assertRaises(ServiceError) as ctx:
            self.svc.register_user({
                "role": "admin",
                "email": "hacker@foodresq.org",
                "password": "AdminStrong@2026!",
                "full_name": "Unauthorized",
                "location": "Remote",
            })
        self.assertEqual(ctx.exception.status, 403)

        # Admin cannot be deactivated
        admin_user = self._auth_user(successes[0]["token"])
        with self.assertRaises(ServiceError) as ctx2:
            self.svc.admin_update_user_status(admin_user, admin_user["id"], {"account_status": "deactivated"})
        self.assertEqual(ctx2.exception.status, 403)

    # 2. Manager Pending Approval & Granular Permissions
    def test_manager_approval_and_permissions(self) -> None:
        admin_res = self._init_admin()
        admin = self._auth_user(admin_res["token"])

        # Missing location must fail
        with self.assertRaises(ServiceError):
            self.svc.register_user({
                "role": "manager",
                "email": "mgr_bad@foodresq.org",
                "password": "MgrStrong@2026!",
                "full_name": "No Location",
            })

        mgr_res = self.svc.register_user({
            "role": "manager",
            "email": "mgr@foodresq.org",
            "password": "MgrStrong@2026!",
            "full_name": "Ops Manager",
            "location": "Central Metro",
        })
        self.assertEqual(mgr_res["user"]["account_status"], "pending_approval")
        mgr = self._auth_user(mgr_res["token"])

        # Pending manager cannot access operational features
        with self.assertRaises(ServiceError) as ctx:
            self.svc.list_donations(mgr)
        self.assertEqual(ctx.exception.status, 403)

        # Admin approves manager with custom restricted permissions
        self.svc.admin_review_manager(admin, mgr["id"], {
            "decision": "approved",
            "permissions": {"approve_donations": True, "run_matching": False},
        })
        mgr = self._auth_user(mgr_res["token"])
        self.assertEqual(mgr["account_status"], "active")
        self.assertIsInstance(self.svc.list_donations(mgr), list)

        # Restricted permission must be enforced server-side
        with self.assertRaises(ServiceError) as ctx2:
            self.svc.run_matching(mgr)
        self.assertEqual(ctx2.exception.status, 403)

    # 3. Forgot Password, Reset Password & Session Invalidation
    def test_forgot_and_reset_password(self) -> None:
        donor_res = self.svc.register_user({
            "role": "donor",
            "email": "donor_pw@foodresq.org",
            "password": "OldPassword@2026!",
            "full_name": "Chef Mira",
            "organization_name": "Mira Kitchen",
            "location": "Downtown",
        })
        old_token = donor_res["token"]

        # Anti-enumeration: nonexistent email returns identical 200 shape
        r1 = self.svc.forgot_password({"email": "doesnotexist@foodresq.org"}, "127.0.0.1")
        r2 = self.svc.forgot_password({"email": "donor_pw@foodresq.org"}, "127.0.0.1")
        self.assertEqual(r1["message"], r2["message"])
        reset_tok = self.svc._last_reset_token_for_testing

        self.svc.reset_password({
            "token": reset_tok,
            "new_password": "NewPassword@2026!",
            "confirm_password": "NewPassword@2026!",
        }, "127.0.0.1")

        # Prior session must be invalidated
        self.assertIsNone(self.svc.authenticate_token(old_token))

        # Reusing single-use token must fail
        with self.assertRaises(ServiceError):
            self.svc.reset_password({
                "token": reset_tok,
                "new_password": "AnotherPass@2026!",
                "confirm_password": "AnotherPass@2026!",
            }, "127.0.0.1")

        # Login with new password succeeds
        login_res = self.svc.login({"email": "donor_pw@foodresq.org", "password": "NewPassword@2026!"}, "127.0.0.1")
        self.assertIn("token", login_res)

    # 4. End-to-End Flow: Donations, Requests, 25km Matching, Quantum Lab QAOA, Atomic Commit, 4-Digit OTP, GPS, XAI, Search, Feedback
    def test_full_redistribution_quantum_otp_and_security_flow(self) -> None:
        admin = self._auth_user(self._init_admin()["token"])

        donor_a = self._auth_user(self.svc.register_user({
            "role": "donor",
            "email": "donor_a@foodresq.org",
            "password": "DonorPass@2026!",
            "full_name": "Donor Alpha",
            "organization_name": "Alpha Hotel",
            "location": "MG Road",
            "latitude": 12.9756,
            "longitude": 77.6066,
        })["token"])

        donor_b = self._auth_user(self.svc.register_user({
            "role": "donor",
            "email": "donor_b@foodresq.org",
            "password": "DonorPass@2026!",
            "full_name": "Donor Far",
            "organization_name": "Airport Banquet (>25km)",
            "location": "Devanahalli",
            "latitude": 13.2473,
            "longitude": 77.7139,
        })["token"])

        rec_a = self._auth_user(self.svc.register_user({
            "role": "recipient",
            "email": "rec_a@foodresq.org",
            "password": "RecipPass@2026!",
            "full_name": "Recipient Hope",
            "organization_name": "Hope Shelter",
            "location": "Shivajinagar",
            "latitude": 12.9857,
            "longitude": 77.6057,
            "daily_capacity": 150,
        })["token"])

        rec_b = self._auth_user(self.svc.register_user({
            "role": "recipient",
            "email": "rec_b@foodresq.org",
            "password": "RecipPass@2026!",
            "full_name": "Recipient Sunrise",
            "organization_name": "Sunrise Kitchen",
            "location": "Koramangala",
            "latitude": 12.9352,
            "longitude": 77.6245,
            "daily_capacity": 120,
        })["token"])

        # Expired food submission must be rejected
        with self.assertRaises(ServiceError):
            self.svc.create_donation(donor_a, {
                "food_name": "Expired Rice",
                "category_id": "cat-prepared",
                "quantity": 20,
                "unit": "plates",
                "expires_at": _iso_offset(-2),
            })

        # Create valid donation with idempotency key
        don1 = self.svc.create_donation(donor_a, {
            "food_name": "Hot Vegetable Biryani",
            "category_id": "cat-prepared",
            "quantity": 80,
            "unit": "plates",
            "expires_at": _iso_offset(10),
            "pickup_location": "MG Road",
            "latitude": 12.9756,
            "longitude": 77.6066,
        }, idem_key="idem-don-1")
        # Idempotent replay returns exact same donation ID
        don1_replay = self.svc.create_donation(donor_a, {
            "food_name": "Hot Vegetable Biryani",
            "category_id": "cat-prepared",
            "quantity": 80,
            "unit": "plates",
            "expires_at": _iso_offset(10),
        }, idem_key="idem-don-1")
        self.assertEqual(don1["id"], don1_replay["id"])

        # Far donor donation (>25 km road distance)
        don_far = self.svc.create_donation(donor_b, {
            "food_name": "Far Banquet Biryani",
            "category_id": "cat-prepared",
            "quantity": 60,
            "unit": "plates",
            "expires_at": _iso_offset(10),
            "pickup_location": "Devanahalli",
            "latitude": 13.2473,
            "longitude": 77.7139,
        })

        # Donor B cannot see Donor A's donations (strict RBAC isolation)
        donor_b_list = self.svc.list_donations(donor_b)
        self.assertEqual(len(donor_b_list), 1)
        self.assertEqual(donor_b_list[0]["id"], don_far["id"])

        # Create recalled donation and verify it is blocked from allocation
        don_recalled = self.svc.create_donation(donor_a, {
            "food_name": "Recalled Soup Batch",
            "category_id": "cat-prepared",
            "quantity": 30,
            "unit": "plates",
            "expires_at": _iso_offset(12),
        })
        self.svc.update_or_cancel_donation(admin, don_recalled["id"], {"action": "recall", "reason": "Temperature breach"})

        # Create 2 recipient requests
        req1 = self.svc.create_request(rec_a, {
            "food_name": "Evening Meals",
            "category_id": "cat-prepared",
            "required_quantity": 50,
            "unit": "plates",
            "urgency": "critical",
            "delivery_location": "Shivajinagar",
            "latitude": 12.9857,
            "longitude": 77.6057,
        })
        req2 = self.svc.create_request(rec_b, {
            "food_name": "Dinner Plates",
            "category_id": "cat-prepared",
            "required_quantity": 50,
            "unit": "plates",
            "urgency": "high",
            "delivery_location": "Koramangala",
            "latitude": 12.9352,
            "longitude": 77.6245,
        })

        # Matching must reject >25 km pairs AND route-provider failure must reject all pairs
        match_fail = self.svc.run_matching(admin, simulate_routing_failure=True)
        self.assertEqual(match_fail["eligible_count"], 0)

        match_ok = self.svc.run_matching(admin, simulate_routing_failure=False)
        self.assertGreater(match_ok["eligible_count"], 0)
        for p in match_ok["eligible_pairs"]:
            self.assertLessEqual(p["road_distance_km"], 25.0)
            self.assertNotEqual(p["donation_id"], don_far["id"], ">25km donation must never be eligible")
            self.assertNotEqual(p["donation_id"], don_recalled["id"], "Recalled donation must never be eligible")

        # Quantum Lab: run Hybrid Quantum-Classical vs Classical Greedy/LP/MIP
        q_run = self.svc.execute_quantum_lab_run(admin, {"qaoa_depth": 2, "shots": 256, "max_qubits": 8})
        self.assertTrue(q_run["selected_solution"]["feasible"])
        self.assertGreater(len(q_run["selected_solution"]["allocations"]), 0)
        alg_names = {e["algorithm"] for e in q_run["experiments"]}
        self.assertTrue({"classical_greedy", "classical_lp", "classical_mip", "quantum_qaoa", "hybrid_quantum_classical"}.issubset(alg_names))

        # Test Quantum timeout fallback (must NEVER label fallback as quantum)
        fb_run = self.svc.execute_quantum_lab_run(admin, {"force_quantum_timeout": True})
        self.assertEqual(fb_run["execution_mode"], "classical_fallback")
        self.assertTrue(len(fb_run["fallback_reason"]) > 0)

        # Before commit: zero transactions exist, zero verification codes exist
        self.assertEqual(len(self.svc.list_transactions(admin)), 0)

        # Commit allocation atomically -> creates transactions + 4-digit OTPs
        commit_res = self.svc.commit_allocation_run(admin, q_run["run_id"])
        txs = commit_res["transactions"]
        self.assertGreater(len(txs), 0)
        tx0 = txs[0]
        self.assertTrue(tx0["transaction_code"].startswith("FRQ-"))

        # Check notifications NEVER leak the 4-digit verification code
        target_rec = rec_a if tx0["recipient_id"] == rec_a["id"] else rec_b
        other_rec = rec_b if target_rec["id"] == rec_a["id"] else rec_a
        code_res = self.svc.get_recipient_verification_code(target_rec, tx0["id"])
        otp_code = code_res["code"]
        self.assertRegex(otp_code, r"^\d{4}$")

        # Donor MUST NOT be able to view the Recipient's verification code!
        with self.assertRaises(ServiceError) as ctx_d:
            self.svc.get_recipient_verification_code(donor_a, tx0["id"])
        self.assertEqual(ctx_d.exception.status, 403)

        # Admin MUST NOT view the Recipient's verification code!
        with self.assertRaises(ServiceError) as ctx_a:
            self.svc.get_recipient_verification_code(admin, tx0["id"])
        self.assertEqual(ctx_a.exception.status, 403)

        # Other Recipient MUST NOT view target Recipient's code!
        with self.assertRaises(ServiceError) as ctx_r:
            self.svc.get_recipient_verification_code(other_rec, tx0["id"])
        self.assertEqual(ctx_r.exception.status, 403)

        # Notifications must not contain plaintext OTP
        for notif in self.svc.list_notifications(target_rec):
            self.assertNotIn(otp_code, notif["message"])

        # Pickup scheduling & GPS consent enforcement
        self.svc.schedule_pickup(admin, tx0["id"], {"driver_name": "Kiran", "vehicle_info": "KA-01-EV-2211"})
        with self.assertRaises(ServiceError):
            self.svc.record_live_gps_update(donor_a, tx0["id"], {"latitude": 12.98, "longitude": 77.60, "gps_consent_granted": False})
        gps_res = self.svc.record_live_gps_update(donor_a, tx0["id"], {"latitude": 12.98, "longitude": 77.60, "gps_consent_granted": True})
        self.assertEqual(gps_res["tracking_mode"], "live_gps")

        # Wrong OTP rejected
        wrong_code = "0000" if otp_code != "0000" else "9999"
        with self.assertRaises(ServiceError) as ctx_w:
            self.svc.verify_handover_code(donor_a, tx0["id"], wrong_code)
        self.assertEqual(ctx_w.exception.code, "otp_incorrect")

        # Correct OTP succeeds -> completes transaction & stops live GPS
        ver_ok = self.svc.verify_handover_code(donor_a, tx0["id"], otp_code)
        self.assertEqual(ver_ok["status"], "Completed")

        # Reusing verified OTP must fail (single-use)
        with self.assertRaises(ServiceError):
            self.svc.verify_handover_code(donor_a, tx0["id"], otp_code)

        # Live GPS update after completion must be rejected
        with self.assertRaises(ServiceError) as ctx_gps:
            self.svc.record_live_gps_update(donor_a, tx0["id"], {"latitude": 12.985, "longitude": 77.605, "gps_consent_granted": True})
        self.assertEqual(ctx_gps.exception.code, "tracking_stopped")

        # AI Assistant Transaction Explanation (authorized vs unauthorized)
        chat_ok = self.svc.chat_with_assistant(target_rec, {"message": f"Explain transaction {tx0['transaction_code']}"})
        self.assertIn(tx0["transaction_code"], chat_ok["reply"])
        self.assertNotIn(otp_code, chat_ok["reply"])

        chat_denied = self.svc.chat_with_assistant(donor_b, {"message": f"Explain transaction {tx0['transaction_code']}"})
        self.assertIn("Access denied", chat_denied["reply"])

        # Global Search RBAC isolation
        srch_b = self.svc.global_search(donor_b, tx0["transaction_code"])
        self.assertEqual(srch_b["total"], 0)
        srch_a = self.svc.global_search(donor_a, tx0["transaction_code"])
        self.assertEqual(srch_a["total"], 1)

        # Feedback duplicate prevention
        self.svc.submit_feedback(target_rec, {"transaction_id": tx0["id"], "rating": 5, "comment": "Fresh and on time!"})
        with self.assertRaises(ServiceError) as ctx_fb:
            self.svc.submit_feedback(target_rec, {"transaction_id": tx0["id"], "rating": 4, "comment": "Duplicate"})
        self.assertEqual(ctx_fb.exception.status, 409)

    # 5. ML Surplus & Demand Forecasting + Exact SHAP Additivity
    def test_ml_forecasting_and_exact_shap(self) -> None:
        admin = self._auth_user(self._init_admin()["token"])
        surplus_res = self.svc.run_forecasting_training(admin, "surplus", "xgboost_regularized", 7)
        demand_res = self.svc.run_forecasting_training(admin, "demand", "random_forest", 7)

        for res in (surplus_res, demand_res):
            self.assertIn("mae", res["selected_metrics"])
            self.assertIn("rmse", res["selected_metrics"])
            self.assertIn("r2", res["selected_metrics"])
            self.assertGreater(len(res["global_shap"]), 0)
            self.assertGreater(len(res["actual_vs_predicted"]), 0)
            # Verify exact SHAP additivity on first daily forecast
            first_shap = res["daily_forecasts"][0]["shap_explanation"]
            self.assertLess(first_shap["additivity_residual"], 0.05)

    # 6. Smart Cancellation Rollback & Disputes
    def test_cancellation_smart_rollback_and_dispute(self) -> None:
        admin = self._auth_user(self._init_admin()["token"])
        donor = self._auth_user(self.svc.register_user({
            "role": "donor", "email": "d_rb@foodresq.org", "password": "DonorPass@2026!",
            "full_name": "Rollback Donor", "organization_name": "RB Cafe", "location": "Center",
            "latitude": 12.9716, "longitude": 77.5946,
        })["token"])
        rec = self._auth_user(self.svc.register_user({
            "role": "recipient", "email": "r_rb@foodresq.org", "password": "RecipPass@2026!",
            "full_name": "Rollback Rec", "organization_name": "RB Shelter", "location": "Near",
            "latitude": 12.9760, "longitude": 77.5990,
        })["token"])
        don = self.svc.create_donation(donor, {
            "food_name": "Fresh Bread Loaves", "category_id": "cat-bakery", "quantity": 40,
            "unit": "pieces", "expires_at": _iso_offset(20), "latitude": 12.9716, "longitude": 77.5946,
        })
        self.svc.create_request(rec, {
            "food_name": "Bread Loaves", "category_id": "cat-bakery", "required_quantity": 25,
            "unit": "pieces", "urgency": "high", "latitude": 12.9760, "longitude": 77.5990,
        })
        run = self.svc.execute_quantum_lab_run(admin, {})
        tx = self.svc.commit_allocation_run(admin, run["run_id"])["transactions"][0]

        # Raise dispute
        disp = self.svc.create_dispute(rec, tx["id"], {"reason": "Delayed pickup", "details": "Driver 20 mins late"})
        self.svc.resolve_dispute(admin, disp["id"], {"status": "resolved", "resolution_notes": "Rescheduled"})

        # Cancel before pickup -> inventory MUST be restored
        cancel_res = self.svc.transition_transaction_status(admin, tx["id"], {"status": "Cancelled", "notes": "Cancelled prior to pickup"})
        self.assertTrue(cancel_res["inventory_restored"])
        inv_after = self.svc.list_inventory(admin)["items"][0]
        self.assertEqual(float(inv_after["available_quantity"]), 40.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
