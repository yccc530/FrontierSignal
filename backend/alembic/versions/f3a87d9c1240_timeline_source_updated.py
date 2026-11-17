"""Align chronological reads with publication, source update, and collection time."""

from alembic import op

revision = "f3a87d9c1240"
down_revision = "d6b2a7019f44"
branch_labels = None
depends_on = None


def upgrade():
    if op.get_bind().dialect.name == "postgresql":
        op.execute("""CREATE INDEX ix_articles_timeline_v2 ON articles
            (coalesce(published_at, source_updated_at, collected_at) DESC, id)""")
        op.execute("DROP INDEX ix_articles_timeline")
        op.execute("ALTER INDEX ix_articles_timeline_v2 RENAME TO ix_articles_timeline")


def downgrade():
    if op.get_bind().dialect.name == "postgresql":
        op.execute("""CREATE INDEX ix_articles_timeline_v1 ON articles
            (coalesce(published_at, collected_at) DESC, id)""")
        op.execute("DROP INDEX ix_articles_timeline")
        op.execute("ALTER INDEX ix_articles_timeline_v1 RENAME TO ix_articles_timeline")
