"""Service Reports REST endpoints: CRUD, admin approver list, Trash soft-delete, and admin-only restore."""

from datetime import date
from typing import Any

from fastapi import APIRouter, Query, Request, Response, status
from sqlalchemy import select

from app.api.deps import DB, AdminUser, CurrentUser, client_ip
from app.core.errors import AppError
from app.core.security import utcnow
from app.models import ROLE_ADMIN, ServiceReport, User
from app.schemas import (
    ApproverOut,
    Page,
    ServiceReportIn,
    ServiceReportOut,
    ServiceReportSummaryOut,
)
from app.services.audit import audit
from app.services.records import RecordResource

router = APIRouter(prefix="/service-reports", tags=["service-reports"])

resource = RecordResource(
    ServiceReport,
    entity="service_report",
    label="Service report",
    search_columns=["report_number", "branch_name", "branch_code", "company", "location", "performed_by", "prepared_by", "approved_by_name"],
    date_column="service_date",
    order_by=[ServiceReport.saved_at.desc(), ServiceReport.id.desc()],
)


def _to_data(db: DB, body: ServiceReportIn, user: User, *, is_create: bool) -> dict[str, Any]:
    data = body.model_dump(exclude={"specific_services", "general_services"})
    data["specific_services"] = body.specific_services.model_dump(by_alias=True)
    data["general_services"] = body.general_services.model_dump(by_alias=True)

    # Resolve selectable admin approver if an account id was chosen.
    if body.approved_by_user_id is not None:
        approver = db.get(User, body.approved_by_user_id)
        if not approver or not approver.is_active or approver.role != ROLE_ADMIN:
            raise AppError("Selected approver must be an active administrator account.", code="invalid_approver", status_code=422)
        if not data.get("approved_by_name"):
            data["approved_by_name"] = approver.full_name or approver.email

    if is_create:
        now = utcnow()
        data["logged_at"] = now
        data["logged_by_id"] = user.id
        data["prepared_by"] = user.full_name or user.email
        data["saved_at"] = now
    else:
        # Keep original prepared_by if omitted on edit, never overwrite time logs.
        if not data.get("prepared_by"):
            data.pop("prepared_by", None)
        data["saved_at"] = utcnow()

    return data


@router.get("/approvers", response_model=list[ApproverOut], summary="List admin approvers",
            description="Active administrator accounts available in the 'Approved by' dropdown.")
def list_approvers(user: CurrentUser, db: DB):
    rows = db.scalars(
        select(User)
        .where(User.role == ROLE_ADMIN, User.is_active.is_(True))
        .order_by(User.full_name, User.email)
    ).all()
    return [ApproverOut.model_validate(u) for u in rows]


@router.get("", response_model=Page[ServiceReportSummaryOut], summary="List service reports",
            description="Summaries only; fetch one by id for the full report. `deleted=true` lists the Trash folder.")
def list_service_reports(
    user: CurrentUser, db: DB,
    q: str | None = Query(None, max_length=100),
    date_from: date | None = Query(None, alias="dateFrom"),
    date_to: date | None = Query(None, alias="dateTo"),
    deleted: bool = False,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200, alias="pageSize"),
):
    stmt = resource.filtered(q=q, date_from=date_from, date_to=date_to, deleted=deleted)
    order = [ServiceReport.deleted_at.desc(), ServiceReport.id.desc()] if deleted else None
    rows, total = resource.paginate(db, stmt, page=page, page_size=page_size, order=order)
    return Page(items=[ServiceReportSummaryOut.model_validate(r) for r in rows], total=total, page=page, page_size=page_size)


@router.get("/{record_id}", response_model=ServiceReportOut, summary="Get a service report")
def get_service_report(record_id: int, user: CurrentUser, db: DB):
    return resource.get(db, record_id, allow_deleted=True)


@router.post("", response_model=ServiceReportOut, status_code=status.HTTP_201_CREATED, summary="Create a service report")
def create_service_report(body: ServiceReportIn, user: CurrentUser, request: Request, db: DB):
    data = _to_data(db, body, user, is_create=True)
    return resource.create(db, user, data, client_ip(request))


@router.put("/{record_id}", response_model=ServiceReportOut, summary="Update a service report")
def update_service_report(record_id: int, body: ServiceReportIn, user: CurrentUser, request: Request, db: DB):
    data = _to_data(db, body, user, is_create=False)
    return resource.update(db, user, record_id, data, client_ip(request))


@router.delete("/{record_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Move a service report to Trash",
               description="Soft delete: moves the report to the Trash folder where an administrator can restore it.")
def delete_service_report(record_id: int, user: CurrentUser, request: Request, db: DB):
    def _stamp_deleter(row: ServiceReport) -> None:
        row.deleted_by_id = user.id

    resource.soft_delete(db, user, record_id, client_ip(request), on_delete=_stamp_deleter)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{record_id}/restore", response_model=ServiceReportOut, summary="Restore a service report from Trash",
             description="**Admin only.** Returns a soft-deleted service report to the main Service Report folder.")
def restore_service_report(record_id: int, admin: AdminUser, request: Request, db: DB):
    row = resource.get(db, record_id, allow_deleted=True)
    row.deleted_at = None
    row.deleted_by_id = None
    row.updated_by_id = admin.id
    audit(db, f"{resource.entity}.restored", user=admin, entity_type=resource.entity, entity_id=row.id, ip=client_ip(request))
    db.commit()
    db.refresh(row)
    return row
