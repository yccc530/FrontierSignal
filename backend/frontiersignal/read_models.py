"""Explicit read projections: never materialize Article.source or its cursor."""

from types import SimpleNamespace

from sqlalchemy import func, select

from .models import Article, Source
from .schemas import ArticleListOut

RANK_METRICS = (
    "kind",
    "points",
    "comments_count",
    "updated_at",
    "model.id",
    "model.topics",
    "model.revision",
    "model.version",
    "model.release_status",
    "model.hub_updated_at",
    "model.hub_created_at",
    "resource.type",
    "resource.readme_sha",
)
LIST_METRICS = (
    "kind",
    "points",
    "comments_count",
    "downloads",
    "likes",
    "categories",
    "authors",
    "updated_at",
    "feed_time_kind",
    "citations",
    "model.id",
    "model.publisher",
    "model.release_status",
    "model.task",
    "model.task_label",
    "model.access",
    "model.hub_updated_at",
    "model.hub_created_at",
    "model.card_url",
    "model.weights_url",
    "model.code_url",
    "model.paper_url",
    "resource.type",
    "resource.label",
    "resource.vibe_status",
)
JSON_METRICS = {
    "model.topics",
    "categories",
    "authors",
    "citations",
    "points",
    "comments_count",
    "downloads",
    "likes",
}


def article_revision_query():
    return select(
        Article.id,
        Article.content_hash,
        *metric_columns(
            (
                "model.revision",
                "model.version",
                "model.release_status",
                "resource.readme_sha",
            )
        ),
    )


def metric_columns(paths):
    columns = []
    for path in paths:
        expression = Article.metrics
        for key in path.split("."):
            expression = expression[key]
        if path not in JSON_METRICS:
            expression = expression.as_string()
        columns.append(expression.label("metrics__" + path.replace(".", "__")))
    return columns


def article_candidate_query():
    return select(
        Article.id,
        Article.original_url,
        Article.content_hash,
        Article.published_at,
        Article.source_updated_at,
        Article.technical_score,
        Article.technical_topics,
        Article.technical_reasons,
        Article.score,
        Article.is_ai_related,
        Article.is_read,
        func.length(Article.body).label("body_length"),
        Source.kind.label("source__kind"),
        Source.trust.label("source__trust"),
        *metric_columns(RANK_METRICS),
    ).join(Source, Source.id == Article.source_id)


def article_list_columns():
    return [
        *[
            getattr(Article, key)
            for key in ArticleListOut.model_fields
            if key not in {"source", "metrics"}
        ],
        Source.id.label("source__id"),
        Source.name.label("source__name"),
        Source.kind.label("source__kind"),
        Source.trust.label("source__trust"),
        *metric_columns(LIST_METRICS),
    ]


def projected_article(row):
    values, source, metrics = {}, {}, {}
    for key, value in row._mapping.items():
        if key.startswith("source__"):
            source[key.removeprefix("source__")] = value
        elif key.startswith("metrics__"):
            if value is None:
                continue
            path = key.split("__")[1:]
            target = metrics
            for segment in path[:-1]:
                target = target.setdefault(segment, {})
            target[path[-1]] = value
        else:
            values[key] = value
    return SimpleNamespace(**values, source=SimpleNamespace(**source), metrics=metrics)


async def list_articles(session, ids):
    if not ids:
        return {}
    rows = await session.execute(
        select(*article_list_columns())
        .join(Source, Source.id == Article.source_id)
        .where(Article.id.in_(ids))
    )
    return {
        row.id: ArticleListOut.model_validate(projected_article(row)).model_dump() for row in rows
    }
