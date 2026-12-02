"""Store offline reading excerpts alongside their source edition."""

import sqlalchemy as sa
from alembic import op

revision = "d97a604be321"
down_revision = "c63bf89120da"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("articles", sa.Column("local_brief", sa.JSON(none_as_null=True)))


def downgrade():
    op.drop_column("articles", "local_brief")
