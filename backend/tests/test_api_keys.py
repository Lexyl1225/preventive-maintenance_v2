from datetime import timedelta

from app.core.security import utcnow
from app.db import SessionLocal
from app.main import app
from app.models import ApiKey
from tests.conftest import ApiClient, login, make_user

RECORD = {"task": "Thermal scan of main panel", "branchCode": "BR-1"}


def _create(admin_client, **body):
    r = admin_client.post("/api/v1/api-keys", json={"name": "Integration", **body})
    assert r.status_code == 201, r.text
    return r.json()


def _key_client(key: str, header: str = "X-API-Key") -> ApiClient:
    """A client with no session cookies at all: only the key authenticates."""
    c = ApiClient(app)
    c.headers[header] = key if header == "X-API-Key" else f"Bearer {key}"
    return c


def test_create_returns_full_key_once_and_lists_masked(admin_client):
    created = _create(admin_client, scope="read")
    key = created["key"]
    assert key.startswith("epm_") and len(key) > 40
    assert created["status"] == "active" and created["ownerName"] == "Admin"
    assert created["maskedKey"].startswith(key[:10]) and created["maskedKey"].endswith(key[-4:])

    listed = admin_client.get("/api/v1/api-keys").json()["items"]
    assert len(listed) == 1 and "key" not in listed[0]
    assert key not in str(listed)
    with SessionLocal() as s:  # only the hash is stored
        assert s.query(ApiKey).one().key_hash != key


def test_read_key_can_read_but_not_write(admin_client):
    key = _create(admin_client, scope="read")["key"]
    with _key_client(key) as c:
        r = c.get("/api/v1/maintenance")
        assert r.status_code == 200, r.text
        assert c.get("/api/v1/auth/me").json()["email"] == "admin@example.com"
        r = c.post("/api/v1/maintenance", json=RECORD)
        assert r.status_code == 403 and r.json()["error"]["code"] == "insufficient_scope"


def test_write_key_creates_records_without_csrf_or_login(admin_client):
    key = _create(admin_client, scope="write")["key"]
    with _key_client(key) as c:
        r = c.post("/api/v1/maintenance", json=RECORD)
        assert r.status_code == 201, r.text
        assert r.json()["createdByName"] == "Admin"
        # Bearer form works too.
    with _key_client(key, header="Authorization") as c:
        assert c.get(f"/api/v1/maintenance/{r.json()['id']}").status_code == 200


def test_write_key_has_no_admin_powers_even_for_admin_owner(admin_client):
    key = _create(admin_client, scope="write")["key"]
    rec = admin_client.post("/api/v1/maintenance", json=RECORD).json()
    with _key_client(key) as c:
        assert c.get("/api/v1/users").status_code == 403
        assert c.delete(f"/api/v1/maintenance/{rec['id']}").status_code == 403
        assert c.get("/api/v1/maintenance", params={"deleted": True}).status_code == 403


def test_admin_key_can_do_admin_actions(admin_client):
    key = _create(admin_client, scope="admin")["key"]
    rec = admin_client.post("/api/v1/maintenance", json=RECORD).json()
    with _key_client(key) as c:
        assert c.get("/api/v1/users").status_code == 200
        assert c.delete(f"/api/v1/maintenance/{rec['id']}").status_code == 204


def test_keys_cannot_manage_keys_or_passwords(admin_client):
    key = _create(admin_client, scope="admin")["key"]
    with _key_client(key) as c:
        for r in (c.get("/api/v1/api-keys"), c.post("/api/v1/api-keys", json={"name": "x"}),
                  c.post("/api/v1/auth/change-password", json={"currentPassword": "a", "newPassword": "b" * 10})):
            assert r.status_code == 403 and r.json()["error"]["code"] == "session_required"


def test_revoked_expired_invalid_and_disabled_owner(admin_client):
    created = _create(admin_client, scope="read")
    with _key_client(created["key"]) as c:
        assert c.get("/api/v1/maintenance").status_code == 200
        assert admin_client.post(f"/api/v1/api-keys/{created['id']}/revoke").json()["status"] == "revoked"
        r = c.get("/api/v1/maintenance")
        assert r.status_code == 401 and r.json()["error"]["code"] == "api_key_revoked"

    expiring = _create(admin_client, scope="read", expiresInDays=1)
    with SessionLocal() as s:
        s.get(ApiKey, expiring["id"]).expires_at = utcnow() - timedelta(minutes=1)
        s.commit()
    with _key_client(expiring["key"]) as c:
        assert c.get("/api/v1/maintenance").json()["error"]["code"] == "api_key_expired"

    with _key_client("epm_not-a-real-key") as c:
        assert c.get("/api/v1/maintenance").json()["error"]["code"] == "invalid_api_key"

    # A key stops working when its owner is deactivated.
    other = make_user("admin2@example.com", role="admin", name="Second Admin")
    with ApiClient(app) as c2:
        assert login(c2, "admin2@example.com").status_code == 200
        key = _create(c2, scope="read")["key"]
    admin_client.patch(f"/api/v1/users/{other.id}", json={"isActive": False})
    with _key_client(key) as c:
        assert c.get("/api/v1/maintenance").json()["error"]["code"] == "account_disabled"


def test_last_used_is_recorded(admin_client):
    created = _create(admin_client, scope="read")
    assert created["lastUsedAt"] is None
    with _key_client(created["key"]) as c:
        c.get("/api/v1/stats/dashboard")
    item = admin_client.get("/api/v1/api-keys").json()["items"][0]
    assert item["lastUsedAt"] is not None and item["lastUsedIp"]


def test_delete_requires_revocation_and_is_audited(admin_client):
    created = _create(admin_client)
    r = admin_client.delete(f"/api/v1/api-keys/{created['id']}")
    assert r.status_code == 409 and r.json()["error"]["code"] == "key_active"
    admin_client.post(f"/api/v1/api-keys/{created['id']}/revoke")
    assert admin_client.delete(f"/api/v1/api-keys/{created['id']}").status_code == 204
    assert admin_client.get("/api/v1/api-keys").json()["total"] == 0
    actions = [a["action"] for a in admin_client.get("/api/v1/audit", params={"action": "api_key"}).json()["items"]]
    assert actions == ["api_key.deleted", "api_key.revoked", "api_key.created"]


def test_list_filters_active(admin_client):
    keep = _create(admin_client)
    gone = _create(admin_client)
    admin_client.post(f"/api/v1/api-keys/{gone['id']}/revoke")
    active = admin_client.get("/api/v1/api-keys", params={"status": "active"}).json()
    assert active["total"] == 1 and active["items"][0]["id"] == keep["id"]
    assert admin_client.get("/api/v1/api-keys").json()["total"] == 2


def test_non_admin_cannot_manage_keys(user_client):
    assert user_client.get("/api/v1/api-keys").status_code == 403
    assert user_client.post("/api/v1/api-keys", json={"name": "x"}).status_code == 403


def test_openapi_documents_api_key_auth(client):
    spec = client.get("/api/openapi.json").json()
    assert "ApiKey" in spec["components"]["securitySchemes"]
    op = spec["paths"]["/api/v1/maintenance"]["get"]
    assert {"ApiKey": []} in op["security"]
    assert op["responses"]["401"]["content"]["application/json"]["schema"]["$ref"].endswith("/ErrorOut")
