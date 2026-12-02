"""Keep watch observations, anchored passages and immutable report editions."""

import sqlalchemy as sa
from alembic import op

revision = "c63bf89120da"
down_revision = "ab194f6e8201"
branch_labels = None
depends_on = None


def upgrade():
    stamp = sa.DateTime(timezone=True)
    op.create_table(
        "research_watches",
        sa.Column(
            "view_id",
            sa.String(36),
            sa.ForeignKey("research_views.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("timezone", sa.String(80), nullable=False),
        sa.Column("baseline", sa.JSON, nullable=False),
        sa.Column("checked_at", stamp, nullable=False),
    )
    op.create_table(
        "research_inbox",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "article_id",
            sa.String(36),
            sa.ForeignKey("articles.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("views", sa.JSON, nullable=False),
        sa.Column("details", sa.JSON, nullable=False),
        sa.Column("created_at", stamp, nullable=False),
    )
    op.create_index("ix_research_inbox_status", "research_inbox", ["status"])
    op.create_table(
        "research_editions",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("article_id", sa.String(36), sa.ForeignKey("articles.id"), nullable=False),
        sa.Column("reading_revision", sa.String(64), nullable=False),
        sa.Column("title", sa.Text, nullable=False),
        sa.Column("url", sa.Text),
        sa.Column("body", sa.Text, nullable=False),
        sa.Column("created_at", stamp, nullable=False),
    )
    op.create_index("ix_research_editions_article_id", "research_editions", ["article_id"])
    op.create_table(
        "research_clips",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "collection_id",
            sa.String(36),
            sa.ForeignKey("research_collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "edition_id", sa.String(64), sa.ForeignKey("research_editions.id"), nullable=False
        ),
        sa.Column("start", sa.Integer, nullable=False),
        sa.Column("end", sa.Integer, nullable=False),
        sa.Column("quote", sa.Text, nullable=False),
        sa.Column("stance", sa.String(16), nullable=False),
        sa.Column("note", sa.Text, nullable=False),
        sa.Column("created_at", stamp, nullable=False),
    )
    op.create_index("ix_research_clips_collection_id", "research_clips", ["collection_id"])
    op.create_table(
        "research_report_reviews",
        sa.Column(
            "report_id",
            sa.String(36),
            sa.ForeignKey("research_reports.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("candidates", sa.JSON, nullable=False),
        sa.Column("chosen", sa.JSON, nullable=False),
        sa.Column("generation", sa.Integer, nullable=False),
    )
    op.create_table(
        "research_report_revisions",
        sa.Column(
            "report_id",
            sa.String(36),
            sa.ForeignKey("research_reports.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("number", sa.Integer, primary_key=True),
        sa.Column("inputs", sa.JSON, nullable=False),
        sa.Column("markdown", sa.Text, nullable=False),
        sa.Column("created_at", stamp, nullable=False),
    )
    op.execute(
        "INSERT INTO research_report_revisions (report_id, number, inputs, markdown, created_at) SELECT id, 1, inputs, markdown, updated_at FROM research_reports WHERE status='succeeded'"
    )


def downgrade():
    for table in (
        "research_report_revisions",
        "research_report_reviews",
        "research_clips",
        "research_editions",
        "research_inbox",
        "research_watches",
    ):
        op.drop_table(table)
