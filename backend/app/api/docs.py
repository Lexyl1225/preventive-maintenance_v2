"""OpenAPI metadata for the interactive docs at /api/docs: overview, tag descriptions, shared error responses."""

from typing import Any

from app.schemas import ErrorOut

API_DESCRIPTION = """
REST API for the **EPM System** (Electrical Preventive Maintenance). Everything the web app does goes
through this API, so you can build your own frontend, reports or integrations on top of it.

## Authentication

Create an API key as an administrator under **Administration → API Keys**, then send it with every request:

```http
GET /api/v1/maintenance?pageSize=20 HTTP/1.1
X-API-Key: epm_your_key_here
```

`Authorization: Bearer epm_your_key_here` works too. No sign-in is needed. Click **Authorize** above to try
endpoints from this page.

| Scope   | Allows |
|---------|--------|
| `read`  | `GET` requests only |
| `write` | Reading, plus creating and editing records and uploading files. No admin-only actions |
| `admin` | Everything the key's owner can do, including deletes, archiving and user management |

A key acts as the administrator who created it. It stops working when it is revoked, when it expires,
or when its owner's account is deactivated. Managing API keys and changing passwords always require a
signed-in session, never a key.

**Keep keys secret.** Call the API from a server or a backend-for-frontend. Don't ship a key inside
browser or mobile code.

The web app itself uses httpOnly session cookies (`POST /auth/login`), with a CSRF header on writes.

## Conventions

* **JSON uses camelCase** (`branchCode`, `performedOn`). Dates are `YYYY-MM-DD`; timestamps are ISO 8601 UTC.
* **Lists are paginated**: `?page=1&pageSize=25` returns `{items, total, page, pageSize}`.
* **Deletes are soft**: deleted records can be restored by an admin (`POST /{id}/restore`).
  Archived records are read-only until they are unarchived.
* **Errors** always use one envelope with a stable `code`:

```json
{"error": {"code": "validation_error", "message": "Some fields are invalid.",
           "details": [{"field": "task", "message": "Field required"}]}}
```

## Rate limits

Each API key may make **600 requests per minute** by default (`API_KEY_RATE_LIMIT`). Too many invalid keys
from one IP are also throttled. Over the limit you get `429 rate_limited`, with a `Retry-After` header.
"""

TAGS: list[dict[str, Any]] = [
    {"name": "auth", "description": "Session sign-in for the web app (cookies), password reset and the "
                                    "current user. `GET /auth/me` also tells an API key client which account it acts as."},
    {"name": "maintenance", "description": "Preventive maintenance records: the core work log, with due "
                                           "tracking, CSV export and archiving."},
    {"name": "uploads", "description": "Photos and videos attached to maintenance records. Upload with "
                                       "`multipart/form-data`; files are only served to authenticated callers."},
    {"name": "load-balancing", "description": "Panel load balancing tests. Phase totals and kVA are calculated "
                                              "by the server from `loads` and the circuit type."},
    {"name": "megger", "description": "Insulation resistance (megger) test sheets."},
    {"name": "checklists", "description": "PM checklists, by category, with ok / not ok / n/a results per item."},
    {"name": "bill-of-materials", "description": "Bills of Materials raised from a PM checklist: edit, finalize (which "
                                    "e-mails the PDF to the store) and download the PDF."},
    {"name": "service-reports", "description": "Electrical Service Reports covering specific electrical work, "
                                               "preventive maintenance references, troubleshooting, hours, manpower, "
                                               "time logs, signatories with e-signature, and Trash soft-delete."},
    {"name": "store-lists", "description": "Store lists. Admins see every list; regular users see only "
                                           "the lists shared with them."},
    {"name": "stats", "description": "Dashboard figures and per-technician counts."},
    {"name": "users", "description": "User accounts (admin only)."},
    {"name": "project-tracker", "description": "The Project Tracker app, embedded in EPM. Every signed-in user "
                                               "acts as a linked tracker account whose role follows their EPM role."},
    {"name": "audit", "description": "Security and change history (admin only)."},
    {"name": "api-keys", "description": "Create and revoke API keys. Admin only, and only from a signed-in "
                                        "session: an API key can't be used to manage keys."},
    {"name": "health", "description": "Liveness and database or migration status. No authentication."},
]


def _error(description: str, code: str, message: str, details: Any = None) -> dict[str, Any]:
    example: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        example["details"] = details
    return {"model": ErrorOut, "description": description,
            "content": {"application/json": {"example": {"error": example}}}}


# Added to every /api/v1 operation. Overriding 422 also replaces FastAPI's default
# validation schema, which doesn't match the real error envelope.
COMMON_RESPONSES: dict[int | str, dict[str, Any]] = {
    401: _error("Missing, invalid, revoked or expired credentials.", "invalid_api_key", "Invalid API key."),
    403: _error("Authenticated, but not allowed (role or API key scope).", "insufficient_scope",
                "This API key is read-only."),
    404: _error("The resource doesn't exist, or isn't visible to you.", "not_found", "Record not found."),
    422: _error("The request body or query parameters are invalid.", "validation_error", "Some fields are invalid.",
                [{"field": "task", "message": "Field required"}]),
    429: _error("Rate limit exceeded. Wait for `Retry-After` seconds.", "rate_limited",
                "API key rate limit exceeded. Please slow down.", {"retryAfter": 12}),
}

SWAGGER_UI_PARAMETERS = {
    "persistAuthorization": True,   # keep the API key across page reloads
    "displayRequestDuration": True,
    "filter": True,
    "docExpansion": "list",
    "defaultModelsExpandDepth": 0,
    "tryItOutEnabled": True,
}
