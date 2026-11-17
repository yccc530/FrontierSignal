"""Persist summary round budgets, validation diagnostics and repository backoff."""

import sqlalchemy as sa
from alembic import op

revision = "a7c92e10b641"
down_revision = "f3a87d9c1240"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "articles",
        sa.Column("analysis_retry_limit", sa.Integer(), nullable=False, server_default="3"),
    )
    op.add_column(
        "articles",
        sa.Column("analysis_in_progress", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    for column in (
        sa.Column("error_code", sa.String(40)),
        sa.Column("http_status", sa.Integer()),
        sa.Column("retryable", sa.Boolean()),
        sa.Column("validation_errors", sa.JSON()),
    ):
        op.add_column("analysis_attempts", column)
    op.create_table(
        "repository_tracking",
        sa.Column("full_name", sa.String(250), primary_key=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_attempt_at", sa.DateTime(timezone=True)),
        sa.Column("last_success_at", sa.DateTime(timezone=True)),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consecutive_failures", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("sampling_tier", sa.String(20), nullable=False),
        sa.Column("error_code", sa.String(40)),
        sa.Column("http_status", sa.Integer()),
        sa.Column("error_stage", sa.String(40)),
    )
    op.create_index(
        "ix_repository_tracking_next_attempt_at", "repository_tracking", ["next_attempt_at"]
    )


def downgrade():
    op.drop_table("repository_tracking")
    for name in ("validation_errors", "retryable", "http_status", "error_code"):
        op.drop_column("analysis_attempts", name)
    op.drop_column("articles", "analysis_in_progress")
    op.drop_column("articles", "analysis_retry_limit")
