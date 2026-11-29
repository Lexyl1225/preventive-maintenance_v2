"""Project Tracker integration: maps EPM users to Project Tracker accounts and talks to the tracker.

EPM users never sign in to the Project Tracker separately. EPM calls the tracker with a server-side
API key and names the tracker account to act as (`X-User-Name`), so the tracker attributes changes to
that person and applies their role. Each EPM user is mapped to one tracker account:

1. the account linked earlier (`project_tracker_accounts`), else
2. an active tracker account with the same e-mail address, else
3. a new tracker account created by EPM (random password: the person only ever signs in through EPM).

Roles follow EPM (admin → `admin`, user → `regular`). Accounts EPM created are kept in sync both ways.
Linked accounts that existed before are promoted when the EPM user is an admin, but never demoted:
the proxy still limits those users to their EPM role (see app/api/v1/project_tracker.py).
"""

import asyncio
import logging
import re
import secrets
import time
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import httpx
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import ROLE_ADMIN, ProjectTrackerAccount, User
from app.services.audit import audit

log = logging.getLogger("app.project_tracker")

TRACKER_ADMIN = "admin"
TRACKER_REGULAR = "regular"
# Re-check the tracker account (still active? role in step?) at most this often per user.
IDENTITY_TTL_SECONDS = 300


class TrackerError(Exception):
    """The tracker is unreachable or answered with an error."""

    def __init__(self, message: str, *, status: int = 502):
        super().__init__(message)
        self.message = message
        self.status = status


class TrackerAccessDenied(TrackerError):
    def __init__(self, message: str):
        super().__init__(message, status=403)


@dataclass(frozen=True)
class TrackerIdentity:
    tracker_user_id: int
    username: str
    full_name: str
    role: str  # follows the EPM role: "admin" | "regular"
    email: str


def tracker_role(user: User) -> str:
    return TRACKER_ADMIN if user.role == ROLE_ADMIN else TRACKER_REGULAR


# ───────────────────────── HTTP client ─────────────────────────

_client: httpx.AsyncClient | None = None


def get_client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        s = get_settings()
        _client = httpx.AsyncClient(
            base_url=s.project_tracker_url.rstrip("/"), timeout=s.project_tracker_timeout_seconds,
            follow_redirects=False, headers={"User-Agent": "EPM-System/2.0 (Project Tracker integration)"},
        )
    return _client


def set_client(client: httpx.AsyncClient | None) -> None:
    """Swap the client (tests use an httpx.MockTransport)."""
    global _client
    _client = client
    reset_cache()


async def close_client() -> None:
    if _client is not None:
        await _client.aclose()
    set_client(None)


def api_key_headers() -> dict[str, str]:
    return {"X-API-Key": get_settings().project_tracker_api_key}


async def _admin_call(method: str, path: str, **kwargs: Any) -> dict[str, Any]:
    """Call a tracker admin endpoint with the API key alone (the tracker treats that as its admin)."""
    try:
        r = await get_client().request(method, path, headers=api_key_headers(), **kwargs)
    except httpx.HTTPError as exc:
        log.warning("Project Tracker request %s %s failed: %s", method, path, exc)
        raise TrackerError("The Project Tracker can't be reached right now. Try again shortly.") from exc
    try:
        body = r.json()
    except ValueError:
        body = {}
    if r.status_code >= 400:
        message = body.get("error") if isinstance(body, dict) else None
        raise TrackerError(message or f"The Project Tracker returned an error ({r.status_code}).", status=r.status_code)
    return body if isinstance(body, dict) else {}


# ───────────────────────── Account mapping ─────────────────────────

_cache: dict[int, tuple[float, tuple[str, str, str], TrackerIdentity]] = {}
_locks: dict[tuple[int, int], asyncio.Lock] = {}


def reset_cache(user_id: int | None = None) -> None:
    if user_id is None:
        _cache.clear()
    else:
        _cache.pop(user_id, None)


def _lock(user_id: int) -> asyncio.Lock:
    # Keyed by event loop too: test clients each run their own loop.
    key = (id(asyncio.get_running_loop()), user_id)
    return _locks.setdefault(key, asyncio.Lock())


