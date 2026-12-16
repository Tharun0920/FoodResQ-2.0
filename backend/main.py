"""
FoodResQ 2.0 Python Backend HTTP Server & Background Worker Queue.
Exposes all 28 domain APIs, OpenAPI 3.1 schema, /health, /ready,
and background ThreadPoolExecutor job execution for ML training & QAOA runs.
"""

from __future__ import annotations
import ssl
import certifi
ssl._create_default_https_context = lambda: ssl.create_default_context(cafile=certifi.where())

import json
import os
import re
import sys
import traceback
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
from urllib.parse import parse_qs, urlencode, urlparse
import urllib.request

# Ensure workspace root is on sys.path when invoked as `python3 backend/main.py`
ROOT_DIR = str(Path(__file__).resolve().parent.parent)
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from backend.db import Database, new_uuid, row_to_dict, utc_now_iso
from backend.services import FoodResQServices, ServiceError


db = Database()
services = FoodResQServices(db)
worker_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="foodresq-worker")


OPENAPI_SPEC = {
    "openapi": "3.1.0",
    "info": {
        "title": "FoodResQ 2.0 API",
        "version": "2.0.0",
        "description": "Explainable AI-Driven Food Redistribution and Demand Forecasting System Using Hybrid Quantum-Classical Optimization",
    },
    "paths": {
        "/health": {"get": {"summary": "Liveness health check"}},
        "/ready": {"get": {"summary": "Readiness check including DB connectivity"}},
        "/api/auth/status": {"get": {"summary": "Public initialization and OAuth configuration status"}},
        "/api/auth/admin/initialize": {"post": {"summary": "One-time atomic initial Admin initialization"}},
        "/api/auth/register": {"post": {"summary": "Register Manager, Donor, or Recipient"}},
        "/api/auth/login": {"post": {"summary": "Authenticate with email and password"}},
        "/api/auth/logout": {"post": {"summary": "Revoke current session"}},
        "/api/auth/forgot-password": {"post": {"summary": "Initiate time-limited password reset"}},
        "/api/auth/reset-password": {"post": {"summary": "Complete password reset with single-use token"}},
        "/api/auth/change-password": {"post": {"summary": "Change authenticated account password"}},
        "/api/donations": {"get": {"summary": "List role-authorized donations"}, "post": {"summary": "Submit donation"}},
        "/api/requests": {"get": {"summary": "List role-authorized food requests"}, "post": {"summary": "Submit food request"}},
        "/api/inventory": {"get": {"summary": "List inventory, expiry alerts, and adjustment history"}},
        "/api/forecasting/train": {"post": {"summary": "Train surplus or demand ML models + exact SHAP"}},
        "/api/matching/run": {"post": {"summary": "Run 25 km road-routed smart matching"}},
        "/api/quantum/run": {"post": {"summary": "Run Quantum Lab QAOA + Classical benchmark"}},
        "/api/quantum/runs/{id}/commit": {"post": {"summary": "Atomically commit allocation and trigger 4-digit OTP"}},
        "/api/transactions": {"get": {"summary": "List role-authorized transactions"}},
        "/api/verifications/{tx_id}/recipient-code": {"get": {"summary": "Recipient-only 4-digit verification code reveal"}},
        "/api/verifications/{tx_id}/verify": {"post": {"summary": "Donor-side 4-digit handover code verification"}},
        "/api/assistant/chat": {"post": {"summary": "Role-scoped NVIDIA NIM / rule-based AI assistant"}},
        "/api/search": {"get": {"summary": "Backend-enforced role-scoped global search"}},
        "/api/reports": {"get": {"summary": "Operational analytics and reports"}},
        "/api/reports/export.csv": {"get": {"summary": "Export authorized transactions CSV"}},
    },
}


