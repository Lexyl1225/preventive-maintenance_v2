"""Shared request dependencies: DB session, current user (session or API key), admin guard, CSRF protection."""

import hmac
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated

import jwt
from fastapi import Depends, Request, Response, Security
from fastapi.security import APIKeyCookie, APIKeyHeader, HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import Forbidden, Unauthorized
from app.core.rate_limit import limiter
from app.core.security import API_KEY_PREFIX, decode_access_token, hash_token, utcnow
from app.db import get_db
from app.models import API_KEY_ADMIN, API_KEY_READ, ApiKey, User

ACCESS_COOKIE = "epm_access"
REFRESH_COOKIE = "epm_refresh"
CSRF_COOKIE = "epm_csrf"
CSRF_HEADER = "X-CSRF-Token"
REFRESH_COOKIE_PATH = "/api/v1/auth"
API_KEY_HEADER = "X-API-Key"

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
# Don't write last_used_at on every call; once a minute (or on a new IP) is enough.
API_KEY_TOUCH_INTERVAL = timedelta(seconds=60)

DB = Annotated[Session, Depends(get_db)]

# Security schemes: declaring them as dependencies is what puts the "Authorize" button
# and per-endpoint padlocks in the OpenAPI docs. They never raise; get_current_user decides.
api_key_scheme = APIKeyHeader(
    name=API_KEY_HEADER, auto_error=False, scheme_name="ApiKey",
    description="An API key created by an administrator under **Administration → API Keys**. "
                "Send it as `X-API-Key: epm_…` (or `Authorization: Bearer epm_…`).",
)
bearer_scheme = HTTPBearer(
    auto_error=False, scheme_name="Bearer",
    description="Either an API key (`epm_…`) or a short-lived session access token.",
)
cookie_scheme = APIKeyCookie(
    name=ACCESS_COOKIE, auto_error=False, scheme_name="SessionCookie",
    description="Browser session set by `POST /auth/login` (used by the EPM web app). "
                "State-changing requests also need the `X-CSRF-Token` header echoing the `epm_csrf` cookie.",
)


def client_ip(request: Request) -> str | None:
    # uvicorn's --proxy-headers populates request.client from X-Forwarded-For
    # when the request comes from a trusted proxy (see Dockerfile / README).
    return request.client.host if request.client else None


def user_agent(request: Request) -> str | None:
    return request.headers.get("user-agent")


def _bearer(request: Request) -> str | None:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip() or None
    return None


def check_csrf(request: Request) -> None:
    """Double-submit cookie check for cookie-authenticated, state-changing requests."""
    if request.method in SAFE_METHODS or _bearer(request) or request.headers.get(API_KEY_HEADER):
        return
    cookie = request.cookies.get(CSRF_COOKIE)
    header = request.headers.get(CSRF_HEADER)
    if not cookie or not header or not hmac.compare_digest(cookie, header):
        raise Forbidden("Missing or invalid CSRF token. Reload the page and try again.", code="csrf_failed")


def _api_key_user(request: Request, db: Session, raw: str) -> User:
    ip = client_ip(request)
    key = db.scalar(select(ApiKey).where(ApiKey.key_hash == hash_token(raw)))
    now = utcnow()
    problem = (
        ("invalid_api_key", "Invalid API key.") if not key
        else ("api_key_revoked", "This API key has been revoked.") if key.revoked_at
        else ("api_key_expired", "This API key has expired.") if key.expires_at and key.expires_at <= now
        else None
    )
    if problem:
        # Only failures count, so a guessing client is slowed down without affecting valid keys.
        limiter.hit(f"api-key-bad:{ip}", limit=30, window_seconds=300,
                    message="Too many invalid API key attempts. Please wait and try again.")
        raise Unauthorized(problem[1], code=problem[0])

    user = key.user
    if not user.is_active:
        raise Unauthorized("The account that owns this API key is disabled.", code="account_disabled")
    if key.scope == API_KEY_READ and request.method not in SAFE_METHODS:
        raise Forbidden("This API key is read-only.", code="insufficient_scope")
    limiter.hit(f"api-key:{key.id}", limit=get_settings().api_key_rate_limit, window_seconds=60,
                message="API key rate limit exceeded. Please slow down.")

    if key.last_used_at is None or now - key.last_used_at >= API_KEY_TOUCH_INTERVAL or key.last_used_ip != ip:
        key.last_used_at, key.last_used_ip = now, ip
        db.commit()
    if key.scope != API_KEY_ADMIN:
        user.api_key_restricted = True
    request.state.api_key = key
    request.state.user = user
    return user


