from tests.conftest import ApiClient, app, login, make_user

BASE = "/api/v1/service-reports"

TINY_PNG = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def _sample_payload(**overrides):
    data = {
        "reportNumber": "SR-20261207093000",
        "serviceDate": "2026-12-07",
        "branchName": "TOMSWORLD",
        "branchCode": "TW-01",
        "company": "Tom's World Philippines Corporation",
        "location": "SM North EDSA",
        "specificServices": {
            "installReplaceRepair": {
                "enabled": True,
                "actions": ["Replacement", "Repair"],
                "items": ["Panel Board", "Circuit Breaker", "Others"],
                "othersText": "Main breaker busbar lug",
            },
            "rewiring": {
                "enabled": True,
                "items": ["Power Lines", "Others"],
                "othersText": "Sub-feeder conduit",
            },
            "others": {"enabled": True, "text": "Installed breaker directory sticker"},
        },
        "generalServices": {
            "preventiveMaintenance": {
                "checklist": {"enabled": True, "recordId": 1, "refNumber": "PM-20261207101010", "label": "TOMSWORLD"},
                "loadBalancing": {"enabled": True, "recordId": 2, "refNumber": "LB-20261207-101010", "label": "Main Panel"},
                "meggerTest": {"enabled": False, "recordId": None, "refNumber": "", "label": ""},
            },
            "troubleshooting": {
                "powerSupplyCircuit": {"enabled": True, "remarks": "Tightened loose neutral terminal"},
                "lightingCircuit": {"enabled": False, "remarks": ""},
                "cctvCat6Cable": {"enabled": True, "remarks": "Re-crimped RJ45 on cam #4"},
                "smdLedStrips": {"enabled": False, "remarks": ""},
                "others": {"enabled": True, "label": "Timer relay", "remarks": "Reset 24hr schedule"},
            },
        },
        "timeStarted": "8:30 am",
        "timeCompleted": "11:45 PM",
        "performedBy": "Johnny Austria / Joseph Cristal Jr",
        "approvedByName": "Engr. Santos",
        "preparedSignature": TINY_PNG,
        "approvedSignature": TINY_PNG,
        "overallRemarks": "All circuits restored and verified.",
    }
    data.update(overrides)
    return data


def test_service_report_crud_and_auto_logs(user_client):
    r = user_client.post(BASE, json=_sample_payload())
    assert r.status_code == 201, r.text
    rec = r.json()
    assert rec["reportNumber"] == "SR-20261207093000"
    assert rec["timeStarted"] == "08:30 AM"
    assert rec["timeCompleted"] == "11:45 PM"
    # Auto-filled Time Logs & Prepared by from current user
    assert rec["loggedByName"] == "Tech User"
    assert rec["loggedAt"] is not None
    assert rec["preparedBy"] == "Tech User"
    assert rec["hasSignature"] is True
    assert rec["approvedSignature"] == TINY_PNG
    assert rec["preparedSignature"] == TINY_PNG
    assert set(rec["serviceTags"]) == {
        "Install / Replace / Repair",
        "Re-wiring",
        "Other Electrical",
        "PM Checklist",
        "Load Balancing",
        "Troubleshooting",
    }

    # List summary omits raw signature blob but keeps hasSignature + tags
    lst = user_client.get(BASE).json()
    assert lst["total"] == 1
    assert lst["items"][0]["hasSignature"] is True
    assert "approvedSignature" not in lst["items"][0]
    assert "preparedSignature" not in lst["items"][0]

    # Search works
    assert user_client.get(BASE, params={"q": "TOMSWORLD"}).json()["total"] == 1
    assert user_client.get(BASE, params={"q": "nonexistent"}).json()["total"] == 0

    # Update preserves loggedAt & loggedByName
    upd = user_client.put(f"{BASE}/{rec['id']}", json=_sample_payload(branchName="Funhouse", timeStarted="09:00 AM"))
    assert upd.status_code == 200, upd.text
    u = upd.json()
    assert u["branchName"] == "Funhouse"
    assert u["timeStarted"] == "09:00 AM"
    assert u["loggedAt"] == rec["loggedAt"]
    assert u["loggedByName"] == "Tech User"


