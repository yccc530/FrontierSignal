"""Paged local inventory. Repository editions use their linked article as the reading identity."""

from datetime import UTC, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from sqlalchemy import JSON, Interval, String, and_, case, cast, column, func, literal, or_, select

from .chinese_summaries import published_local_summary
from .models import Article, Repository, Source, StarSnapshot, UTCDateTime, now
from .projects import SNAPSHOT_FRESH_HOURS, SNAPSHOT_TOLERANCE_HOURS
from .queries import article_timestamp, article_topic
from .topics import TOPICS

router = APIRouter(prefix="/api")
TOOL_RESOURCES = ("tool", "plugin", "framework", "client", "application")
Section = Literal[
    "all",
    "projects",
    "new",
    "papers",
    "models",
    "tools",
    "releases",
    "datasets",
    "workflows",
    "discussions",
    "official",
    "other",
]
Sort = Literal[
    "mixed",
    "activity",
    "added",
    "created",
    "stars",
    "heat",
    "growth24",
    "forks",
    "citations",
    "downloads",
    "points",
]


def inventory(q, topic):
    kind = Article.metrics["kind"].as_string()
    resource = Article.metrics["resource"]["type"].as_string()
    group = case(
        (Repository.id.is_not(None), "projects"),
        (Source.kind == "arxiv", "papers"),
        (kind.in_(["model", "model_release"]), "models"),
        (kind == "dataset", "datasets"),
        (resource == "workflow", "workflows"),
        (resource.in_(TOOL_RESOURCES), "tools"),
        (kind == "release", "releases"),
        (Source.kind == "hackernews", "discussions"),
        (Source.trust == "official", "official"),
        else_="other",
    )
    statement = (
        select(
            Article.id,
            group.label("section"),
            resource.label("resource"),
            Repository.id.label("repo"),
            Repository.stars,
            Repository.forks,
            Repository.created_at,
            Repository.first_seen_at,
            Article.metrics["citations"]["count"].as_integer().label("citations"),
            Article.metrics["downloads"].as_integer().label("downloads"),
            Article.metrics["points"].as_integer().label("points"),
            func.coalesce(Repository.first_seen_at, Article.collected_at).label("added"),
            func.coalesce(
                Repository.pushed_at,
                Repository.created_at,
                Repository.first_seen_at,
                article_timestamp(),
            ).label("activity"),
        )
        .select_from(Article)
        .join(Source, Source.id == Article.source_id)
        .outerjoin(Repository, Repository.article_id == Article.id)
        .where(
            or_(
                Repository.id.is_not(None),
                and_(Article.technical_eligible.is_(True), Article.status != "filtered"),
            )
        )
    )
    if topic:
        statement = statement.where(article_topic(topic))
    if q.strip():
        statement = statement.where(
            or_(
                *(
                    field.icontains(q.strip(), autoescape=True)
                    for field in (
                        Repository.full_name,
                        Repository.description,
                        Article.title,
                        Article.title_zh,
                        Article.summary_zh,
                        Article.local_brief["text"].as_string(),
                        Article.body,
                    )
                )
            )
        )
    return statement.subquery("inventory")


def official_day_stars(dialect, day, end, at):
    """Only observations made after the complete UTC day may supply its acquisitions."""
    history = Repository.star_history
    raw_time = history["observed_at"].as_string()
    if dialect == "postgresql":
        observed = case(
            (
                func.pg_input_is_valid(raw_time, literal("timestamp with time zone")),
                cast(raw_time, UTCDateTime),
            )
        )
        complete = observed.between(end, at)
        rows = func.json_array_elements(history["days"])
    else:
        complete = func.julianday(raw_time).between(func.julianday(end), func.julianday(at))
        rows = func.json_each(history["days"])
    days = rows.table_valued(column("value", JSON))
    value = (
        select(days.c.value["stars"].as_integer())
        .select_from(days)
        .where(days.c.value["date"].as_string() == day)
        .correlate(Repository)
        .limit(1)
        .scalar_subquery()
    )
    return case((complete, value))


