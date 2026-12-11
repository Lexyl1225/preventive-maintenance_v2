"""ORM models — the single source of truth for users and maintenance data."""

import uuid as uuid_lib
from datetime import UTC, date, datetime, time
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    Time,
    func,
)
from sqlalchemy.dialects.mysql import MEDIUMTEXT
from sqlalchemy.orm import Mapped, declared_attr, mapped_column, relationship

from app.db import Base, TimestampMixin

ROLE_ADMIN = "admin"
ROLE_USER = "user"
ROLES = (ROLE_ADMIN, ROLE_USER)

TOKEN_PURPOSE_RESET = "reset"
TOKEN_PURPOSE_INVITE = "invite"


def Dec(precision: int, scale: int) -> Numeric:  # noqa: N802 — reads like a type
    """DECIMAL column surfaced to Python as float (JSON friendly)."""
    return Numeric(precision, scale, asdecimal=False)


# ───────────────────────────── Users & auth ─────────────────────────────


class User(TimestampMixin, Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    uuid: Mapped[str] = mapped_column(String(36), unique=True, default=lambda: str(uuid_lib.uuid4()))
    email: Mapped[str] = mapped_column(String(255), unique=True)
    full_name: Mapped[str | None] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(20), default=ROLE_USER, server_default=ROLE_USER)
    # NULL means "no password set yet" — the user must use an invite / reset link.
    password_hash: Mapped[str | None] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1")
    failed_login_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    locked_until: Mapped[datetime | None] = mapped_column(DateTime)
    password_changed_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime)

    # Set per request when an API key without the `admin` scope authenticates as this user,
    # so every `is_admin` check (guards and inline visibility rules alike) treats it as a regular user.
    # Not a column: it lives only on this session's instance.
    api_key_restricted = False

    @property
    def is_admin(self) -> bool:
        return self.role == ROLE_ADMIN and not self.api_key_restricted

    @property
    def has_password(self) -> bool:
        return bool(self.password_hash)


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    # All tokens produced by rotating one login share a family; reuse of a
    # rotated token revokes the whole family (stolen-token detection).
    family_id: Mapped[str] = mapped_column(String(36), index=True)
    remember: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)
    rotated_at: Mapped[datetime | None] = mapped_column(DateTime)
    user_agent: Mapped[str | None] = mapped_column(String(255))
    ip_address: Mapped[str | None] = mapped_column(String(45))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    user: Mapped[User] = relationship()


class AuthToken(Base):
    """One-time tokens for password reset and account invites (hash stored, never the raw token)."""

    __tablename__ = "auth_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    purpose: Mapped[str] = mapped_column(String(20))
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    used_at: Mapped[datetime | None] = mapped_column(DateTime)
    requested_ip: Mapped[str | None] = mapped_column(String(45))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    user: Mapped[User] = relationship()


API_KEY_READ = "read"
API_KEY_WRITE = "write"
API_KEY_ADMIN = "admin"
API_KEY_SCOPES = (API_KEY_READ, API_KEY_WRITE, API_KEY_ADMIN)


class ApiKey(Base):
    """Long-lived credential for external integrations. Only the SHA-256 hash is stored.

    A key acts as the user who created it, narrowed by its scope:
    `read` (GET only) · `write` (create & edit, no admin actions) · `admin` (everything the owner can do).
    """

    __tablename__ = "api_keys"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    key_hash: Mapped[str] = mapped_column(String(64), unique=True)
    # First characters of the key (e.g. "epm_3fK9xQ") and the last four, for recognising a key in the UI.
    prefix: Mapped[str] = mapped_column(String(16))
    last_four: Mapped[str] = mapped_column(String(4))
    scope: Mapped[str] = mapped_column(String(10), default=API_KEY_READ, server_default=API_KEY_READ)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_used_ip: Mapped[str | None] = mapped_column(String(45))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)
    revoked_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    user: Mapped[User] = relationship(foreign_keys=[user_id], lazy="joined")

    @property
    def owner_name(self) -> str | None:
        return (self.user.full_name or self.user.email) if self.user else None

    @property
    def masked_key(self) -> str:
        return f"{self.prefix}{'•' * 8}{self.last_four}"

    @property
    def status(self) -> str:
        if self.revoked_at:
            return "revoked"
        if self.expires_at and self.expires_at <= datetime.now(UTC).replace(tzinfo=None):
            return "expired"
        return "active"


