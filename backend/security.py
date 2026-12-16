"""
FoodResQ 2.0 Security & Cryptographic Verification Module.
Implements:
- Password strength enforcement and scrypt hashing with per-user salts
- Ephemeral/env-configured HMAC session token signing
- Sliding-window rate limiting (login, password reset, OTP verification)
- Cryptographically secure 4-digit verification code generation (secrets.randbelow)
- Hash-only verification storage + authenticated recipient-only reveal ciphertext
- Safe sanitization and URL validation
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from typing import Dict, Optional, Tuple


# Server-side secrets (read from environment; ephemeral CSPRNG fallback in dev)
_EPHEMERAL_SESSION_KEY = secrets.token_bytes(32)
_EPHEMERAL_OTP_KEY = secrets.token_bytes(32)


def get_session_secret() -> bytes:
    env_val = os.environ.get("SESSION_SECRET", "").strip()
    if env_val:
        return hashlib.sha256(env_val.encode("utf-8")).digest()
    return _EPHEMERAL_SESSION_KEY


def get_otp_encryption_key() -> bytes:
    env_val = os.environ.get("OTP_ENCRYPTION_KEY", "").strip()
    if env_val:
        return hashlib.sha256(env_val.encode("utf-8")).digest()
    return _EPHEMERAL_OTP_KEY


def validate_password_strength(password: str) -> Tuple[bool, str]:
    """Enforce strong password rules across registration, reset, and change-password."""
    if not isinstance(password, str) or len(password) < 8:
        return False, "Password must be at least 8 characters long."
    if len(password) > 128:
        return False, "Password must not exceed 128 characters."
    if not re.search(r"[A-Z]", password):
        return False, "Password must contain at least one uppercase letter."
    if not re.search(r"[a-z]", password):
        return False, "Password must contain at least one lowercase letter."
    if not re.search(r"\d", password):
        return False, "Password must contain at least one number."
    if not re.search(r"[^A-Za-z0-9]", password):
        return False, "Password must contain at least one special character."
    return True, ""


def hash_password(password: str) -> str:
    """Hash password with scrypt and a 16-byte cryptographic salt."""
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt$16384$8$1${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Constant-time verification of scrypt password hash."""
    if not stored_hash or not stored_hash.startswith("scrypt$"):
        return False
    try:
        _, n_s, r_s, p_s, salt_b64, dk_b64 = stored_hash.split("$")
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(dk_b64)
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n_s),
            r=int(r_s),
            p=int(p_s),
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def generate_opaque_token(num_bytes: int = 32) -> str:
    return secrets.token_urlsafe(num_bytes)


def hash_token(token: str) -> str:
    return hmac.new(get_session_secret(), token.encode("utf-8"), hashlib.sha256).hexdigest()


def generate_four_digit_code() -> str:
    """Cryptographically secure 4-digit numeric verification code (0000-9999)."""
    return f"{secrets.randbelow(10000):04d}"


def hash_otp_code(code: str, salt: str, transaction_id: str) -> str:
    """Bind OTP hash strictly to transaction_id + per-record salt."""
    payload = f"{transaction_id}:{salt}:{code}".encode("utf-8")
    return hmac.new(get_otp_encryption_key(), payload, hashlib.sha256).hexdigest()


def verify_otp_hash(code: str, salt: str, transaction_id: str, expected_hash: str) -> bool:
    if not re.fullmatch(r"\d{4}", str(code or "")):
        return False
    candidate = hash_otp_code(code, salt, transaction_id)
    return hmac.compare_digest(candidate, expected_hash)


def encrypt_recipient_otp(code: str, transaction_id: str) -> str:
    """
    Encrypt 4-digit OTP at rest using HMAC-derived keystream + MAC so plaintext
    is never stored in ordinary DB columns and only the authorized Recipient
    endpoint can decrypt it while active.
    """
    nonce = secrets.token_bytes(16)
    key = get_otp_encryption_key()
    keystream = hmac.new(key, nonce + transaction_id.encode("utf-8"), hashlib.sha256).digest()
    pt = code.encode("utf-8")
    ct = bytes(a ^ b for a, b in zip(pt, keystream[: len(pt)]))
    mac = hmac.new(key, nonce + ct + transaction_id.encode("utf-8"), hashlib.sha256).digest()[:16]
    return base64.b64encode(nonce + ct + mac).decode("ascii")


def decrypt_recipient_otp(ciphertext_b64: str, transaction_id: str) -> Optional[str]:
    if not ciphertext_b64:
        return None
    try:
        raw = base64.b64decode(ciphertext_b64)
        nonce, ct, mac = raw[:16], raw[16:-16], raw[-16:]
        key = get_otp_encryption_key()
        expected_mac = hmac.new(key, nonce + ct + transaction_id.encode("utf-8"), hashlib.sha256).digest()[:16]
        if not hmac.compare_digest(mac, expected_mac):
            return None
        keystream = hmac.new(key, nonce + transaction_id.encode("utf-8"), hashlib.sha256).digest()
        pt = bytes(a ^ b for a, b in zip(ct, keystream[: len(ct)]))
        code = pt.decode("utf-8")
        return code if re.fullmatch(r"\d{4}", code) else None
    except Exception:
        return None


class SlidingWindowRateLimiter:
    """Thread-safe sliding window rate limiter for auth, password reset, and OTP verification."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: Dict[str, deque] = defaultdict(deque)

    def check_and_record(self, key: str, max_requests: int, window_seconds: int) -> Tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            q = self._buckets[key]
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= max_requests:
                retry_after = max(1, int(window_seconds - (now - q[0])))
                return False, retry_after
            q.append(now)
            return True, 0

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


rate_limiter = SlidingWindowRateLimiter()


def is_valid_email(email: str) -> bool:
    if not isinstance(email, str) or len(email) > 254:
        return False
    return bool(re.fullmatch(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", email.strip()))


def sanitize_text(value: Optional[str], max_len: int = 500) -> str:
    if value is None:
        return ""
    cleaned = str(value).strip()
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", cleaned)
    return cleaned[:max_len]


def is_safe_http_url(url: str) -> bool:
    if not isinstance(url, str):
        return False
    return bool(re.match(r"^https?://[A-Za-z0-9.\-:/_%?=&+#]+$", url.strip()))
