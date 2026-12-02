from pydantic import BaseModel, ConfigDict
from sqlalchemy import and_, case, func, or_, select, update

from .models import AnalysisAttempt, Article, WorkbenchState, now


class ChineseSummaryPolicy(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    all_content: bool = False


async def load_summary_policy(session):
    saved = await session.get(WorkbenchState, "chinese-summaries")
    return ChineseSummaryPolicy.model_validate(saved.value if saved else {})


def published_local_summary():
    return and_(
        func.coalesce(Article.local_brief["version"].as_string(), "").startswith("local-summary/"),
        func.coalesce(Article.local_brief["text"].as_string() == Article.summary_zh, False),
    )


def summary_ready():
    return and_(
        ~published_local_summary(),
        func.length(func.trim(func.coalesce(Article.title_zh, ""))) > 0,
        func.length(func.trim(func.coalesce(Article.summary_zh, ""))) > 0,
    )


def has_chinese_summary(article):
    brief = getattr(article, "local_brief", None) or {}
    local = (
        brief.get("version", "").startswith("local-summary/")
        and brief.get("text") == article.summary_zh
    )
    return bool(
        not local and (article.title_zh or "").strip() and (article.summary_zh or "").strip()
    )


def summary_running():
    return (
        Article.analysis_in_progress.is_(True)
        | (Article.status == "processing")
        | (
            select(AnalysisAttempt.id)
            .where(
                AnalysisAttempt.article_id == Article.id,
                AnalysisAttempt.content_hash == Article.content_hash,
                AnalysisAttempt.status == "running",
            )
            .exists()
        )
    )


def summary_deferred(policy):
    return (Article.metrics["analysis_deferred_hash"].as_string() == Article.content_hash) & (
        not policy.all_content
    )


def summary_eligible(policy):
    """Policy eligibility, independent of due time and remaining processing rounds."""
    states = (
        ["pending", "failed", "filtered", "analyzed"]
        if policy.all_content
        else ["pending", "failed"]
    )
    deferred = Article.metrics["analysis_deferred_hash"].as_string()
    return and_(
        ~summary_ready(),
        ~summary_running(),
        Article.status.in_(states),
        or_(policy.all_content, deferred.is_(None), deferred != Article.content_hash),
    )


def summary_due():
    return or_(Article.retry_at.is_(None), Article.retry_at <= now())


def summary_pending(policy):
    return and_(
        summary_eligible(policy),
        summary_due(),
        Article.analysis_attempts < Article.analysis_retry_limit,
    )


def summary_requeueable(policy):
    return and_(
        summary_eligible(policy),
        summary_due(),
        Article.analysis_attempts >= Article.analysis_retry_limit,
    )


async def requeue_summaries(session, policy, limit, article_id=None):
    query = select(Article.id).where(summary_requeueable(policy))
    if article_id is not None:
        query = query.where(Article.id == article_id)
    ids = list(
        await session.scalars(
            query.order_by(
                Article.technical_eligible.desc(), Article.collected_at.desc(), Article.id
            ).limit(limit)
        )
    )
    if not ids:
        return []
    # Recheck eligibility during the write; duplicate requests cannot add extra rounds.
    result = await session.scalars(
        update(Article)
        .where(Article.id.in_(ids), summary_requeueable(policy))
        .values(analysis_retry_limit=Article.analysis_attempts + 1)
        .returning(Article.id)
    )
    return list(result)


async def summary_retry_state(session, article):
    policy = await load_summary_policy(session)
    allowed = await session.scalar(
        select(Article.id).where(
            Article.id == article.id,
            summary_eligible(policy),
            summary_due(),
        )
    )
    return {
        "can_retry": allowed is not None,
        "rounds": article.analysis_attempts,
        "round_limit": article.analysis_retry_limit,
        "next_attempt_at": article.retry_at,
    }


async def summary_coverage(session, settings):
    policy = await load_summary_policy(session)
    state = case(
        (summary_ready(), "ready"),
        (summary_running(), "processing"),
        (summary_deferred(policy), "deferred"),
        (~summary_eligible(policy), "excluded"),
        (Article.analysis_attempts >= Article.analysis_retry_limit, "failed"),
        (Article.retry_at > now(), "retrying"),
        else_="queued",
    )
    counts = dict((await session.execute(select(state, func.count()).group_by(state))).all())
    return {
        "policy": policy.model_dump(),
        "automatic": settings.llm_configured and settings.scheduler_enabled,
        "batch_size": settings.llm_batch_size,
        "requeueable": await session.scalar(
            select(func.count()).select_from(Article).where(summary_requeueable(policy))
        ),
        "total": sum(counts.values()),
        **{
            key: counts.get(key, 0)
            for key in [
                "ready",
                "queued",
                "processing",
                "retrying",
                "failed",
                "deferred",
                "excluded",
            ]
        },
        "last_success_at": await session.scalar(
            select(func.max(AnalysisAttempt.finished_at)).where(AnalysisAttempt.status == "success")
        ),
    }