class ProjectTrackerAccount(Base):
    """Links an EPM user to the Project Tracker account the integration signs them in as.

    `created` is True when EPM provisioned the tracker account, False when it linked an
    existing account with the same e-mail.
    """

    __tablename__ = "project_tracker_accounts"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    tracker_user_id: Mapped[int] = mapped_column(Integer)
    tracker_username: Mapped[str] = mapped_column(String(50))
    created: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    linked_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    user: Mapped[User] = relationship()


class AuditLog(Base):
    __tablename__ = "audit_log"
    __table_args__ = (Index("ix_audit_log_entity", "entity_type", "entity_id"),)

    id: Mapped[int] = mapped_column(BigInteger().with_variant(Integer, "sqlite"), primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    action: Mapped[str] = mapped_column(String(64))
    entity_type: Mapped[str | None] = mapped_column(String(64))
    entity_id: Mapped[str | None] = mapped_column(String(64))
    details: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True))
    ip_address: Mapped[str | None] = mapped_column(String(45))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), index=True)

    user: Mapped[User | None] = relationship()


# ───────────────────────────── Records ─────────────────────────────


class RecordMixin(TimestampMixin):
    """Ownership + soft-delete columns shared by every maintenance record table."""

    deleted_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)

    @declared_attr
    def created_by_id(cls) -> Mapped[int | None]:
        return mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    @declared_attr
    def updated_by_id(cls) -> Mapped[int | None]:
        return mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    @declared_attr
    def created_by(cls) -> Mapped[User | None]:
        return relationship(foreign_keys=[cls.created_by_id], lazy="joined")  # type: ignore[list-item]

    @property
    def created_by_name(self) -> str | None:
        u = self.created_by
        return (u.full_name or u.email) if u else None


class ArchiveMixin:
    """Archive: closed-out records leave the working list (and due tracking) but stay in
    history and remain viewable read-only. Admins can unarchive at any time."""

    archived_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)
    archive_reason: Mapped[str | None] = mapped_column(String(255))

    @declared_attr
    def archived_by_id(cls) -> Mapped[int | None]:
        return mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    @declared_attr
    def archived_by(cls) -> Mapped[User | None]:
        return relationship(foreign_keys=[cls.archived_by_id], lazy="joined")  # type: ignore[list-item]

    @property
    def archived_by_name(self) -> str | None:
        u = self.archived_by
        return (u.full_name or u.email) if u else None


class MaintenanceRecord(ArchiveMixin, RecordMixin, Base):
    __tablename__ = "maintenance_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    branch_code: Mapped[str | None] = mapped_column(String(100), index=True)
    branch_name: Mapped[str | None] = mapped_column(String(255))
    location: Mapped[str | None] = mapped_column(String(255))
    equipment: Mapped[str | None] = mapped_column(String(255))
    task: Mapped[str] = mapped_column(Text)
    status: Mapped[str | None] = mapped_column(String(50), index=True)
    performed_by: Mapped[str | None] = mapped_column(String(255))
    verified_by: Mapped[str | None] = mapped_column(String(255))
    performed_on: Mapped[date | None] = mapped_column(Date, index=True)
    next_due: Mapped[date | None] = mapped_column(Date, index=True)
    notes: Mapped[str | None] = mapped_column(Text)


class MaintenanceUpload(Base):
    __tablename__ = "maintenance_uploads"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    record_id: Mapped[int | None] = mapped_column(
        ForeignKey("maintenance_records.id", ondelete="SET NULL"), index=True
    )
    original_name: Mapped[str] = mapped_column(String(255))
    stored_name: Mapped[str] = mapped_column(String(255), unique=True)
    content_type: Mapped[str | None] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column(BigInteger, default=0)
    uploaded_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)
    deleted_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    record: Mapped[MaintenanceRecord | None] = relationship(lazy="joined")
    uploaded_by: Mapped[User | None] = relationship(foreign_keys=[uploaded_by_id], lazy="joined")
    deleted_by: Mapped[User | None] = relationship(foreign_keys=[deleted_by_id], lazy="joined")

    @property
    def uploaded_by_name(self) -> str | None:
        return (self.uploaded_by.full_name or self.uploaded_by.email) if self.uploaded_by else None

    @property
    def deleted_by_name(self) -> str | None:
        return (self.deleted_by.full_name or self.deleted_by.email) if self.deleted_by else None

    @property
    def url(self) -> str:
        return f"/api/v1/uploads/{self.id}/file"


