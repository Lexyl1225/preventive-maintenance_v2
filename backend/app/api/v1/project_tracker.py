"""Project Tracker, embedded in EPM.

    GET  /project-tracker/status       is the integration configured? (any signed-in user)
    GET  /project-tracker/session      the tracker account you act as; links or creates it on first use
    *    /project-tracker/app/{path}   same-origin reverse proxy of the tracker web app (EPM session only)

The proxy is what gives single sign-on. The browser only ever presents its EPM session cookie; EPM
swaps it for the tracker API key plus the mapped account (`X-User-Name`, `X-User-Role`) and strips
every credential the browser sent. Tracker pages get a small bootstrap script so the tracker UI knows
who is signed in and sends EPM's CSRF header. The API key never reaches the browser.
"""

import hmac
import json
import logging
import re
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Request, Response
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse

from app.api.deps import (
    ACCESS_COOKIE,
    CSRF_COOKIE,
    CSRF_HEADER,
    DB,
    SAFE_METHODS,
    CurrentUser,
    SessionUser,
    client_ip,
    get_current_user,
)
from app.core.config import get_settings
from app.core.errors import AppError, Forbidden, NotFound, Unauthorized
from app.models import User
from app.schemas import CamelModel
from app.services import project_tracker as tracker
from app.services.project_tracker import TrackerError, TrackerIdentity

router = APIRouter(prefix="/project-tracker", tags=["project-tracker"])
log = logging.getLogger("app.project_tracker")

PROXY_BASE = "/api/v1/project-tracker/app/"
HOME_PAGE = "user_index.html"
MAX_BODY_BYTES = 20 * 1024 * 1024

_PAGE = re.compile(r"^[A-Za-z0-9_\-]+\.html$")
_STATIC = re.compile(r"^[A-Za-z0-9_\-./ ]+\.(html|js|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|json|webmanifest)$")
# Sign-in belongs to EPM: the tracker's own login, logout and password change are never proxied.
_SIGN_IN = {"api/auth/login", "api/auth/logout", "api/auth/change-password"}
_ADMIN_PAGES = {"admin_dashboard.html"}

_FORWARD_REQUEST = {"accept", "accept-language", "content-type", "if-none-match", "if-modified-since", "range",
                    "cache-control", "user-agent"}
_FORWARD_RESPONSE = {"content-type", "cache-control", "etag", "last-modified", "content-disposition",
                     "content-range", "accept-ranges", "expires"}
# The tracker is framed by EPM's own page only.
_FRAME_HEADERS = {"X-Frame-Options": "SAMEORIGIN"}


class TrackerStatusOut(CamelModel):
    enabled: bool


class TrackerSessionOut(CamelModel):
    username: str
    full_name: str
    role: str
    app_url: str
    home_page: str


def _require_enabled() -> None:
    if not get_settings().project_tracker_enabled:
        raise NotFound("The Project Tracker integration isn't configured.", code="tracker_disabled")


def _tracker_app_error(exc: TrackerError) -> AppError:
    if exc.status == 403:
        return Forbidden(exc.message, code="tracker_access_denied")
    return AppError(exc.message, code="tracker_unavailable", status_code=502)


@router.get("/status", response_model=TrackerStatusOut, summary="Is the Project Tracker available?")
def tracker_status(user: CurrentUser):
    """`enabled` is false when `PROJECT_TRACKER_URL` / `PROJECT_TRACKER_API_KEY` aren't set."""
    return TrackerStatusOut(enabled=get_settings().project_tracker_enabled)


@router.get("/session", response_model=TrackerSessionOut, summary="Your Project Tracker account")
async def tracker_session(user: SessionUser, db: DB):
    """The tracker account you act as, linking an account with your e-mail or creating one on first use.
    Its role follows your EPM role. Requires a signed-in session."""
    _require_enabled()
    try:
        ident = await tracker.resolve_identity(db, user)
    except TrackerError as exc:
        raise _tracker_app_error(exc) from None
    return TrackerSessionOut(username=ident.username, full_name=ident.full_name, role=ident.role,
                             app_url=PROXY_BASE, home_page=HOME_PAGE)


# ───────────────────────── Reverse proxy ─────────────────────────


