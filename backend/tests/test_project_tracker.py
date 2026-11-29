import json

import httpx
import pytest

from app.core.config import get_settings
from app.db import SessionLocal
from app.main import app
from app.models import ProjectTrackerAccount
from app.services import project_tracker as tracker
from tests.conftest import ApiClient, login, make_user

KEY = "sk_live_tracker-test-key"
BASE = "/api/v1/project-tracker"
PAGE = "<!doctype html><html><head><title>Dashboard</title></head><body>tracker</body></html>"


class FakeTracker:
    """Just enough of the Project Tracker API: user admin, one page, and an echo for everything else."""

    def __init__(self):
        self.users = [
            {"id": 1, "username": "admin", "email": "owner@example.org", "fullName": "Tracker Admin",
             "role": "admin", "isActive": True, "isDeleted": False},
            {"id": 2, "username": "engineer", "email": "engineer@example.org", "fullName": "Engineer",
             "role": "regular", "isActive": True, "isDeleted": False},
        ]
        self.requests: list[httpx.Request] = []
        self.down = False

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if self.down:
            raise httpx.ConnectError("tracker is down")
        self.requests.append(request)
        assert request.headers["X-API-Key"] == KEY
        path, method = request.url.path, request.method
        if path == "/api/admin/users" and method == "GET":
            return httpx.Response(200, json={"success": True, "users": self.users})
        if path == "/api/admin/users" and method == "POST":
            body = json.loads(request.content)
            if any(u["username"].lower() == body["username"].lower() for u in self.users):
                return httpx.Response(409, json={"success": False, "error": "taken"})
            user = {"id": len(self.users) + 1, "username": body["username"], "email": body["email"],
                    "fullName": body["fullName"], "role": body["role"], "isActive": True, "isDeleted": False}
            self.users.append(user)
            return httpx.Response(201, json={"success": True, "user": user})
        if path.startswith("/api/admin/users/") and method == "PATCH":
            user = next(u for u in self.users if u["id"] == int(path.rsplit("/", 1)[1]))
            user.update(json.loads(request.content))
            return httpx.Response(200, json={"success": True, "user": user})
        if path == "/user_index.html":
            return httpx.Response(200, text=PAGE, headers={"content-type": "text/html; charset=utf-8"})
        return httpx.Response(200, json={
            "success": True, "path": path, "query": str(request.url.query, "ascii") if request.url.query else "",
            "userName": request.headers.get("X-User-Name"), "userRole": request.headers.get("X-User-Role"),
            "authorization": request.headers.get("Authorization"), "session": request.headers.get("X-Session-Token"),
            "body": request.content.decode() or None,
        })

    def calls(self, method: str, path: str) -> int:
        return sum(1 for r in self.requests if r.method == method and r.url.path == path)


@pytest.fixture
def fake(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "project_tracker_url", "http://tracker.test")
    monkeypatch.setattr(s, "project_tracker_api_key", KEY)
    f = FakeTracker()
    tracker.set_client(httpx.AsyncClient(transport=httpx.MockTransport(f), base_url="http://tracker.test"))
    yield f
    tracker.set_client(None)


def test_disabled_without_configuration(user_client):
    assert user_client.get(f"{BASE}/status").json() == {"enabled": False}
    assert user_client.get(f"{BASE}/session").json()["error"]["code"] == "tracker_disabled"
    assert user_client.get(f"{BASE}/app/user_index.html").status_code == 404


def test_first_visit_creates_a_regular_tracker_account(fake, user_client):
    assert user_client.get(f"{BASE}/status").json() == {"enabled": True}
    r = user_client.get(f"{BASE}/session")
    assert r.status_code == 200, r.text
    assert r.json() == {"username": "tech", "fullName": "Tech User", "role": "regular",
                        "appUrl": f"{BASE}/app/", "homePage": "user_index.html"}
    created = fake.users[-1]
    assert created["email"] == "tech@example.com" and created["role"] == "regular"

    user_client.get(f"{BASE}/session")
    user_client.get(f"{BASE}/app/api/projects")
    assert fake.calls("POST", "/api/admin/users") == 1  # cached and linked: created once
    with SessionLocal() as s:
        link = s.query(ProjectTrackerAccount).one()
        assert link.tracker_username == "tech" and link.created is True


def test_username_collision_and_epm_admin_gets_admin_role(fake, admin_client):
    r = admin_client.get(f"{BASE}/session").json()
    # "admin" is taken in the tracker, so the next free name is used.
    assert r["username"] == "admin-2" and r["role"] == "admin"
    assert fake.users[-1]["role"] == "admin"


def test_links_existing_account_by_email_promotes_but_never_demotes(fake, client):
    make_user("engineer@example.org", role="admin", name="Lead Engineer")
    assert login(client, "engineer@example.org").status_code == 200
    r = client.get(f"{BASE}/session").json()
    assert r["username"] == "engineer" and r["role"] == "admin"
    assert fake.users[1]["role"] == "admin" and fake.calls("POST", "/api/admin/users") == 0

    # An EPM regular user linked to an existing tracker admin keeps that tracker role,
    # but EPM still treats them as regular.
    make_user("owner@example.org", role="user", name="Owner")
    with ApiClient(app) as c:
        assert login(c, "owner@example.org").status_code == 200
        assert c.get(f"{BASE}/session").json()["role"] == "regular"
        assert fake.users[0]["role"] == "admin"
        assert c.get(f"{BASE}/app/api/projects").json()["userRole"] == "regular"
        assert c.get(f"{BASE}/app/api/admin/users").status_code == 403


