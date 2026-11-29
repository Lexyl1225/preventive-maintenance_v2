"""API keys for external integrations (admin only, and only from a signed-in session).

    GET    /api-keys              list every key (masked)
    POST   /api-keys              create a key; the full value is returned once
    POST   /api-keys/{id}/revoke  stop a key working (kept for the record)
    DELETE /api-keys/{id}         delete a revoked or expired key permanently
"""

from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Query, Request, Response, status
from sqlalchemy import func, or_, select

from app.api.deps import DB, SessionAdmin, client_ip
from app.core.errors import AppError, NotFound
from app.core.security import new_api_key, utcnow
from app.models import ApiKey
from app.schemas import ApiKeyCreatedOut, ApiKeyCreateIn, ApiKeyOut, Page
from app.services.audit import audit

router = APIRouter(prefix="/api-keys", tags=["api-keys"])


def _get(db, key_id: int) -> ApiKey:
    k = db.get(ApiKey, key_id)
    if not k:
        raise NotFound("API key not found.")
    return k


@router.get("", response_model=Page[ApiKeyOut], summary="List API keys")
def list_api_keys(
    admin: SessionAdmin, db: DB,
    status_: Literal["active", "all"] = Query("all", alias="status"),
    page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200, alias="pageSize"),
):
    """API keys, newest first. Key values are masked; the full key is only shown when it is created."""
    stmt = select(ApiKey)
    if status_ == "active":
        stmt = stmt.where(ApiKey.revoked_at.is_(None), or_(ApiKey.expires_at.is_(None), ApiKey.expires_at > utcnow()))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(ApiKey.revoked_at.is_not(None), ApiKey.id.desc()).offset((page - 1) * page_size).limit(page_size)
    ).unique().all()
    return Page(items=[ApiKeyOut.model_validate(k) for k in rows], total=total, page=page, page_size=page_size)


@router.post("", response_model=ApiKeyCreatedOut, status_code=status.HTTP_201_CREATED, summary="Create an API key")
def create_api_key(body: ApiKeyCreateIn, admin: SessionAdmin, request: Request, db: DB):
    """Create a key that acts as **you**, limited to the chosen scope.

    The response's `key` is the only time the full value is available. Only a SHA-256 hash is stored.
    """
    raw, digest = new_api_key()
    k = ApiKey(
        name=body.name, key_hash=digest, prefix=raw[:10], last_four=raw[-4:], scope=body.scope, user_id=admin.id,
        expires_at=utcnow() + timedelta(days=body.expires_in_days) if body.expires_in_days else None,
    )
    db.add(k)
    db.flush()
    audit(db, "api_key.created", user=admin, entity_type="api_key", entity_id=k.id,
          details={"name": body.name, "scope": body.scope, "expiresInDays": body.expires_in_days}, ip=client_ip(request))
    db.commit()
    db.refresh(k)
    return ApiKeyCreatedOut.model_validate({**ApiKeyOut.model_validate(k).model_dump(), "key": raw})


@router.post("/{key_id}/revoke", response_model=ApiKeyOut, summary="Revoke an API key")
def revoke_api_key(key_id: int, admin: SessionAdmin, request: Request, db: DB):
    """The key stops working immediately. It stays listed (as revoked) until deleted."""
    k = _get(db, key_id)
    if k.revoked_at is None:
        k.revoked_at = utcnow()
        k.revoked_by_id = admin.id
        audit(db, "api_key.revoked", user=admin, entity_type="api_key", entity_id=k.id,
              details={"name": k.name}, ip=client_ip(request))
        db.commit()
    return k


@router.delete("/{key_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a revoked or expired API key")
def delete_api_key(key_id: int, admin: SessionAdmin, request: Request, db: DB):
    """Permanently removes the key from the list. Active keys must be revoked first."""
    k = _get(db, key_id)
    if k.status == "active":
        raise AppError("Revoke this key before deleting it.", code="key_active", status_code=409)
    audit(db, "api_key.deleted", user=admin, entity_type="api_key", entity_id=k.id,
          details={"name": k.name}, ip=client_ip(request))
    db.delete(k)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
