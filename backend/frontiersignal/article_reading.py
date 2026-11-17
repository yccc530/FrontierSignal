import hashlib
import json
from datetime import UTC

from sqlalchemy import select

from .chinese_summaries import load_summary_policy, summary_due, summary_eligible
from .models import Article


def reading_revision(article):
    """Content and published analysis change a reading; engagement counters do not."""
    analyzed_at = article.analyzed_at
    if analyzed_at is not None:
        analyzed_at = analyzed_at.replace(tzinfo=analyzed_at.tzinfo or UTC)
        analyzed_at = analyzed_at.astimezone(UTC).isoformat()
    identity = [article.content_hash, article.analysis_hash, analyzed_at]
    return hashlib.sha256(json.dumps(identity).encode()).hexdigest()


async def reading_state(session, article_id):
    policy = await load_summary_policy(session)
    row = (
        await session.execute(
            select(
                Article.id,
                Article.content_hash,
                Article.analysis_hash,
                Article.analyzed_at,
                Article.is_read,
                Article.is_favorite,
                Article.status,
                Article.analysis_error,
                Article.analysis_attempts,
                Article.analysis_retry_limit,
                Article.retry_at,
                (summary_eligible(policy) & summary_due()).label("can_retry"),
            ).where(Article.id == article_id)
        )
    ).one_or_none()
    if row is None:
        return None
    return {
        "id": row.id,
        "reading_revision": reading_revision(row),
        "is_read": row.is_read,
        "is_favorite": row.is_favorite,
        "status": row.status,
        "analysis_error": row.analysis_error[:1000] if row.analysis_error else None,
        "summary_processing": {
            "can_retry": bool(row.can_retry),
            "rounds": row.analysis_attempts,
            "round_limit": row.analysis_retry_limit,
            "next_attempt_at": row.retry_at,
        },
    }