async def resolve_identity(db: Session, user: User) -> TrackerIdentity:
    """The tracker account `user` acts as, creating or linking it on first use."""
    role, full_name = tracker_role(user), user.full_name or user.email
    fingerprint = (role, full_name, user.email)
    hit = _cache.get(user.id)
    if hit and hit[0] > time.monotonic() and hit[1] == fingerprint:
        return hit[2]
    async with _lock(user.id):  # one provisioning run per user at a time
        hit = _cache.get(user.id)
        if hit and hit[0] > time.monotonic() and hit[1] == fingerprint:
            return hit[2]
        identity = await _sync_account(db, user, role, full_name)
        _cache[user.id] = (time.monotonic() + IDENTITY_TTL_SECONDS, fingerprint, identity)
        return identity


def _deactivated() -> TrackerAccessDenied:
    return TrackerAccessDenied("Your Project Tracker account has been deactivated. "
                               "Ask a Project Tracker administrator to reactivate it.")


async def _sync_account(db: Session, user: User, role: str, full_name: str) -> TrackerIdentity:
    listing = await _admin_call("GET", "/api/admin/users", params={"status": "all"})
    accounts: dict[int, dict[str, Any]] = {a["id"]: a for a in listing.get("users", []) if "id" in a}

    link = db.get(ProjectTrackerAccount, user.id)
    account = accounts.get(link.tracker_user_id) if link else None
    if link and account is None:  # permanently deleted in the tracker: map the user again
        db.delete(link)
        db.flush()
        link = None
    if account is not None and (account.get("isDeleted") or not account.get("isActive")):
        raise _deactivated()  # a tracker admin switched it off; respect that

    if account is None:
        email = user.email.lower()
        account = next((a for a in accounts.values()
                        if (a.get("email") or "").lower() == email and not a.get("isDeleted")), None)
        if account is not None and not account.get("isActive"):
            raise _deactivated()
        created = account is None
        if created:
            taken = {str(a.get("username", "")).lower() for a in accounts.values()}  # includes deleted accounts
            account = await _create_account(user, role, full_name, taken)
        link = ProjectTrackerAccount(user_id=user.id, tracker_user_id=account["id"],
                                     tracker_username=account["username"], created=created)
        db.add(link)
        audit(db, "project_tracker.account_linked", user=user, entity_type="user", entity_id=user.id,
              details={"trackerUser": account["username"], "created": created})

    patch: dict[str, Any] = {}
    if account.get("role") != role and (link.created or role == TRACKER_ADMIN):
        patch["role"] = role
    if link.created and account.get("fullName") != full_name:
        patch["fullName"] = full_name
    if patch:
        try:
            body = await _admin_call("PATCH", f"/api/admin/users/{account['id']}", json=patch)
            account = body.get("user") or {**account, **patch}
        except TrackerError as exc:
            if exc.status >= 500:
                raise
            # e.g. the tracker won't demote its last admin. Access is still limited to the EPM role.
            log.warning("Could not update Project Tracker account %s: %s", account.get("username"), exc.message)

    link.tracker_username = account["username"]
    db.commit()
    return TrackerIdentity(tracker_user_id=account["id"], username=account["username"], full_name=full_name,
                           role=role, email=user.email)


def _username_candidates(email: str) -> Iterator[str]:
    """Tracker usernames: 3–50 of letters, digits, spaces, `_ . - @`."""
    base = re.sub(r"[^A-Za-z0-9_.\-]", "", email.split("@")[0])[:44] or "epm-user"
    if len(base) < 3:
        base = f"{base}-epm"
    yield base
    for n in range(2, 100):
        yield f"{base}-{n}"


async def _create_account(user: User, role: str, full_name: str, taken: set[str]) -> dict[str, Any]:
    for username in _username_candidates(user.email):
        if username.lower() in taken:
            continue
        try:
            body = await _admin_call("POST", "/api/admin/users", json={
                "username": username, "fullName": full_name, "email": user.email, "role": role,
                "password": secrets.token_urlsafe(24), "isActive": True,
            })
        except TrackerError as exc:
            if exc.status == 409:  # taken in the meantime
                continue
            raise
        account = body.get("user") or body.get("data")
        if not account or "id" not in account:
            raise TrackerError("The Project Tracker didn't return the new account.")
        log.info("Created Project Tracker account %s for %s", username, user.email)
        return account
    raise TrackerError("Couldn't find a free Project Tracker username for this user.")
