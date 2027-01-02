import logging
import smtplib
import threading
from email.message import EmailMessage

from server.config import MailSettings

logger = logging.getLogger(__name__)


def send_password_reset_email(
    mail_settings: MailSettings, to_email: str, reset_link: str
) -> None:
    def _worker():
        try:
            msg = EmailMessage()
            msg["Subject"] = "Reset your Tester password"
            msg["From"] = mail_settings.sender or "noreply@tester.local"
            msg["To"] = to_email
            msg.set_content(
                f"Hello,\n\nA password reset was requested for your account.\n\n"
                f"Use the following link to choose a new password:\n{reset_link}\n\n"
                f"This link expires in 30 minutes.\n"
            )

            with smtplib.SMTP(
                mail_settings.host, mail_settings.port, timeout=10
            ) as server:
                if mail_settings.tls:
                    server.starttls()
                if mail_settings.username and mail_settings.password:
                    server.login(mail_settings.username, mail_settings.password)
                server.send_message(msg)
        except Exception:
            logger.exception("Password reset email delivery failed")

    threading.Thread(target=_worker, daemon=True).start()


def _deliver_async(
    mail_settings: MailSettings, messages: list[EmailMessage], label: str
) -> None:
    if not messages:
        return

    def _worker():
        try:
            with smtplib.SMTP(
                mail_settings.host, mail_settings.port, timeout=10
            ) as server:
                if mail_settings.tls:
                    server.starttls()
                if mail_settings.username and mail_settings.password:
                    server.login(mail_settings.username, mail_settings.password)
                for msg in messages:
                    server.send_message(msg)
        except Exception:
            logger.exception("%s email delivery failed", label)

    threading.Thread(target=_worker, daemon=True).start()


def send_tunnel_access_request_email(
    mail_settings: MailSettings,
    to_emails: list[str],
    *,
    target_name: str,
    environment: str,
    requester_name: str,
    requester_email: str,
    access: str,
    duration_days: int,
    reason: str,
    review_url: str,
) -> None:
    messages: list[EmailMessage] = []
    env_part = f" ({environment})" if environment else ""
    for recipient in to_emails:
        msg = EmailMessage()
        msg["Subject"] = f"Access request for '{target_name}'"
        msg["From"] = mail_settings.sender or "noreply@tester.local"
        msg["To"] = recipient
        msg.set_content(
            f"Hello,\n\n"
            f"{requester_name} ({requester_email}) requested {access} access to "
            f"'{target_name}'{env_part} for {duration_days} days.\n\n"
            f'Reason:\n"{reason}"\n\n'
            f"Review the request here:\n{review_url}\n"
        )
        messages.append(msg)
    _deliver_async(mail_settings, messages, "Tunnel access request")


def send_tunnel_access_decision_email(
    mail_settings: MailSettings,
    to_email: str,
    *,
    target_name: str,
    approved: bool,
    access: str | None,
    expires_at_text: str | None,
    note: str | None,
    targets_url: str,
) -> None:
    msg = EmailMessage()
    msg["Subject"] = (
        f"Access to '{target_name}' approved"
        if approved
        else f"Access to '{target_name}' declined"
    )
    msg["From"] = mail_settings.sender or "noreply@tester.local"
    msg["To"] = to_email
    if approved:
        body = (
            f"Hello,\n\nYour request for '{target_name}' was approved with {access} access"
            f" until {expires_at_text}.\n"
        )
    else:
        body = f"Hello,\n\nYour request for '{target_name}' was declined.\n"
    if note:
        body += f'\nNote from the approver:\n"{note}"\n'
    body += f"\nOpen your targets here:\n{targets_url}\n"
    msg.set_content(body)
    _deliver_async(mail_settings, [msg], "Tunnel access decision")


