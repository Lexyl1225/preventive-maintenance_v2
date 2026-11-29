import smtplib

from app.services import email


class FakeSMTP:
    sent = []

    def __init__(self, *args, **kwargs):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def ehlo(self):
        pass

    def send_message(self, msg):
        FakeSMTP.sent.append(msg)


def test_messages_carry_date_reply_to_and_a_product_sender_name(monkeypatch):
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    mb = email.Mailbox("smtp.example.com", 587, "", "", "no-reply@example.com", "EPM System", False)
    assert email.send_email("user@example.com", "Hello", "text", mailbox=mb)
    msg = FakeSMTP.sent[-1]
    assert msg["From"] == "EPM System <no-reply@example.com>"
    assert msg["Reply-To"] == "EPM System <no-reply@example.com>"
    assert msg["Date"] and msg["Message-ID"].endswith("@example.com>")

    mb = email.Mailbox("smtp.example.com", 587, "", "", "no-reply@example.com", "EPM System", False, "help@example.com")
    email.send_email("user@example.com", "Hello", "text", mailbox=mb)
    assert FakeSMTP.sent[-1]["Reply-To"] == "EPM System <help@example.com>"