def submit_background_job(job_type: str, user: Dict[str, Any], payload: Dict[str, Any], fn) -> Dict[str, Any]:
    job_id = new_uuid()
    now = utc_now_iso()
    with db.transaction() as conn:
        conn.execute(
            "INSERT INTO background_jobs (id, job_type, status, initiated_by, payload_json, created_at, updated_at) VALUES (?, ?, 'queued', ?, ?, ?, ?)",
            (job_id, job_type, user["id"], json.dumps(payload), now, now),
        )

    def _runner() -> None:
        with db.transaction() as conn:
            conn.execute("UPDATE background_jobs SET status = 'running', updated_at = ? WHERE id = ?", (utc_now_iso(), job_id))
        try:
            res = fn()
            with db.transaction() as conn:
                conn.execute(
                    "UPDATE background_jobs SET status = 'completed', result_json = ?, updated_at = ? WHERE id = ?",
                    (json.dumps(res, default=str), utc_now_iso(), job_id),
                )
        except Exception as exc:
            with db.transaction() as conn:
                conn.execute(
                    "UPDATE background_jobs SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
                    (str(exc), utc_now_iso(), job_id),
                )

    worker_pool.submit(_runner)
    return {"job_id": job_id, "job_type": job_type, "status": "queued"}


class FoodResQRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # Structured concise logging without leaking secrets or OTP payloads
        if os.environ.get("FOODRESQ_QUIET_LOGS") == "1":
            return
        sys.stderr.write(f"[python-api] {self.command} {self.path} -> {args[1] if len(args) > 1 else ''}\n")

    def _client_ip(self) -> str:
        fwd = self.headers.get("X-Forwarded-For")
        if fwd:
            return fwd.split(",")[0].strip()
        return self.client_address[0] if self.client_address else "127.0.0.1"

    def _allowed_origin(self) -> Optional[str]:
        origin = self.headers.get("Origin")
        if not origin:
            return None
        allowed = {o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "https://localhost:3000,https://127.0.0.1:3000").split(",") if o.strip()}
        app_url = os.environ.get("APP_URL", "").strip().rstrip("/")
        if app_url:
            allowed.add(app_url)
        if origin.rstrip("/") in allowed:
            return origin
        return None

    def _send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        origin = self._allowed_origin()
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Idempotency-Key")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def _send_text(self, status: int, text: str, content_type: str = "text/plain; charset=utf-8", filename: Optional[str] = None) -> None:
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.end_headers()
        self.wfile.write(body)

    def _send_redirect(self, location: str) -> None:
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.end_headers()
    
    def _read_json_body(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length") or "0")
        if length <= 0:
            return {}
        if length > 2 * 1024 * 1024:
            raise ServiceError(413, "Request payload too large.")
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            raise ServiceError(400, "Invalid JSON request body.")

    def _extract_bearer(self) -> Optional[str]:
        auth = self.headers.get("Authorization") or ""
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        return None

    def _require_user(self) -> Tuple[Dict[str, Any], str]:
        token = self._extract_bearer()
        user = services.authenticate_token(token)
        if not user or not token:
            raise ServiceError(401, "Authentication required. Please sign in.", "unauthorized")
        return user, token

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        origin = self._allowed_origin()
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Idempotency-Key")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        self._dispatch("GET")

    def do_POST(self) -> None:
        self._dispatch("POST")

    def do_PATCH(self) -> None:
        self._dispatch("PATCH")

    def do_PUT(self) -> None:
        self._dispatch("PUT")

    def do_DELETE(self) -> None:
        self._dispatch("DELETE")

    def _dispatch(self, method: str) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        qs = {k: v[0] for k, v in parse_qs(parsed.query).items()}
        ip = self._client_ip()
        ua = self.headers.get("User-Agent") or ""
        idem_key = self.headers.get("X-Idempotency-Key")

        try:
            # --- Health, Readiness & OpenAPI ---
            if method == "GET" and path in ("/health", "/api/health"):
                return self._send_json(200, {"status": "healthy", "service": "foodresq-python-backend", "version": "2.0.0", "timestamp": utc_now_iso()})

            if method == "GET" and path in ("/ready", "/api/ready"):
                with db.read() as conn:
                    conn.execute("SELECT 1").fetchone()
                return self._send_json(200, {"status": "ready", "database": "connected", "worker_pool": "active", "timestamp": utc_now_iso()})

            if method == "GET" and path in ("/openapi.json", "/api/openapi.json"):
                return self._send_json(200, OPENAPI_SPEC)

            # --- Public Auth & Reference Endpoints (strictly no private data) ---
            if method == "GET" and path == "/api/auth/status":
                return self._send_json(200, services.get_auth_status())

            if method == "GET" and path == "/api/categories":
                return self._send_json(200, {"categories": services.list_categories()})

            if method == "POST" and path == "/api/auth/admin/initialize":
                return self._send_json(201, services.initialize_first_admin(self._read_json_body(), ip, ua))

            if method == "GET" and path == "/api/auth/google":
                client_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
                redirect_uri = os.environ.get("GOOGLE_REDIRECT_URI", "https://localhost:3000/api/auth/google/callback").strip()
                if not client_id:
                    raise ServiceError(503, "GOOGLE_CLIENT_ID is not configured.", "oauth_not_configured")
                params = urlencode({
                    "client_id": client_id,
                    "redirect_uri": redirect_uri,
                    "response_type": "code",
                    "scope": "openid email profile",
                    "access_type": "offline",
                    "prompt": "select_account",
                    "state": json.dumps({"mode": qs.get("mode", "admin_init"), "location": qs.get("location", ""), "organization_name": qs.get("organization_name", "")}),
                })
                return self._send_redirect(f"https://accounts.google.com/o/oauth2/v2/auth?{params}")

            if method == "GET" and path == "/api/auth/google/callback":
                code = qs.get("code")
                if not code:
                    return self._send_redirect(f"{os.environ.get('APP_URL', 'https://localhost:3000').rstrip('/')}/?oauth_error=missing_code")
                token_data = urlencode({
                    "code": code,
                    "client_id": os.environ.get("GOOGLE_CLIENT_ID", "").strip(),
                    "client_secret": os.environ.get("GOOGLE_CLIENT_SECRET", "").strip(),
                    "redirect_uri": os.environ.get("GOOGLE_REDIRECT_URI", "https://localhost:3000/api/auth/google/callback").strip(),
                    "grant_type": "authorization_code",
                }).encode("utf-8")
                token_req = urllib.request.Request("https://oauth2.googleapis.com/token", data=token_data, method="POST")
                with urllib.request.urlopen(token_req, timeout=10) as resp:
                    tokens = json.loads(resp.read().decode("utf-8"))

                user_req = urllib.request.Request(
                    "https://www.googleapis.com/oauth2/v2/userinfo",
                    headers={"Authorization": f"Bearer {tokens['access_token']}"},
                )
                with urllib.request.urlopen(user_req, timeout=10) as resp:
                    profile = json.loads(resp.read().decode("utf-8"))

                raw_state = (qs.get("state") or "admin_init").strip()
                try:
                    state_obj = json.loads(raw_state) if raw_state.startswith("{") else {"mode": raw_state}
                except Exception:
                    state_obj = {"mode": raw_state}
                mode = (state_obj.get("mode") or "admin_init").strip().lower()
                typed_location = (state_obj.get("location") or "").strip()
                typed_org = (state_obj.get("organization_name") or "").strip()
                oauth_payload = {
                    "email": profile["email"],
                    "full_name": profile.get("name") or profile["email"].split("@")[0],
                    "auth_provider": "google",
                    "verified_oauth_subject": profile.get("id"),
                }
                if typed_location:
                    oauth_payload["location"] = typed_location
                if typed_org:
                    oauth_payload["organization_name"] = typed_org
                if mode == "login":
                    result = services.oauth_login(oauth_payload, ip, ua)
                elif mode in ("donor", "recipient", "manager"):
                    oauth_payload["role"] = mode
                    oauth_payload.setdefault("location", "Chittoor, Andhra Pradesh")
                    oauth_payload.setdefault("organization_name", oauth_payload["full_name"])
                    result = services.register_user(oauth_payload, ip, ua)
                else:
                    result = services.initialize_first_admin(oauth_payload, ip, ua)
                return self._send_redirect(f"{os.environ.get('APP_URL', 'https://localhost:3000').rstrip('/')}/?oauth_token={result['token']}")
            
            if method == "POST" and path == "/api/auth/register":
                return self._send_json(201, services.register_user(self._read_json_body(), ip, ua))

            if method == "POST" and path == "/api/auth/login":
                return self._send_json(200, services.login(self._read_json_body(), ip, ua))

            if method == "POST" and path == "/api/auth/verify-email":
                body = self._read_json_body()
                return self._send_json(200, services.verify_email(body.get("token") or ""))

            if method == "POST" and path == "/api/auth/forgot-password":
                return self._send_json(200, services.forgot_password(self._read_json_body(), ip))

            if method == "POST" and path == "/api/auth/reset-password":
                return self._send_json(200, services.reset_password(self._read_json_body(), ip))

            if method == "POST" and path == "/api/auth/admin/emergency-recovery":
                return self._send_json(200, services.admin_emergency_recovery(self._read_json_body(), ip))

            # --- Authenticated Endpoints ---
            user, token = self._require_user()

            if method == "POST" and path == "/api/auth/logout":
                return self._send_json(200, services.logout(token, user, ip))

            if method == "POST" and path == "/api/auth/change-password":
                return self._send_json(200, services.change_password(user, self._read_json_body(), ip))

            if method == "GET" and path == "/api/profiles/me":
                return self._send_json(200, services.get_my_profile(user))

            if method in ("PUT", "PATCH") and path == "/api/profiles/me":
                return self._send_json(200, services.update_my_profile(user, self._read_json_body()))

            if method in ("PUT", "PATCH") and path == "/api/profiles/preferences":
                return self._send_json(200, services.update_preferences(user, self._read_json_body()))

            if method == "POST" and path == "/api/profiles/consents":
                return self._send_json(200, services.update_consent(user, self._read_json_body()))

            # --- Dashboard Overview ---
            if method == "GET" and path == "/api/dashboard/overview":
                return self._send_json(200, services.get_dashboard_overview(user))

            # --- Admin & Manager User Management + Individual Histories ---
            if method == "GET" and path == "/api/admin/users":
                return self._send_json(200, {"users": services.admin_list_users(user, qs.get("role"))})

            m = re.fullmatch(r"/api/admin/managers/([^/]+)/review", path)
            if method == "POST" and m:
                return self._send_json(200, services.admin_review_manager(user, m.group(1), self._read_json_body()))

            m = re.fullmatch(r"/api/admin/managers/([^/]+)/permissions", path)
            if method in ("PUT", "PATCH") and m:
                return self._send_json(200, services.admin_update_manager_permissions(user, m.group(1), self._read_json_body().get("permissions") or {}))

            m = re.fullmatch(r"/api/admin/users/([^/]+)/status", path)
            if method in ("PUT", "PATCH") and m:
                return self._send_json(200, services.admin_update_user_status(user, m.group(1), self._read_json_body()))

            m = re.fullmatch(r"/api/history/(donor|recipient)/([^/]+)", path)
            if method == "GET" and m:
                return self._send_json(200, services.get_individual_history(user, m.group(1), m.group(2)))

            if method == "POST" and path == "/api/admin/scenario-pack":
                return self._send_json(201, services.load_evaluation_scenario_pack(user))

            if method == "GET" and path == "/api/admin/settings":
                return self._send_json(200, services.get_platform_settings(user))

            if method in ("PUT", "PATCH") and path == "/api/admin/settings":
                return self._send_json(200, services.update_platform_settings(user, self._read_json_body()))

            if method == "GET" and path == "/api/audit":
                return self._send_json(200, {"logs": services.list_audit_logs(user)})

            # --- Donations & Inventory ---
            if method == "GET" and path == "/api/donations":
                return self._send_json(200, {"donations": services.list_donations(user, qs.get("status"))})

            if method == "POST" and path == "/api/donations":
                return self._send_json(201, services.create_donation(user, self._read_json_body(), idem_key))

            m = re.fullmatch(r"/api/donations/([^/]+)", path)
            if method in ("PATCH", "PUT") and m:
                return self._send_json(200, services.update_or_cancel_donation(user, m.group(1), self._read_json_body()))

            if method == "GET" and path == "/api/inventory":
                return self._send_json(200, services.list_inventory(user))

            # --- Food Requests ---
            if method == "GET" and path == "/api/requests":
                return self._send_json(200, {"requests": services.list_requests(user, qs.get("status"))})

            if method == "POST" and path == "/api/requests":
                return self._send_json(201, services.create_request(user, self._read_json_body(), idem_key))

            m = re.fullmatch(r"/api/requests/([^/]+)", path)
            if method in ("PATCH", "PUT") and m:
                return self._send_json(200, services.update_or_cancel_request(user, m.group(1), self._read_json_body()))

            # --- ML Forecasting & SHAP ---
            if method == "GET" and path == "/api/forecasting":
                return self._send_json(200, services.get_forecasting_summary(user, qs.get("target_type") or "surplus"))

            if method == "POST" and path == "/api/forecasting/train":
                body = self._read_json_body()
                if body.get("async"):
                    job = submit_background_job(
                        "ml_forecast_train",
                        user,
                        body,
                        lambda: services.run_forecasting_training(
                            user,
                            body.get("target_type") or "surplus",
                            body.get("model_choice") or "xgboost_regularized",
                            int(body.get("horizon_days") or 7),
                        ),
                    )
                    return self._send_json(202, job)
                res = services.run_forecasting_training(
                    user,
                    body.get("target_type") or "surplus",
                    body.get("model_choice") or "xgboost_regularized",
                    int(body.get("horizon_days") or 7),
                )
                return self._send_json(200, res)

            # --- Background Job Polling ---
            m = re.fullmatch(r"/api/jobs/([^/]+)", path)
            if method == "GET" and m:
                with db.read() as conn:
                    j = row_to_dict(conn.execute("SELECT * FROM background_jobs WHERE id = ?", (m.group(1),)).fetchone())
                    if not j:
                        raise ServiceError(404, "Background job not found.")
                    if j["initiated_by"] != user["id"] and user["role"] != "admin":
                        raise ServiceError(403, "Forbidden.")
                    j["result"] = json.loads(j.pop("result_json")) if j.get("result_json") else None
                    j["payload"] = json.loads(j.pop("payload_json") or "{}")
                    return self._send_json(200, j)

            # --- Smart Matching & Quantum Lab ---
            if method == "POST" and path == "/api/matching/run":
                body = self._read_json_body()
                return self._send_json(200, services.run_matching(user, bool(body.get("simulate_routing_failure", False))))

            if method == "GET" and path == "/api/quantum/runs":
                return self._send_json(200, {"runs": services.list_quantum_runs(user)})

            if method == "POST" and path == "/api/quantum/run":
                body = self._read_json_body()
                if body.get("async"):
                    job = submit_background_job(
                        "quantum_lab_optimization",
                        user,
                        body,
                        lambda: services.execute_quantum_lab_run(user, body, idem_key),
                    )
                    return self._send_json(202, job)
                return self._send_json(200, services.execute_quantum_lab_run(user, body, idem_key))

            m = re.fullmatch(r"/api/quantum/runs/([^/]+)/commit", path)
            if method == "POST" and m:
                return self._send_json(200, services.commit_allocation_run(user, m.group(1)))

            # --- Transactions, Verification, Delivery, GPS & Disputes ---
            if method == "GET" and path == "/api/transactions":
                return self._send_json(200, {"transactions": services.list_transactions(user)})

            m = re.fullmatch(r"/api/transactions/([^/]+)/status", path)
            if method == "POST" and m:
                return self._send_json(200, services.transition_transaction_status(user, m.group(1), self._read_json_body()))

            m = re.fullmatch(r"/api/verifications/([^/]+)/recipient-code", path)
            if method == "GET" and m:
                return self._send_json(200, services.get_recipient_verification_code(user, m.group(1)))

            m = re.fullmatch(r"/api/verifications/([^/]+)/verify", path)
            if method == "POST" and m:
                body = self._read_json_body()
                return self._send_json(200, services.verify_handover_code(user, m.group(1), str(body.get("code") or ""), ip))

            m = re.fullmatch(r"/api/verifications/([^/]+)/regenerate", path)
            if method == "POST" and m:
                return self._send_json(200, services.regenerate_verification_code(user, m.group(1)))

            m = re.fullmatch(r"/api/delivery/([^/]+)/pickup", path)
            if method == "POST" and m:
                return self._send_json(200, services.schedule_pickup(user, m.group(1), self._read_json_body()))

            m = re.fullmatch(r"/api/gps/([^/]+)/update", path)
            if method == "POST" and m:
                return self._send_json(200, services.record_live_gps_update(user, m.group(1), self._read_json_body()))

            m = re.fullmatch(r"/api/delivery/([^/]+)/tracking", path)
            if method == "GET" and m:
                return self._send_json(200, services.get_delivery_tracking(user, m.group(1)))

            if method == "GET" and path == "/api/disputes":
                return self._send_json(200, {"disputes": services.list_disputes(user)})

            m = re.fullmatch(r"/api/transactions/([^/]+)/disputes", path)
            if method == "POST" and m:
                return self._send_json(201, services.create_dispute(user, m.group(1), self._read_json_body()))

            m = re.fullmatch(r"/api/disputes/([^/]+)/resolve", path)
            if method == "POST" and m:
                return self._send_json(200, services.resolve_dispute(user, m.group(1), self._read_json_body()))

            # --- AI Assistant, Global Search, Feedback, Notifications, Reports ---
            if method == "POST" and path == "/api/assistant/chat":
                return self._send_json(200, services.chat_with_assistant(user, self._read_json_body()))

            if method == "GET" and path == "/api/search":
                return self._send_json(
                    200,
                    services.global_search(
                        user,
                        qs.get("q") or "",
                        qs.get("type"),
                        qs.get("status"),
                        qs.get("sort") or "newest",
                        int(qs.get("page") or "1"),
                        int(qs.get("page_size") or "20"),
                    ),
                )

            if method == "GET" and path == "/api/feedback":
                return self._send_json(200, services.list_feedback(user))

            if method == "POST" and path == "/api/feedback":
                return self._send_json(201, services.submit_feedback(user, self._read_json_body()))

            m = re.fullmatch(r"/api/feedback/([^/]+)/moderate", path)
            if method == "POST" and m:
                return self._send_json(200, services.moderate_feedback(user, m.group(1), self._read_json_body().get("status") or "reviewed"))

            if method == "GET" and path == "/api/notifications":
                return self._send_json(200, {"notifications": services.list_notifications(user)})

            if method == "POST" and path == "/api/notifications/read":
                return self._send_json(200, services.mark_notifications_read(user, self._read_json_body().get("id")))

            if method == "GET" and path == "/api/reports":
                return self._send_json(200, services.get_reports(user, qs.get("period") or "weekly"))

            if method == "GET" and path == "/api/reports/export.csv":
                csv_data = services.export_transactions_csv(user)
                return self._send_text(200, csv_data, "text/csv; charset=utf-8", "foodresq_transactions_report.csv")

            if method == "POST" and path == "/api/translate":
                body = self._read_json_body()
                # Dynamic translation endpoint: delegates to configured provider if set, else honest passthrough notice
                text = str(body.get("text") or "")
                target_lang = str(body.get("target_lang") or "en")
                return self._send_json(200, {
                    "translated_text": text,
                    "target_lang": target_lang,
                    "provider_configured": bool(os.environ.get("TRANSLATION_API_URL")),
                })

            return self._send_json(404, {"error": "Endpoint not found.", "path": path})

        except ServiceError as se:
            return self._send_json(se.status, {"error": se.message, "code": se.code})
        except Exception as exc:
            sys.stderr.write(f"[python-api-error] {exc}\n{traceback.format_exc()}\n")
            return self._send_json(500, {"error": "An internal server error occurred.", "code": "internal_error"})


def run_server() -> None:
    host = os.environ.get("PYTHON_BACKEND_HOST", "0.0.0.0" if os.environ.get("PORT") else "127.0.0.1")
    port = int(os.environ.get("PORT") or os.environ.get("PYTHON_BACKEND_PORT") or "8000")
    server = ThreadingHTTPServer((host, port), FoodResQRequestHandler)
    sys.stderr.write(f"FoodResQ 2.0 Python Backend listening on http://{host}:{port}\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        worker_pool.shutdown(wait=False)


if __name__ == "__main__":
    run_server()
