import re
from datetime import UTC, datetime, timedelta

from sqlalchemy import DateTime, Text, case, cast, func, literal, or_, select

from .models import Annotation, Article, PersonalTag, Source, UTCDateTime


def personal_match(value):
    return or_(
        Article.id.in_(
            select(Annotation.article_id).where(Annotation.note.icontains(value, autoescape=True))
        ),
        Article.id.in_(
            select(PersonalTag.article_id).where(
                PersonalTag.label.icontains(value, autoescape=True)
            )
        ),
    )


def article_timestamp():
    return func.coalesce(Article.published_at, Article.source_updated_at, Article.collected_at)


def article_topic(topic):
    return cast(Article.technical_topics, Text).contains(f'"{topic}"', autoescape=True)


def activity_timestamp(dialect):
    """Hub activity is a source timestamp, never a local metrics-refresh timestamp."""
    raw = func.coalesce(
        func.nullif(Article.metrics["model"]["hub_updated_at"].as_string(), ""),
        func.nullif(Article.metrics["updated_at"].as_string(), ""),
        func.nullif(Article.metrics["model"]["hub_created_at"].as_string(), ""),
    )
    iso_date = raw.regexp_match(
        r"^[0-9]{4}-[0-9]{2}-[0-9]{2}([T ][0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}(:?[0-9]{2})?)?)?$"
    )
    if dialect == "postgresql":
        # parse_time treats timezone-free source dates as UTC, regardless of the DB timezone.
        has_offset = raw.regexp_match(r"[T ].*(Z|[+-][0-9]{2}(:?[0-9]{2})?)$")
        timestamp = case(
            (has_offset, cast(raw, UTCDateTime)),
            else_=func.timezone("UTC", cast(raw, DateTime), type_=UTCDateTime),
        )
        parsed = case(
            (
                iso_date & func.pg_input_is_valid(raw, literal("timestamp with time zone")),
                timestamp,
            ),
            else_=None,
        )
    else:
        parsed = case(
            (iso_date, func.strftime("%Y-%m-%d %H:%M:%f000", raw, type_=UTCDateTime)),
            else_=None,
        )
    return case(
        (
            Source.kind.in_(["hf_models", "hf_datasets"]),
            func.coalesce(Article.source_updated_at, parsed, Article.published_at),
        ),
        else_=Article.published_at,
    )


def article_query(
    q: str = "",
    source: str | None = None,
    category: str | None = None,
    favorite: bool | None = None,
    read: bool | None = None,
    status: str | None = None,
    after: datetime | None = None,
    before: datetime | None = None,
    dialect="postgresql",
):
    statement = select(Article)
    if source:
        statement = statement.where(Article.source_id == source)
    if category:
        statement = statement.where(Article.category == category)
    if favorite is not None:
        statement = statement.where(Article.is_favorite == favorite)
    if read is not None:
        statement = statement.where(Article.is_read == read)
    if status:
        statement = statement.where(Article.status == status)
    timestamp = article_timestamp()
    if after:
        statement = statement.where(timestamp >= after)
    if before:
        statement = statement.where(timestamp < before)
    query = q.strip()
    if query:
        document = (
            func.coalesce(Article.title, "")
            + " "
            + func.coalesce(Article.title_zh, "")
            + " "
            + func.coalesce(Article.body, "")
            + " "
            + func.coalesce(Article.summary_zh, "")
        )
        if (
            dialect == "postgresql"
            and re.search(r"[A-Za-z0-9]", query)
            and not re.search(r"[\u3400-\u9fff]", query)
        ):
            statement = statement.where(
                or_(
                    Article.title.icontains(query, autoescape=True),
                    func.to_tsvector("simple", document).bool_op("@@")(
                        func.websearch_to_tsquery("simple", query)
                    ),
                )
            )
        else:
            escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            statement = statement.where(
                or_(
                    Article.title.ilike(f"%{escaped}%", escape="\\"),
                    Article.title_zh.ilike(f"%{escaped}%", escape="\\"),
                    Article.body.ilike(f"%{escaped}%", escape="\\"),
                    Article.summary_zh.ilike(f"%{escaped}%", escape="\\"),
                    Article.local_brief["text"].as_string().ilike(f"%{escaped}%", escape="\\"),
                )
            )
    return statement


def filtered_articles(
    dialect,
    *,
    technical=None,
    days=None,
    has_summary=None,
    summary_scope=None,
    personal="",
    topic=None,
    content_type=None,
    publisher=None,
    sort=None,
    **base,
):
    query = article_query(dialect=dialect, **base)
    if summary_scope == "record":
        query = query.where(
            Article.local_brief["kind"].as_string() == "record",
            Article.summary_zh == Article.local_brief["text"].as_string(),
        )
    if technical is not None:
        query = query.where(Article.technical_eligible.is_(technical))
    if days is not None:
        query = query.where(article_timestamp() >= datetime.now(UTC) - timedelta(days=days))
    if has_summary is not None:
        query = query.where((func.trim(func.coalesce(Article.summary_zh, "")) != "") == has_summary)
    if personal.strip():
        query = query.where(personal_match(personal.strip()))
    if topic:
        query = query.where(article_topic(topic))
    resources = {
        "tools": ["tool", "plugin", "framework", "client", "application"],
        "projects": ["project"],
        "workflows": ["workflow"],
    }
    if content_type == "models":
        query = query.where(Article.metrics["kind"].as_string().in_(["model", "model_release"]))
    elif content_type in resources:
        query = query.where(
            Article.metrics["resource"]["type"].as_string().in_(resources[content_type])
        )
    elif content_type == "papers":
        query = query.where(Article.source.has(kind="arxiv"))
    elif content_type == "datasets":
        query = query.where(Article.metrics["kind"].as_string() == "dataset")
    if publisher:
        query = query.where(
            func.coalesce(
                Article.metrics["model"]["publisher_id"].as_string(),
                Article.metrics["publisher_id"].as_string(),
                select(Source.config["publisher_id"].as_string())
                .where(Source.id == Article.source_id)
                .scalar_subquery(),
            )
            == publisher
        )
    if sort == "citations":
        query = query.where(Article.source.has(kind="arxiv"))
    elif sort in {"downloads", "likes"}:
        query = query.where(Article.source.has(Source.kind.in_(["hf_models", "hf_datasets"])))
    elif sort in {"points", "comments"}:
        query = query.where(Article.source.has(kind="hackernews"))
    return query
