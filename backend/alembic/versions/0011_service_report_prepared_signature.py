"""Service reports: e-signature for 'Prepared by'

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-11
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.mysql import MEDIUMTEXT

revision: str = "0011"
down_revision: str | Sequence[str] | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("service_reports", sa.Column("prepared_signature", sa.Text().with_variant(MEDIUMTEXT(), "mysql")))


def downgrade() -> None:
    op.drop_column("service_reports", "prepared_signature")
