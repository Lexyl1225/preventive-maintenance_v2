"""Service reports table

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-07
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.mysql import MEDIUMTEXT

revision: str = "0010"
down_revision: str | Sequence[str] | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MYSQL = {"mysql_engine": "InnoDB", "mysql_charset": "utf8mb4", "mysql_collate": "utf8mb4_unicode_ci"}


def upgrade() -> None:
    op.create_table(
        "service_reports",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("report_number", sa.String(100), nullable=False),
        sa.Column("service_date", sa.Date(), nullable=False),
        sa.Column("branch_name", sa.String(255)),
        sa.Column("branch_code", sa.String(100)),
        sa.Column("company", sa.String(255)),
        sa.Column("location", sa.String(255)),
        sa.Column("specific_services", sa.JSON()),
        sa.Column("general_services", sa.JSON()),
        sa.Column("time_started", sa.String(20)),
        sa.Column("time_completed", sa.String(20)),
        sa.Column("performed_by", sa.String(500)),
        sa.Column("logged_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.Column("logged_by_id", sa.Integer()),
        sa.Column("prepared_by", sa.String(255)),
        sa.Column("approved_by_user_id", sa.Integer()),
        sa.Column("approved_by_name", sa.String(255)),
        sa.Column("approved_signature", sa.Text().with_variant(MEDIUMTEXT(), "mysql")),
        sa.Column("overall_remarks", sa.Text()),
        sa.Column("saved_at", sa.DateTime()),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime()),
        sa.Column("deleted_by_id", sa.Integer()),
        sa.Column("created_by_id", sa.Integer()),
        sa.Column("updated_by_id", sa.Integer()),
        sa.ForeignKeyConstraint(["logged_by_id"], ["users.id"], name=op.f("fk_service_reports_logged_by_id"), ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["approved_by_user_id"], ["users.id"], name=op.f("fk_service_reports_approved_by_user_id"), ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["deleted_by_id"], ["users.id"], name=op.f("fk_service_reports_deleted_by_id"), ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], name=op.f("fk_service_reports_created_by_id"), ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["updated_by_id"], ["users.id"], name=op.f("fk_service_reports_updated_by_id"), ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_service_reports")),
        **MYSQL,
    )
    op.create_index(op.f("ix_service_reports_report_number"), "service_reports", ["report_number"])
    op.create_index(op.f("ix_service_reports_service_date"), "service_reports", ["service_date"])
    op.create_index(op.f("ix_service_reports_branch_code"), "service_reports", ["branch_code"])
    op.create_index(op.f("ix_service_reports_logged_at"), "service_reports", ["logged_at"])
    op.create_index(op.f("ix_service_reports_saved_at"), "service_reports", ["saved_at"])
    op.create_index(op.f("ix_service_reports_deleted_at"), "service_reports", ["deleted_at"])


def downgrade() -> None:
    op.drop_table("service_reports")