def daily_growth(dialect, at, repo_ids=None):
    recent = select(
        StarSnapshot.repository_id,
        StarSnapshot.stars,
        StarSnapshot.observed_at,
        func.row_number()
        .over(
            partition_by=StarSnapshot.repository_id,
            order_by=(StarSnapshot.observed_at.desc(), StarSnapshot.id),
        )
        .label("position"),
    ).where(StarSnapshot.observed_at.between(at - timedelta(hours=SNAPSHOT_FRESH_HOURS), at))
    if repo_ids is not None:
        recent = recent.where(StarSnapshot.repository_id.in_(repo_ids))
    recent = recent.subquery()
    latest = select(recent).where(recent.c.position == 1).cte("latest_snapshot")

    def earlier(hours):
        if dialect == "postgresql":
            return latest.c.observed_at - literal(timedelta(hours=hours), type_=Interval())
        # UTCDateTime stores six fractional digits. Preserve them across SQLite date arithmetic.
        seconds = func.substr(latest.c.observed_at, 1, 19)
        return cast(
            func.strftime("%Y-%m-%d %H:%M:%S", seconds, f"-{hours} hours"), String
        ) + func.substr(latest.c.observed_at, 20)

    baseline_id = (
        select(StarSnapshot.id)
        .where(
            StarSnapshot.repository_id == latest.c.repository_id,
            StarSnapshot.observed_at.between(
                earlier(24 + SNAPSHOT_TOLERANCE_HOURS[24]), earlier(24)
            ),
        )
        .order_by(StarSnapshot.observed_at.desc(), StarSnapshot.id)
        .limit(1)
        .correlate(latest)
        .scalar_subquery()
    )
    return (
        select(
            latest.c.repository_id,
            (latest.c.stars - StarSnapshot.stars).label("growth"),
            StarSnapshot.observed_at.label("baseline_at"),
            latest.c.observed_at.label("growth_at"),
        )
        .select_from(latest)
        .join(StarSnapshot, StarSnapshot.id == baseline_id)
        .cte("daily_growth")
    )