def test_service_report_trash_and_admin_restore(user_client):
    rec = user_client.post(BASE, json=_sample_payload()).json()
    rid = rec["id"]

    # Regular user can soft-delete into Trash
    assert user_client.delete(f"{BASE}/{rid}").status_code == 204
    assert user_client.get(BASE).json()["total"] == 0

    # Report appears in Trash folder with deletedByName
    trash = user_client.get(BASE, params={"deleted": True}).json()
    assert trash["total"] == 1
    assert trash["items"][0]["id"] == rid
    assert trash["items"][0]["deletedByName"] == "Tech User"

    # Regular user CANNOT restore from Trash
    assert user_client.post(f"{BASE}/{rid}/restore").status_code == 403

    # Admin CAN restore back to main Service Report folder
    make_user("admin@example.com", role="admin", name="Admin Lead")
    admin = ApiClient(app)
    login(admin, "admin@example.com")
    restored = admin.post(f"{BASE}/{rid}/restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["deletedAt"] is None
    assert restored.json()["deletedByName"] is None
    assert user_client.get(BASE).json()["total"] == 1
    assert user_client.get(BASE, params={"deleted": True}).json()["total"] == 0


def test_service_report_approvers_and_validation(user_client):
    admin_user = make_user("chief@example.com", role="admin", name="Chief Engineer")
    approvers = user_client.get(f"{BASE}/approvers")
    assert approvers.status_code == 200
    assert any(a["id"] == admin_user.id and a["fullName"] == "Chief Engineer" for a in approvers.json())

    # Picking an admin account resolves approvedByName automatically when omitted
    r = user_client.post(BASE, json=_sample_payload(approvedByUserId=admin_user.id, approvedByName=""))
    assert r.status_code == 201, r.text
    assert r.json()["approvedByName"] == "Chief Engineer"

    # Reject invalid 12h time
    assert user_client.post(BASE, json=_sample_payload(timeStarted="23:15")).status_code == 422
    # Reject >4 technicians
    assert user_client.post(BASE, json=_sample_payload(performedBy="A / B / C / D / E")).status_code == 422
    # Reject non-image / SVG data URL for signature
    assert user_client.post(BASE, json=_sample_payload(approvedSignature="data:image/svg+xml;base64,PHN2Zz4=")).status_code == 422
    assert user_client.post(BASE, json=_sample_payload(preparedSignature="data:image/svg+xml;base64,PHN2Zz4=")).status_code == 422


def test_service_report_multiple_pm_references(user_client):
    payload = _sample_payload(
        generalServices={
            "preventiveMaintenance": {
                "checklist": {
                    "enabled": True,
                    "items": [
                        {"recordId": 10, "refNumber": "PM-2026120901", "label": "Branch A"},
                        {"recordId": 11, "refNumber": "PM-2026120902", "label": "Branch B"},
                    ],
                },
                "loadBalancing": {
                    "enabled": True,
                    "items": [
                        {"recordId": 20, "refNumber": "LB-20261209-01", "label": "Panel LP-1"},
                        {"recordId": 21, "refNumber": "LB-20261209-02", "label": "Panel PP-1"},
                        {"recordId": None, "refNumber": "LB-MANUAL-03", "label": ""},
                    ],
                },
                "meggerTest": {
                    "enabled": True,
                    "items": [
                        {"recordId": 30, "refNumber": "MTR-2026120901", "label": "Main Feeder"},
                        {"recordId": 31, "refNumber": "MTR-2026120902", "label": "Sub Feeder"},
                    ],
                },
            },
            "troubleshooting": {},
        }
    )
    r = user_client.post(BASE, json=payload)
    assert r.status_code == 201, r.text
    rec = r.json()
    pm = rec["generalServices"]["preventiveMaintenance"]
    assert len(pm["checklist"]["items"]) == 2
    assert len(pm["loadBalancing"]["items"]) == 3
    assert len(pm["meggerTest"]["items"]) == 2
    # Primary legacy fields mirror the first entry
    assert pm["checklist"]["refNumber"] == "PM-2026120901"
    assert pm["loadBalancing"]["refNumber"] == "LB-20261209-01"
    assert pm["meggerTest"]["refNumber"] == "MTR-2026120901"
    # Summary tags include counts when >1
    assert "PM Checklist (2)" in rec["serviceTags"]
    assert "Load Balancing (3)" in rec["serviceTags"]
    assert "Megger Test (2)" in rec["serviceTags"]


def test_service_report_per_item_irr_types_and_multiple_others(user_client):
    payload = _sample_payload(
        specificServices={
            "installReplaceRepair": {
                "enabled": True,
                "actions": [],
                "items": ["Panel Board", "Domelight", "Others"],
                "itemTypes": {
                    "Panel Board": "Installation",
                    "Domelight": "Repair",
                    "Switch": "Replacement",  # unselected item should be pruned
                },
                "otherItems": [
                    {"name": "Magnetic contactor", "action": "Replacement"},
                    {"name": "Wall outlet", "action": "Installation"},
                    {"name": "   ", "action": "Repair"},  # blank row should be pruned
                ],
                "othersText": "",
            },
            "rewiring": {"enabled": False, "items": [], "othersText": ""},
            "others": {"enabled": False, "text": ""},
        }
    )
    r = user_client.post(BASE, json=payload)
    assert r.status_code == 201, r.text
    irr = r.json()["specificServices"]["installReplaceRepair"]
    assert irr["itemTypes"] == {"Panel Board": "Installation", "Domelight": "Repair"}
    assert irr["otherItems"] == [
        {"name": "Magnetic contactor", "action": "Replacement"},
        {"name": "Wall outlet", "action": "Installation"},
    ]
    assert irr["othersText"] == "Magnetic contactor, Wall outlet"
    assert irr["actions"] == ["Installation", "Replacement", "Repair"]