def send_join_request_notification_email(
    mail_settings: MailSettings,
    to_emails: list[str],
    team_name: str,
    requester_name: str,
    requester_email: str,
    message: str,
    workspace_url: str,
) -> None:
    if not to_emails:
        return

    def _worker():
        try:
            for recipient in to_emails:
                msg = EmailMessage()
                msg["Subject"] = f"New access request for team '{team_name}'"
                msg["From"] = mail_settings.sender or "noreply@tester.local"
                msg["To"] = recipient

                note_part = f'\nNote from requester:\n"{message}"\n' if message else ""

                msg.set_content(
                    f"Hello,\n\n"
                    f"{requester_name} ({requester_email}) has requested access to join '{team_name}'.\n"
                    f"{note_part}\n"
                    f"You can review and approve or decline this request here:\n"
                    f"{workspace_url}\n"
                )

                with smtplib.SMTP(
                    mail_settings.host, mail_settings.port, timeout=10
                ) as server:
                    if mail_settings.tls:
                        server.starttls()
                    if mail_settings.username and mail_settings.password:
                        server.login(mail_settings.username, mail_settings.password)
                    server.send_message(msg)
        except Exception:
            logger.exception("Join request notification email delivery failed")

    threading.Thread(target=_worker, daemon=True).start()


def send_html_email(
    mail_settings: MailSettings,
    to_emails: list[str],
    *,
    subject: str,
    html_body: str,
    text_body: str,
) -> int:
    """Send a multipart/alternative (plain-text + HTML) email synchronously via SMTP."""
    recipients = [addr.strip() for addr in to_emails if addr and addr.strip()]
    if not recipients:
        raise ValueError("At least one recipient email address is required.")
    if not mail_settings.host:
        raise ValueError("SMTP mail host is not configured.")

    sender = mail_settings.sender or "noreply@tester.local"
    if any(ch in subject for ch in "\r\n\0") or any(ch in sender for ch in "\r\n\0"):
        raise ValueError("Invalid control character in email header.")

    messages: list[EmailMessage] = []
    for recipient in recipients:
        if any(ch in recipient for ch in "\r\n\0"):
            raise ValueError("Invalid control character in recipient address.")
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = sender
        msg["To"] = recipient
        msg.set_content(
            text_body or "Open this message in an HTML-capable email client."
        )
        msg.add_alternative(html_body, subtype="html")
        messages.append(msg)

    with smtplib.SMTP(mail_settings.host, mail_settings.port, timeout=15) as server:
        if mail_settings.tls:
            server.starttls()
        if mail_settings.username and mail_settings.password:
            server.login(mail_settings.username, mail_settings.password)
        for msg in messages:
            server.send_message(msg)

    return len(messages)


def send_test_email(
    mail_settings: MailSettings,
    to_email: str,
    *,
    requested_by: str = "admin",
) -> tuple[bool, str]:
    """Synchronously send a diagnostic test email and return (ok, message)."""
    recipient = to_email.strip()
    if not recipient or "@" not in recipient or any(ch in recipient for ch in "\r\n\0"):
        return False, "Enter a valid recipient email address."
    if not mail_settings.host:
        return False, "SMTP host is not configured."
    try:
        send_html_email(
            mail_settings,
            [recipient],
            subject="Tester Admin — SMTP test message",
            html_body=(
                "<div style='font-family:sans-serif;font-size:14px;color:#18181b'>"
                "<p><strong>SMTP test succeeded.</strong></p>"
                f"<p>Sent via <code>{mail_settings.host}:{mail_settings.port}</code> "
                f"(TLS: {'on' if mail_settings.tls else 'off'}) by {requested_by}.</p>"
                "</div>"
            ),
            text_body=(
                f"SMTP test succeeded.\nSent via {mail_settings.host}:{mail_settings.port} "
                f"(TLS: {'on' if mail_settings.tls else 'off'}) by {requested_by}."
            ),
        )
        return True, f"Test email delivered to {recipient} via {mail_settings.host}:{mail_settings.port}."
    except Exception as exc:
        logger.warning("SMTP test email failed: %s", exc)
        return False, f"SMTP error: {exc}"