async def catalog_page(
    session, at, *, section, sort, direction, page, page_size, q, topic, basis, days
):
    index = inventory(q, topic)
    c = index.c
    new_time = c.created_at if basis == "created" else c.first_seen_at
    new = new_time.between(at - timedelta(days=days), at)
    tools = c.resource.in_(TOOL_RESOURCES)
    workflows = c.resource == "workflow"
    grouped = await session.execute(
        select(
            c.section,
            func.count(),
            func.count().filter(new),
            func.count().filter(tools),
            func.count().filter(workflows),
        ).group_by(c.section)
    )
    counts = {}
    new_count = tool_count = workflow_count = 0
    for name, count, recent, n_tools, n_workflows in grouped:
        counts[name] = count
        tool_count += n_tools
        workflow_count += n_workflows
        if name == "projects":
            new_count = recent
    counts["all"] = sum(counts.values())
    counts["new"] = new_count
    counts["tools"] = tool_count
    counts["workflows"] = workflow_count
    total = counts.get(section, 0)
    page = min(page, max(1, (total + page_size - 1) // page_size))
    selected = select(c.id, c.section, c.repo, c.activity, c.added)
    if section == "new":
        selected = selected.where(c.section == "projects", new)
    elif section == "tools":
        selected = selected.where(tools)
    elif section == "workflows":
        selected = selected.where(workflows)
    elif section != "all":
        selected = selected.where(c.section == section)

    dialect = session.bind.dialect.name
    midnight = at.astimezone(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    heat_day = (midnight - timedelta(days=1)).date().isoformat()
    day_stars = official_day_stars(dialect, heat_day, midnight, at)
    if sort == "mixed":
        # Interleave complete per-category queues; repositories receive a second slot each round.
        rank = (
            func.row_number().over(partition_by=c.section, order_by=(c.activity.desc(), c.id)) - 1
        )
        ranked = selected.add_columns(rank.label("position")).subquery()
        r = ranked.c
        priority = [
            "projects",
            "papers",
            "models",
            "tools",
            "releases",
            "datasets",
            "discussions",
            "official",
            "workflows",
            "other",
        ]
        ordered = select(r.id, r.section, r.repo, r.activity, r.added).order_by(
            case((r.repo.is_not(None), r.position), else_=r.position * 2),
            case(
                {name: pos for pos, name in enumerate(priority)},
                value=r.section,
                else_=len(priority),
            ),
            r.id,
        )
    else:
        if sort == "growth24":
            growth = daily_growth(dialect, at)
            selected = selected.outerjoin(growth, growth.c.repository_id == c.repo)
            field = growth.c.growth
        elif sort == "heat":
            selected = selected.join(Repository, Repository.id == c.repo)
            field = day_stars
        else:
            field = {
                "activity": c.activity,
                "added": c.added,
                "created": c.created_at,
                "stars": c.stars,
                "forks": c.forks,
                "citations": c.citations,
                "downloads": c.downloads,
                "points": c.points,
            }[sort]
        primary = field.asc() if direction == "asc" else field.desc()
        ordered = selected.order_by(primary.nulls_last(), c.activity.desc(), c.id)

    window = ordered.offset((page - 1) * page_size).limit(page_size)
    selected_rows = (await session.execute(window)).all() if total else []
    ids = [row.id for row in selected_rows]
    items = []
    if ids:
        growth = daily_growth(dialect, at, [row.repo for row in selected_rows if row.repo])
        details = (
            select(
                Article.id,
                Article.title,
                Article.title_zh,
                Article.is_favorite,
                Article.is_read,
                Article.published_at,
                Article.source_updated_at,
                Article.technical_topics.label("topics"),
                Source.kind.label("source_kind"),
                Source.name.label("source_name"),
                func.substr(
                    func.coalesce(
                        func.nullif(func.trim(Article.summary_zh), ""),
                        Article.local_brief["text"].as_string(),
                        Repository.description,
                    ),
                    1,
                    240,
                ).label("excerpt"),
                case(
                    (
                        or_(
                            func.nullif(func.trim(Article.summary_zh), "").is_(None),
                            published_local_summary(),
                        ),
                        Article.local_brief["kind"].as_string(),
                    )
                ).label("brief_kind"),
                func.coalesce(Repository.url, Article.original_url).label("url"),
                Repository.full_name.label("repository"),
                Repository.language,
                Repository.stars,
                Repository.forks,
                Repository.archived,
                day_stars.label("daily_stars"),
                Repository.star_history["observed_at"].as_string().label("daily_observed_at"),
                Article.metrics["citations"]["count"].as_integer().label("citations"),
                Article.metrics["downloads"].as_integer().label("downloads"),
                Article.metrics["points"].as_integer().label("points"),
                Repository.created_at,
                Repository.pushed_at,
                Repository.observed_at,
                growth.c.growth,
                growth.c.baseline_at,
                growth.c.growth_at,
            )
            .select_from(Article)
            .join(Source, Source.id == Article.source_id)
            .outerjoin(Repository, Repository.article_id == Article.id)
            .outerjoin(growth, growth.c.repository_id == Repository.id)
            .where(Article.id.in_(ids))
        )
        by_id = {row.id: dict(row._mapping) for row in await session.execute(details)}
        items = [
            {**by_id[row.id], "section": row.section, "activity": row.activity, "added": row.added}
            for row in selected_rows
            if row.id in by_id
        ]
    return {
        "items": items,
        "counts": counts,
        "total": total,
        "page": page,
        "page_size": page_size,
        "sort": sort,
        "heat_day": heat_day,
    }


@router.get("/catalog")
async def browse_catalog(
    request: Request,
    section: Section = "all",
    sort: Sort | None = None,
    direction: Literal["asc", "desc"] = "desc",
    page: int = Query(1, ge=1),
    page_size: int = Query(30, ge=1, le=100),
    q: str = Query("", max_length=200),
    topic: str | None = None,
    basis: Literal["added", "created"] = "added",
    days: int = Query(7, ge=1, le=365),
):
    if topic and topic not in TOPICS:
        raise HTTPException(422, "未知技术方向")
    sort = sort or ("mixed" if section == "all" else basis if section == "new" else "activity")
    scopes = {
        "mixed": {"all"},
        "stars": {"projects", "new"},
        "heat": {"projects", "new"},
        "growth24": {"projects", "new"},
        "created": {"projects", "new"},
        "forks": {"projects", "new"},
        "citations": {"papers"},
        "points": {"discussions"},
        "downloads": {"models", "datasets"},
    }
    if (sort in scopes and section not in scopes[sort]) or (sort == "mixed" and direction == "asc"):
        raise HTTPException(422, "当前栏目的资料不支持该排序")
    async with request.app.state.db.sessions() as session:
        if session.bind.dialect.name == "postgresql":
            await session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
        return await catalog_page(
            session,
            now(),
            section=section,
            sort=sort,
            direction=direction,
            page=page,
            page_size=page_size,
            q=q,
            topic=topic,
            basis=basis,
            days=days,
        )
