"""Project Tracker integration: project_tracker_accounts

Revision ID: 0009
Revises: 0008
Create Date: 2026-11-29
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0009"
down_revision: str | Sequence[str] | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MYSQL = {"mysql_engine": "InnoDB", "mysql_charset": "utf8mb4", "mysql_collate": "utf8mb4_unicode_ci"}


def upgrade() -> None:
    op.create_table(
        "project_tracker_accounts",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("tracker_user_id", sa.Integer(), nullable=False),
        sa.Column("tracker_username", sa.String(50), nullable=False),
        sa.Column("created", sa.Boolean(), server_default="0", nullable=False),
        sa.Column("linked_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_project_tracker_accounts_user_id"),
                                ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_project_tracker_accounts")),
        **MYSQL,
    )


def downgrade() -> None:
    op.drop_table("project_tracker_accounts")