class LoadBalancingRecord(ArchiveMixin, RecordMixin, Base):
    __tablename__ = "load_balancing_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    file_name: Mapped[str | None] = mapped_column(String(255))
    ref_id: Mapped[str | None] = mapped_column(String(100))
    branch_code: Mapped[str | None] = mapped_column(String(100), index=True)
    company: Mapped[str | None] = mapped_column(String(255))
    location: Mapped[str | None] = mapped_column(String(255))
    panel: Mapped[str | None] = mapped_column(String(255))
    mcb: Mapped[int | None] = mapped_column(Integer)
    main_voltage: Mapped[float | None] = mapped_column(Dec(10, 2))
    wires: Mapped[str | None] = mapped_column(String(255))
    circuit_type: Mapped[str | None] = mapped_column(String(30))
    test_date: Mapped[date | None] = mapped_column(Date, index=True)
    test_time: Mapped[time | None] = mapped_column(Time)
    conducted_by: Mapped[str | None] = mapped_column(String(255))
    witness_by: Mapped[str | None] = mapped_column(String(255))
    certified_by: Mapped[str | None] = mapped_column(String(255))
    witness_tenant: Mapped[str | None] = mapped_column(String(255))
    remarks: Mapped[str | None] = mapped_column(Text)
    # System voltages
    v_ll: Mapped[float | None] = mapped_column(Dec(10, 2))
    v_ln: Mapped[float | None] = mapped_column(Dec(10, 2))
    v_ph: Mapped[float | None] = mapped_column(Dec(10, 2))
    v_l1l2: Mapped[float | None] = mapped_column(Dec(10, 2))
    v_l1l3: Mapped[float | None] = mapped_column(Dec(10, 2))
    v_l2l3: Mapped[float | None] = mapped_column(Dec(10, 2))
    v_l1n: Mapped[float | None] = mapped_column(Dec(10, 2))
    v_l2n: Mapped[float | None] = mapped_column(Dec(10, 2))
    v_l3n: Mapped[float | None] = mapped_column(Dec(10, 2))
    # Circuit loads: [{name, value, phase}]
    loads: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON(none_as_null=True))
    phase_a: Mapped[float | None] = mapped_column(Dec(12, 2))
    phase_b: Mapped[float | None] = mapped_column(Dec(12, 2))
    phase_c: Mapped[float | None] = mapped_column(Dec(12, 2))
    total_load: Mapped[float | None] = mapped_column(Dec(12, 2))
    kva_total: Mapped[float | None] = mapped_column(Dec(12, 3))
    # Full load test
    nameplate_kw: Mapped[float | None] = mapped_column(Dec(12, 2))
    meas_van: Mapped[float | None] = mapped_column(Dec(10, 2))
    meas_vbn: Mapped[float | None] = mapped_column(Dec(10, 2))
    meas_vcn: Mapped[float | None] = mapped_column(Dec(10, 2))
    meas_ia: Mapped[float | None] = mapped_column(Dec(10, 2))
    meas_ib: Mapped[float | None] = mapped_column(Dec(10, 2))
    meas_ic: Mapped[float | None] = mapped_column(Dec(10, 2))
    pf_a: Mapped[float | None] = mapped_column(Dec(5, 3))
    pf_b: Mapped[float | None] = mapped_column(Dec(5, 3))
    pf_c: Mapped[float | None] = mapped_column(Dec(5, 3))
    saved_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)


