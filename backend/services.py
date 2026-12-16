"""
FoodResQ 2.0 Domain Services Layer.
Implements all business logic, RBAC authorization checks, atomic database transactions,
concurrency protection, idempotency, 4-digit verification workflow, pickup/delivery,
reports, search, feedback, and backup/recovery verification.
"""

from __future__ import annotations

import csv
import io
import json
import os
import re
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from backend.ai_assistant import answer_assistant_query
from backend.geocoding_service import resolve_location_coords
from backend.db import (
    DEFAULT_MANAGER_PERMISSIONS,
    Database,
    new_uuid,
    row_to_dict,
    rows_to_list,
    utc_now_iso,
)
from backend.ml_engine import train_and_forecast
from backend.quantum_engine import evaluate_smart_matching, run_quantum_lab_benchmark
from backend.routing import MAX_ROAD_DISTANCE_KM, calculate_road_route
from backend.email_service import send_notification_email
from backend.security import (
    decrypt_recipient_otp,
    encrypt_recipient_otp,
    generate_four_digit_code,
    generate_opaque_token,
    hash_otp_code,
    hash_password,
    hash_token,
    is_valid_email,
    rate_limiter,
    sanitize_text,
    validate_password_strength,
    verify_otp_hash,
    verify_password,
)


class ServiceError(Exception):
    def __init__(self, status: int, message: str, code: str = "error") -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code


def _future_iso(hours: float = 0.0, days: float = 0.0) -> str:
    dt = datetime.now(timezone.utc) + timedelta(hours=hours, days=days)
    return dt.replace(microsecond=0).isoformat()


def _parse_iso(ts: str) -> datetime:
    cleaned = str(ts).replace("Z", "+00:00")
    dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


