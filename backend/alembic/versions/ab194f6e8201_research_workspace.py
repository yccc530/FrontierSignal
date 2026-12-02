"""Personal research workspace. All additions are independent of historical records."""

import sqlalchemy as sa
from alembic import op

revision = "ab194f6e8201"
down_revision = "a7c92e10b641"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "research_views",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("scope", sa.String(20), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("filters", sa.JSON(), nullable=False),
        sa.UniqueConstraint("scope", "name", name="uq_research_view_name"),
    )
    op.create_table(
        "research_collections",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False, unique=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "research_collection_items",
        sa.Column(
            "collection_id",
            sa.String(36),
            sa.ForeignKey("research_collections.id"),
            primary_key=True,
        ),
        sa.Column("article_id", sa.String(36), sa.ForeignKey("articles.id"), primary_key=True),
        sa.Column("added_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_research_collection_items_article_id", "research_collection_items", ["article_id"]
    )
    op.create_table(
        "research_annotations",
        sa.Column("article_id", sa.String(36), sa.ForeignKey("articles.id"), primary_key=True),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "research_tags",
        sa.Column("article_id", sa.String(36), sa.ForeignKey("articles.id"), primary_key=True),
        sa.Column("label", sa.String(40), primary_key=True),
    )
    op.create_table(
        "research_reports",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("collection_id", sa.String(36), sa.ForeignKey("research_collections.id")),
        sa.Column("question", sa.String(500), nullable=False),
        sa.Column("focus", sa.String(200), nullable=False),
        sa.Column("mode", sa.String(20), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("step", sa.String(80), nullable=False),
        sa.Column("inputs", sa.JSON(), nullable=False),
        sa.Column("markdown", sa.Text(), nullable=False),
        sa.Column("error", sa.Text()),
        sa.Column("attempts", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_research_reports_collection_id", "research_reports", ["collection_id"])


def downgrade():
    for table in (
        "research_reports",
        "research_tags",
        "research_annotations",
        "research_collection_items",
        "research_collections",
        "research_views",
    ):
        op.drop_table(table)