class MeggerTest(ArchiveMixin, RecordMixin, Base):
    __tablename__ = "megger_tests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    file_name: Mapped[str | None] = mapped_column(String(255))
    company: Mapped[str | None] = mapped_column(String(255))
    location: Mapped[str | None] = mapped_column(String(255))
    subject: Mapped[str | None] = mapped_column(String(255))
    test_date: Mapped[date | None] = mapped_column(Date, index=True)
    ir_test_type: Mapped[str | None] = mapped_column(String(100))
    test_voltage: Mapped[str | None] = mapped_column(String(50))
    reference_no: Mapped[str | None] = mapped_column(String(100))
    circuit_type: Mapped[str | None] = mapped_column(String(30))
    conducted_by: Mapped[str | None] = mapped_column(String(255))
    witnessed_by: Mapped[str | None] = mapped_column(String(255))
    verified_by: Mapped[str | None] = mapped_column(String(255))
    # Readings in MΩ: [{panel, branch, "L1-L2", ..., "N-G", wire, remarks}]
    rows: Mapped[list[dict[str, Any]] | None] = mapped_column("readings", JSON(none_as_null=True))
    saved_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)

    @property
    def row_count(self) -> int:
        return len(self.rows or [])

    @property
    def failed_count(self) -> int:
        return sum(1 for r in (self.rows or []) if str(r.get("remarks") or "").strip().lower() == "failed")


class PmChecklist(ArchiveMixin, RecordMixin, Base):
    __tablename__ = "pm_checklists"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    branch_name: Mapped[str | None] = mapped_column(String(255))
    branch_code: Mapped[str | None] = mapped_column(String(100), index=True)
    location: Mapped[str | None] = mapped_column(String(255))
    checklist_date: Mapped[date | None] = mapped_column(Date, index=True)
    conducted_by: Mapped[str | None] = mapped_column(String(255))
    ref_number: Mapped[str | None] = mapped_column(String(100))
    sig_conducted: Mapped[str | None] = mapped_column(String(255))
    sig_witnessed: Mapped[str | None] = mapped_column(String(255))
    sig_store_manager: Mapped[str | None] = mapped_column(String(255))
    sig_store_rep: Mapped[str | None] = mapped_column(String(255))
    overall_recommendations: Mapped[str | None] = mapped_column(Text)
    # [{category, subtitle, items: [{desc, status: ok|not_ok|na|'', remarks, recommendations}]}]
    categories: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON(none_as_null=True))
    saved_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)

    def _count(self, status: str) -> int:
        return sum(
            1 for c in (self.categories or []) for i in (c.get("items") or []) if (i or {}).get("status") == status
        )

    @property
    def ok_count(self) -> int:
        return self._count("ok")

    @property
    def not_ok_count(self) -> int:
        return self._count("not_ok")

    @property
    def na_count(self) -> int:
        return self._count("na")

    # The checklist's active (not deleted) Bill of Materials, if any.
    bom: Mapped["Bom | None"] = relationship(
        primaryjoin="and_(Bom.checklist_id == PmChecklist.id, Bom.deleted_at.is_(None))",
        viewonly=True, uselist=False, lazy="selectin",
    )

    @property
    def bom_id(self) -> int | None:
        return self.bom.id if self.bom else None

    @property
    def bom_status(self) -> str | None:
        return self.bom.status if self.bom else None


BOM_DRAFT = "draft"
BOM_FINAL = "final"


