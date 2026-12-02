import hashlib
import json
from datetime import UTC

from sqlalchemy import case, func, or_, select

from .chinese_summaries import (
    load_summary_policy,
    published_local_summary,
    summary_due,
    summary_eligible,
)
from .models import Article


def reading_revision(article):
    """Content and published analysis change a reading; engagement counters do not."""
    analyzed_at = article.analyzed_at
    if analyzed_at is not None:
        analyzed_at = analyzed_at.replace(tzinfo=analyzed_at.tzinfo or UTC)
        analyzed_at = analyzed_at.astimezone(UTC).isoformat()
    identity = [article.content_hash, article.analysis_hash, analyzed_at]
    brief = getattr(article, "local_brief", None) or {}
    offline = getattr(article, "brief_fingerprint", None) or (
        (
            not (getattr(article, "summary_zh", None) or "").strip()
            or brief.get("text") == getattr(article, "summary_zh", None)
        )
        and brief.get("fingerprint")
    )
    if offline:
        identity.append(offline)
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
                case(
                    (
                        or_(
                            func.nullif(func.trim(Article.summary_zh), "").is_(None),
                            published_local_summary(),
                        ),
                        Article.local_brief["fingerprint"].as_string(),
                    )
                ).label("brief_fingerprint"),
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