class FoodResQServices:
    def __init__(self, db: Database) -> None:
        self.db = db

    # -----------------------------------------------------------------------
    # Authentication, Sessions & Single-Admin Singleton Initialization
    # -----------------------------------------------------------------------

    def get_auth_status(self) -> Dict[str, Any]:
        with self.db.read() as conn:
            lock = conn.execute("SELECT initialized_at, auth_provider FROM admin_singleton_lock WHERE id = 1").fetchone()
            settings_row = conn.execute("SELECT value_json FROM platform_settings WHERE key = 'greeting_ranges'").fetchone()
            greeting_ranges = json.loads(settings_row["value_json"]) if settings_row else {
                "morning_start": 5, "afternoon_start": 12, "evening_start": 17
            }
            return {
                "admin_initialized": lock is not None,
                "admin_initialized_at": lock["initialized_at"] if lock else None,
                "oauth_providers": {
                    "google": {
                        "configured": bool(os.environ.get("GOOGLE_CLIENT_ID") and os.environ.get("GOOGLE_CLIENT_SECRET")),
                        "client_id_present": bool(os.environ.get("GOOGLE_CLIENT_ID")),
                    },
                },
                "greeting_ranges": greeting_ranges,
            }

    def _create_session(self, conn: sqlite3.Connection, user_id: str, ip: str = "", ua: str = "") -> str:
        raw_token = generate_opaque_token(32)
        t_hash = hash_token(raw_token)
        now = utc_now_iso()
        exp = _future_iso(hours=24)
        conn.execute(
            """
            INSERT INTO sessions (id, user_id, token_hash, expires_at, revoked, ip_address, user_agent, created_at)
            VALUES (?, ?, ?, ?, 0, ?, ?, ?)
            """,
            (new_uuid(), user_id, t_hash, exp, ip, ua[:200], now),
        )
        return raw_token

    def authenticate_token(self, token: Optional[str]) -> Optional[Dict[str, Any]]:
        if not token:
            return None
        t_hash = hash_token(token)
        with self.db.read() as conn:
            row = conn.execute(
                """
                SELECT s.id AS session_id, s.expires_at, p.id, p.email, p.full_name, p.phone,
                       p.location_name, p.latitude, p.longitude, p.auth_provider,
                       p.email_verified, p.account_status, p.is_verified_profile,
                       ur.role, up.language, up.timezone,
                       mp.permissions_json AS manager_permissions_json
                FROM sessions s
                JOIN profiles p ON p.id = s.user_id
                JOIN user_roles ur ON ur.user_id = p.id
                LEFT JOIN user_preferences up ON up.user_id = p.id
                LEFT JOIN manager_profiles mp ON mp.user_id = p.id
                WHERE s.token_hash = ? AND s.revoked = 0 AND p.deleted_at IS NULL
                """,
                (t_hash,),
            ).fetchone()
            if not row:
                return None
            if _parse_iso(row["expires_at"]) <= datetime.now(timezone.utc):
                return None
            user = dict(row)
            if user["account_status"] == "deactivated":
                return None
            user["permissions"] = json.loads(user["manager_permissions_json"]) if user.get("manager_permissions_json") else {}
            user.pop("manager_permissions_json", None)
            return user

    def _build_user_payload(self, conn: sqlite3.Connection, user_id: str) -> Dict[str, Any]:
        row = conn.execute(
            """
            SELECT p.id, p.email, p.full_name, p.phone, p.location_name, p.latitude, p.longitude,
                   p.auth_provider, p.email_verified, p.account_status, p.is_verified_profile,
                   p.created_at, ur.role,
                   up.language, up.timezone, up.email_notifications, up.voice_enabled
            FROM profiles p
            JOIN user_roles ur ON ur.user_id = p.id
            LEFT JOIN user_preferences up ON up.user_id = p.id
            WHERE p.id = ?
            """,
            (user_id,),
        ).fetchone()
        if not row:
            raise ServiceError(404, "User profile not found.")
        data = dict(row)
        role = data["role"]
        if role == "manager":
            mp = conn.execute("SELECT * FROM manager_profiles WHERE user_id = ?", (user_id,)).fetchone()
            if mp:
                data["manager_profile"] = {
                    "manager_name": mp["manager_name"],
                    "location": mp["location"],
                    "permissions": json.loads(mp["permissions_json"]),
                    "approved_at": mp["approved_at"],
                    "rejection_reason": mp["rejection_reason"],
                }
        elif role == "donor":
            dp = conn.execute("SELECT * FROM donor_profiles WHERE user_id = ?", (user_id,)).fetchone()
            if dp:
                data["donor_profile"] = dict(dp)
        elif role == "recipient":
            rp = conn.execute("SELECT * FROM recipient_profiles WHERE user_id = ?", (user_id,)).fetchone()
            if rp:
                data["recipient_profile"] = dict(rp)
        consents = conn.execute("SELECT consent_type, granted, updated_at FROM user_consents WHERE user_id = ?", (user_id,)).fetchall()
        data["consents"] = {c["consent_type"]: bool(c["granted"]) for c in consents}
        return data

    def initialize_first_admin(self, body: Dict[str, Any], ip: str = "", ua: str = "") -> Dict[str, Any]:
        """
        Atomically creates the SINGLE initial Admin account using admin_singleton_lock (id=1 CHECK).
        Permanently rejects any second or concurrent attempt with 409 Conflict.
        """
        ok_rate, retry = rate_limiter.check_and_record(f"admin_init:{ip}", 10, 300)
        if not ok_rate:
            raise ServiceError(429, f"Too many attempts. Retry in {retry}s.", "rate_limited")

        email = sanitize_text(body.get("email"), 254).lower()
        full_name = sanitize_text(body.get("full_name") or "Platform Administrator", 120)
        provider = sanitize_text(body.get("auth_provider") or "email", 20).lower()
        if provider not in ("email", "google"):
            raise ServiceError(400, "Unsupported authentication provider.")
        if not is_valid_email(email):
            raise ServiceError(400, "A valid email address is required.")

        pw_hash = None
        if provider == "email":
            password = body.get("password") or ""
            valid_pw, msg = validate_password_strength(password)
            if not valid_pw:
                raise ServiceError(400, msg)
            pw_hash = hash_password(password)
        else:
            # Verify OAuth provider is configured for real Google OAuth
            oauth_ok = bool(os.environ.get("GOOGLE_CLIENT_ID"))
            if not oauth_ok and not body.get("verified_oauth_subject"):
                raise ServiceError(
                    503,
                    f"{provider.title()} Sign-In requires {provider.upper()}_CLIENT_ID and OAuth callback credentials to be configured in environment variables.",
                    "oauth_not_configured",
                )

        now = utc_now_iso()
        uid = new_uuid()
        try:
            with self.db.transaction() as conn:
                existing = conn.execute("SELECT admin_user_id FROM admin_singleton_lock WHERE id = 1").fetchone()
                if existing is not None:
                    self.db.log_audit(conn, None, "public", "admin_init_blocked_already_exists", "admin_singleton_lock", "1", {"email": email}, ip)
                    raise ServiceError(409, "Initial Admin has already been initialized. Public Admin registration is permanently disabled.", "admin_locked")

                if conn.execute("SELECT id FROM profiles WHERE email = ?", (email,)).fetchone():
                    raise ServiceError(409, "An account with this email already exists.")

                conn.execute(
                    """
                    INSERT INTO profiles
                    (id, email, password_hash, full_name, location_name, auth_provider, email_verified,
                     account_status, is_verified_profile, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, 1, 'active', 1, ?, ?)
                    """,
                    (uid, email, pw_hash, full_name, sanitize_text(body.get("location") or "Headquarters", 160), provider, now, now),
                )
                conn.execute(
                    "INSERT INTO user_roles (id, user_id, role, assigned_by, assigned_at) VALUES (?, ?, 'admin', ?, ?)",
                    (new_uuid(), uid, uid, now),
                )
                conn.execute(
                    "INSERT INTO user_preferences (user_id, language, timezone, email_notifications, voice_enabled, updated_at) VALUES (?, 'en', 'auto', 1, 1, ?)",
                    (uid, now),
                )
                # Atomic singleton lock row (PK id=1 CHECK(id=1))
                conn.execute(
                    "INSERT INTO admin_singleton_lock (id, admin_user_id, initialized_at, auth_provider) VALUES (1, ?, ?, ?)",
                    (uid, now, provider),
                )
                self.db.log_audit(conn, uid, "admin", "initial_admin_initialized", "profiles", uid, {"provider": provider}, ip)
                token = self._create_session(conn, uid, ip, ua)
                user_data = self._build_user_payload(conn, uid)
        except sqlite3.IntegrityError:
            raise ServiceError(409, "Initial Admin already exists (concurrent initialization blocked).", "admin_locked")

        return {"token": token, "user": user_data, "redirect_to": "/dashboard/admin"}

    def register_user(self, body: Dict[str, Any], ip: str = "", ua: str = "") -> Dict[str, Any]:
        """Register Manager, Donor, or Recipient. Public Admin registration is strictly forbidden here."""
        ok_rate, retry = rate_limiter.check_and_record(f"register:{ip}", 25, 300)
        if not ok_rate:
            raise ServiceError(429, f"Too many registration attempts. Retry in {retry}s.", "rate_limited")

        role = sanitize_text(body.get("role"), 20).lower()
        if role == "admin":
            raise ServiceError(403, "Public Admin registration is permanently disabled. Only first-time Admin initialization is allowed.", "admin_registration_forbidden")
        if role not in ("manager", "donor", "recipient"):
            raise ServiceError(400, "Role must be one of: manager, donor, recipient.")

        email = sanitize_text(body.get("email"), 254).lower()
        if not is_valid_email(email):
            raise ServiceError(400, "A valid email address is required.")

        provider = sanitize_text(body.get("auth_provider") or "email", 20).lower()
        if provider not in ("email", "google"):
            raise ServiceError(400, "Authentication method must be email or google.")

        pw_hash = None
        if provider == "email":
            password = body.get("password") or ""
            valid_pw, msg = validate_password_strength(password)
            if not valid_pw:
                raise ServiceError(400, msg)
            pw_hash = hash_password(password)
        else:
            oauth_ok = bool(os.environ.get("GOOGLE_CLIENT_ID"))
            if not oauth_ok and not body.get("verified_oauth_subject"):
                raise ServiceError(
                    503,
                    f"{provider.title()} Sign-In requires valid {provider.upper()}_CLIENT_ID and OAuth callback credentials in environment settings.",
                    "oauth_not_configured",
                )

        # Mandatory role-specific fields
        full_name = sanitize_text(body.get("full_name") or body.get("name"), 120)
        location = sanitize_text(body.get("location"), 200)
        organization_name = sanitize_text(body.get("organization_name"), 160)
        phone = sanitize_text(body.get("phone") or body.get("contact_details") or "", 40)
        if body.get("latitude") is not None and body.get("longitude") is not None and abs(float(body["latitude"]) - 12.9716) > 0.02:
            lat, lng = float(body["latitude"]), float(body["longitude"])
        else:
            lat, lng = resolve_location_coords(location, 13.2172, 79.1003)

        if provider != "email":
            if not full_name:
                full_name = email.split("@")[0]
            if not location:
                location = "Bengaluru Central Hub"
            if role in ("donor", "recipient") and not organization_name:
                organization_name = f"{full_name} Organization"
        else:
            if not full_name:
                raise ServiceError(400, f"{role.title()} Name is mandatory.")
            if not location:
                raise ServiceError(400, f"{role.title()} Location is mandatory.")
            if role in ("donor", "recipient", "manager") and not phone:
                raise ServiceError(400, f"Contact Phone is mandatory for {role.title()} registration.")
            if role in ("donor", "recipient") and not organization_name:
                label = "Organization / Shop / Hotel Name" if role == "donor" else "Organization Name"
                raise ServiceError(400, f"{label} is mandatory for {role.title()} registration.")

        now = utc_now_iso()
        uid = new_uuid()
        account_status = "pending_approval" if role == "manager" else "active"
        verify_token_raw = generate_opaque_token(24)

        with self.db.transaction() as conn:
            if conn.execute("SELECT id FROM profiles WHERE email = ?", (email,)).fetchone():
                raise ServiceError(409, "An account with this email already exists.")

            conn.execute(
                """
                INSERT INTO profiles
                (id, email, password_hash, full_name, phone, location_name, latitude, longitude,
                 auth_provider, email_verified, account_status, is_verified_profile, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
                """,
                (uid, email, pw_hash, full_name, phone, location, lat, lng, provider, 1 if provider != "email" else 0, account_status, now, now),
            )
            conn.execute(
                "INSERT INTO user_roles (id, user_id, role, assigned_by, assigned_at) VALUES (?, ?, ?, 'system_registration', ?)",
                (new_uuid(), uid, role, now),
            )
            conn.execute(
                "INSERT INTO user_preferences (user_id, language, timezone, email_notifications, voice_enabled, updated_at) VALUES (?, 'en', 'auto', 1, 1, ?)",
                (uid, now),
            )

            if role == "manager":
                conn.execute(
                    """
                    INSERT INTO manager_profiles (user_id, manager_name, location, permissions_json)
                    VALUES (?, ?, ?, ?)
                    """,
                    (uid, full_name, location, json.dumps(DEFAULT_MANAGER_PERMISSIONS)),
                )
                conn.execute(
                    """
                    INSERT INTO account_approvals (id, user_id, requested_role, status, notes, created_at)
                    VALUES (?, ?, 'manager', 'pending', 'Awaiting Admin review', ?)
                    """,
                    (new_uuid(), uid, now),
                )
                # Notify Admin of pending manager registration
                admin_row = conn.execute("SELECT admin_user_id FROM admin_singleton_lock WHERE id = 1").fetchone()
                if admin_row:
                    self.db.create_notification(
                        conn,
                        admin_row["admin_user_id"],
                        "manager_approval",
                        "New Manager Approval Request",
                        f"{full_name} ({location}) registered as a Manager and is awaiting your approval.",
                    )
            elif role == "donor":
                org_id = new_uuid()
                conn.execute(
                    "INSERT INTO organizations (id, name, org_type, address, latitude, longitude, verified, created_at) VALUES (?, ?, 'donor_org', ?, ?, ?, 0, ?)",
                    (org_id, organization_name, location, lat, lng, now),
                )
                conn.execute(
                    """
                    INSERT INTO donor_profiles (user_id, donor_name, organization_name, organization_id, location, latitude, longitude, contact_details, verified)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
                    """,
                    (uid, full_name, organization_name, org_id, location, lat, lng, phone),
                )
            elif role == "recipient":
                org_id = new_uuid()
                beneficiaries = max(1, int(body.get("beneficiary_count") or 50))
                capacity = max(1.0, float(body.get("daily_capacity") or 200.0))
                conn.execute(
                    "INSERT INTO organizations (id, name, org_type, address, latitude, longitude, verified, created_at) VALUES (?, ?, 'recipient_org', ?, ?, ?, 0, ?)",
                    (org_id, organization_name, location, lat, lng, now),
                )
                conn.execute(
                    """
                    INSERT INTO recipient_profiles (user_id, recipient_name, organization_name, organization_id, location, latitude, longitude, contact_details, beneficiary_count, daily_capacity, verified)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
                    """,
                    (uid, full_name, organization_name, org_id, location, lat, lng, phone, beneficiaries, capacity),
                )

            if provider == "email":
                conn.execute(
                    """
                    INSERT INTO email_verification_tokens (id, user_id, token_hash, expires_at, used, created_at)
                    VALUES (?, ?, ?, ?, 0, ?)
                    """,
                    (new_uuid(), uid, hash_token(verify_token_raw), _future_iso(hours=24), now),
                )

            self.db.log_audit(conn, uid, role, "user_registered", "profiles", uid, {"role": role, "provider": provider, "status": account_status}, ip)
            token = self._create_session(conn, uid, ip, ua)
            user_data = self._build_user_payload(conn, uid)

        return {
            "token": token,
            "user": user_data,
            "redirect_to": f"/dashboard/{role}",
            "email_verification_required": provider == "email",
            "message": (
                "Manager account created and is Pending Approval by the Platform Admin."
                if role == "manager"
                else f"{role.title()} account created successfully."
            ),
        }

    def login(self, body: Dict[str, Any], ip: str = "", ua: str = "") -> Dict[str, Any]:
        ok_rate, retry = rate_limiter.check_and_record(f"login:{ip}", 25, 300)
        if not ok_rate:
            raise ServiceError(429, f"Too many login attempts. Retry in {retry}s.", "rate_limited")

        email = sanitize_text(body.get("email"), 254).lower()
        password = body.get("password") or ""
        if not is_valid_email(email) or not password:
            raise ServiceError(400, "Valid email and password are required.")

        with self.db.transaction() as conn:
            row = conn.execute(
                """
                SELECT p.*, ur.role FROM profiles p
                JOIN user_roles ur ON ur.user_id = p.id
                WHERE p.email = ? AND p.deleted_at IS NULL
                """,
                (email,),
            ).fetchone()
            if not row:
                self.db.log_audit(conn, None, "public", "login_failed", "profiles", "", {"reason": "invalid_credentials"}, ip)
                raise ServiceError(401, "Invalid email or password.")
            if row["auth_provider"] != "email" and not row["password_hash"]:
                raise ServiceError(
                    400,
                    f"This account uses {row['auth_provider'].title()} Sign-In. Please sign in with {row['auth_provider'].title()}.",
                    "oauth_account_only",
                )
            if not verify_password(password, row["password_hash"] or ""):
                self.db.log_audit(conn, row["id"], row["role"], "login_failed", "profiles", row["id"], {"reason": "bad_password"}, ip)
                raise ServiceError(401, "Invalid email or password.")
            if row["account_status"] == "deactivated":
                raise ServiceError(403, "This account has been deactivated by an administrator.")
            if row["account_status"] == "rejected":
                raise ServiceError(403, "This Manager registration was rejected by the administrator.")

            token = self._create_session(conn, row["id"], ip, ua)
            self.db.log_audit(conn, row["id"], row["role"], "login_success", "profiles", row["id"], {}, ip)
            user_data = self._build_user_payload(conn, row["id"])

        return {"token": token, "user": user_data, "redirect_to": f"/dashboard/{user_data['role']}"}

    def oauth_login(self, body: Dict[str, Any], ip: str = "", ua: str = "") -> Dict[str, Any]:
        ok_rate, retry = rate_limiter.check_and_record(f"login:{ip}", 25, 300)
        if not ok_rate:
            raise ServiceError(429, f"Too many login attempts. Retry in {retry}s.", "rate_limited")

        email = sanitize_text(body.get("email"), 254).lower()
        if not is_valid_email(email):
            raise ServiceError(400, "A valid email address is required.")

        with self.db.transaction() as conn:
            row = conn.execute(
                """
                SELECT p.*, ur.role FROM profiles p
                JOIN user_roles ur ON ur.user_id = p.id
                WHERE p.email = ? AND p.deleted_at IS NULL
                """,
                (email,),
            ).fetchone()
            if not row:
                self.db.log_audit(conn, None, "public", "oauth_login_failed", "profiles", "", {"reason": "account_not_found", "email": email}, ip)
                raise ServiceError(404, "No account found for this Google email. Please sign up first.", "account_not_found")
            if row["account_status"] == "deactivated":
                raise ServiceError(403, "This account has been deactivated by an administrator.")
            if row["account_status"] == "rejected":
                raise ServiceError(403, "This Manager registration was rejected by the administrator.")

            token = self._create_session(conn, row["id"], ip, ua)
            self.db.log_audit(conn, row["id"], row["role"], "oauth_login_success", "profiles", row["id"], {}, ip)
            user_data = self._build_user_payload(conn, row["id"])

        return {"token": token, "user": user_data, "redirect_to": f"/dashboard/{user_data['role']}"}

    def logout(self, token: str, user: Dict[str, Any], ip: str = "") -> Dict[str, Any]:
        with self.db.transaction() as conn:
            conn.execute("UPDATE sessions SET revoked = 1 WHERE token_hash = ?", (hash_token(token),))
            self.db.log_audit(conn, user["id"], user["role"], "logout", "sessions", user["session_id"], {}, ip)
        return {"ok": True, "message": "Signed out securely."}

    def verify_email(self, token_raw: str) -> Dict[str, Any]:
        t_hash = hash_token(token_raw)
        with self.db.transaction() as conn:
            row = conn.execute(
                "SELECT * FROM email_verification_tokens WHERE token_hash = ? AND used = 0",
                (t_hash,),
            ).fetchone()
            if not row or _parse_iso(row["expires_at"]) <= datetime.now(timezone.utc):
                raise ServiceError(400, "Verification link is invalid or expired.")
            conn.execute("UPDATE email_verification_tokens SET used = 1 WHERE id = ?", (row["id"],))
            conn.execute("UPDATE profiles SET email_verified = 1, updated_at = ? WHERE id = ?", (utc_now_iso(), row["user_id"]))
            self.db.log_audit(conn, row["user_id"], "user", "email_verified", "profiles", row["user_id"], {})
        return {"ok": True, "message": "Email verified successfully."}

    def forgot_password(self, body: Dict[str, Any], ip: str = "") -> Dict[str, Any]:
        """Anti-enumeration password reset initiation with rate limiting and single-use tokens."""
        ok_rate, retry = rate_limiter.check_and_record(f"forgot_pw:{ip}", 10, 600)
        if not ok_rate:
            raise ServiceError(429, f"Too many password reset requests. Retry in {retry}s.", "rate_limited")

        email = sanitize_text(body.get("email"), 254).lower()
        if not is_valid_email(email):
            raise ServiceError(400, "Please enter a valid email address.")

        generic_response = {
            "ok": True,
            "message": (
                "If an email/password account is registered for that address, a time-limited single-use "
                "password reset link has been initiated. For Google accounts, use your identity provider's recovery portal."
            ),
            "smtp_configured": bool(os.environ.get("SMTP_HOST") and os.environ.get("SMTP_USER")),
        }

        with self.db.transaction() as conn:
            row = conn.execute(
                "SELECT id, auth_provider, password_hash FROM profiles WHERE email = ? AND deleted_at IS NULL",
                (email,),
            ).fetchone()
            if not row:
                return generic_response
            if row["auth_provider"] != "email" and not row["password_hash"]:
                # Never invent a local password for Google-only accounts
                self.db.log_audit(conn, row["id"], "user", "password_reset_oauth_redirected", "profiles", row["id"], {"provider": row["auth_provider"]}, ip)
                return generic_response

            # Invalidate prior unused tokens for this user
            conn.execute("UPDATE password_reset_tokens SET used = 1 WHERE user_id = ? AND used = 0", (row["id"],))
            raw_reset = generate_opaque_token(32)
            conn.execute(
                """
                INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, used, created_at)
                VALUES (?, ?, ?, ?, 0, ?)
                """,
                (new_uuid(), row["id"], hash_token(raw_reset), _future_iso(hours=1), utc_now_iso()),
            )
            self.db.create_notification(
                conn,
                row["id"],
                "security",
                "Password Reset Requested",
                "A password reset was requested for your account. If this was not you, change your password immediately.",
            )
            self.db.log_audit(conn, row["id"], "user", "password_reset_requested", "profiles", row["id"], {}, ip)
            # Never expose reset token in HTTP response in production; only stored for SMTP/internal test harness
            self._last_reset_token_for_testing = raw_reset

        app_url = os.environ.get("APP_URL", "https://localhost:3000").rstrip("/")
        reset_link = f"{app_url}/reset-password?token={raw_reset}"
        email_result = send_notification_email(
            to_email=email,
            subject="FoodResQ 2.0 — Reset Your Password",
            body_text=(
                f"Hello,\n\n"
                f"We received a request to reset your FoodResQ 2.0 password.\n"
                f"Use this single-use link within 1 hour to set a new password:\n\n"
                f"{reset_link}\n\n"
                f"If you did not request this, you can safely ignore this email."
            ),
        )
        if not email_result.get("sent"):
            print(f"[DEV PASSWORD RESET LINK] {email} -> {reset_link} ({email_result.get('error', '')})")

        return generic_response

    def reset_password(self, body: Dict[str, Any], ip: str = "") -> Dict[str, Any]:
        token_raw = sanitize_text(body.get("token"), 200)
        new_pw = body.get("new_password") or ""
        confirm_pw = body.get("confirm_password") or ""
        if not token_raw:
            raise ServiceError(400, "Reset token is required.")
        if new_pw != confirm_pw:
            raise ServiceError(400, "Password and confirmation do not match.")
        ok_pw, msg = validate_password_strength(new_pw)
        if not ok_pw:
            raise ServiceError(400, msg)

        t_hash = hash_token(token_raw)
        now = utc_now_iso()
        with self.db.transaction() as conn:
            row = conn.execute(
                "SELECT * FROM password_reset_tokens WHERE token_hash = ? AND used = 0",
                (t_hash,),
            ).fetchone()
            if not row or _parse_iso(row["expires_at"]) <= datetime.now(timezone.utc):
                raise ServiceError(400, "Reset token is invalid, already used, or expired.")
            conn.execute("UPDATE password_reset_tokens SET used = 1 WHERE id = ?", (row["id"],))
            conn.execute("UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?", (hash_password(new_pw), now, row["user_id"]))
            # Invalidate all existing sessions on password reset
            conn.execute("UPDATE sessions SET revoked = 1 WHERE user_id = ?", (row["user_id"],))
            self.db.create_notification(
                conn,
                row["user_id"],
                "security",
                "Password Successfully Reset",
                "Your password was updated and all prior sessions were signed out for your security.",
            )
            self.db.log_audit(conn, row["user_id"], "user", "password_reset_completed", "profiles", row["user_id"], {}, ip)
        return {"ok": True, "message": "Password reset successful. Please sign in with your new password."}

    def change_password(self, user: Dict[str, Any], body: Dict[str, Any], ip: str = "") -> Dict[str, Any]:
        current_pw = body.get("current_password") or ""
        new_pw = body.get("new_password") or ""
        confirm_pw = body.get("confirm_password") or ""
        if new_pw != confirm_pw:
            raise ServiceError(400, "New password and confirmation do not match.")
        ok_pw, msg = validate_password_strength(new_pw)
        if not ok_pw:
            raise ServiceError(400, msg)

        with self.db.transaction() as conn:
            row = conn.execute("SELECT password_hash, auth_provider FROM profiles WHERE id = ?", (user["id"],)).fetchone()
            if not row or (row["auth_provider"] != "email" and not row["password_hash"]):
                raise ServiceError(400, "OAuth-only accounts manage passwords via their identity provider (Google).")
            if not verify_password(current_pw, row["password_hash"] or ""):
                raise ServiceError(401, "Current password is incorrect.")
            conn.execute("UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?", (hash_password(new_pw), utc_now_iso(), user["id"]))
            # Revoke other sessions except current
            conn.execute("UPDATE sessions SET revoked = 1 WHERE user_id = ? AND id != ?", (user["id"], user["session_id"]))
            self.db.create_notification(conn, user["id"], "security", "Password Changed", "Your account password was changed successfully.")
            self.db.log_audit(conn, user["id"], user["role"], "password_changed", "profiles", user["id"], {}, ip)
        return {"ok": True, "message": "Password updated securely."}

    def admin_emergency_recovery(self, body: Dict[str, Any], ip: str = "") -> Dict[str, Any]:
        """Audited Admin emergency recovery controlled strictly by server-side ADMIN_RECOVERY_KEY."""
        expected_key = os.environ.get("ADMIN_RECOVERY_KEY", "").strip()
        if not expected_key:
            raise ServiceError(503, "ADMIN_RECOVERY_KEY is not configured in server environment.", "recovery_unconfigured")
        provided_key = body.get("recovery_key") or ""
        if not provided_key or provided_key != expected_key:
            with self.db.transaction() as conn:
                self.db.log_audit(conn, None, "public", "admin_recovery_failed", "admin_singleton_lock", "1", {}, ip)
            raise ServiceError(403, "Invalid emergency recovery key.")

        new_pw = body.get("new_password") or ""
        ok_pw, msg = validate_password_strength(new_pw)
        if not ok_pw:
            raise ServiceError(400, msg)

        with self.db.transaction() as conn:
            lock = conn.execute("SELECT admin_user_id FROM admin_singleton_lock WHERE id = 1").fetchone()
            if not lock:
                raise ServiceError(404, "No initialized Admin account exists.")
            admin_id = lock["admin_user_id"]
            conn.execute("UPDATE profiles SET password_hash = ?, account_status = 'active', updated_at = ? WHERE id = ?", (hash_password(new_pw), utc_now_iso(), admin_id))
            conn.execute("UPDATE sessions SET revoked = 1 WHERE user_id = ?", (admin_id,))
            conn.execute("UPDATE admin_singleton_lock SET recovery_events_count = recovery_events_count + 1 WHERE id = 1")
            self.db.log_audit(conn, admin_id, "admin", "admin_emergency_recovery_executed", "profiles", admin_id, {}, ip)
        return {"ok": True, "message": "Admin credentials recovered and audited. Existing sessions invalidated."}

    # -----------------------------------------------------------------------
    # Profiles, Preferences, Consents & Admin User Management
    # -----------------------------------------------------------------------

    def get_my_profile(self, user: Dict[str, Any]) -> Dict[str, Any]:
        with self.db.read() as conn:
            return self._build_user_payload(conn, user["id"])

    def update_my_profile(self, user: Dict[str, Any], body: Dict[str, Any]) -> Dict[str, Any]:
        # Strictly ignore any role/status tampering from client body
        full_name = sanitize_text(body.get("full_name") or user["full_name"], 120)
        phone = sanitize_text(body.get("phone") if body.get("phone") is not None else user.get("phone", ""), 40)
        location_name = sanitize_text(body.get("location_name") or body.get("location") or user.get("location_name", ""), 200)
        lat = float(body["latitude"]) if body.get("latitude") is not None else user.get("latitude")
        lng = float(body["longitude"]) if body.get("longitude") is not None else user.get("longitude")
        now = utc_now_iso()

        with self.db.transaction() as conn:
            conn.execute(
                """
                UPDATE profiles
                SET full_name = ?, phone = ?, location_name = ?, latitude = ?, longitude = ?, updated_at = ?
                WHERE id = ?
                """,
                (full_name, phone, location_name, lat, lng, now, user["id"]),
            )
            if user["role"] == "donor":
                org = sanitize_text(body.get("organization_name") or "", 160)
                conn.execute(
                    """
                    UPDATE donor_profiles
                    SET donor_name = ?, organization_name = COALESCE(NULLIF(?, ''), organization_name),
                        location = ?, latitude = COALESCE(?, latitude), longitude = COALESCE(?, longitude),
                        contact_details = ?
                    WHERE user_id = ?
                    """,
                    (full_name, org, location_name, lat, lng, phone, user["id"]),
                )
            elif user["role"] == "recipient":
                org = sanitize_text(body.get("organization_name") or "", 160)
                ben = int(body["beneficiary_count"]) if body.get("beneficiary_count") else None
                cap = float(body["daily_capacity"]) if body.get("daily_capacity") else None
                conn.execute(
                    """
                    UPDATE recipient_profiles
                    SET recipient_name = ?, organization_name = COALESCE(NULLIF(?, ''), organization_name),
                        location = ?, latitude = COALESCE(?, latitude), longitude = COALESCE(?, longitude),
                        contact_details = ?,
                        beneficiary_count = COALESCE(?, beneficiary_count),
                        daily_capacity = COALESCE(?, daily_capacity)
                    WHERE user_id = ?
                    """,
                    (full_name, org, location_name, lat, lng, phone, ben, cap, user["id"]),
                )
            elif user["role"] == "manager":
                conn.execute(
                    "UPDATE manager_profiles SET manager_name = ?, location = ? WHERE user_id = ?",
                    (full_name, location_name, user["id"]),
                )
            self.db.log_audit(conn, user["id"], user["role"], "profile_updated", "profiles", user["id"], {})
            return self._build_user_payload(conn, user["id"])

    def update_preferences(self, user: Dict[str, Any], body: Dict[str, Any]) -> Dict[str, Any]:
        lang = sanitize_text(body.get("language") or user.get("language") or "en", 10).lower()
        if lang not in ("en", "es", "fr", "hi", "te"):
            lang = "en"
        tz = sanitize_text(body.get("timezone") or user.get("timezone") or "auto", 60)
        email_notif = 1 if body.get("email_notifications", True) else 0
        voice_en = 1 if body.get("voice_enabled", True) else 0
        now = utc_now_iso()
        with self.db.transaction() as conn:
            conn.execute(
                """
                INSERT INTO user_preferences (user_id, language, timezone, email_notifications, voice_enabled, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                  language = excluded.language, timezone = excluded.timezone,
                  email_notifications = excluded.email_notifications, voice_enabled = excluded.voice_enabled,
                  updated_at = excluded.updated_at
                """,
                (user["id"], lang, tz, email_notif, voice_en, now),
            )
            return {"language": lang, "timezone": tz, "email_notifications": bool(email_notif), "voice_enabled": bool(voice_en)}

    def update_consent(self, user: Dict[str, Any], body: Dict[str, Any]) -> Dict[str, Any]:
        ctype = sanitize_text(body.get("consent_type"), 40)
        if ctype not in ("gps_tracking", "microphone_voice", "data_retention", "email_notifications"):
            raise ServiceError(400, "Invalid consent type.")
        granted = 1 if body.get("granted") else 0
        now = utc_now_iso()
        with self.db.transaction() as conn:
            conn.execute(
                """
                INSERT INTO user_consents (id, user_id, consent_type, granted, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(user_id, consent_type) DO UPDATE SET granted = excluded.granted, updated_at = excluded.updated_at
                """,
                (new_uuid(), user["id"], ctype, granted, now),
            )
            self.db.log_audit(conn, user["id"], user["role"], "consent_updated", "user_consents", ctype, {"granted": bool(granted)})
        return {"consent_type": ctype, "granted": bool(granted), "updated_at": now}

    def _require_role(self, user: Dict[str, Any], allowed: Tuple[str, ...]) -> None:
        if user["role"] not in allowed:
            raise ServiceError(403, f"Access denied. Required role: {', '.join(allowed)}.", "forbidden")
        if user["role"] == "manager" and user["account_status"] != "active":
            raise ServiceError(403, "Your Manager account is Pending Approval by the Admin and cannot access operational features yet.", "manager_pending_approval")

    def _require_manager_permission(self, user: Dict[str, Any], perm_key: str) -> None:
        if user["role"] == "admin":
            return
        self._require_role(user, ("manager",))
        if not user.get("permissions", {}).get(perm_key, False):
            raise ServiceError(403, f"Manager lacks required Admin-configured permission: {perm_key}.", "permission_denied")

    def admin_list_users(self, user: Dict[str, Any], role_filter: Optional[str] = None) -> List[Dict[str, Any]]:
        self._require_role(user, ("admin", "manager"))
        with self.db.read() as conn:
            sql = """
                SELECT p.id, p.email, p.full_name, p.phone, p.location_name, p.latitude, p.longitude,
                       p.auth_provider, p.email_verified, p.account_status, p.is_verified_profile, p.created_at,
                       ur.role,
                       mp.permissions_json, mp.approved_at, mp.rejection_reason,
                       dp.organization_name AS donor_org, dp.verified AS donor_verified,
                       rp.organization_name AS recipient_org, rp.beneficiary_count, rp.daily_capacity, rp.verified AS recipient_verified
                FROM profiles p
                JOIN user_roles ur ON ur.user_id = p.id
                LEFT JOIN manager_profiles mp ON mp.user_id = p.id
                LEFT JOIN donor_profiles dp ON dp.user_id = p.id
                LEFT JOIN recipient_profiles rp ON rp.user_id = p.id
                WHERE p.deleted_at IS NULL
            """
            params: List[Any] = []
            if user["role"] == "manager":
                # Managers see authorized Donor and Recipient directories only (not Admin credentials/management)
                sql += " AND ur.role IN ('donor', 'recipient')"
            if role_filter in ("admin", "manager", "donor", "recipient"):
                if user["role"] == "manager" and role_filter in ("admin", "manager"):
                    raise ServiceError(403, "Managers cannot inspect Admin or peer Manager management directories.")
                sql += " AND ur.role = ?"
                params.append(role_filter)
            sql += " ORDER BY p.created_at DESC"
            rows = rows_to_list(conn.execute(sql, params).fetchall())
            for r in rows:
                if r.get("permissions_json"):
                    r["permissions"] = json.loads(r["permissions_json"])
                r.pop("permissions_json", None)
            return rows

    def admin_review_manager(self, admin: Dict[str, Any], manager_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
        self._require_role(admin, ("admin",))
        decision = sanitize_text(body.get("decision"), 20).lower()
        if decision not in ("approved", "rejected"):
            raise ServiceError(400, "Decision must be 'approved' or 'rejected'.")
        reason = sanitize_text(body.get("reason") or "", 300)
        new_perms = body.get("permissions")
        now = utc_now_iso()

        with self.db.transaction() as conn:
            role_row = conn.execute("SELECT role FROM user_roles WHERE user_id = ?", (manager_id,)).fetchone()
            if not role_row or role_row["role"] != "manager":
                raise ServiceError(404, "Manager account not found.")

            new_status = "active" if decision == "approved" else "rejected"
            conn.execute("UPDATE profiles SET account_status = ?, is_verified_profile = ?, updated_at = ? WHERE id = ?", (new_status, 1 if decision == "approved" else 0, now, manager_id))
            if isinstance(new_perms, dict):
                merged = {k: bool(new_perms.get(k, v)) for k, v in DEFAULT_MANAGER_PERMISSIONS.items()}
                conn.execute(
                    "UPDATE manager_profiles SET permissions_json = ?, approved_by = ?, approved_at = ?, rejection_reason = ? WHERE user_id = ?",
                    (json.dumps(merged), admin["id"], now if decision == "approved" else None, reason if decision == "rejected" else None, manager_id),
                )
            else:
                conn.execute(
                    "UPDATE manager_profiles SET approved_by = ?, approved_at = ?, rejection_reason = ? WHERE user_id = ?",
                    (admin["id"], now if decision == "approved" else None, reason if decision == "rejected" else None, manager_id),
                )
            conn.execute(
                "UPDATE account_approvals SET status = ?, reviewed_by = ?, notes = ?, reviewed_at = ? WHERE user_id = ?",
                (decision, admin["id"], reason, now, manager_id),
            )
            self.db.create_notification(
                conn,
                manager_id,
                "manager_approval",
                f"Manager Account {decision.title()}",
                f"Your Manager account has been {decision} by the Platform Admin." + (f" Notes: {reason}" if reason else ""),
            )
            self.db.log_audit(conn, admin["id"], "admin", f"manager_{decision}", "profiles", manager_id, {"reason": reason})
            return self._build_user_payload(conn, manager_id)

    def admin_update_manager_permissions(self, admin: Dict[str, Any], manager_id: str, permissions: Dict[str, Any]) -> Dict[str, Any]:
        self._require_role(admin, ("admin",))
        merged = {k: bool(permissions.get(k, v)) for k, v in DEFAULT_MANAGER_PERMISSIONS.items()}
        with self.db.transaction() as conn:
            mp = conn.execute("SELECT user_id FROM manager_profiles WHERE user_id = ?", (manager_id,)).fetchone()
            if not mp:
                raise ServiceError(404, "Manager not found.")
            conn.execute("UPDATE manager_profiles SET permissions_json = ? WHERE user_id = ?", (json.dumps(merged), manager_id))
            self.db.log_audit(conn, admin["id"], "admin", "manager_permissions_updated", "manager_profiles", manager_id, {"permissions": merged})
        return {"user_id": manager_id, "permissions": merged}

    def admin_update_user_status(self, admin: Dict[str, Any], target_user_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
        self._require_role(admin, ("admin",))
        with self.db.transaction() as conn:
            target = conn.execute(
                "SELECT p.id, p.account_status, ur.role FROM profiles p JOIN user_roles ur ON ur.user_id = p.id WHERE p.id = ?",
                (target_user_id,),
            ).fetchone()
            if not target:
                raise ServiceError(404, "User not found.")

            # Protect against accidental Admin deactivation or unauthorized Admin role changes
            if target["role"] == "admin":
                if body.get("account_status") == "deactivated" or body.get("role") not in (None, "admin"):
                    raise ServiceError(403, "Initial Admin account cannot be deactivated or downgraded.", "admin_protected")

            if body.get("role") == "admin":
                raise ServiceError(403, "Cannot promote another user to Admin. Exactly one Admin is enforced.", "single_admin_enforced")

            new_status = body.get("account_status")
            verified = body.get("is_verified_profile")
            now = utc_now_iso()
            if new_status in ("active", "deactivated", "pending_approval", "rejected"):
                conn.execute("UPDATE profiles SET account_status = ?, updated_at = ? WHERE id = ?", (new_status, now, target_user_id))
                if new_status == "deactivated":
                    conn.execute("UPDATE sessions SET revoked = 1 WHERE user_id = ?", (target_user_id,))
            if verified is not None:
                v_int = 1 if verified else 0
                conn.execute("UPDATE profiles SET is_verified_profile = ?, updated_at = ? WHERE id = ?", (v_int, now, target_user_id))
                if target["role"] == "donor":
                    conn.execute("UPDATE donor_profiles SET verified = ? WHERE user_id = ?", (v_int, target_user_id))
                elif target["role"] == "recipient":
                    conn.execute("UPDATE recipient_profiles SET verified = ? WHERE user_id = ?", (v_int, target_user_id))

            self.db.log_audit(conn, admin["id"], "admin", "user_status_updated", "profiles", target_user_id, body)
            return self._build_user_payload(conn, target_user_id)

    def get_individual_history(self, user: Dict[str, Any], target_role: str, target_user_id: str) -> Dict[str, Any]:
        """Newest-first Donor donation history or Recipient received-food history."""
        self._require_role(user, ("admin", "manager"))
        with self.db.read() as conn:
            profile = self._build_user_payload(conn, target_user_id)
            if target_role == "donor":
                donations = rows_to_list(conn.execute(
                    """
                    SELECT d.*, fc.name AS category_name
                    FROM donations d JOIN food_categories fc ON fc.id = d.category_id
                    WHERE d.donor_id = ? AND d.deleted_at IS NULL
                    ORDER BY d.created_at DESC
                    """,
                    (target_user_id,),
                ).fetchall())
                txs = rows_to_list(conn.execute(
                    "SELECT * FROM transactions WHERE donor_id = ? ORDER BY created_at DESC",
                    (target_user_id,),
                ).fetchall())
                return {"profile": profile, "donations": donations, "transactions": txs}
            else:
                requests = rows_to_list(conn.execute(
                    """
                    SELECT r.*, fc.name AS category_name
                    FROM food_requests r JOIN food_categories fc ON fc.id = r.category_id
                    WHERE r.recipient_id = ? AND r.deleted_at IS NULL
                    ORDER BY r.created_at DESC
                    """,
                    (target_user_id,),
                ).fetchall())
                received = rows_to_list(conn.execute(
                    """
                    SELECT t.*, dp.donor_name, dp.organization_name AS donor_org
                    FROM transactions t
                    LEFT JOIN donor_profiles dp ON dp.user_id = t.donor_id
                    WHERE t.recipient_id = ?
                    ORDER BY t.created_at DESC
                    """,
                    (target_user_id,),
                ).fetchall())
                return {"profile": profile, "requests": requests, "received_food": received}

    # -----------------------------------------------------------------------
    # Food Categories, Donations, Inventory & Food Safety
    # -----------------------------------------------------------------------

    def list_categories(self) -> List[Dict[str, Any]]:
        with self.db.read() as conn:
            return rows_to_list(conn.execute("SELECT * FROM food_categories ORDER BY name ASC").fetchall())

    def create_donation(self, user: Dict[str, Any], body: Dict[str, Any], idem_key: Optional[str] = None) -> Dict[str, Any]:
        self._require_role(user, ("donor", "admin"))
        donor_id = user["id"] if user["role"] == "donor" else (body.get("donor_id") or user["id"])

        food_name = sanitize_text(body.get("food_name"), 160)
        category_id = sanitize_text(body.get("category_id"), 60)
        unit = sanitize_text(body.get("unit"), 20).lower()
        pickup_location = sanitize_text(body.get("pickup_location") or user.get("location_name") or "", 200)
        storage = sanitize_text(body.get("storage_conditions") or "Refrigerated (2-4°C)", 120)
        allergens = sanitize_text(body.get("allergens") or "None declared", 200)
        notes = sanitize_text(body.get("additional_info") or "", 500)

        if not food_name:
            raise ServiceError(400, "Food name is required.")
        if unit not in ("plates", "kilograms", "pieces"):
            raise ServiceError(400, "Unit must be plates, kilograms, or pieces.")
        try:
            quantity = round(float(body.get("quantity")), 2)
        except (TypeError, ValueError):
            raise ServiceError(400, "Quantity must be a positive number.")
        if quantity <= 0 or quantity > 50000:
            raise ServiceError(400, "Quantity must be between 0.1 and 50,000.")

        prep_date = sanitize_text(body.get("preparation_date") or utc_now_iso(), 40)
        avail_from = sanitize_text(body.get("available_from") or utc_now_iso(), 40)
        expires_at = sanitize_text(body.get("expires_at") or _future_iso(hours=18), 40)

        try:
            exp_dt = _parse_iso(expires_at)
        except Exception:
            raise ServiceError(400, "Invalid expiry date/time format.")
        if exp_dt <= datetime.now(timezone.utc):
            raise ServiceError(400, "Cannot submit already-expired food for redistribution.")

        landmark = sanitize_text(body.get("landmark") or "", 160)
        geo_query = f"{landmark}, {pickup_location}".strip(", ") if landmark else pickup_location
        if geo_query and geo_query != (user.get("location_name") or ""):
            lat, lng = resolve_location_coords(geo_query, float(user.get("latitude") or 13.2172), float(user.get("longitude") or 79.1003))
        elif body.get("latitude") is not None and body.get("longitude") is not None:
            lat, lng = float(body["latitude"]), float(body["longitude"])
        else:
            lat, lng = resolve_location_coords(geo_query, 13.2172, 79.1003)
        now = utc_now_iso()

        with self.db.transaction() as conn:
            # Idempotency check
            if idem_key:
                prev = conn.execute("SELECT response_body FROM idempotency_keys WHERE idempotency_key = ? AND user_id = ?", (idem_key, user["id"])).fetchone()
                if prev:
                    return json.loads(prev["response_body"])

            if not conn.execute("SELECT id FROM food_categories WHERE id = ?", (category_id,)).fetchone():
                raise ServiceError(400, "Invalid food category.")

            # Duplicate content guard within last 2 minutes
            cutoff = (datetime.now(timezone.utc) - timedelta(minutes=2)).replace(microsecond=0).isoformat()
            dup = conn.execute(
                """
                SELECT id FROM donations
                WHERE donor_id = ? AND LOWER(food_name) = LOWER(?) AND quantity = ? AND unit = ?
                  AND expires_at = ? AND created_at >= ? AND status != 'cancelled' AND deleted_at IS NULL
                """,
                (donor_id, food_name, quantity, unit, expires_at, cutoff),
            ).fetchone()
            if dup:
                raise ServiceError(409, "Duplicate donation detected. Identical donation was submitted recently.", "duplicate_donation")

            did = new_uuid()
            inv_id = new_uuid()
            trace_code = f"TRC-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{did[:6].upper()}"

            conn.execute(
                """
                INSERT INTO donations
                (id, donor_id, food_name, category_id, quantity, remaining_quantity, unit,
                 preparation_date, available_from, expires_at, pickup_location, latitude, longitude,
                 storage_conditions, allergens, additional_info, safety_status, status, idempotency_key, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'eligible', 'approved', ?, ?, ?)
                """,
                (did, donor_id, food_name, category_id, quantity, quantity, unit,
                 prep_date, avail_from, expires_at, pickup_location, lat, lng,
                 storage, allergens, notes, idem_key, now, now),
            )
            conn.execute(
                """
                INSERT INTO food_inventory
                (id, donation_id, category_id, food_name, unit, total_quantity, available_quantity,
                 reserved_quantity, allocated_quantity, expires_at, storage_conditions, allergens,
                 safety_eligible, is_recalled, traceability_code, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 1, 0, ?, ?)
                """,
                (inv_id, did, category_id, food_name, unit, quantity, quantity, expires_at, storage, allergens, trace_code, now),
            )
            conn.execute(
                """
                INSERT INTO inventory_adjustments (id, inventory_id, actor_id, delta_available, reason, created_at)
                VALUES (?, ?, ?, ?, 'Initial donation intake', ?)
                """,
                (new_uuid(), inv_id, user["id"], quantity, now),
            )

            # Notify Admin & active Managers
            ops_users = conn.execute(
                "SELECT p.id FROM profiles p JOIN user_roles ur ON ur.user_id = p.id WHERE ur.role IN ('admin', 'manager') AND p.account_status = 'active'"
            ).fetchall()
            for ou in ops_users:
                self.db.create_notification(
                    conn, ou["id"], "donation", "New Food Donation Submitted",
                    f"{food_name} ({quantity} {unit}) submitted at {pickup_location}."
                )
            self.db.log_audit(conn, user["id"], user["role"], "donation_created", "donations", did, {"food_name": food_name, "quantity": quantity})
            created = row_to_dict(conn.execute(
                "SELECT d.*, fc.name AS category_name, fi.traceability_code FROM donations d JOIN food_categories fc ON fc.id = d.category_id JOIN food_inventory fi ON fi.donation_id = d.id WHERE d.id = ?",
                (did,),
            ).fetchone())

            if idem_key:
                conn.execute(
                    "INSERT INTO idempotency_keys (idempotency_key, user_id, endpoint, response_status, response_body, created_at) VALUES (?, ?, 'create_donation', 201, ?, ?)",
                    (idem_key, user["id"], json.dumps(created), now),
                )
        self._auto_allocate_pipeline(user)
        return created

    def list_donations(self, user: Dict[str, Any], status_filter: Optional[str] = None) -> List[Dict[str, Any]]:
        self._require_role(user, ("admin", "manager", "donor"))
        now = utc_now_iso()
        with self.db.transaction() as conn:
            # Automatically flag newly expired items (safety hard constraint)
            conn.execute(
                """
                UPDATE donations SET safety_status = 'expired', status = CASE WHEN status IN ('pending', 'approved') THEN 'expired' ELSE status END, updated_at = ?
                WHERE expires_at <= ? AND safety_status = 'eligible'
                """,
                (now, now),
            )
            conn.execute("UPDATE food_inventory SET safety_eligible = 0, updated_at = ? WHERE expires_at <= ? AND safety_eligible = 1", (now, now))

            sql = """
                SELECT d.*, fc.name AS category_name,
                       dp.donor_name, dp.organization_name AS donor_org,
                       fi.available_quantity, fi.reserved_quantity, fi.allocated_quantity,
                       fi.safety_eligible, fi.is_recalled, fi.recall_reason, fi.traceability_code
                FROM donations d
                JOIN food_categories fc ON fc.id = d.category_id
                LEFT JOIN donor_profiles dp ON dp.user_id = d.donor_id
                LEFT JOIN food_inventory fi ON fi.donation_id = d.id
                WHERE d.deleted_at IS NULL
            """
            params: List[Any] = []
            if user["role"] == "donor":
                sql += " AND d.donor_id = ?"
                params.append(user["id"])
            if status_filter:
                sql += " AND d.status = ?"
                params.append(status_filter)
            sql += " ORDER BY d.created_at DESC"
            return rows_to_list(conn.execute(sql, params).fetchall())

    def update_or_cancel_donation(self, user: Dict[str, Any], donation_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
        self._require_role(user, ("donor", "manager", "admin"))
        now = utc_now_iso()
        with self.db.transaction() as conn:
            don = conn.execute("SELECT * FROM donations WHERE id = ? AND deleted_at IS NULL", (donation_id,)).fetchone()
            if not don:
                raise ServiceError(404, "Donation not found.")
            if user["role"] == "donor" and don["donor_id"] != user["id"]:
                raise ServiceError(403, "Donors may only modify their own donations.")

            action = body.get("action")
            if action == "cancel":
                if don["status"] not in ("pending", "approved"):
                    raise ServiceError(400, f"Cannot cancel donation in status '{don['status']}'.")
                conn.execute("UPDATE donations SET status = 'cancelled', remaining_quantity = 0, updated_at = ? WHERE id = ?", (now, donation_id))
                inv = conn.execute("SELECT id, available_quantity FROM food_inventory WHERE donation_id = ?", (donation_id,)).fetchone()
                if inv:
                    conn.execute("UPDATE food_inventory SET available_quantity = 0, updated_at = ? WHERE id = ?", (now, inv["id"]))
                    conn.execute(
                        "INSERT INTO inventory_adjustments (id, inventory_id, actor_id, delta_available, reason, created_at) VALUES (?, ?, ?, ?, 'Donation cancelled', ?)",
                        (new_uuid(), inv["id"], user["id"], -float(inv["available_quantity"]), now),
                    )
                self.db.log_audit(conn, user["id"], user["role"], "donation_cancelled", "donations", donation_id, {})
            elif action in ("approve", "reject"):
                self._require_manager_permission(user, "approve_donations")
                if don["status"] != "pending":
                    raise ServiceError(400, "Only pending donations can be approved or rejected.")
                if action == "approve" and _parse_iso(don["expires_at"]) <= datetime.now(timezone.utc):
                    raise ServiceError(400, "Cannot approve expired food.")
                new_st = "approved" if action == "approve" else "cancelled"
                conn.execute("UPDATE donations SET status = ?, updated_at = ? WHERE id = ?", (new_st, now, donation_id))
                self.db.create_notification(
                    conn, don["donor_id"], "donation", f"Donation {action.title()}d",
                    f"Your donation '{don['food_name']}' was {action}d."
                )
                self.db.log_audit(conn, user["id"], user["role"], f"donation_{action}d", "donations", donation_id, {})
            elif action == "recall":
                self._require_manager_permission(user, "manage_inventory")
                reason = sanitize_text(body.get("reason") or "Food safety recall initiated", 300)
                conn.execute("UPDATE donations SET safety_status = 'recalled', status = 'recalled', updated_at = ? WHERE id = ?", (now, donation_id))
                inv = conn.execute("SELECT id, available_quantity FROM food_inventory WHERE donation_id = ?", (donation_id,)).fetchone()
                if inv:
                    conn.execute(
                        "UPDATE food_inventory SET is_recalled = 1, safety_eligible = 0, recall_reason = ?, available_quantity = 0, updated_at = ? WHERE id = ?",
                        (reason, now, inv["id"]),
                    )
                    conn.execute(
                        "INSERT INTO inventory_adjustments (id, inventory_id, actor_id, delta_available, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                        (new_uuid(), inv["id"], user["id"], -float(inv["available_quantity"]), f"RECALL: {reason}", now),
                    )
                self.db.create_notification(
                    conn, don["donor_id"], "food_safety", "Food Batch Recalled",
                    f"Batch '{don['food_name']}' was marked recalled and blocked from allocation. Reason: {reason}"
                )
                self.db.log_audit(conn, user["id"], user["role"], "food_recalled", "donations", donation_id, {"reason": reason})
            else:
                if don["status"] != "pending":
                    raise ServiceError(400, "Only pending donations can be edited.")
                food_name = sanitize_text(body.get("food_name") or don["food_name"], 160)
                quantity = round(float(body.get("quantity") or don["quantity"]), 2)
                if quantity <= 0:
                    raise ServiceError(400, "Quantity must be positive.")
                expires_at = sanitize_text(body.get("expires_at") or don["expires_at"], 40)
                storage = sanitize_text(body.get("storage_conditions") or don["storage_conditions"], 120)
                allergens = sanitize_text(body.get("allergens") if body.get("allergens") is not None else don["allergens"], 200)
                delta = quantity - float(don["quantity"])
                conn.execute(
                    """
                    UPDATE donations SET food_name = ?, quantity = ?, remaining_quantity = ?, expires_at = ?,
                        storage_conditions = ?, allergens = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (food_name, quantity, quantity, expires_at, storage, allergens, now, donation_id),
                )
                inv = conn.execute("SELECT id FROM food_inventory WHERE donation_id = ?", (donation_id,)).fetchone()
                if inv:
                    conn.execute(
                        "UPDATE food_inventory SET food_name = ?, total_quantity = ?, available_quantity = ?, expires_at = ?, storage_conditions = ?, allergens = ?, updated_at = ? WHERE id = ?",
                        (food_name, quantity, quantity, expires_at, storage, allergens, now, inv["id"]),
                    )
                    if abs(delta) > 1e-6:
                        conn.execute(
                            "INSERT INTO inventory_adjustments (id, inventory_id, actor_id, delta_available, reason, created_at) VALUES (?, ?, ?, ?, 'Pending donation quantity edited', ?)",
                            (new_uuid(), inv["id"], user["id"], delta, now),
                        )
            return row_to_dict(conn.execute("SELECT * FROM donations WHERE id = ?", (donation_id,)).fetchone())

    def list_inventory(self, user: Dict[str, Any]) -> Dict[str, Any]:
        self._require_role(user, ("admin", "manager", "donor"))
        now_dt = datetime.now(timezone.utc)
        with self.db.read() as conn:
            sql = """
                SELECT fi.*, fc.name AS category_name, d.donor_id, d.pickup_location, d.status AS donation_status,
                       d.safety_status, dp.donor_name, dp.organization_name AS donor_org
                FROM food_inventory fi
                JOIN donations d ON d.id = fi.donation_id
                JOIN food_categories fc ON fc.id = fi.category_id
                LEFT JOIN donor_profiles dp ON dp.user_id = d.donor_id
                WHERE d.deleted_at IS NULL
            """
            params: List[Any] = []
            if user["role"] == "donor":
                sql += " AND d.donor_id = ?"
                params.append(user["id"])
            sql += " ORDER BY fi.expires_at ASC"
            items = rows_to_list(conn.execute(sql, params).fetchall())
            alerts = []
            for item in items:
                hrs = (_parse_iso(item["expires_at"]) - now_dt).total_seconds() / 3600.0
                item["hours_to_expiry"] = round(hrs, 2)
                if item["is_recalled"]:
                    item["expiry_state"] = "recalled"
                elif hrs <= 0:
                    item["expiry_state"] = "expired"
                elif hrs <= 6:
                    item["expiry_state"] = "expiring_soon"
                    alerts.append({"inventory_id": item["id"], "food_name": item["food_name"], "hours_remaining": round(hrs, 1), "traceability_code": item["traceability_code"]})
                else:
                    item["expiry_state"] = "safe"

            adjustments = rows_to_list(conn.execute(
                """
                SELECT ia.*, fi.food_name, fi.traceability_code, p.full_name AS actor_name
                FROM inventory_adjustments ia
                JOIN food_inventory fi ON fi.id = ia.inventory_id
                JOIN donations d ON d.id = fi.donation_id
                LEFT JOIN profiles p ON p.id = ia.actor_id
                """ + (" WHERE d.donor_id = ?" if user["role"] == "donor" else "") + " ORDER BY ia.created_at DESC LIMIT 40",
                [user["id"]] if user["role"] == "donor" else [],
            ).fetchall())
            return {"items": items, "expiry_alerts": alerts, "adjustments": adjustments}

    # -----------------------------------------------------------------------
    # Food Requests
    # -----------------------------------------------------------------------

    def create_request(self, user: Dict[str, Any], body: Dict[str, Any], idem_key: Optional[str] = None) -> Dict[str, Any]:
        self._require_role(user, ("recipient", "admin"))
        recipient_id = user["id"] if user["role"] == "recipient" else (body.get("recipient_id") or user["id"])

        food_name = sanitize_text(body.get("food_name"), 160)
        category_id = sanitize_text(body.get("category_id"), 60)
        unit = sanitize_text(body.get("unit"), 20).lower()
        urgency = sanitize_text(body.get("urgency") or "medium", 20).lower()
        delivery_loc = sanitize_text(body.get("delivery_location") or body.get("location") or user.get("location_name") or "", 200)
        landmark = sanitize_text(body.get("landmark") or "", 160)
        geo_query = f"{landmark}, {delivery_loc}".strip(", ") if landmark else delivery_loc
        if geo_query and geo_query != (user.get("location_name") or ""):
            lat, lng = resolve_location_coords(geo_query, float(user.get("latitude") or 13.2172), float(user.get("longitude") or 79.1003))
        elif body.get("latitude") is not None and body.get("longitude") is not None:
            lat, lng = float(body["latitude"]), float(body["longitude"])
        else:
            lat, lng = resolve_location_coords(geo_query, 13.2172, 79.1003)
        priority_map = {"low": 0.35, "medium": 0.60, "high": 0.85, "critical": 1.0}
        now = utc_now_iso()

        with self.db.transaction() as conn:
            if idem_key:
                prev = conn.execute("SELECT response_body FROM idempotency_keys WHERE idempotency_key = ? AND user_id = ?", (idem_key, user["id"])).fetchone()
                if prev:
                    return json.loads(prev["response_body"])

            if not conn.execute("SELECT id FROM food_categories WHERE id = ?", (category_id,)).fetchone():
                raise ServiceError(400, "Invalid food category.")

            cutoff = (datetime.now(timezone.utc) - timedelta(minutes=2)).replace(microsecond=0).isoformat()
            dup = conn.execute(
                """
                SELECT id FROM food_requests
                WHERE recipient_id = ? AND LOWER(food_name) = LOWER(?) AND required_quantity = ? AND unit = ?
                  AND required_by = ? AND created_at >= ? AND status != 'cancelled' AND deleted_at IS NULL
                """,
                (recipient_id, food_name, qty, unit, req_by, cutoff),
            ).fetchone()
            if dup:
                raise ServiceError(409, "Duplicate food request detected within the last 2 minutes.", "duplicate_request")

            rid = new_uuid()
            conn.execute(
                """
                INSERT INTO food_requests
                (id, recipient_id, food_name, category_id, required_quantity, fulfilled_quantity, unit,
                 required_by, delivery_location, latitude, longitude, urgency, priority_score,
                 additional_info, status, idempotency_key, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?)
                """,
                (rid, recipient_id, food_name, category_id, qty, unit, req_by, delivery_loc, lat, lng,
                 urgency, priority_map[urgency], notes, idem_key, now, now),
            )
            ops_users = conn.execute(
                "SELECT p.id FROM profiles p JOIN user_roles ur ON ur.user_id = p.id WHERE ur.role IN ('admin', 'manager') AND p.account_status = 'active'"
            ).fetchall()
            for ou in ops_users:
                self.db.create_notification(
                    conn, ou["id"], "request", "New Recipient Food Request",
                    f"{food_name} ({qty} {unit}, urgency: {urgency}) requested at {delivery_loc}."
                )
            self.db.log_audit(conn, user["id"], user["role"], "request_created", "food_requests", rid, {"food_name": food_name, "quantity": qty, "urgency": urgency})
            created = row_to_dict(conn.execute(
                "SELECT r.*, fc.name AS category_name FROM food_requests r JOIN food_categories fc ON fc.id = r.category_id WHERE r.id = ?",
                (rid,),
            ).fetchone())
            if idem_key:
                conn.execute(
                    "INSERT INTO idempotency_keys (idempotency_key, user_id, endpoint, response_status, response_body, created_at) VALUES (?, ?, 'create_request', 201, ?, ?)",
                    (idem_key, user["id"], json.dumps(created), now),
                )
        self._auto_allocate_pipeline(user)
        return created

    def list_requests(self, user: Dict[str, Any], status_filter: Optional[str] = None) -> List[Dict[str, Any]]:
        self._require_role(user, ("admin", "manager", "recipient"))
        with self.db.read() as conn:
            sql = """
                SELECT r.*, fc.name AS category_name,
                       rp.recipient_name, rp.organization_name AS recipient_org,
                       rp.beneficiary_count, rp.daily_capacity
                FROM food_requests r
                JOIN food_categories fc ON fc.id = r.category_id
                LEFT JOIN recipient_profiles rp ON rp.user_id = r.recipient_id
                WHERE r.deleted_at IS NULL
            """
            params: List[Any] = []
            if user["role"] == "recipient":
                sql += " AND r.recipient_id = ?"
                params.append(user["id"])
            if status_filter:
                sql += " AND r.status = ?"
                params.append(status_filter)
            sql += " ORDER BY r.created_at DESC"
            return rows_to_list(conn.execute(sql, params).fetchall())

    def update_or_cancel_request(self, user: Dict[str, Any], request_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
        self._require_role(user, ("recipient", "manager", "admin"))
        now = utc_now_iso()
        with self.db.transaction() as conn:
            req = conn.execute("SELECT * FROM food_requests WHERE id = ? AND deleted_at IS NULL", (request_id,)).fetchone()
            if not req:
                raise ServiceError(404, "Food request not found.")
            if user["role"] == "recipient" and req["recipient_id"] != user["id"]:
                raise ServiceError(403, "Recipients may only manage their own requests.")

            action = body.get("action")
            if action == "cancel":
                if req["status"] not in ("pending", "approved"):
                    raise ServiceError(400, f"Cannot cancel request in status '{req['status']}'.")
                conn.execute("UPDATE food_requests SET status = 'cancelled', updated_at = ? WHERE id = ?", (now, request_id))
                self.db.log_audit(conn, user["id"], user["role"], "request_cancelled", "food_requests", request_id, {})
            elif action in ("approve", "reject"):
                self._require_manager_permission(user, "approve_requests")
                if req["status"] != "pending":
                    raise ServiceError(400, "Only pending requests can be approved or rejected.")
                new_st = "approved" if action == "approve" else "rejected"
                conn.execute("UPDATE food_requests SET status = ?, updated_at = ? WHERE id = ?", (new_st, now, request_id))
                self.db.create_notification(
                    conn, req["recipient_id"], "request", f"Food Request {new_st.title()}",
                    f"Your request for '{req['food_name']}' ({req['required_quantity']} {req['unit']}) was {new_st}."
                )
                self.db.log_audit(conn, user["id"], user["role"], f"request_{new_st}", "food_requests", request_id, {})
            else:
                if req["status"] != "pending":
                    raise ServiceError(400, "Only pending requests can be edited.")
                food_name = sanitize_text(body.get("food_name") or req["food_name"], 160)
                qty = round(float(body.get("required_quantity") or req["required_quantity"]), 2)
                urgency = sanitize_text(body.get("urgency") or req["urgency"], 20)
                conn.execute(
                    "UPDATE food_requests SET food_name = ?, required_quantity = ?, urgency = ?, updated_at = ? WHERE id = ?",
                    (food_name, qty, urgency, now, request_id),
                )
            return row_to_dict(conn.execute("SELECT * FROM food_requests WHERE id = ?", (request_id,)).fetchone())

    # -----------------------------------------------------------------------
    # ML Surplus & Demand Forecasting + SHAP Explainability
    # -----------------------------------------------------------------------

    def run_forecasting_training(
        self,
        user: Dict[str, Any],
        target_type: str = "surplus",
        model_choice: str = "xgboost_regularized",
        horizon_days: int = 7,
    ) -> Dict[str, Any]:
        self._require_role(user, ("admin", "manager"))
        if target_type not in ("surplus", "demand"):
            raise ServiceError(400, "target_type must be 'surplus' or 'demand'.")
        horizon_days = max(1, min(14, int(horizon_days)))

        with self.db.read() as conn:
            cats = [r["id"] for r in conn.execute("SELECT id FROM food_categories").fetchall()]
            hist = rows_to_list(conn.execute(
                "SELECT * FROM ml_historical_series WHERE series_type = ? ORDER BY record_date ASC",
                (target_type,),
            ).fetchall())
            # Also fold in real operational donations or requests
            if target_type == "surplus":
                live_q = conn.execute(
                    "SELECT created_at AS record_date, category_id, pickup_location AS location_zone, quantity FROM donations WHERE deleted_at IS NULL AND status != 'cancelled'"
                ).fetchall()
            else:
                live_q = conn.execute(
                    "SELECT created_at AS record_date, category_id, delivery_location AS location_zone, required_quantity AS quantity FROM food_requests WHERE deleted_at IS NULL AND status != 'cancelled'"
                ).fetchall()
            live_rows = []
            for r in live_q:
                d_str = str(r["record_date"])[:10]
                dt = datetime.fromisoformat(d_str)
                live_rows.append({
                    "record_date": d_str,
                    "category_id": r["category_id"],
                    "location_zone": r["location_zone"] or "Central Metro",
                    "quantity": float(r["quantity"]),
                    "day_of_week": dt.weekday(),
                    "season_index": 0.0,
                    "scale_factor": 1.0,
                    "event_weather_factor": 1.0,
                    "data_source": "live_operational",
                })

        result = train_and_forecast(
            target_type=target_type,
            historical_rows=hist,
            live_operational_rows=live_rows,
            valid_categories=cats,
            model_choice=model_choice,
            horizon_days=horizon_days,
        )

        now = utc_now_iso()
        ds_id = new_uuid()
        mv_id = new_uuid()
        mm_id = new_uuid()
        v_tag = f"v{datetime.now(timezone.utc).strftime('%Y%m%d.%H%M%S')}"
        dq = result["dataset_quality"]
        sm = result["selected_metrics"]

        with self.db.transaction() as conn:
            conn.execute(
                """
                INSERT INTO dataset_versions
                (id, target_type, row_count, valid_rows, issues_json, train_start, train_end, val_start, val_end, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (ds_id, target_type, dq["raw_rows"], dq["valid_rows"], json.dumps(dq["issues"]),
                 dq["train_period"][0], dq["train_period"][1], dq["validation_period"][0], dq["validation_period"][1], now),
            )
            conn.execute("UPDATE model_versions SET is_active = 0 WHERE target_type = ?", (target_type,))
            conn.execute(
                """
                INSERT INTO model_versions
                (id, target_type, model_name, version_tag, dataset_version_id, params_json, metrics_json, global_shap_json, drift_status, is_active, trained_by, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (mv_id, target_type, result["selected_model"], v_tag, ds_id,
                 json.dumps({"horizon_days": horizon_days, "all_model_benchmarks": result["model_benchmarks"]}),
                 json.dumps(sm), json.dumps(result["global_shap"]), result["drift_status"], user["id"], now),
            )
            conn.execute(
                """
                INSERT INTO model_metrics (id, model_version_id, mae, rmse, r2, mape, validation_samples, actual_vs_predicted_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (mm_id, mv_id, sm["mae"], sm["rmse"], sm["r2"], sm["mape"], len(result["actual_vs_predicted"]),
                 json.dumps(result["actual_vs_predicted"]), now),
            )
            table = "surplus_forecasts" if target_type == "surplus" else "demand_forecasts"
            for f in result["daily_forecasts"] + result["weekly_forecasts"]:
                conn.execute(
                    f"""
                    INSERT INTO {table}
                    (id, model_version_id, forecast_date, horizon, category_id, location_zone,
                     predicted_quantity, lower_bound, upper_bound, shap_explanation_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (new_uuid(), mv_id, f["forecast_date"], f["horizon"], f["category_id"], f["location_zone"],
                     f["predicted_quantity"], f["lower_bound"], f["upper_bound"], json.dumps(f["shap_explanation"]), now),
                )
            self.db.log_audit(conn, user["id"], user["role"], "ml_model_trained", "model_versions", mv_id, {"target_type": target_type, "model": result["selected_model"], "metrics": sm})

        result["model_version_id"] = mv_id
        result["version_tag"] = v_tag
        return result

    def get_forecasting_summary(self, user: Dict[str, Any], target_type: str = "surplus") -> Dict[str, Any]:
        if target_type not in ("surplus", "demand"):
            raise ServiceError(400, "Invalid target_type.")
        with self.db.read() as conn:
            mv = conn.execute(
                "SELECT * FROM model_versions WHERE target_type = ? AND is_active = 1 ORDER BY created_at DESC LIMIT 1",
                (target_type,),
            ).fetchone()
            history = rows_to_list(conn.execute(
                "SELECT id, model_name, version_tag, metrics_json, drift_status, created_at FROM model_versions WHERE target_type = ? ORDER BY created_at DESC LIMIT 10",
                (target_type,),
            ).fetchall())
            for h in history:
                h["metrics"] = json.loads(h.pop("metrics_json"))
            if not mv:
                return {"trained": False, "target_type": target_type, "history": history}
            mm = conn.execute("SELECT * FROM model_metrics WHERE model_version_id = ? ORDER BY created_at DESC LIMIT 1", (mv["id"],)).fetchone()
            ds = conn.execute("SELECT * FROM dataset_versions WHERE id = ?", (mv["dataset_version_id"],)).fetchone()
            table = "surplus_forecasts" if target_type == "surplus" else "demand_forecasts"
            f_rows = rows_to_list(conn.execute(
                f"""
                SELECT f.*, fc.name AS category_name
                FROM {table} f JOIN food_categories fc ON fc.id = f.category_id
                WHERE f.model_version_id = ?
                ORDER BY f.forecast_date ASC
                """,
                (mv["id"],),
            ).fetchall())
            for f in f_rows:
                f["shap_explanation"] = json.loads(f.pop("shap_explanation_json"))
            params = json.loads(mv["params_json"])
            return {
                "trained": True,
                "target_type": target_type,
                "model_version_id": mv["id"],
                "model_name": mv["model_name"],
                "version_tag": mv["version_tag"],
                "drift_status": mv["drift_status"],
                "created_at": mv["created_at"],
                "metrics": json.loads(mv["metrics_json"]),
                "all_model_benchmarks": params.get("all_model_benchmarks", {}),
                "global_shap": json.loads(mv["global_shap_json"]),
                "actual_vs_predicted": json.loads(mm["actual_vs_predicted_json"]) if mm else [],
                "dataset_version": {
                    "row_count": ds["row_count"],
                    "valid_rows": ds["valid_rows"],
                    "issues": json.loads(ds["issues_json"]),
                    "train_period": [ds["train_start"], ds["train_end"]],
                    "validation_period": [ds["val_start"], ds["val_end"]],
                } if ds else None,
                "daily_forecasts": [f for f in f_rows if f["horizon"] == "daily"],
                "weekly_forecasts": [f for f in f_rows if f["horizon"] == "weekly"],
                "history": history,
            }

    # -----------------------------------------------------------------------
    # Smart Matching & Quantum Lab Allocation Engine + Atomic Commit
    # -----------------------------------------------------------------------

    def _load_active_supply_and_demand(self, conn: sqlite3.Connection) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        donations = rows_to_list(conn.execute(
            """
            SELECT d.*, fc.name AS category_name, dp.donor_name, dp.organization_name AS donor_org,
                   fi.available_quantity, fi.safety_eligible, fi.is_recalled
            FROM donations d
            JOIN food_categories fc ON fc.id = d.category_id
            JOIN food_inventory fi ON fi.donation_id = d.id
            LEFT JOIN donor_profiles dp ON dp.user_id = d.donor_id
            WHERE d.deleted_at IS NULL AND d.status IN ('approved', 'partially_allocated', 'pending')
              AND fi.available_quantity > 0
            ORDER BY d.expires_at ASC
            """
        ).fetchall())
        requests = rows_to_list(conn.execute(
            """
            SELECT r.*, fc.name AS category_name, rp.recipient_name, rp.organization_name AS recipient_org,
                   COALESCE(rp.daily_capacity, r.required_quantity) AS daily_capacity
            FROM food_requests r
            JOIN food_categories fc ON fc.id = r.category_id
            LEFT JOIN recipient_profiles rp ON rp.user_id = r.recipient_id
            WHERE r.deleted_at IS NULL AND r.status IN ('approved', 'partially_allocated', 'pending')
              AND (r.required_quantity - r.fulfilled_quantity) > 0
            ORDER BY r.priority_score DESC, r.created_at ASC
            """
        ).fetchall())
        return donations, requests

    def _auto_allocate_pipeline(self, actor: Dict[str, Any]) -> None:
        """Automatically executes Smart Matching -> Quantum Lab -> Commit Allocation."""
        try:
            with self.db.read() as conn:
                admin_row = conn.execute(
                    "SELECT p.* FROM profiles p JOIN user_roles ur ON ur.user_id = p.id WHERE ur.role = 'admin' AND p.account_status = 'active' LIMIT 1"
                ).fetchone()
            sys_user = dict(admin_row) if admin_row else dict(actor)
            sys_user["role"] = "admin"
            sys_user["permissions"] = {}

            match_res = self.run_matching(sys_user)
            if not match_res or int(match_res.get("eligible_count", 0)) <= 0:
                return

            q_res = self.execute_quantum_lab_run(sys_user, {})
            run_id = q_res.get("run_id") or q_res.get("id")
            if run_id:
                self.commit_allocation_run(sys_user, run_id)
        except Exception:
            # Never fail donation/request creation if no feasible pair or commit is ready yet
            pass

    def run_matching(self, user: Dict[str, Any], simulate_routing_failure: bool = False) -> Dict[str, Any]:
        self._require_manager_permission(user, "run_matching")
        with self.db.transaction() as conn:
            donations, requests = self._load_active_supply_and_demand(conn)
            result = evaluate_smart_matching(
                donations, requests,
                max_road_distance_km=MAX_ROAD_DISTANCE_KM,
                simulate_routing_failure=simulate_routing_failure,
            )
            batch_id = new_uuid()
            now = utc_now_iso()
            for p in result["all_pairs"]:
                conn.execute(
                    """
                    INSERT INTO matching_results
                    (id, run_batch_id, donation_id, request_id, donor_id, recipient_id, eligible,
                     matching_score, road_distance_km, eta_minutes, routing_provider, route_geometry_json,
                     explanation_json, rejection_reason, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (new_uuid(), batch_id, p["donation_id"], p["request_id"], p["donor_id"], p["recipient_id"],
                     1 if p["eligible"] else 0, p["matching_score"], p["road_distance_km"], p["eta_minutes"],
                     p["routing_provider"], json.dumps(p["route_geometry"]), json.dumps(p["explanation"]),
                     p["rejection_reason"], now),
                )
            self.db.log_audit(conn, user["id"], user["role"], "smart_matching_executed", "matching_results", batch_id, {"eligible": result["eligible_count"], "rejected": result["rejected_count"]})
            result["batch_id"] = batch_id
            return result

    def execute_quantum_lab_run(self, user: Dict[str, Any], config: Dict[str, Any], idem_key: Optional[str] = None) -> Dict[str, Any]:
        self._require_manager_permission(user, "monitor_quantum_lab")
        with self.db.read() as conn:
            settings_row = conn.execute("SELECT value_json FROM platform_settings WHERE key = 'quantum_limits'").fetchone()
            limits = json.loads(settings_row["value_json"]) if settings_row else {"max_qubits": 12, "max_depth": 4, "max_shots": 2048, "timeout_ms": 15000}
            donations, requests = self._load_active_supply_and_demand(conn)

        effective_cfg = {
            "weights": config.get("weights") or {"urgency": 0.40, "fairness": 0.30, "distance": 0.20, "expiry": 0.10},
            "max_road_distance_km": min(MAX_ROAD_DISTANCE_KM, float(config.get("max_road_distance_km", MAX_ROAD_DISTANCE_KM))),
            "qaoa_depth": max(1, min(int(config.get("qaoa_depth", 2)), int(limits["max_depth"]))),
            "shots": max(64, min(int(config.get("shots", 512)), int(limits["max_shots"]))),
            "max_qubits": max(2, min(int(config.get("max_qubits", 10)), int(limits["max_qubits"]))),
            "timeout_ms": max(500, min(int(config.get("timeout_ms", 12000)), int(limits["timeout_ms"]))),
            "preferred_method": config.get("preferred_method", "hybrid_quantum_classical"),
            "force_quantum_timeout": bool(config.get("force_quantum_timeout", False)),
        }

        bench = run_quantum_lab_benchmark(donations, requests, effective_cfg)
        run_id = new_uuid()
        now = utc_now_iso()

        with self.db.transaction() as conn:
            conn.execute(
                """
                INSERT INTO allocation_runs
                (id, initiated_by, method_selected, execution_mode, status, config_json,
                 benchmark_json, explanation_json, fallback_reason, idempotency_key, created_at)
                VALUES (?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?)
                """,
                (run_id, user["id"], bench["selected_method"], bench["execution_mode"],
                 json.dumps(effective_cfg), json.dumps(bench["experiments"]),
                 json.dumps(bench["optimization_explanation"]), bench["fallback_reason"], idem_key, now),
            )
            for exp in bench["experiments"]:
                conn.execute(
                    """
                    INSERT INTO optimization_experiments
                    (id, run_id, algorithm, execution_class, objective_value, feasible, runtime_ms,
                     demand_satisfaction_pct, unmet_demand, allocated_quantity, jains_fairness_index,
                     qaoa_depth, shots, qubits_used, invalid_candidates_rejected, convergence_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (new_uuid(), run_id, exp["algorithm"], exp["execution_class"], exp["objective_value"],
                     1 if exp["feasible"] else 0, exp["runtime_ms"], exp["demand_satisfaction_pct"],
                     exp["unmet_demand"], exp["allocated_quantity"], exp["jains_fairness_index"],
                     exp.get("qaoa_depth", 0), exp.get("shots", 0), exp.get("qubits_used", 0),
                     exp.get("invalid_candidates_rejected", 0), json.dumps(exp.get("convergence", [])), now),
                )
            for item in bench["selected_solution"]["allocations"]:
                conn.execute(
                    """
                    INSERT INTO allocation_items
                    (id, run_id, donation_id, request_id, donor_id, recipient_id, allocated_quantity,
                     unit, road_distance_km, eta_minutes, route_geometry_json, objective_contribution, explanation_json, committed)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
                    """,
                    (new_uuid(), run_id, item["donation_id"], item["request_id"], item["donor_id"],
                     item["recipient_id"], item["allocated_quantity"], item["unit"], item["road_distance_km"],
                     item["eta_minutes"], json.dumps(item["route_geometry"]), item["objective_contribution"],
                     json.dumps(item["explanation"])),
                )
            self.db.log_audit(
                conn, user["id"], user["role"], "quantum_lab_run_completed", "allocation_runs", run_id,
                {"method": bench["selected_method"], "execution_mode": bench["execution_mode"], "items": len(bench["selected_solution"]["allocations"])},
            )

        bench["run_id"] = run_id
        bench["status"] = "completed"
        return bench

    def list_quantum_runs(self, user: Dict[str, Any]) -> List[Dict[str, Any]]:
        self._require_role(user, ("admin", "manager"))
        with self.db.read() as conn:
            runs = rows_to_list(conn.execute(
                """
                SELECT ar.*, p.full_name AS initiated_by_name
                FROM allocation_runs ar LEFT JOIN profiles p ON p.id = ar.initiated_by
                ORDER BY ar.created_at DESC LIMIT 20
                """
            ).fetchall())
            for r in runs:
                r["config"] = json.loads(r.pop("config_json"))
                r["experiments"] = json.loads(r.pop("benchmark_json"))
                r["explanation"] = json.loads(r.pop("explanation_json"))
                r["items"] = rows_to_list(conn.execute(
                    """
                    SELECT ai.*, d.food_name, dp.donor_name, dp.organization_name AS donor_org,
                           rp.recipient_name, rp.organization_name AS recipient_org
                    FROM allocation_items ai
                    JOIN donations d ON d.id = ai.donation_id
                    LEFT JOIN donor_profiles dp ON dp.user_id = ai.donor_id
                    LEFT JOIN recipient_profiles rp ON rp.user_id = ai.recipient_id
                    WHERE ai.run_id = ?
                    """,
                    (r["id"],),
                ).fetchall())
                for it in r["items"]:
                    it["explanation"] = json.loads(it.pop("explanation_json"))
                    it["route_geometry"] = json.loads(it.pop("route_geometry_json") or "[]")
            return runs

    def _generate_unique_verification_record(
        self,
        conn: sqlite3.Connection,
        transaction_id: str,
        expires_hours: int = 24,
    ) -> Dict[str, Any]:
        """
        Backend Verification Code Service (NEVER generated by QAOA!).
        - Cryptographically secure 4-digit numeric code
        - Active-code collision detection & retry loop
        - Salted HMAC-SHA256 hash stored; encrypted recipient reveal ciphertext
        - Idempotent protection against duplicate active verification sessions
        """
        existing = conn.execute(
            "SELECT * FROM transaction_verifications WHERE transaction_id = ?",
            (transaction_id,),
        ).fetchone()
        if existing and existing["status"] == "active":
            return dict(existing)

        active_fps = {
            r["active_code_fingerprint"]
            for r in conn.execute("SELECT active_code_fingerprint FROM transaction_verifications WHERE status = 'active'").fetchall()
        }

        chosen_code = None
        fp = None
        for _ in range(30):
            cand = generate_four_digit_code()
            cand_fp = hash_token(f"active-otp-fp:{cand}")
            if cand_fp not in active_fps:
                chosen_code = cand
                fp = cand_fp
                break
        if chosen_code is None or fp is None:
            raise ServiceError(503, "Unable to allocate collision-free active verification code. Try again shortly.")

        salt = generate_opaque_token(12)
        c_hash = hash_otp_code(chosen_code, salt, transaction_id)
        ct = encrypt_recipient_otp(chosen_code, transaction_id)
        now = utc_now_iso()
        exp = _future_iso(hours=expires_hours)

        if existing:
            conn.execute(
                """
                UPDATE transaction_verifications
                SET code_hash = ?, code_salt = ?, active_code_fingerprint = ?, recipient_ciphertext = ?,
                    status = 'active', attempts = 0, expires_at = ?, verified_at = NULL, verified_by = NULL, created_at = ?
                WHERE transaction_id = ?
                """,
                (c_hash, salt, fp, ct, exp, now, transaction_id),
            )
            vid = existing["id"]
        else:
            vid = new_uuid()
            conn.execute(
                """
                INSERT INTO transaction_verifications
                (id, transaction_id, code_hash, code_salt, active_code_fingerprint, recipient_ciphertext,
                 status, attempts, max_attempts, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 5, ?, ?)
                """,
                (vid, transaction_id, c_hash, salt, fp, ct, exp, now),
            )

        return {"id": vid, "transaction_id": transaction_id, "status": "active", "expires_at": exp}

    def commit_allocation_run(self, user: Dict[str, Any], run_id: str) -> Dict[str, Any]:
        """
        Atomically validates hard constraints against live DB rows under BEGIN IMMEDIATE lock,
        deducts inventory, updates donation & request statuses, creates unique FRQ-YYYY-NNNNN
        transactions, records status history & routes, and ONLY THEN triggers the secure
        4-digit verification-code service.
        """
        self._require_role(user, ("admin", "manager"))
        now = utc_now_iso()
        now_dt = datetime.now(timezone.utc)
        year = now_dt.year

        with self.db.transaction() as conn:
            run = conn.execute("SELECT * FROM allocation_runs WHERE id = ?", (run_id,)).fetchone()
            if not run:
                raise ServiceError(404, "Allocation run not found.")
            if run["status"] == "committed":
                # Idempotent: return already-committed transactions
                txs = rows_to_list(conn.execute("SELECT * FROM transactions WHERE allocation_run_id = ?", (run_id,)).fetchall())
                return {"run_id": run_id, "status": "committed", "transactions": txs, "idempotent_replay": True}

            items = rows_to_list(conn.execute("SELECT * FROM allocation_items WHERE run_id = ? AND committed = 0", (run_id,)).fetchall())
            if not items:
                raise ServiceError(400, "No valid allocation items to commit in this run.")

            # Re-verify ALL hard constraints atomically right before commit
            for it in items:
                don = conn.execute(
                    """
                    SELECT d.*, fc.name AS category_name, fi.id AS inv_id, fi.available_quantity, fi.safety_eligible, fi.is_recalled
                    FROM donations d
                    JOIN food_categories fc ON fc.id = d.category_id
                    JOIN food_inventory fi ON fi.donation_id = d.id
                    WHERE d.id = ?
                    """,
                    (it["donation_id"],),
                ).fetchone()
                req = conn.execute("SELECT * FROM food_requests WHERE id = ?", (it["request_id"],)).fetchone()
                if not don or not req:
                    raise ServiceError(409, "Underlying donation or request no longer exists.")
                if don["is_recalled"] or not don["safety_eligible"] or don["safety_status"] != "eligible":
                    raise ServiceError(409, f"Commit aborted: food batch '{don['food_name']}' is recalled or safety-ineligible.")
                if _parse_iso(don["expires_at"]) <= now_dt:
                    raise ServiceError(409, f"Commit aborted: food batch '{don['food_name']}' has expired.")
                if float(it["road_distance_km"]) > MAX_ROAD_DISTANCE_KM:
                    raise ServiceError(409, f"Commit aborted: road distance exceeds {MAX_ROAD_DISTANCE_KM} km hard limit.")
                if float(it["allocated_quantity"]) > float(don["available_quantity"]) + 1e-6:
                    raise ServiceError(409, f"Commit aborted: insufficient inventory for '{don['food_name']}'.")
                rem_need = float(req["required_quantity"]) - float(req["fulfilled_quantity"])
                if float(it["allocated_quantity"]) > rem_need + 1e-6:
                    raise ServiceError(409, f"Commit aborted: exceeds remaining request need for '{req['food_name']}'.")

            # Count existing transactions for sequential human-readable transaction codes
            tx_seq = conn.execute("SELECT COUNT(*) AS c FROM transactions").fetchone()["c"]
            created_txs: List[Dict[str, Any]] = []

            for it in items:
                don = conn.execute(
                    "SELECT d.*, fc.name AS category_name, fi.id AS inv_id, fi.available_quantity FROM donations d JOIN food_categories fc ON fc.id = d.category_id JOIN food_inventory fi ON fi.donation_id = d.id WHERE d.id = ?",
                    (it["donation_id"],),
                ).fetchone()
                req = conn.execute("SELECT * FROM food_requests WHERE id = ?", (it["request_id"],)).fetchone()
                qty = float(it["allocated_quantity"])

                # 1. Deduct inventory & record adjustment
                new_avail = round(max(0.0, float(don["available_quantity"]) - qty), 2)
                conn.execute(
                    "UPDATE food_inventory SET available_quantity = ?, allocated_quantity = allocated_quantity + ?, updated_at = ? WHERE id = ?",
                    (new_avail, qty, now, don["inv_id"]),
                )
                conn.execute(
                    "INSERT INTO inventory_adjustments (id, inventory_id, actor_id, delta_available, delta_allocated, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (new_uuid(), don["inv_id"], user["id"], -qty, qty, f"Committed allocation run {run_id[:8]}", now),
                )
                new_don_status = "allocated" if new_avail <= 1e-6 else "partially_allocated"
                conn.execute(
                    "UPDATE donations SET remaining_quantity = ?, status = ?, updated_at = ? WHERE id = ?",
                    (new_avail, new_don_status, now, don["id"]),
                )

                # 2. Update request fulfillment
                new_fulfilled = round(float(req["fulfilled_quantity"]) + qty, 2)
                new_req_status = "allocated" if new_fulfilled >= float(req["required_quantity"]) - 1e-6 else "partially_allocated"
                conn.execute(
                    "UPDATE food_requests SET fulfilled_quantity = ?, status = ?, updated_at = ? WHERE id = ?",
                    (new_fulfilled, new_req_status, now, req["id"]),
                )

                # 3. Create unique Transaction record
                tx_seq += 1
                tx_id = new_uuid()
                tx_code = f"FRQ-{year}-{tx_seq:05d}"
                conn.execute(
                    """
                    INSERT INTO transactions
                    (id, transaction_code, allocation_run_id, allocation_item_id, donation_id, request_id,
                     donor_id, recipient_id, food_name, category_name, allocated_quantity, unit,
                     allocation_method, road_distance_km, eta_minutes, optimization_summary_json,
                     status, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Verification Pending', ?, ?)
                    """,
                    (tx_id, tx_code, run_id, it["id"], don["id"], req["id"], it["donor_id"], it["recipient_id"],
                     don["food_name"], don["category_name"], qty, it["unit"], run["method_selected"],
                     it["road_distance_km"], it["eta_minutes"], it["explanation_json"], now, now),
                )
                conn.execute("UPDATE allocation_items SET committed = 1 WHERE id = ?", (it["id"],))
                conn.execute(
                    "INSERT INTO transaction_status_history (id, transaction_id, previous_status, new_status, changed_by, notes, created_at) VALUES (?, ?, 'Allocated', 'Verification Pending', ?, ?, ?)",
                    (new_uuid(), tx_id, user["id"], f"Committed via {run['method_selected']} ({run['execution_mode']})", now),
                )
                conn.execute(
                    """
                    INSERT INTO delivery_routes
                    (id, transaction_id, origin_lat, origin_lng, dest_lat, dest_lng, road_distance_km, eta_minutes, routing_provider, geometry_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'road_routing_engine', ?, ?)
                    """,
                    (new_uuid(), tx_id, don["latitude"], don["longitude"], req["latitude"], req["longitude"],
                     it["road_distance_km"], it["eta_minutes"], it["route_geometry_json"] or "[]", now),
                )
                conn.execute(
                    "INSERT INTO delivery_records (id, transaction_id, tracking_mode, live_tracking_active, gps_consent_granted, delivery_status, updated_at) VALUES (?, ?, 'static_route', 0, 0, 'pending', ?)",
                    (new_uuid(), tx_id, now),
                )

                # 4. Trigger Secure Four-Digit Verification Service ONLY AFTER allocation commit
                self._generate_unique_verification_record(conn, tx_id)

                # 5. Notify Donor & Recipient WITHOUT exposing the verification code
                self.db.create_notification(
                    conn, it["donor_id"], "allocation", f"Allocation Committed: {tx_code}",
                    f"{qty} {it['unit']} of {don['food_name']} allocated (road distance {it['road_distance_km']} km). Ask the Recipient for their 4-digit handover code at pickup/delivery.",
                    tx_id,
                )
                self.db.create_notification(
                    conn, it["recipient_id"], "verification", f"Food Allocated & Verification Ready: {tx_code}",
                    f"{qty} {it['unit']} of {don['food_name']} has been allocated to you. Open your Recipient Transactions panel to view your private 4-digit handover code.",
                    tx_id,
                )
                created_txs.append(row_to_dict(conn.execute("SELECT * FROM transactions WHERE id = ?", (tx_id,)).fetchone()))

            conn.execute("UPDATE allocation_runs SET status = 'committed', committed_at = ? WHERE id = ?", (now, run_id))
            self.db.log_audit(conn, user["id"], user["role"], "allocation_committed", "allocation_runs", run_id, {"transactions_created": len(created_txs)})
            return {"run_id": run_id, "status": "committed", "transactions": created_txs}

    # -----------------------------------------------------------------------
    # Transactions, Four-Digit Verification, Rollbacks, Disputes, Pickup & GPS
    # -----------------------------------------------------------------------

    def list_transactions(self, user: Dict[str, Any]) -> List[Dict[str, Any]]:
        self._require_role(user, ("admin", "manager", "donor", "recipient"))
        with self.db.read() as conn:
            sql = """
                SELECT t.*,
                       dp.donor_name, dp.organization_name AS donor_org, dp.location AS donor_location,
                       rp.recipient_name, rp.organization_name AS recipient_org, rp.location AS recipient_location,
                       tv.status AS verification_status, tv.attempts AS verification_attempts,
                       tv.max_attempts AS verification_max_attempts, tv.expires_at AS verification_expires_at,
                       tv.verified_at,
                       ps.scheduled_time AS pickup_scheduled_time, ps.pickup_window_end, ps.status AS pickup_status,
                       ps.driver_name AS pickup_driver, ps.vehicle_info,
                       dr.delivery_status, dr.tracking_mode, dr.live_tracking_active, dr.driver_name AS delivery_driver,
                       dr.failure_reason,
                       rt.origin_lat, rt.origin_lng, rt.dest_lat, rt.dest_lng, rt.geometry_json AS route_geometry_json
                FROM transactions t
                LEFT JOIN donor_profiles dp ON dp.user_id = t.donor_id
                LEFT JOIN recipient_profiles rp ON rp.user_id = t.recipient_id
                LEFT JOIN transaction_verifications tv ON tv.transaction_id = t.id
                LEFT JOIN pickup_schedules ps ON ps.transaction_id = t.id
                LEFT JOIN delivery_records dr ON dr.transaction_id = t.id
                LEFT JOIN delivery_routes rt ON rt.transaction_id = t.id
                WHERE 1=1
            """
            params: List[Any] = []
            if user["role"] == "donor":
                sql += " AND t.donor_id = ?"
                params.append(user["id"])
            elif user["role"] == "recipient":
                sql += " AND t.recipient_id = ?"
                params.append(user["id"])
            sql += " ORDER BY t.created_at DESC"
            txs = rows_to_list(conn.execute(sql, params).fetchall())
            for tx in txs:
                # Security invariant: NEVER include code_hash, code_salt, or recipient_ciphertext in listings!
                tx["optimization_summary"] = json.loads(tx.pop("optimization_summary_json") or "{}")
                tx["route_geometry"] = json.loads(tx.pop("route_geometry_json") or "[]")
                tx["status_history"] = rows_to_list(conn.execute(
                    "SELECT previous_status, new_status, notes, created_at FROM transaction_status_history WHERE transaction_id = ? ORDER BY created_at ASC",
                    (tx["id"],),
                ).fetchall())
                latest_gps = conn.execute(
                    "SELECT latitude, longitude, accuracy_meters, speed_kmh, recorded_at FROM delivery_locations WHERE transaction_id = ? ORDER BY recorded_at DESC LIMIT 1",
                    (tx["id"],),
                ).fetchone()
                tx["latest_gps"] = dict(latest_gps) if latest_gps else None
            return txs

    def get_recipient_verification_code(self, user: Dict[str, Any], transaction_id: str) -> Dict[str, Any]:
        """
        STRICT SECURITY BOUNDARY:
        ONLY the assigned Recipient of a committed transaction may retrieve the 4-digit code.
        Donors, Managers, Admins, and other Recipients are strictly rejected with 403 Forbidden.
        """
        if user["role"] != "recipient":
            raise ServiceError(403, "Only the assigned Recipient may view the 4-digit handover verification code.", "recipient_only_code")

        with self.db.read() as conn:
            tx = conn.execute("SELECT id, transaction_code, recipient_id, status FROM transactions WHERE id = ?", (transaction_id,)).fetchone()
            if not tx:
                raise ServiceError(404, "Transaction not found.")
            if tx["recipient_id"] != user["id"]:
                raise ServiceError(403, "You are not the assigned Recipient for this transaction.", "forbidden")
            if tx["status"] in ("Cancelled", "Rejected", "Expired"):
                raise ServiceError(400, f"No active verification code for {tx['status']} transaction.")

            tv = conn.execute("SELECT * FROM transaction_verifications WHERE transaction_id = ?", (transaction_id,)).fetchone()
            if not tv:
                raise ServiceError(404, "Verification code has not been generated for this transaction.")
            if tv["status"] != "active":
                return {
                    "transaction_id": transaction_id,
                    "transaction_code": tx["transaction_code"],
                    "status": tv["status"],
                    "code": None,
                    "expires_at": tv["expires_at"],
                    "message": f"Verification code is no longer active (status: {tv['status']}).",
                }
            if _parse_iso(tv["expires_at"]) <= datetime.now(timezone.utc):
                return {
                    "transaction_id": transaction_id,
                    "transaction_code": tx["transaction_code"],
                    "status": "expired",
                    "code": None,
                    "expires_at": tv["expires_at"],
                    "message": "Verification code has expired.",
                }

            code = decrypt_recipient_otp(tv["recipient_ciphertext"], transaction_id)
            if not code:
                raise ServiceError(500, "Unable to decrypt active verification code.")
            return {
                "transaction_id": transaction_id,
                "transaction_code": tx["transaction_code"],
                "status": "active",
                "code": code,
                "expires_at": tv["expires_at"],
                "notice": "Share this 4-digit code verbally with the Donor only at physical food handover.",
            }

    def verify_handover_code(self, user: Dict[str, Any], transaction_id: str, submitted_code: str, ip: str = "") -> Dict[str, Any]:
        """
        Donor submits the 4-digit code provided by the Recipient at handover.
        Enforces: rate limiting, attempt limit, expiry check, single-use replay rejection,
        transaction binding, constant-time hash check, zero plaintext code logging.
        """
        if user["role"] != "donor":
            raise ServiceError(403, "Only the assigned Donor may submit the handover verification code.", "donor_only_verify")

        ok_rate, retry = rate_limiter.check_and_record(f"otp_verify:{user['id']}:{transaction_id}", 8, 300)
        if not ok_rate:
            raise ServiceError(429, f"Too many verification attempts. Retry in {retry}s.", "rate_limited")

        cleaned_code = sanitize_text(submitted_code, 10)
        if not re.fullmatch(r"\d{4}", cleaned_code):
            raise ServiceError(400, "Verification code must be exactly four numeric digits.")

        now = utc_now_iso()
        with self.db.transaction() as conn:
            tx = conn.execute("SELECT * FROM transactions WHERE id = ?", (transaction_id,)).fetchone()
            if not tx:
                raise ServiceError(404, "Transaction not found.")
            if tx["donor_id"] != user["id"]:
                raise ServiceError(403, "You are not the assigned Donor for this transaction.")
            if tx["status"] in ("Cancelled", "Rejected", "Expired", "Completed"):
                raise ServiceError(400, f"Cannot verify transaction in status '{tx['status']}'.")

            tv = conn.execute("SELECT * FROM transaction_verifications WHERE transaction_id = ?", (transaction_id,)).fetchone()
            if not tv:
                raise ServiceError(400, "No verification record exists for this transaction.")
            if tv["status"] == "verified":
                self.db.log_audit(conn, user["id"], "donor", "otp_replay_rejected", "transactions", transaction_id, {}, ip)
                raise ServiceError(409, "Verification code has already been used (single-use enforced).", "otp_already_used")
            if tv["status"] == "locked" or int(tv["attempts"]) >= int(tv["max_attempts"]):
                raise ServiceError(423, "Verification locked due to too many failed attempts. Request controlled regeneration.", "otp_locked")
            if tv["status"] != "active" or _parse_iso(tv["expires_at"]) <= datetime.now(timezone.utc):
                conn.execute("UPDATE transaction_verifications SET status = 'expired', recipient_ciphertext = NULL WHERE id = ?", (tv["id"],))
                self.db.log_audit(conn, user["id"], "donor", "otp_expired_rejected", "transactions", transaction_id, {}, ip)
                raise ServiceError(400, "Verification code has expired.", "otp_expired")

            if not verify_otp_hash(cleaned_code, tv["code_salt"], transaction_id, tv["code_hash"]):
                new_attempts = int(tv["attempts"]) + 1
                new_status = "locked" if new_attempts >= int(tv["max_attempts"]) else "active"
                conn.execute(
                    "UPDATE transaction_verifications SET attempts = ?, status = ? WHERE id = ?",
                    (new_attempts, new_status, tv["id"]),
                )
                # NEVER log the submitted code
                self.db.log_audit(conn, user["id"], "donor", "otp_incorrect_attempt", "transactions", transaction_id, {"attempt": new_attempts, "locked": new_status == "locked"}, ip)
                remaining = max(0, int(tv["max_attempts"]) - new_attempts)
                raise ServiceError(400, f"Incorrect verification code. {remaining} attempt(s) remaining.", "otp_incorrect")

            # Valid code -> single-use consume, wipe reveal ciphertext, advance transaction to OTP Verified -> Completed
            conn.execute(
                """
                UPDATE transaction_verifications
                SET status = 'verified', verified_at = ?, verified_by = ?, recipient_ciphertext = NULL, active_code_fingerprint = ''
                WHERE id = ?
                """,
                (now, user["id"], tv["id"]),
            )
            prev_status = tx["status"]
            conn.execute("UPDATE transactions SET status = 'OTP Verified', updated_at = ? WHERE id = ?", (now, transaction_id))
            conn.execute(
                "INSERT INTO transaction_status_history (id, transaction_id, previous_status, new_status, changed_by, notes, created_at) VALUES (?, ?, ?, 'OTP Verified', ?, 'Four-digit handover code verified by backend', ?)",
                (new_uuid(), transaction_id, prev_status, user["id"], now),
            )
            conn.execute("UPDATE transactions SET status = 'Completed', updated_at = ? WHERE id = ?", (now, transaction_id))
            conn.execute(
                "INSERT INTO transaction_status_history (id, transaction_id, previous_status, new_status, changed_by, notes, created_at) VALUES (?, ?, 'OTP Verified', 'Completed', ?, 'Handover verified and transaction completed; live GPS tracking stopped', ?)",
                (new_uuid(), transaction_id, user["id"], now),
            )
            # Stop live GPS tracking automatically upon completion
            conn.execute(
                "UPDATE delivery_records SET delivery_status = 'delivered', live_tracking_active = 0, delivered_at = ?, updated_at = ? WHERE transaction_id = ?",
                (now, now, transaction_id),
            )
            # Check if parent donation/request are fully completed
            don_rem = conn.execute("SELECT remaining_quantity FROM donations WHERE id = ?", (tx["donation_id"],)).fetchone()
            if don_rem and float(don_rem["remaining_quantity"]) <= 1e-6:
                conn.execute("UPDATE donations SET status = 'completed', updated_at = ? WHERE id = ?", (now, tx["donation_id"]))
            req_row = conn.execute("SELECT required_quantity, fulfilled_quantity FROM food_requests WHERE id = ?", (tx["request_id"],)).fetchone()
            if req_row and float(req_row["fulfilled_quantity"]) >= float(req_row["required_quantity"]) - 1e-6:
                conn.execute("UPDATE food_requests SET status = 'completed', updated_at = ? WHERE id = ?", (now, tx["request_id"]))

            self.db.create_notification(
                conn, tx["recipient_id"], "completion", f"Transaction Completed: {tx['transaction_code']}",
                f"Handover for {tx['allocated_quantity']} {tx['unit']} of {tx['food_name']} has been verified and completed.",
                transaction_id,
            )
            self.db.create_notification(
                conn, tx["donor_id"], "completion", f"Transaction Completed: {tx['transaction_code']}",
                f"Handover verification succeeded for {tx['transaction_code']}. Thank you for preventing food waste.",
                transaction_id,
            )
            self.db.log_audit(conn, user["id"], "donor", "otp_verified_completed", "transactions", transaction_id, {}, ip)
            return {"ok": True, "transaction_id": transaction_id, "transaction_code": tx["transaction_code"], "status": "Completed"}

    def regenerate_verification_code(self, user: Dict[str, Any], transaction_id: str) -> Dict[str, Any]:
        """Controlled regeneration by Admin/Manager/Recipient when code expired or locked (never returns code to non-Recipient)."""
        self._require_role(user, ("admin", "manager", "recipient"))
        with self.db.transaction() as conn:
            tx = conn.execute("SELECT * FROM transactions WHERE id = ?", (transaction_id,)).fetchone()
            if not tx:
                raise ServiceError(404, "Transaction not found.")
            if user["role"] == "recipient" and tx["recipient_id"] != user["id"]:
                raise ServiceError(403, "Not authorized.")
            if tx["status"] in ("Completed", "Cancelled", "Rejected", "Expired"):
                raise ServiceError(400, f"Cannot regenerate code for {tx['status']} transaction.")
            conn.execute("UPDATE transaction_verifications SET status = 'revoked', recipient_ciphertext = NULL, active_code_fingerprint = '' WHERE transaction_id = ?", (transaction_id,))
            rec = self._generate_unique_verification_record(conn, transaction_id)
            self.db.create_notification(
                conn, tx["recipient_id"], "verification", f"New Verification Code Ready: {tx['transaction_code']}",
                "A new 4-digit handover code is available in your Recipient Transactions panel.",
                transaction_id,
            )
            self.db.log_audit(conn, user["id"], user["role"], "otp_regenerated", "transactions", transaction_id, {})
            return {"ok": True, "transaction_id": transaction_id, "expires_at": rec["expires_at"]}

    def transition_transaction_status(self, user: Dict[str, Any], transaction_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
        """Handles controlled status transitions, cancellation with smart inventory rollback, missed pickup, and delivery failure."""
        self._require_role(user, ("admin", "manager", "donor", "recipient"))
        new_status = sanitize_text(body.get("status"), 40)
        notes = sanitize_text(body.get("notes") or "", 300)
        valid_statuses = {
            "Accepted", "Pickup Scheduled", "Picked Up", "In Transit",
            "Delivered", "Cancelled", "Delivery Failed", "Disputed",
        }
        if new_status not in valid_statuses:
            raise ServiceError(400, f"Unsupported status transition target: {new_status}")

        now = utc_now_iso()
        now_dt = datetime.now(timezone.utc)

        with self.db.transaction() as conn:
            tx = conn.execute("SELECT * FROM transactions WHERE id = ?", (transaction_id,)).fetchone()
            if not tx:
                raise ServiceError(404, "Transaction not found.")
            if user["role"] == "donor" and tx["donor_id"] != user["id"]:
                raise ServiceError(403, "Forbidden.")
            if user["role"] == "recipient" and tx["recipient_id"] != user["id"]:
                raise ServiceError(403, "Forbidden.")
            if tx["status"] in ("Completed", "Cancelled"):
                raise ServiceError(409, f"Transaction is already finalized ({tx['status']}). Duplicate transition blocked.")

            prev = tx["status"]
            inventory_restored = False

            if new_status == "Cancelled":
                # Smart rollback: DO NOT blindly restore inventory if already picked up, delivered, expired, or recalled!
                don = conn.execute(
                    "SELECT d.expires_at, d.safety_status, fi.id AS inv_id, fi.is_recalled, fi.safety_eligible FROM donations d JOIN food_inventory fi ON fi.donation_id = d.id WHERE d.id = ?",
                    (tx["donation_id"],),
                ).fetchone()
                qty = float(tx["allocated_quantity"])
                can_restore = (
                    prev not in ("Picked Up", "In Transit", "Delivered", "OTP Verified", "Completed")
                    and don is not None
                    and not don["is_recalled"]
                    and bool(don["safety_eligible"])
                    and don["safety_status"] == "eligible"
                    and _parse_iso(don["expires_at"]) > now_dt
                )
                if can_restore:
                    conn.execute(
                        "UPDATE food_inventory SET available_quantity = available_quantity + ?, allocated_quantity = MAX(0, allocated_quantity - ?), updated_at = ? WHERE id = ?",
                        (qty, qty, now, don["inv_id"]),
                    )
                    conn.execute(
                        "INSERT INTO inventory_adjustments (id, inventory_id, actor_id, delta_available, delta_allocated, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (new_uuid(), don["inv_id"], user["id"], qty, -qty, f"Rollback on cancelled transaction {tx['transaction_code']}", now),
                    )
                    conn.execute("UPDATE donations SET remaining_quantity = remaining_quantity + ?, status = 'approved', updated_at = ? WHERE id = ?", (qty, now, tx["donation_id"]))
                    inventory_restored = True
                # Reconcile request unmet demand
                conn.execute("UPDATE food_requests SET fulfilled_quantity = MAX(0, fulfilled_quantity - ?), status = 'approved', updated_at = ? WHERE id = ?", (qty, now, tx["request_id"]))
                # Revoke active OTP & stop live GPS tracking
                conn.execute("UPDATE transaction_verifications SET status = 'revoked', recipient_ciphertext = NULL, active_code_fingerprint = '' WHERE transaction_id = ?", (transaction_id,))
                conn.execute("UPDATE delivery_records SET delivery_status = 'cancelled', live_tracking_active = 0, updated_at = ? WHERE transaction_id = ?", (now, transaction_id))
            elif new_status == "Picked Up":
                conn.execute("UPDATE delivery_records SET delivery_status = 'picked_up', picked_up_at = ?, updated_at = ? WHERE transaction_id = ?", (now, now, transaction_id))
                conn.execute("UPDATE pickup_schedules SET status = 'picked_up', updated_at = ? WHERE transaction_id = ?", (now, transaction_id))
            elif new_status == "In Transit":
                conn.execute("UPDATE delivery_records SET delivery_status = 'in_transit', updated_at = ? WHERE transaction_id = ?", (now, transaction_id))
            elif new_status == "Delivered":
                conn.execute("UPDATE delivery_records SET delivery_status = 'delivered', delivered_at = ?, updated_at = ? WHERE transaction_id = ?", (now, now, transaction_id))
            elif new_status == "Delivery Failed":
                conn.execute("UPDATE delivery_records SET delivery_status = 'failed', live_tracking_active = 0, failure_reason = ?, updated_at = ? WHERE transaction_id = ?", (notes or "Delivery failed", now, transaction_id))

            conn.execute("UPDATE transactions SET status = ?, updated_at = ? WHERE id = ?", (new_status, now, transaction_id))
            conn.execute(
                "INSERT INTO transaction_status_history (id, transaction_id, previous_status, new_status, changed_by, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (new_uuid(), transaction_id, prev, new_status, user["id"], notes or f"Transitioned to {new_status}", now),
            )
            for target_uid in (tx["donor_id"], tx["recipient_id"]):
                self.db.create_notification(
                    conn, target_uid, "delivery", f"Transaction {tx['transaction_code']}: {new_status}",
                    f"Status updated from {prev} to {new_status}." + (f" Note: {notes}" if notes else ""),
                    transaction_id,
                )
            self.db.log_audit(conn, user["id"], user["role"], "transaction_status_changed", "transactions", transaction_id, {"from": prev, "to": new_status, "inventory_restored": inventory_restored})
            return {"ok": True, "transaction_id": transaction_id, "previous_status": prev, "status": new_status, "inventory_restored": inventory_restored}

    def schedule_pickup(self, user: Dict[str, Any], transaction_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
        self._require_role(user, ("admin", "manager", "donor"))
        if user["role"] == "manager":
            self._require_manager_permission(user, "schedule_pickup")
        sched_time = sanitize_text(body.get("scheduled_time") or _future_iso(hours=1), 40)
        window_end = sanitize_text(body.get("pickup_window_end") or _future_iso(hours=2), 40)
        driver_name = sanitize_text(body.get("driver_name") or "", 120)
        vehicle_info = sanitize_text(body.get("vehicle_info") or "", 120)
        missed = bool(body.get("mark_missed_pickup", False))
        notes = sanitize_text(body.get("notes") or "", 300)
        now = utc_now_iso()

        with self.db.transaction() as conn:
            tx = conn.execute("SELECT * FROM transactions WHERE id = ?", (transaction_id,)).fetchone()
            if not tx:
                raise ServiceError(404, "Transaction not found.")
            if user["role"] == "donor" and tx["donor_id"] != user["id"]:
                raise ServiceError(403, "Forbidden.")

            st = "missed_pickup" if missed else "scheduled"
            existing = conn.execute("SELECT id FROM pickup_schedules WHERE transaction_id = ?", (transaction_id,)).fetchone()
            if existing:
                conn.execute(
                    "UPDATE pickup_schedules SET scheduled_time = ?, pickup_window_end = ?, driver_name = ?, vehicle_info = ?, status = ?, notes = ?, updated_at = ? WHERE transaction_id = ?",
                    (sched_time, window_end, driver_name, vehicle_info, st, notes, now, transaction_id),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO pickup_schedules (id, transaction_id, scheduled_by, scheduled_time, pickup_window_end, driver_name, vehicle_info, status, notes, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (new_uuid(), transaction_id, user["id"], sched_time, window_end, driver_name, vehicle_info, st, notes, now, now),
                )

            if missed:
                conn.execute("UPDATE delivery_records SET delivery_status = 'missed_pickup', failure_reason = ?, updated_at = ? WHERE transaction_id = ?", (notes or "Missed pickup window", now, transaction_id))
                conn.execute("INSERT INTO transaction_status_history (id, transaction_id, previous_status, new_status, changed_by, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                             (new_uuid(), transaction_id, tx["status"], tx["status"], user["id"], f"Missed pickup recorded: {notes}", now))
            else:
                conn.execute("UPDATE delivery_records SET driver_name = ?, delivery_status = 'scheduled', updated_at = ? WHERE transaction_id = ?", (driver_name, now, transaction_id))
                if tx["status"] in ("Allocated", "Verification Pending", "Accepted"):
                    conn.execute("UPDATE transactions SET status = 'Pickup Scheduled', updated_at = ? WHERE id = ?", (now, transaction_id))
                    conn.execute("INSERT INTO transaction_status_history (id, transaction_id, previous_status, new_status, changed_by, notes, created_at) VALUES (?, ?, ?, 'Pickup Scheduled', ?, ?, ?)",
                                 (new_uuid(), transaction_id, tx["status"], user["id"], f"Pickup scheduled for {sched_time}", now))

            for uid in (tx["donor_id"], tx["recipient_id"]):
                self.db.create_notification(
                    conn, uid, "pickup",
                    f"Pickup {'Missed' if missed else 'Scheduled'}: {tx['transaction_code']}",
                    f"{'Missed pickup logged.' if missed else f'Pickup scheduled for {sched_time}'} Driver: {driver_name or 'TBD'}.",
                    transaction_id,
                )
            self.db.log_audit(conn, user["id"], user["role"], "pickup_updated", "pickup_schedules", transaction_id, {"status": st})
            return row_to_dict(conn.execute("SELECT * FROM pickup_schedules WHERE transaction_id = ?", (transaction_id,)).fetchone())

    def record_live_gps_update(self, user: Dict[str, Any], transaction_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
        """
        Records actual authorized GPS coordinates from a tracking-enabled device.
        Requires explicit GPS consent, rejects updates once transaction is Completed/Cancelled,
        and marks tracking_mode='live_gps' distinctly from 'static_route'.
        """
        self._require_role(user, ("admin", "manager", "donor"))
        if not body.get("gps_consent_granted"):
            raise ServiceError(400, "Explicit location permission and GPS consent are required before streaming live coordinates.", "gps_consent_required")
        try:
            lat = float(body["latitude"])
            lng = float(body["longitude"])
        except (KeyError, TypeError, ValueError):
            raise ServiceError(400, "Valid latitude and longitude coordinates are required.")
        if not (-90 <= lat <= 90 and -180 <= lng <= 180):
            raise ServiceError(400, "Coordinates out of geographic range.")

        acc = float(body.get("accuracy_meters") or 10.0)
        spd = float(body.get("speed_kmh") or 0.0)
        now = utc_now_iso()

        with self.db.transaction() as conn:
            tx = conn.execute("SELECT * FROM transactions WHERE id = ?", (transaction_id,)).fetchone()
            if not tx:
                raise ServiceError(404, "Transaction not found.")
            if user["role"] == "donor" and tx["donor_id"] != user["id"]:
                raise ServiceError(403, "Forbidden.")
            if tx["status"] in ("Completed", "Cancelled", "Delivery Failed", "Expired", "Rejected"):
                raise ServiceError(409, f"Live GPS tracking is stopped because transaction is '{tx['status']}'.", "tracking_stopped")

            conn.execute(
                """
                INSERT INTO delivery_locations (id, transaction_id, recorded_by, latitude, longitude, accuracy_meters, speed_kmh, recorded_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (new_uuid(), transaction_id, user["id"], lat, lng, acc, spd, now),
            )
            conn.execute(
                "UPDATE delivery_records SET tracking_mode = 'live_gps', live_tracking_active = 1, gps_consent_granted = 1, delivery_status = 'in_transit', updated_at = ? WHERE transaction_id = ?",
                (now, transaction_id),
            )
            if tx["status"] not in ("In Transit", "Delivered"):
                conn.execute("UPDATE transactions SET status = 'In Transit', updated_at = ? WHERE id = ?", (now, transaction_id))
                conn.execute(
                    "INSERT INTO transaction_status_history (id, transaction_id, previous_status, new_status, changed_by, notes, created_at) VALUES (?, ?, ?, 'In Transit', ?, 'Live GPS update received from authorized device', ?)",
                    (new_uuid(), transaction_id, tx["status"], user["id"], now),
                )
            # Record user GPS consent
            conn.execute(
                """
                INSERT INTO user_consents (id, user_id, consent_type, granted, updated_at)
                VALUES (?, ?, 'gps_tracking', 1, ?)
                ON CONFLICT(user_id, consent_type) DO UPDATE SET granted = 1, updated_at = excluded.updated_at
                """,
                (new_uuid(), user["id"], now),
            )
            return {
                "ok": True,
                "transaction_id": transaction_id,
                "tracking_mode": "live_gps",
                "latitude": lat,
                "longitude": lng,
                "accuracy_meters": acc,
                "recorded_at": now,
            }

    def get_delivery_tracking(self, user: Dict[str, Any], transaction_id: str) -> Dict[str, Any]:
        with self.db.read() as conn:
            tx = conn.execute("SELECT * FROM transactions WHERE id = ?", (transaction_id,)).fetchone()
            if not tx:
                raise ServiceError(404, "Transaction not found.")
            if user["role"] == "donor" and tx["donor_id"] != user["id"]:
                raise ServiceError(403, "Forbidden.")
            if user["role"] == "recipient" and tx["recipient_id"] != user["id"]:
                raise ServiceError(403, "Forbidden.")
            dr = row_to_dict(conn.execute("SELECT * FROM delivery_records WHERE transaction_id = ?", (transaction_id,)).fetchone())
            rt = row_to_dict(conn.execute("SELECT * FROM delivery_routes WHERE transaction_id = ?", (transaction_id,)).fetchone())
            if rt:
                rt["geometry"] = json.loads(rt.pop("geometry_json") or "[]")
            locs = rows_to_list(conn.execute(
                "SELECT latitude, longitude, accuracy_meters, speed_kmh, recorded_at FROM delivery_locations WHERE transaction_id = ? ORDER BY recorded_at ASC",
                (transaction_id,),
            ).fetchall())
            return {
                "transaction_code": tx["transaction_code"],
                "transaction_status": tx["status"],
                "delivery": dr,
                "route": rt,
                "gps_history": locs,
                "is_live_gps": bool(dr and dr["tracking_mode"] == "live_gps" and dr["live_tracking_active"]),
            }

    def create_dispute(self, user: Dict[str, Any], transaction_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
        self._require_role(user, ("donor", "recipient", "manager", "admin"))
        reason = sanitize_text(body.get("reason"), 160)
        details = sanitize_text(body.get("details") or "", 600)
        if not reason:
            raise ServiceError(400, "Dispute reason is required.")
        now = utc_now_iso()
        with self.db.transaction() as conn:
            tx = conn.execute("SELECT * FROM transactions WHERE id = ?", (transaction_id,)).fetchone()
            if not tx:
                raise ServiceError(404, "Transaction not found.")
            if user["role"] == "donor" and tx["donor_id"] != user["id"]:
                raise ServiceError(403, "Forbidden.")
            if user["role"] == "recipient" and tx["recipient_id"] != user["id"]:
                raise ServiceError(403, "Forbidden.")
            did = new_uuid()
            conn.execute(
                "INSERT INTO transaction_disputes (id, transaction_id, raised_by, reason, details, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)",
                (did, transaction_id, user["id"], reason, details, now),
            )
            conn.execute("UPDATE transactions SET status = 'Disputed', updated_at = ? WHERE id = ?", (now, transaction_id))
            conn.execute(
                "INSERT INTO transaction_status_history (id, transaction_id, previous_status, new_status, changed_by, notes, created_at) VALUES (?, ?, ?, 'Disputed', ?, ?, ?)",
                (new_uuid(), transaction_id, tx["status"], user["id"], f"Dispute raised: {reason}", now),
            )
            self.db.log_audit(conn, user["id"], user["role"], "dispute_raised", "transaction_disputes", did, {"transaction_id": transaction_id, "reason": reason})
            return row_to_dict(conn.execute("SELECT * FROM transaction_disputes WHERE id = ?", (did,)).fetchone())

    def resolve_dispute(self, user: Dict[str, Any], dispute_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
        self._require_manager_permission(user, "resolve_disputes")
        status = sanitize_text(body.get("status") or "resolved", 20)
        if status not in ("under_review", "resolved", "dismissed"):
            raise ServiceError(400, "Invalid dispute status.")
        notes = sanitize_text(body.get("resolution_notes") or "", 500)
        now = utc_now_iso()
        with self.db.transaction() as conn:
            d = conn.execute("SELECT * FROM transaction_disputes WHERE id = ?", (dispute_id,)).fetchone()
            if not d:
                raise ServiceError(404, "Dispute not found.")
            conn.execute(
                "UPDATE transaction_disputes SET status = ?, resolution_notes = ?, resolved_by = ?, resolved_at = ? WHERE id = ?",
                (status, notes, user["id"], now if status in ("resolved", "dismissed") else None, dispute_id),
            )
            self.db.log_audit(conn, user["id"], user["role"], "dispute_resolved", "transaction_disputes", dispute_id, {"status": status})
            return row_to_dict(conn.execute("SELECT * FROM transaction_disputes WHERE id = ?", (dispute_id,)).fetchone())

    def list_disputes(self, user: Dict[str, Any]) -> List[Dict[str, Any]]:
        with self.db.read() as conn:
            sql = """
                SELECT td.*, t.transaction_code, t.food_name, p.full_name AS raised_by_name
                FROM transaction_disputes td
                JOIN transactions t ON t.id = td.transaction_id
                LEFT JOIN profiles p ON p.id = td.raised_by
            """
            params: List[Any] = []
            if user["role"] == "donor":
                sql += " WHERE t.donor_id = ?"
                params.append(user["id"])
            elif user["role"] == "recipient":
                sql += " WHERE t.recipient_id = ?"
                params.append(user["id"])
            sql += " ORDER BY td.created_at DESC"
            return rows_to_list(conn.execute(sql, params).fetchall())

    # -----------------------------------------------------------------------
    # AI Assistant, Global Search, Feedback, Notifications, Reports, Audit
    # -----------------------------------------------------------------------

    def chat_with_assistant(self, user: Dict[str, Any], body: Dict[str, Any]) -> Dict[str, Any]:
        message = sanitize_text(body.get("message"), 1500)
        if not message:
            raise ServiceError(400, "Message cannot be empty.")
        lang = sanitize_text(body.get("language") or user.get("language") or "en", 10)
        conv_id = body.get("conversation_id")
        now = utc_now_iso()

        with self.db.transaction() as conn:
            if not conv_id:
                conv_id = new_uuid()
                conn.execute(
                    "INSERT INTO assistant_conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                    (conv_id, user["id"], message[:60], now, now),
                )
            else:
                conv = conn.execute("SELECT id FROM assistant_conversations WHERE id = ? AND user_id = ?", (conv_id, user["id"])).fetchone()
                if not conv:
                    raise ServiceError(403, "Conversation not found or unauthorized.")
            conn.execute(
                "INSERT INTO assistant_messages (id, conversation_id, role, content, provider_used, created_at) VALUES (?, ?, 'user', ?, 'user', ?)",
                (new_uuid(), conv_id, message, now),
            )
            reply, provider, tx_exp = answer_assistant_query(conn, user["id"], user["role"], message, lang)
            conn.execute(
                "INSERT INTO assistant_messages (id, conversation_id, role, content, provider_used, created_at) VALUES (?, ?, 'assistant', ?, ?, ?)",
                (new_uuid(), conv_id, reply, provider, utc_now_iso()),
            )
            conn.execute("UPDATE assistant_conversations SET updated_at = ? WHERE id = ?", (utc_now_iso(), conv_id))
            return {
                "conversation_id": conv_id,
                "reply": reply,
                "provider_used": provider,
                "transaction_explanation": tx_exp,
            }

    def global_search(
        self,
        user: Dict[str, Any],
        query: str,
        entity_type: Optional[str] = None,
        status_filter: Optional[str] = None,
        sort: str = "newest",
        page: int = 1,
        page_size: int = 20,
    ) -> Dict[str, Any]:
        """Backend-enforced role-scoped global search across Transactions, Donations, Requests, Donors, Recipients."""
        q = sanitize_text(query, 120).lower()
        like_q = f"%{q}%"
        results: List[Dict[str, Any]] = []
        role = user["role"]
        uid = user["id"]

        with self.db.read() as conn:
            # 1. Transactions (role-scoped)
            if entity_type in (None, "", "all", "transaction"):
                tx_sql = """
                    SELECT t.id, t.transaction_code, t.food_name, t.category_name, t.allocated_quantity, t.unit,
                           t.status, t.road_distance_km, t.created_at, dp.donor_name, rp.recipient_name
                    FROM transactions t
                    LEFT JOIN donor_profiles dp ON dp.user_id = t.donor_id
                    LEFT JOIN recipient_profiles rp ON rp.user_id = t.recipient_id
                    WHERE (LOWER(t.transaction_code) LIKE ? OR LOWER(t.food_name) LIKE ?
                           OR LOWER(t.category_name) LIKE ? OR LOWER(t.status) LIKE ?
                           OR LOWER(COALESCE(dp.donor_name,'')) LIKE ? OR LOWER(COALESCE(rp.recipient_name,'')) LIKE ?)
                """
                params: List[Any] = [like_q] * 6
                if role == "donor":
                    tx_sql += " AND t.donor_id = ?"
                    params.append(uid)
                elif role == "recipient":
                    tx_sql += " AND t.recipient_id = ?"
                    params.append(uid)
                if status_filter:
                    tx_sql += " AND LOWER(t.status) = LOWER(?)"
                    params.append(status_filter)
                for r in conn.execute(tx_sql, params).fetchall():
                    results.append({
                        "type": "transaction",
                        "id": r["id"],
                        "title": f"{r['transaction_code']} — {r['food_name']}",
                        "subtitle": f"{r['allocated_quantity']} {r['unit']} · {r['category_name']} · {r['road_distance_km']} km",
                        "status": r["status"],
                        "created_at": r["created_at"],
                    })

            # 2. Donations (Donor own; Admin/Manager all)
            if role in ("admin", "manager", "donor") and entity_type in (None, "", "all", "donation"):
                d_sql = """
                    SELECT d.id, d.food_name, fc.name AS category_name, d.quantity, d.remaining_quantity, d.unit, d.status, d.created_at, dp.donor_name
                    FROM donations d JOIN food_categories fc ON fc.id = d.category_id
                    LEFT JOIN donor_profiles dp ON dp.user_id = d.donor_id
                    WHERE d.deleted_at IS NULL AND (LOWER(d.food_name) LIKE ? OR LOWER(fc.name) LIKE ? OR LOWER(d.status) LIKE ? OR LOWER(COALESCE(dp.donor_name,'')) LIKE ?)
                """
                params = [like_q] * 4
                if role == "donor":
                    d_sql += " AND d.donor_id = ?"
                    params.append(uid)
                if status_filter:
                    d_sql += " AND LOWER(d.status) = LOWER(?)"
                    params.append(status_filter)
                for r in conn.execute(d_sql, params).fetchall():
                    results.append({
                        "type": "donation",
                        "id": r["id"],
                        "title": r["food_name"],
                        "subtitle": f"Donation · {r['remaining_quantity']}/{r['quantity']} {r['unit']} · {r['category_name']}",
                        "status": r["status"],
                        "created_at": r["created_at"],
                    })

            # 3. Requests (Recipient own; Admin/Manager all)
            if role in ("admin", "manager", "recipient") and entity_type in (None, "", "all", "request"):
                r_sql = """
                    SELECT r.id, r.food_name, fc.name AS category_name, r.required_quantity, r.unit, r.status, r.urgency, r.created_at, rp.recipient_name
                    FROM food_requests r JOIN food_categories fc ON fc.id = r.category_id
                    LEFT JOIN recipient_profiles rp ON rp.user_id = r.recipient_id
                    WHERE r.deleted_at IS NULL AND (LOWER(r.food_name) LIKE ? OR LOWER(fc.name) LIKE ? OR LOWER(r.status) LIKE ? OR LOWER(COALESCE(rp.recipient_name,'')) LIKE ?)
                """
                params = [like_q] * 4
                if role == "recipient":
                    r_sql += " AND r.recipient_id = ?"
                    params.append(uid)
                if status_filter:
                    r_sql += " AND LOWER(r.status) = LOWER(?)"
                    params.append(status_filter)
                for r in conn.execute(r_sql, params).fetchall():
                    results.append({
                        "type": "request",
                        "id": r["id"],
                        "title": r["food_name"],
                        "subtitle": f"Request · {r['required_quantity']} {r['unit']} · {r['urgency']} urgency",
                        "status": r["status"],
                        "created_at": r["created_at"],
                    })

            # 4. Users directory (Admin/Manager only)
            if role in ("admin", "manager") and entity_type in (None, "", "all", "user"):
                u_sql = """
                    SELECT p.id, p.full_name, p.location_name, p.account_status, p.created_at, ur.role
                    FROM profiles p JOIN user_roles ur ON ur.user_id = p.id
                    WHERE p.deleted_at IS NULL AND (LOWER(p.full_name) LIKE ? OR LOWER(p.location_name) LIKE ? OR LOWER(ur.role) LIKE ?)
                """
                params = [like_q] * 3
                if role == "manager":
                    u_sql += " AND ur.role IN ('donor', 'recipient')"
                for r in conn.execute(u_sql, params).fetchall():
                    results.append({
                        "type": "user",
                        "id": r["id"],
                        "title": r["full_name"],
                        "subtitle": f"{r['role'].title()} · {r['location_name']}",
                        "status": r["account_status"],
                        "created_at": r["created_at"],
                    })

        reverse = sort != "oldest"
        results.sort(key=lambda item: item["created_at"], reverse=reverse)
        total = len(results)
        page = max(1, page)
        page_size = max(1, min(50, page_size))
        start = (page - 1) * page_size
        return {
            "query": query,
            "scope": role,
            "total": total,
            "page": page,
            "page_size": page_size,
            "results": results[start : start + page_size],
        }

    def submit_feedback(self, user: Dict[str, Any], body: Dict[str, Any]) -> Dict[str, Any]:
        self._require_role(user, ("donor", "recipient"))
        tx_id = sanitize_text(body.get("transaction_id") or "", 80) or None
        try:
            rating = int(body.get("rating"))
        except (TypeError, ValueError):
            raise ServiceError(400, "Rating must be an integer between 1 and 5.")
        if rating < 1 or rating > 5:
            raise ServiceError(400, "Rating must be between 1 and 5 stars.")
        category = sanitize_text(body.get("category") or "overall", 50)
        comment = sanitize_text(body.get("comment") or "", 600)
        if not comment:
            raise ServiceError(400, "Please type your feedback message before submitting.")
        now = utc_now_iso()

        with self.db.transaction() as conn:
            if tx_id:
                tx = conn.execute("SELECT * FROM transactions WHERE id = ?", (tx_id,)).fetchone()
                if not tx:
                    raise ServiceError(404, "Transaction not found.")
                if user["role"] == "donor" and tx["donor_id"] != user["id"]:
                    raise ServiceError(403, "Forbidden.")
                if user["role"] == "recipient" and tx["recipient_id"] != user["id"]:
                    raise ServiceError(403, "Forbidden.")
            fid = new_uuid()
            try:
                conn.execute(
                    """
                    INSERT INTO feedback (id, transaction_id, user_id, user_role, rating, category, comment, moderation_status, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 'published', ?)
                    """,
                    (fid, tx_id, user["id"], user["role"], rating, category, comment, now),
                )
            except sqlite3.IntegrityError:
                raise ServiceError(409, "Feedback has already been submitted for this transaction under your role.", "duplicate_feedback")
            self.db.log_audit(conn, user["id"], user["role"], "feedback_submitted", "feedback", fid, {"rating": rating})
            return row_to_dict(conn.execute("SELECT * FROM feedback WHERE id = ?", (fid,)).fetchone())

    def list_feedback(self, user: Dict[str, Any]) -> Dict[str, Any]:
        with self.db.read() as conn:
            sql = """
                SELECT f.*, COALESCE(t.transaction_code, 'GENERAL') AS transaction_code,
                       COALESCE(t.food_name, 'General Platform Feedback') AS food_name,
                       p.full_name AS user_name
                FROM feedback f
                LEFT JOIN transactions t ON t.id = f.transaction_id
                LEFT JOIN profiles p ON p.id = f.user_id
            """
            params: List[Any] = []
            if user["role"] in ("donor", "recipient"):
                sql += " WHERE f.user_id = ?"
                params.append(user["id"])
            sql += " ORDER BY f.created_at DESC"
            items = rows_to_list(conn.execute(sql, params).fetchall())
            dist = {str(i): 0 for i in range(1, 6)}
            for it in items:
                dist[str(it["rating"])] += 1
            avg = round(sum(it["rating"] for it in items) / len(items), 2) if items else 0.0
            return {"items": items, "average_rating": avg, "total_count": len(items), "distribution": dist}

    def moderate_feedback(self, user: Dict[str, Any], feedback_id: str, status: str) -> Dict[str, Any]:
        self._require_manager_permission(user, "moderate_feedback")
        if status not in ("published", "flagged", "hidden", "reviewed"):
            raise ServiceError(400, "Invalid moderation status.")
        with self.db.transaction() as conn:
            conn.execute("UPDATE feedback SET moderation_status = ?, moderated_by = ? WHERE id = ?", (status, user["id"], feedback_id))
            self.db.log_audit(conn, user["id"], user["role"], "feedback_moderated", "feedback", feedback_id, {"status": status})
            return row_to_dict(conn.execute("SELECT * FROM feedback WHERE id = ?", (feedback_id,)).fetchone())

    def list_notifications(self, user: Dict[str, Any]) -> List[Dict[str, Any]]:
        with self.db.read() as conn:
            return rows_to_list(conn.execute(
                "SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50",
                (user["id"],),
            ).fetchall())

    def mark_notifications_read(self, user: Dict[str, Any], notif_id: Optional[str] = None) -> Dict[str, Any]:
        with self.db.transaction() as conn:
            if notif_id:
                conn.execute("UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?", (notif_id, user["id"]))
            else:
                conn.execute("UPDATE notifications SET is_read = 1 WHERE user_id = ?", (user["id"],))
        return {"ok": True}

    # -----------------------------------------------------------------------
    # Analytics, Reports & CSV Exports (Strictly from Real Database Records)
    # -----------------------------------------------------------------------

    def get_dashboard_overview(self, user: Dict[str, Any]) -> Dict[str, Any]:
        role = user["role"]
        with self.db.read() as conn:
            if role in ("admin", "manager"):
                if role == "manager" and user["account_status"] != "active":
                    return {"pending_approval": True, "account_status": user["account_status"]}
                role_counts = {
                    r["role"]: r["c"]
                    for r in conn.execute("SELECT ur.role, COUNT(*) AS c FROM user_roles ur JOIN profiles p ON p.id = ur.user_id WHERE p.deleted_at IS NULL GROUP BY ur.role").fetchall()
                }
                tx_counts = {
                    r["status"]: r["c"]
                    for r in conn.execute("SELECT status, COUNT(*) AS c FROM transactions GROUP BY status").fetchall()
                }
                total_donations = conn.execute("SELECT COUNT(*) AS c, COALESCE(SUM(quantity), 0) AS qty FROM donations WHERE deleted_at IS NULL").fetchone()
                total_requests = conn.execute("SELECT COUNT(*) AS c, COALESCE(SUM(required_quantity), 0) AS qty FROM food_requests WHERE deleted_at IS NULL").fetchone()
                total_alloc = conn.execute("SELECT COALESCE(SUM(allocated_quantity), 0) AS qty FROM transactions WHERE status NOT IN ('Cancelled', 'Rejected')").fetchone()
                pending_mgrs = conn.execute("SELECT COUNT(*) AS c FROM profiles p JOIN user_roles ur ON ur.user_id = p.id WHERE ur.role = 'manager' AND p.account_status = 'pending_approval'").fetchone()["c"]
                completed = tx_counts.get("Completed", 0)
                pending = sum(v for k, v in tx_counts.items() if k in ("Pending", "Allocated", "Accepted", "Verification Pending", "Pickup Scheduled", "Picked Up", "In Transit", "Delivered", "OTP Verified"))
                cancelled = tx_counts.get("Cancelled", 0) + tx_counts.get("Rejected", 0)
                failed = tx_counts.get("Delivery Failed", 0) + tx_counts.get("Expired", 0) + tx_counts.get("Disputed", 0)
                return {
                    "role": role,
                    "users": {
                        "total": sum(role_counts.values()),
                        "admins": role_counts.get("admin", 0),
                        "managers": role_counts.get("manager", 0),
                        "donors": role_counts.get("donor", 0),
                        "recipients": role_counts.get("recipient", 0),
                        "pending_managers": pending_mgrs,
                    },
                    "operations": {
                        "total_donations": total_donations["c"],
                        "total_donated_quantity": round(float(total_donations["qty"]), 2),
                        "total_requests": total_requests["c"],
                        "total_requested_quantity": round(float(total_requests["qty"]), 2),
                        "total_allocated_food": round(float(total_alloc["qty"]), 2),
                        "completed_transactions": completed,
                        "pending_transactions": pending,
                        "cancelled_transactions": cancelled,
                        "failed_transactions": failed,
                        "estimated_waste_prevented_kg": round(float(total_alloc["qty"]) * 0.45, 2),
                    },
                }

            if role == "donor":
                d = conn.execute("SELECT COUNT(*) AS c, COALESCE(SUM(quantity),0) AS q, COALESCE(SUM(remaining_quantity),0) AS r FROM donations WHERE donor_id = ? AND deleted_at IS NULL", (user["id"],)).fetchone()
                t = conn.execute("SELECT COUNT(*) AS c, SUM(CASE WHEN status='Completed' THEN 1 ELSE 0 END) AS comp, COALESCE(SUM(allocated_quantity),0) AS aq FROM transactions WHERE donor_id = ?", (user["id"],)).fetchone()
                return {
                    "role": "donor",
                    "donations_count": d["c"],
                    "total_donated_qty": round(float(d["q"]), 2),
                    "remaining_available_qty": round(float(d["r"]), 2),
                    "transactions_count": t["c"],
                    "completed_handovers": t["comp"] or 0,
                    "allocated_qty": round(float(t["aq"]), 2),
                }

            # Recipient
            r = conn.execute("SELECT COUNT(*) AS c, COALESCE(SUM(required_quantity),0) AS q, COALESCE(SUM(fulfilled_quantity),0) AS f FROM food_requests WHERE recipient_id = ? AND deleted_at IS NULL", (user["id"],)).fetchone()
            t = conn.execute("SELECT COUNT(*) AS c, SUM(CASE WHEN status='Completed' THEN 1 ELSE 0 END) AS comp, COALESCE(SUM(allocated_quantity),0) AS aq FROM transactions WHERE recipient_id = ?", (user["id"],)).fetchone()
            return {
                "role": "recipient",
                "requests_count": r["c"],
                "total_requested_qty": round(float(r["q"]), 2),
                "total_fulfilled_qty": round(float(r["f"]), 2),
                "transactions_count": t["c"],
                "completed_deliveries": t["comp"] or 0,
                "allocated_qty": round(float(t["aq"]), 2),
            }

    def get_reports(self, user: Dict[str, Any], period: str = "weekly") -> Dict[str, Any]:
        self._require_manager_permission(user, "view_reports")
        with self.db.read() as conn:
            by_category = rows_to_list(conn.execute(
                """
                SELECT fc.name AS category,
                       COUNT(DISTINCT d.id) AS donations_count,
                       COALESCE(SUM(d.quantity), 0) AS donated_qty
                FROM food_categories fc
                LEFT JOIN donations d ON d.category_id = fc.id AND d.deleted_at IS NULL
                GROUP BY fc.id, fc.name
                ORDER BY donated_qty DESC
                """
            ).fetchall())
            by_location = rows_to_list(conn.execute(
                """
                SELECT pickup_location AS location, COUNT(*) AS donations_count, COALESCE(SUM(quantity), 0) AS donated_qty
                FROM donations WHERE deleted_at IS NULL
                GROUP BY pickup_location ORDER BY donated_qty DESC LIMIT 15
                """
            ).fetchall())
            by_donor = rows_to_list(conn.execute(
                """
                SELECT dp.donor_name, dp.organization_name, COUNT(d.id) AS donations_count, COALESCE(SUM(d.quantity), 0) AS donated_qty
                FROM donor_profiles dp
                LEFT JOIN donations d ON d.donor_id = dp.user_id AND d.deleted_at IS NULL
                GROUP BY dp.user_id ORDER BY donated_qty DESC LIMIT 15
                """
            ).fetchall())
            by_recipient = rows_to_list(conn.execute(
                """
                SELECT rp.recipient_name, rp.organization_name, COUNT(t.id) AS received_count, COALESCE(SUM(t.allocated_quantity), 0) AS received_qty
                FROM recipient_profiles rp
                LEFT JOIN transactions t ON t.recipient_id = rp.user_id AND t.status != 'Cancelled'
                GROUP BY rp.user_id ORDER BY received_qty DESC LIMIT 15
                """
            ).fetchall())
            opt_bench = rows_to_list(conn.execute(
                """
                SELECT algorithm, execution_class, COUNT(*) AS runs,
                       ROUND(AVG(objective_value), 3) AS avg_objective,
                       ROUND(AVG(jains_fairness_index), 4) AS avg_fairness,
                       ROUND(AVG(runtime_ms), 2) AS avg_runtime_ms,
                       ROUND(AVG(demand_satisfaction_pct), 2) AS avg_satisfaction_pct
                FROM optimization_experiments
                GROUP BY algorithm, execution_class
                ORDER BY avg_objective DESC
                """
            ).fetchall())
            daily_trend = rows_to_list(conn.execute(
                """
                SELECT SUBSTR(created_at, 1, 10) AS day,
                       COUNT(*) AS transactions,
                       COALESCE(SUM(allocated_quantity), 0) AS allocated_qty
                FROM transactions
                GROUP BY SUBSTR(created_at, 1, 10)
                ORDER BY day ASC LIMIT 30
                """
            ).fetchall())
            fb = conn.execute("SELECT COUNT(*) AS cnt, ROUND(AVG(rating), 2) AS avg_rating FROM feedback").fetchone()
            return {
                "period": period,
                "generated_at": utc_now_iso(),
                "is_empty_dataset": len(daily_trend) == 0 and sum(r["donations_count"] for r in by_category) == 0,
                "by_category": by_category,
                "by_location": by_location,
                "by_donor": by_donor,
                "by_recipient": by_recipient,
                "optimization_comparison": opt_bench,
                "daily_trend": daily_trend,
                "feedback_summary": {"count": fb["cnt"], "average_rating": fb["avg_rating"] or 0.0},
            }

    def export_transactions_csv(self, user: Dict[str, Any]) -> str:
        self._require_manager_permission(user, "export_reports")
        txs = self.list_transactions(user)
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "Transaction Code", "Status", "Food Name", "Category", "Allocated Quantity", "Unit",
            "Donor", "Recipient", "Allocation Method", "Road Distance (km)", "ETA (min)",
            "Verification Status", "Delivery Status", "Created At",
        ])
        for t in txs:
            writer.writerow([
                t["transaction_code"], t["status"], t["food_name"], t["category_name"],
                t["allocated_quantity"], t["unit"], t.get("donor_org") or t.get("donor_name") or "",
                t.get("recipient_org") or t.get("recipient_name") or "", t["allocation_method"],
                t["road_distance_km"], t["eta_minutes"], t.get("verification_status") or "",
                t.get("delivery_status") or "", t["created_at"],
            ])
        return buf.getvalue()

    def list_audit_logs(self, user: Dict[str, Any]) -> List[Dict[str, Any]]:
        self._require_role(user, ("admin",))
        with self.db.read() as conn:
            logs = rows_to_list(conn.execute("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100").fetchall())
            for l in logs:
                l["details"] = json.loads(l.pop("details_json") or "{}")
            return logs

    def get_platform_settings(self, user: Dict[str, Any]) -> Dict[str, Any]:
        self._require_role(user, ("admin",))
        with self.db.read() as conn:
            rows = conn.execute("SELECT key, value_json, updated_at FROM platform_settings").fetchall()
            return {r["key"]: json.loads(r["value_json"]) for r in rows}

    def update_platform_settings(self, user: Dict[str, Any], body: Dict[str, Any]) -> Dict[str, Any]:
        self._require_role(user, ("admin",))
        now = utc_now_iso()
        allowed_keys = {"greeting_ranges", "matching_policy", "quantum_limits", "data_retention_days"}
        with self.db.transaction() as conn:
            for k, v in body.items():
                if k in allowed_keys:
                    conn.execute(
                        "INSERT INTO platform_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                        (k, json.dumps(v), now),
                    )
            self.db.log_audit(conn, user["id"], "admin", "platform_settings_updated", "platform_settings", "global", {"keys": list(body.keys())})
        return self.get_platform_settings(user)

    def load_evaluation_scenario_pack(self, admin: Dict[str, Any]) -> Dict[str, Any]:
        """
        Admin-only explicit opt-in test scenario loader (clearly labeled).
        Creates realistic Donor/Recipient accounts, approved donations (including an expired item
        and a >25km distant pair to demonstrate hard-constraint filtering!), and requests
        so evaluators can immediately test Matching, Quantum Lab QAOA, Transactions, and 4-Digit OTP.
        """
        self._require_role(admin, ("admin",))
        now = utc_now_iso()
        demo_pw = hash_password("FoodResQ@2026!")

        donors = [
            ("donor.grandhotel@foodresq.org", "Arjun Mehta", "Grand Horizon Hotel Kitchen", "MG Road Central Hub", 12.9756, 77.6066),
            ("donor.freshmart@foodresq.org", "Priya Nair", "GreenLeaf Fresh Market", "Indiranagar 100ft Rd", 12.9784, 77.6408),
            ("donor.outskirt@foodresq.org", "Vikram Rao", "Highway Resort Banquet (38km Out)", "Devanahalli Outer Ring", 13.2473, 77.7139),
        ]
        recipients = [
            ("recipient.hopekitchen@foodresq.org", "Lakshmi Devi", "Hope Community Kitchen", "Shivajinagar Shelter", 12.9857, 77.6057, 140, 220.0),
            ("recipient.sunrise@foodresq.org", "Samuel Thomas", "Sunrise Youth Shelter", "Koramangala 4th Block", 12.9352, 77.6245, 95, 180.0),
            ("recipient.carehome@foodresq.org", "Meera Krishnan", "Grace Elder Care Home", "Jayanagar 3rd Block", 12.9299, 77.5824, 80, 150.0),
        ]

        created_donors: List[str] = []
        created_recipients: List[str] = []

        with self.db.transaction() as conn:
            for email, name, org, loc, lat, lng in donors:
                existing = conn.execute("SELECT id FROM profiles WHERE email = ?", (email,)).fetchone()
                if existing:
                    created_donors.append(existing["id"])
                    continue
                uid = new_uuid()
                oid = new_uuid()
                conn.execute("INSERT INTO profiles (id, email, password_hash, full_name, location_name, latitude, longitude, auth_provider, email_verified, account_status, is_verified_profile, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'email', 1, 'active', 1, ?, ?)",
                             (uid, email, demo_pw, name, loc, lat, lng, now, now))
                conn.execute("INSERT INTO user_roles (id, user_id, role, assigned_by, assigned_at) VALUES (?, ?, 'donor', ?, ?)", (new_uuid(), uid, admin["id"], now))
                conn.execute("INSERT INTO user_preferences (user_id, language, timezone, email_notifications, voice_enabled, updated_at) VALUES (?, 'en', 'auto', 1, 1, ?)", (uid, now))
                conn.execute("INSERT INTO organizations (id, name, org_type, address, latitude, longitude, verified, created_at) VALUES (?, ?, 'donor_org', ?, ?, ?, 1, ?)", (oid, org, loc, lat, lng, now))
                conn.execute("INSERT INTO donor_profiles (user_id, donor_name, organization_name, organization_id, location, latitude, longitude, contact_details, verified) VALUES (?, ?, ?, ?, ?, ?, ?, '+91-80-40001000', 1)", (uid, name, org, oid, loc, lat, lng))
                created_donors.append(uid)

            for email, name, org, loc, lat, lng, ben, cap in recipients:
                existing = conn.execute("SELECT id FROM profiles WHERE email = ?", (email,)).fetchone()
                if existing:
                    created_recipients.append(existing["id"])
                    continue
                uid = new_uuid()
                oid = new_uuid()
                conn.execute("INSERT INTO profiles (id, email, password_hash, full_name, location_name, latitude, longitude, auth_provider, email_verified, account_status, is_verified_profile, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'email', 1, 'active', 1, ?, ?)",
                             (uid, email, demo_pw, name, loc, lat, lng, now, now))
                conn.execute("INSERT INTO user_roles (id, user_id, role, assigned_by, assigned_at) VALUES (?, ?, 'recipient', ?, ?)", (new_uuid(), uid, admin["id"], now))
                conn.execute("INSERT INTO user_preferences (user_id, language, timezone, email_notifications, voice_enabled, updated_at) VALUES (?, 'en', 'auto', 1, 1, ?)", (uid, now))
                conn.execute("INSERT INTO organizations (id, name, org_type, address, latitude, longitude, verified, created_at) VALUES (?, ?, 'recipient_org', ?, ?, ?, 1, ?)", (oid, org, loc, lat, lng, now))
                conn.execute("INSERT INTO recipient_profiles (user_id, recipient_name, organization_name, organization_id, location, latitude, longitude, contact_details, beneficiary_count, daily_capacity, verified) VALUES (?, ?, ?, ?, ?, ?, ?, '+91-80-40002000', ?, ?, 1)", (uid, name, org, oid, loc, lat, lng, ben, cap))
                created_recipients.append(uid)

            # Create sample donations (2 eligible near-metro, 1 >25km outskirt to prove 25km rejection!)
            sample_dons = [
                (created_donors[0], "Vegetable Pulao & Dal Meal Boxes", "cat-prepared", 90.0, "plates", _future_iso(hours=10), "MG Road Central Hub", 12.9756, 77.6066, "Hot hold (>65°C)"),
                (created_donors[1], "Fresh Organic Produce Crates", "cat-produce", 65.0, "kilograms", _future_iso(hours=36), "Indiranagar 100ft Rd", 12.9784, 77.6408, "Refrigerated (4°C)"),
                (created_donors[2], "Outer Ring Banquet Meals (>25km test)", "cat-prepared", 80.0, "plates", _future_iso(hours=14), "Devanahalli Outer Ring", 13.2473, 77.7139, "Hot hold (>65°C)"),
            ]
            d_added = 0
            for d_uid, fname, cid, qty, unit, exp, loc, lat, lng, stor in sample_dons:
                did = new_uuid()
                inv_id = new_uuid()
                conn.execute(
                    "INSERT INTO donations (id, donor_id, food_name, category_id, quantity, remaining_quantity, unit, preparation_date, available_from, expires_at, pickup_location, latitude, longitude, storage_conditions, allergens, additional_info, safety_status, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'None', 'Scenario pack record', 'eligible', 'approved', ?, ?)",
                    (did, d_uid, fname, cid, qty, qty, unit, now, now, exp, loc, lat, lng, stor, now, now),
                )
                conn.execute(
                    "INSERT INTO food_inventory (id, donation_id, category_id, food_name, unit, total_quantity, available_quantity, reserved_quantity, allocated_quantity, expires_at, storage_conditions, allergens, safety_eligible, is_recalled, traceability_code, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'None', 1, 0, ?, ?)",
                    (inv_id, did, cid, fname, unit, qty, qty, exp, stor, f"TRC-SCEN-{did[:6].upper()}", now),
                )
                d_added += 1

            sample_reqs = [
                (created_recipients[0], "Evening Hot Meals for Shelter", "cat-prepared", 55.0, "plates", _future_iso(hours=6), "Shivajinagar Shelter", 12.9857, 77.6057, "critical", 1.0),
                (created_recipients[1], "Prepared Dinner Plates", "cat-prepared", 50.0, "plates", _future_iso(hours=8), "Koramangala 4th Block", 12.9352, 77.6245, "high", 0.85),
                (created_recipients[2], "Fresh Vegetables for Kitchen", "cat-produce", 45.0, "kilograms", _future_iso(hours=18), "Jayanagar 3rd Block", 12.9299, 77.5824, "medium", 0.65),
            ]
            r_added = 0
            for r_uid, fname, cid, qty, unit, rby, loc, lat, lng, urg, prio in sample_reqs:
                conn.execute(
                    "INSERT INTO food_requests (id, recipient_id, food_name, category_id, required_quantity, fulfilled_quantity, unit, required_by, delivery_location, latitude, longitude, urgency, priority_score, additional_info, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 'Scenario pack record', 'approved', ?, ?)",
                    (new_uuid(), r_uid, fname, cid, qty, unit, rby, loc, lat, lng, urg, prio, now, now),
                )
                r_added += 1

            self.db.log_audit(conn, admin["id"], "admin", "scenario_pack_loaded", "platform", "scenario", {"donations": d_added, "requests": r_added})
        return {
            "ok": True,
            "donations_created": d_added,
            "requests_created": r_added,
            "scenario_accounts": [
                {"role": "donor", "email": "donor.grandhotel@foodresq.org"},
                {"role": "recipient", "email": "recipient.hopekitchen@foodresq.org"},
            ],
            "note": "Test scenario data loaded (includes a >25 km outer-ring donor to verify road-distance rejection). Password for scenario accounts: FoodResQ@2026!",
        }