class Bom(RecordMixin, Base):
    """Bill of Materials raised from a PM checklist's NOT OK findings (one active BOM per checklist).

    Draft → Finalize (freezes revision N as a PDF and e-mails the store a 30-day link).
    Editing a finalized BOM reopens it as a draft; finalizing again issues revision N+1.
    """

    __tablename__ = "boms"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    checklist_id: Mapped[int] = mapped_column(ForeignKey("pm_checklists.id", ondelete="CASCADE"), index=True)
    bom_number: Mapped[str] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(20), default=BOM_DRAFT, server_default=BOM_DRAFT)
    revision: Mapped[int] = mapped_column(Integer, default=0, server_default="0")  # last finalized revision
    store_email: Mapped[str | None] = mapped_column(String(255))
    cc_emails: Mapped[str | None] = mapped_column(String(1000))
    notes: Mapped[str | None] = mapped_column(Text)
    prepared_by: Mapped[str | None] = mapped_column(String(255))
    checked_by: Mapped[str | None] = mapped_column(String(255))
    approved_by: Mapped[str | None] = mapped_column(String(255))
    finalized_at: Mapped[datetime | None] = mapped_column(DateTime)
    finalized_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    emailed_at: Mapped[datetime | None] = mapped_column(DateTime)
    emailed_to: Mapped[str | None] = mapped_column(String(1300))
    email_error: Mapped[str | None] = mapped_column(String(500))

    checklist: Mapped["PmChecklist"] = relationship(lazy="joined")
    items: Mapped[list["BomItem"]] = relationship(
        back_populates="bom", cascade="all, delete-orphan", order_by="BomItem.position", lazy="selectin"
    )
    finalized_by: Mapped[User | None] = relationship(foreign_keys=[finalized_by_id], lazy="joined")
    links: Mapped[list["BomLink"]] = relationship(viewonly=True, order_by="BomLink.id.desc()", lazy="selectin")

    @property
    def finalized_by_name(self) -> str | None:
        u = self.finalized_by
        return (u.full_name or u.email) if u else None

    @property
    def item_count(self) -> int:
        return len(self.items)


class BomImage(Base):
    """Photo of a material item, stored under UPLOAD_DIR/bom/images."""

    __tablename__ = "bom_images"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    stored_name: Mapped[str] = mapped_column(String(255), unique=True)
    original_name: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column(BigInteger, default=0)
    uploaded_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class BomItem(Base):
    __tablename__ = "bom_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    bom_id: Mapped[int] = mapped_column(ForeignKey("boms.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    part_number: Mapped[str | None] = mapped_column(String(100))
    quantity: Mapped[float] = mapped_column(Dec(12, 2))
    unit: Mapped[str | None] = mapped_column(String(50))
    unit_cost: Mapped[float | None] = mapped_column(Dec(14, 2))
    # Which checklist finding it fixes, e.g. "Panel Board › Breakers".
    finding: Mapped[str | None] = mapped_column(String(500))
    image_id: Mapped[int | None] = mapped_column(ForeignKey("bom_images.id", ondelete="SET NULL"))

    bom: Mapped[Bom] = relationship(back_populates="items")
    image: Mapped[BomImage | None] = relationship(lazy="joined")

    @property
    def amount(self) -> float | None:
        return round(self.quantity * self.unit_cost, 2) if self.unit_cost is not None else None


class BomLink(Base):
    """Secure, expiring download link for one finalized revision's PDF (only the token hash is stored)."""

    __tablename__ = "bom_links"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    bom_id: Mapped[int] = mapped_column(ForeignKey("boms.id", ondelete="CASCADE"), index=True)
    revision: Mapped[int] = mapped_column(Integer)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    pdf_name: Mapped[str] = mapped_column(String(255))
    sent_to: Mapped[str | None] = mapped_column(String(1300))
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    download_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    last_downloaded_at: Mapped[datetime | None] = mapped_column(DateTime)

    bom: Mapped[Bom] = relationship(lazy="joined")


class StoreList(RecordMixin, Base):
    __tablename__ = "store_lists"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    file_name: Mapped[str | None] = mapped_column(String(255))
    # {areas: [{id, name, locked, entries: [...]}]}
    snapshot: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True))
    total_main: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    total_sat: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    total_redemption: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    total_areas: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    saved_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)

    shares: Mapped[list["StoreListShare"]] = relationship(
        back_populates="store_list", cascade="all, delete-orphan", lazy="selectin", order_by="StoreListShare.created_at"
    )

    @property
    def shared_with(self) -> list[User]:
        return [s.user for s in self.shares if s.user is not None]