def test_proxy_swaps_browser_credentials_for_the_mapped_account(fake, user_client):
    r = user_client.get(f"{BASE}/app/api/projects?status=active", headers={
        "X-API-Key": "sk_live_stolen", "Authorization": "Bearer epm-session", "X-Session-Token": "epm-session",
        "X-User-Name": "admin", "X-User-Role": "admin",
    })
    body = r.json()
    assert body["path"] == "/api/projects" and body["query"] == "status=active"
    assert body["userName"] == "tech" and body["userRole"] == "regular"
    assert body["authorization"] is None and body["session"] is None
    assert fake.requests[-1].headers["X-API-Key"] == KEY


def test_pages_get_the_bootstrap_but_never_the_key(fake, user_client):
    r = user_client.get(f"{BASE}/app/user_index.html")
    assert r.status_code == 200 and r.headers["content-type"] == "text/html; charset=utf-8"
    html = r.text
    assert html.index("data-epm-bootstrap") < html.index("<title>")  # runs before the tracker's scripts
    assert '"username": "tech"' in html and '"role": "regular"' in html
    assert KEY not in html
    assert r.headers["X-Frame-Options"] == "SAMEORIGIN"
    assert r.headers["Cache-Control"] == "no-store"


def test_writes_need_the_epm_csrf_token_even_with_a_bearer_header(fake, user_client):
    r = user_client.post(f"{BASE}/app/api/projects", json={"name": "P1"},
                         headers={"Authorization": "Bearer epm-session", "X-CSRF-Token": "wrong"})
    assert r.status_code == 403 and r.json()["success"] is False
    r = user_client.post(f"{BASE}/app/api/projects", json={"name": "P1"})  # ApiClient sends the real token
    assert r.status_code == 200 and json.loads(r.json()["body"]) == {"name": "P1"}


def test_role_and_sign_in_rules(fake, user_client):
    r = user_client.get(f"{BASE}/app/admin_dashboard.html", follow_redirects=False)
    assert r.status_code == 302 and r.headers["location"] == f"{BASE}/app/user_index.html"
    assert user_client.get(f"{BASE}/app/api/admin/users").status_code == 403
    assert user_client.get(f"{BASE}/app/api/audit_logs").status_code == 403
    assert user_client.put(f"{BASE}/app/api/settings/homepage", json={"visible": False}).status_code == 403
    assert user_client.get(f"{BASE}/app/api/settings/homepage").status_code == 200
    r = user_client.get(f"{BASE}/app/login.html?redirect=gantt_chart.html", follow_redirects=False)
    assert r.headers["location"] == f"{BASE}/app/gantt_chart.html"
    for path in ("api/auth/login", "api/auth/logout", "api/auth/change-password"):
        assert user_client.post(f"{BASE}/app/{path}", json={}).status_code == 403


def test_admins_reach_admin_pages(fake, admin_client):
    r = admin_client.get(f"{BASE}/app/api/admin/users")
    assert r.status_code == 200
    assert fake.requests[-1].headers["X-User-Role"] == "admin"


def test_unauthenticated_and_api_key_callers(fake, client, admin_client):
    r = client.get(f"{BASE}/app/api/projects")
    assert r.status_code == 401 and r.headers["X-EPM-Auth"] == "required" and r.json()["success"] is False
    r = client.get(f"{BASE}/app/user_index.html")
    assert r.status_code == 401 and "epm-tracker:auth-required" in r.text

    key = admin_client.post("/api/v1/api-keys", json={"name": "k", "scope": "admin"}).json()["key"]
    with ApiClient(app) as c:
        c.headers["X-API-Key"] = key
        assert c.get(f"{BASE}/session").json()["error"]["code"] == "session_required"
        assert c.get(f"{BASE}/app/api/projects").status_code == 401  # the proxy only accepts the EPM session


def test_deactivated_tracker_account_is_refused(fake, user_client):
    user_client.get(f"{BASE}/session")
    fake.users[-1]["isActive"] = False
    tracker.reset_cache()
    r = user_client.get(f"{BASE}/session")
    assert r.status_code == 403 and r.json()["error"]["code"] == "tracker_access_denied"
    assert user_client.get(f"{BASE}/app/api/projects").status_code == 403


def test_bad_paths_and_unreachable_tracker(fake, user_client):
    assert user_client.get(f"{BASE}/app/docs").status_code == 404
    assert user_client.get(f"{BASE}/app/users").status_code == 404  # legacy, unauthenticated tracker routes
    assert user_client.get(f"{BASE}/app/images/..%2F..%2Fapp.py").status_code in (400, 404)
    fake.down = True
    tracker.reset_cache()
    r = user_client.get(f"{BASE}/session")
    assert r.status_code == 502 and r.json()["error"]["code"] == "tracker_unavailable"
