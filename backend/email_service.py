import os
import smtplib
from email.message import EmailMessage


def send_notification_email(to_email: str, subject: str, body_text: str) -> dict:
    """
    Sends a transactional notification email via Brevo SMTP.
    SECURITY RULE (Section 21): Never pass a 4-digit handover OTP code in body_text.
    """
    smtp_host = os.getenv("SMTP_HOST", "smtp-relay.brevo.com")
    smtp_port = int(os.getenv("SMTP_PORT", "587"))
    smtp_user = os.getenv("SMTP_USER", "")
    smtp_password = os.getenv("SMTP_PASSWORD", "")
    smtp_from_email = os.getenv("SMTP_FROM_EMAIL", smtp_user)
    email_from_name = os.getenv("EMAIL_FROM_NAME", "FoodResQ 2.0")

    if not smtp_user or not smtp_password:
        return {"sent": False, "error": "SMTP_USER or SMTP_PASSWORD is not configured in .env"}

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"{email_from_name} <{smtp_from_email}>"
    msg["To"] = to_email
    msg.set_content(body_text)

    try:
        with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as server:
            server.ehlo()
            server.starttls()
            server.login(smtp_user, smtp_password)
            server.send_message(msg)
        return {"sent": True, "to": to_email}
    except Exception as exc:
        return {"sent": False, "error": str(exc)}
    