class StoreListShare(Base):
    """Grants a (non-admin) user access to view and edit one store list. Admins always see every list."""

    __tablename__ = "store_list_shares"

    store_list_id: Mapped[int] = mapped_column(ForeignKey("store_lists.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    store_list: Mapped[StoreList] = relationship(back_populates="shares")
    user: Mapped[User] = relationship(foreign_keys=[user_id], lazy="joined")


class ServiceReport(RecordMixin, Base):
    """Electrical Service Report: specific & general services, hours, manpower, time logs, signatories, and soft-delete Trash."""

    __tablename__ = "service_reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    report_number: Mapped[str] = mapped_column(String(100), index=True)
    service_date: Mapped[date] = mapped_column(Date, index=True)
    branch_name: Mapped[str | None] = mapped_column(String(255))
    branch_code: Mapped[str | None] = mapped_column(String(100), index=True)
    company: Mapped[str | None] = mapped_column(String(255))
    location: Mapped[str | None] = mapped_column(String(255))

    # A. Specific Electrical Services
    # {installReplaceRepair: {enabled, actions, items, itemTypes, otherItems, othersText}, rewiring: {enabled, items, othersText}, others: {enabled, text}}
    specific_services: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True))
    # B. General Services
    # {preventiveMaintenance: {checklist, loadBalancing, meggerTest}, troubleshooting: {powerSupplyCircuit, lightingCircuit, cctvCat6Cable, smdLedStrips, others}}
    general_services: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True))

    # C. Service Hours (12-hour format with AM/PM, e.g. "08:30 AM")
    time_started: Mapped[str | None] = mapped_column(String(20))
    time_completed: Mapped[str | None] = mapped_column(String(20))

    # D. Manpower (1–4 technicians, stored as "Name A / Name B")
    performed_by: Mapped[str | None] = mapped_column(String(500))

    # E. Time Logs (auto-filled on creation)
    logged_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), index=True)
    logged_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    # F. Signatories
    prepared_by: Mapped[str | None] = mapped_column(String(255))
    prepared_signature: Mapped[str | None] = mapped_column(Text().with_variant(MEDIUMTEXT(), "mysql"))
    approved_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    approved_by_name: Mapped[str | None] = mapped_column(String(255))
    approved_signature: Mapped[str | None] = mapped_column(Text().with_variant(MEDIUMTEXT(), "mysql"))

    overall_remarks: Mapped[str | None] = mapped_column(Text)
    saved_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)
    deleted_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    logged_by: Mapped[User | None] = relationship(foreign_keys=[logged_by_id], lazy="joined")
    approved_by_user: Mapped[User | None] = relationship(foreign_keys=[approved_by_user_id], lazy="joined")
    deleted_by: Mapped[User | None] = relationship(foreign_keys=[deleted_by_id], lazy="joined")

    @property
    def logged_by_name(self) -> str | None:
        u = self.logged_by
        return (u.full_name or u.email) if u else self.created_by_name

    @property
    def deleted_by_name(self) -> str | None:
        u = self.deleted_by
        return (u.full_name or u.email) if u else None

    @property
    def has_signature(self) -> bool:
        return bool(self.approved_signature)

    @property
    def service_tags(self) -> list[str]:
        tags: list[str] = []
        spec = self.specific_services or {}
        if (spec.get("installReplaceRepair") or {}).get("enabled"):
            tags.append("Install / Replace / Repair")
        if (spec.get("rewiring") or {}).get("enabled"):
            tags.append("Re-wiring")
        if (spec.get("others") or {}).get("enabled"):
            tags.append("Other Electrical")

        gen = self.general_services or {}
        pm = gen.get("preventiveMaintenance") or {}

        def _pm_tag(key: str, label: str) -> None:
            entry = pm.get(key) or {}
            if not entry.get("enabled"):
                return
            raw_items = entry.get("items") or []
            filled = [it for it in raw_items if isinstance(it, dict) and (it.get("refNumber") or it.get("recordId"))]
            count = len(filled)
            tags.append(f"{label} ({count})" if count > 1 else label)

        _pm_tag("checklist", "PM Checklist")
        _pm_tag("loadBalancing", "Load Balancing")
        _pm_tag("meggerTest", "Megger Test")

        ts = gen.get("troubleshooting") or {}
        if any((ts.get(k) or {}).get("enabled") for k in (
            "powerSupplyCircuit", "lightingCircuit", "cctvCat6Cable", "smdLedStrips", "others"
        )):
            tags.append("Troubleshooting")
        return tags