def _authenticate(request: Request, db) -> User:
    """EPM session cookie only. Credential headers are ignored (the tracker UI sends placeholders),
    and the CSRF check always runs: check_csrf skips requests that carry a bearer header."""
    user = get_current_user(request, db, session_cookie=request.cookies.get(ACCESS_COOKIE))
    if request.method not in SAFE_METHODS:
        cookie, header = request.cookies.get(CSRF_COOKIE), request.headers.get(CSRF_HEADER)
        if not cookie or not header or not hmac.compare_digest(cookie, header):
            raise Forbidden("Missing or invalid CSRF token. Reload the page and try again.", code="csrf_failed")
    return user


def _admin_only(path: str, method: str) -> bool:
    return (path in _ADMIN_PAGES or path.startswith(("api/admin/", "api/audit_logs", "api/user_accounts"))
            or path == "api/users" or (path == "api/settings/homepage" and method not in SAFE_METHODS))


def _wants_html(request: Request, path: str) -> bool:
    return request.method == "GET" and (path.endswith(".html") or "text/html" in request.headers.get("accept", ""))


_ERROR_PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Project Tracker</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0f172a;
font-family:Inter,Segoe UI,Arial,sans-serif;color:#e2e8f0">
<div style="max-width:440px;margin:24px;text-align:center"><div style="font-size:36px">&#9881;</div>
<h1 style="font-size:19px;margin:12px 0 8px">__TITLE__</h1>
<p style="color:#94a3b8;line-height:1.55;margin:0">__MESSAGE__</p></div>
__SCRIPT__</body></html>"""


def _error(request: Request, path: str, status: int, message: str, *, auth_required: bool = False) -> Response:
    headers = {"Cache-Control": "no-store", **_FRAME_HEADERS}
    if auth_required:
        headers["X-EPM-Auth"] = "required"
    if _wants_html(request, path):
        # reload: the frame shows this page instead of the tracker, so EPM reloads it after refreshing the session.
        script = ("<script>try{parent.postMessage({type:'epm-tracker:auth-required',reload:true},location.origin)}"
                  "catch(e){}</script>") if auth_required else ""
        title = "Session expired" if auth_required else "Project Tracker unavailable"
        page = (_ERROR_PAGE.replace("__TITLE__", title)
                .replace("__MESSAGE__", message.replace("&", "&amp;").replace("<", "&lt;"))
                .replace("__SCRIPT__", script))
        return HTMLResponse(page, status_code=status, headers=headers)
    # Same envelope as the tracker's own errors, so its UI shows the message.
    return JSONResponse({"success": False, "error": message, "error_detail": {"status": status, "message": message}},
                        status_code=status, headers=headers)


def _redirect(page: str) -> RedirectResponse:
    return RedirectResponse(PROXY_BASE + page, status_code=302, headers={"Cache-Control": "no-store"})


_BOOTSTRAP = """<script data-epm-bootstrap>
(function () {
  // Signed in through EPM. EPM's proxy holds the real tracker credentials: the session token stored
  // here is a placeholder the proxy discards. It only tells the tracker UI that someone is signed in.
  var profile = __PROFILE__;
  var KEYS = ['projectDashboardAuth', 'projectDashboardApiKey', 'projectDashboardSessionToken',
              'projectDashboardActiveUser', 'projectDashboardUserRole', 'projectDashboardUserProfile'];
  try {
    KEYS.forEach(function (k) { localStorage.removeItem(k); sessionStorage.removeItem(k); });
    sessionStorage.setItem('projectDashboardAuth', 'granted');
    sessionStorage.setItem('projectDashboardSessionToken', 'epm-session');
    sessionStorage.setItem('projectDashboardActiveUser', profile.fullName);
    sessionStorage.setItem('projectDashboardUserRole', profile.role);
    sessionStorage.setItem('projectDashboardUserProfile', JSON.stringify(profile));
  } catch (e) {}

  // Requests go through EPM, which needs its CSRF header on writes. A 401 means the EPM session
  // expired: tell the EPM page, which refreshes it.
  var csrf = function () {
    var m = document.cookie.match(/(?:^|;\\s*)epm_csrf=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  };
  var nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    init = init || {};
    var method = String(init.method || (input && input.method) || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      var headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
      headers.set('X-CSRF-Token', csrf());
      init = Object.assign({}, init, { headers: headers });
    }
    return nativeFetch(input, init).then(function (res) {
      if (res.status === 401 && res.headers.get('X-EPM-Auth')) {
        try { parent.postMessage({ type: 'epm-tracker:auth-required' }, location.origin); } catch (e) {}
      }
      return res;
    });
  };
})();
</script>
<style data-epm-bootstrap>#ptSbChangePwdBtn,#ptSbLogoutBtn{display:none!important}</style>
"""


def _inject_bootstrap(html: str, ident: TrackerIdentity) -> str:
    profile = {"id": ident.tracker_user_id, "username": ident.username, "fullName": ident.full_name,
               "email": ident.email, "role": ident.role, "isActive": True}
    snippet = _BOOTSTRAP.replace("__PROFILE__", json.dumps(profile).replace("<", "\\u003c"))
    head = re.search(r"<head[^>]*>", html, re.IGNORECASE)
    return html[:head.end()] + snippet + html[head.end():] if head else snippet + html


@router.api_route("/app/{path:path}", methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
                  include_in_schema=False)
async def tracker_proxy(path: str, request: Request, db: DB):
    if not get_settings().project_tracker_enabled:
        return _error(request, path, 404, "The Project Tracker integration isn't configured.")
    if path in ("", "index"):
        return _redirect(HOME_PAGE)
    if ".." in path.split("/") or "\\" in path or path.startswith("/") or "//" in path:
        return _error(request, path, 400, "Invalid path.")
    if not (path.startswith("api/") or _STATIC.match(path)):
        return _error(request, path, 404, "Not found.")

    try:
        user = _authenticate(request, db)
    except Unauthorized as exc:
        return _error(request, path, 401, exc.message, auth_required=True)
    except AppError as exc:
        return _error(request, path, exc.status_code, exc.message)

    if path == "login.html":  # already signed in through EPM
        target = request.query_params.get("redirect", "")
        return _redirect(target if _PAGE.match(target) and not (target in _ADMIN_PAGES and not user.is_admin)
                         else HOME_PAGE)
    if path in _SIGN_IN:
        return _error(request, path, 403, "Your Project Tracker sign-in is managed by EPM.")
    if _admin_only(path, request.method) and not user.is_admin:
        if path in _ADMIN_PAGES:
            return _redirect(HOME_PAGE)
        return _error(request, path, 403, "Forbidden: Administrator privileges are required for this action.")

    try:
        ident = await tracker.resolve_identity(db, user)
    except TrackerError as exc:
        return _error(request, path, exc.status if exc.status == 403 else 502, exc.message)

    body = await request.body()
    if len(body) > MAX_BODY_BYTES:
        return _error(request, path, 413, "Request too large.")
    headers = {k: v for k, v in request.headers.items() if k.lower() in _FORWARD_REQUEST}
    headers.update(tracker.api_key_headers())
    headers.update({"X-User-Name": ident.username, "X-User-Role": ident.role})
    if ip := client_ip(request):
        headers["X-Forwarded-For"] = ip

    url = "/" + quote(path, safe="/@:-._~!$&'()*+,;=")
    if request.url.query:
        url += "?" + request.url.query
    try:
        upstream = await tracker.get_client().request(request.method, url, headers=headers, content=body or None)
    except httpx.HTTPError as exc:
        log.warning("Project Tracker proxy %s %s failed: %s", request.method, path, exc)
        return _error(request, path, 502, "The Project Tracker can't be reached right now. Try again shortly.")

    # Lower-case names throughout, so the overrides below replace headers instead of duplicating them.
    out_headers = {k.lower(): v for k, v in upstream.headers.items() if k.lower() in _FORWARD_RESPONSE}
    out_headers.update({k.lower(): v for k, v in _FRAME_HEADERS.items()})
    content = upstream.content
    if upstream.status_code == 200 and "text/html" in upstream.headers.get("content-type", ""):
        content = _inject_bootstrap(upstream.text, ident).encode("utf-8")
        out_headers.update({"content-type": "text/html; charset=utf-8", "cache-control": "no-store",
                            "content-security-policy": "frame-ancestors 'self'"})
    if 300 <= upstream.status_code < 400 and (location := upstream.headers.get("location")):
        # Keep the tracker's own redirects (e.g. to its homepage notice) inside the proxy.
        origin = get_settings().project_tracker_url.rstrip("/")
        if location.startswith(origin):
            location = location[len(origin):] or "/"
        out_headers["location"] = PROXY_BASE + location.lstrip("/") if location.startswith("/") else location
    return Response(content=content, status_code=upstream.status_code, headers=out_headers)
