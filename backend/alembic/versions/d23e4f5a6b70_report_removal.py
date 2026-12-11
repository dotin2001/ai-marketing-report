"""Retain removed reports while denying application availability.

Revision ID: d23e4f5a6b70
Revises: c17d4a0f8b21
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "d23e4f5a6b70"
down_revision: Union[str, Sequence[str], None] = "c17d4a0f8b21"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("reports", sa.Column("removed_at", sa.TIMESTAMP(timezone=True), nullable=True))


def downgrade() -> None:
    connection = op.get_bind()
    # Hold the table against concurrent removals until the column is dropped.
    connection.execute(sa.text("LOCK TABLE reports IN ACCESS EXCLUSIVE MODE"))
    removed = connection.execute(
        sa.text("SELECT EXISTS (SELECT 1 FROM reports WHERE removed_at IS NOT NULL)")
    ).scalar()
    if removed:
        raise RuntimeError(
            "cannot safely re-expose removed reports; retain availability enforcement"
        )
    op.drop_column("reports", "removed_at")