def get_current_user(
    request: Request,
    db: DB,
    api_key: Annotated[str | None, Security(api_key_scheme)] = None,
    bearer: Annotated[HTTPAuthorizationCredentials | None, Security(bearer_scheme)] = None,
    session_cookie: Annotated[str | None, Security(cookie_scheme)] = None,
) -> User:
    bearer_token = bearer.credentials if bearer else None
    if api_key or (bearer_token and bearer_token.startswith(API_KEY_PREFIX)):
        return _api_key_user(request, db, api_key or bearer_token)

    token = bearer_token or session_cookie
    if not token:
        raise Unauthorized("Not signed in.", code="not_authenticated")
    try:
        payload = decode_access_token(token)
    except jwt.ExpiredSignatureError:
        raise Unauthorized("Session expired.", code="token_expired") from None
    except jwt.PyJWTError:
        raise Unauthorized("Invalid session.", code="invalid_token") from None

    user = db.scalar(select(User).where(User.uuid == payload["sub"]))
    if not user or not user.is_active:
        raise Unauthorized("Account is disabled or no longer exists.", code="account_disabled")
    if user.password_changed_at:
        issued = datetime.fromtimestamp(int(payload["iat"]), UTC).replace(tzinfo=None)
        if issued < user.password_changed_at:
            raise Unauthorized("Password was changed. Please sign in again.", code="token_revoked")

    check_csrf(request)
    request.state.user = user
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_admin(user: CurrentUser) -> User:
    if not user.is_admin:
        raise Forbidden("Administrator access is required.")
    return user


AdminUser = Annotated[User, Depends(require_admin)]


def require_session(request: Request, user: CurrentUser) -> User:
    """For account-security actions (passwords, API key management): a leaked API key must not
    be able to mint new keys or change credentials, so these need a signed-in session."""
    if getattr(request.state, "api_key", None) is not None:
        raise Forbidden("Sign in to do this; API keys can't be used for it.", code="session_required")
    return user


SessionUser = Annotated[User, Depends(require_session)]


def require_session_admin(user: SessionUser) -> User:
    if not user.is_admin:
        raise Forbidden("Administrator access is required.")
    return user


SessionAdmin = Annotated[User, Depends(require_session_admin)]


# ───────────────────────── Cookie helpers ─────────────────────────


def set_session_cookies(
    response: Response, *, access: str, refresh: str, refresh_expires: datetime, remember: bool, csrf: str | None = None
) -> None:
    """Set the three session cookies. Pass the existing `csrf` value on refresh so
    in-flight requests carrying the old header don't fail."""
    s = get_settings()
    common = {"secure": s.secure_cookies, "domain": s.cookie_domain}
    refresh_max_age = int((refresh_expires - datetime.now(UTC).replace(tzinfo=None)).total_seconds())
    # Access token: short-lived, sent to every API call.
    response.set_cookie(
        ACCESS_COOKIE, access, httponly=True, samesite="lax", path="/api",
        max_age=s.access_token_minutes * 60, **common,
    )
    # Refresh token: only ever sent to the auth endpoints. Session cookie unless "remember me".
    response.set_cookie(
        REFRESH_COOKIE, refresh, httponly=True, samesite="strict", path=REFRESH_COOKIE_PATH,
        max_age=refresh_max_age if remember else None, **common,
    )
    # CSRF token: readable by JS, echoed back in the X-CSRF-Token header.
    response.set_cookie(
        CSRF_COOKIE, csrf or secrets.token_urlsafe(24), httponly=False, samesite="strict", path="/",
        max_age=refresh_max_age if remember else None, **common,
    )


def clear_session_cookies(response: Response) -> None:
    s = get_settings()
    for name, path in ((ACCESS_COOKIE, "/api"), (REFRESH_COOKIE, REFRESH_COOKIE_PATH), (CSRF_COOKIE, "/")):
        response.delete_cookie(name, path=path, domain=s.cookie_domain, secure=s.secure_cookies)
