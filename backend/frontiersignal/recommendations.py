import math
from datetime import datetime, timedelta
from types import SimpleNamespace

from sqlalchemy import or_, select
from sqlalchemy.orm import joinedload

from .models import Article, ArticleLink, Repository, RepositoryTracking, Source, StarSnapshot
from .momentum import project_momentum
from .normalizer import canonical_url
from .projects import parse_time, star_growth
from .queries import activity_timestamp, article_topic
from .read_models import article_candidate_query, list_articles, projected_article
from .recommendation_state import exposure_state, load_policy
from .repository_tracking import sampling_tier, tracking_key, tracking_view
from .schemas import ArticleOut, BriefPreview
from .similarity import distinct_model_ids
from .topics import public_topics

CANDIDATE_LIMIT = 1000


def recency(value: datetime | None, at: datetime, half_life_hours: float) -> float:
    if value is None or value > at + timedelta(minutes=5):
        return 0.0
    hours = max(0.0, (at - value).total_seconds() / 3600)
    return 2 ** (-hours / half_life_hours)


def activity_time(article):
    if article.source.kind in {"hf_models", "hf_datasets"}:
        if getattr(article, "source_updated_at", None) is not None:
            return article.source_updated_at
        try:
            model = article.metrics.get("model") or {}
            return (
                parse_time(model.get("hub_updated_at") or article.metrics.get("updated_at"))
                or parse_time(model.get("hub_created_at"))
                or article.published_at
            )
        except (ValueError, TypeError):
            pass
    return article.published_at


def project_view(repository, article, snapshots, at, interests):
    growth24 = star_growth(snapshots, at, 1)
    growth7 = star_growth(snapshots, at, 7)
    momentum = project_momentum(repository, article, snapshots, at, interests)
    infrastructure = article.metrics.get("infrastructure")
    channels = article.metrics.get("discovery_channels", [])
    if infrastructure and not {"growth", "legacy"}.intersection(channels):
        momentum["is_rising"] = False
        momentum["score"] = 0
        momentum["status"] = "new" if momentum["is_new"] else "watching"
    match = bool(set(article.technical_topics) & set(interests))
    reasons = momentum["reasons"] + list(article.technical_reasons[:2])
    if repository.has_code:
        reasons.append("官方目录 API 已发现代码文件，尚未运行验证")
    elif repository.language and repository.size_kb:
        reasons.append(f"仓库非空且标记 {repository.language}，实现质量仍需阅读核验")
    if match:
        reasons.append("匹配当前研究偏好")
    return {
        "id": repository.id,
        "article_id": article.id,
        "name": repository.full_name,
        "description": repository.description,
        "summary_zh": article.summary_zh,
        "local_brief": BriefPreview.model_validate(article.local_brief).model_dump()
        if getattr(article, "local_brief", None)
        else None,
        "analysis_status": article.status,
        "analysis_error": article.analysis_error,
        "url": repository.url,
        "language": repository.language,
        "license": repository.license,
        "topics": article.technical_topics,
        "stars": repository.stars,
        "forks": repository.forks,
        "growth_24h": growth24,
        "growth_7d": growth7,
        "momentum": {key: value for key, value in momentum.items() if key != "reasons"},
        "created_at": repository.created_at,
        "pushed_at": repository.pushed_at,
        "updated_at": repository.updated_at,
        "observed_at": repository.observed_at,
        "first_seen_at": repository.first_seen_at,
        "has_code": repository.has_code,
        "code_evidence": repository.code_evidence,
        "latest_release": repository.latest_release,
        "tracked": repository.tracked,
        "sampling_tier": sampling_tier(repository, at),
        "recommendation_score": momentum["score"],
        "reasons": reasons,
        "is_read": article.is_read,
        "is_favorite": article.is_favorite,
        "infrastructure": infrastructure,
        "official_organization": article.metrics.get("official_organization"),
        "discovery_channels": channels,
        "technical_eligible": article.technical_eligible,
    }


async def ranked_projects(session, at, interests, topic=None, q="", *, read=None, favorite=None):
    repository_fields = (
        "id",
        "full_name",
        "description",
        "url",
        "language",
        "license",
        "stars",
        "forks",
        "size_kb",
        "created_at",
        "pushed_at",
        "updated_at",
        "observed_at",
        "first_seen_at",
        "has_code",
        "code_evidence",
        "latest_release",
        "tracked",
        "star_history",
    )
    query = (
        select(
            *[getattr(Repository, key).label("repo__" + key) for key in repository_fields],
            Article.id,
            Article.summary_zh,
            Article.local_brief,
            Article.status,
            Article.analysis_error,
            Article.technical_score,
            Article.technical_topics,
            Article.technical_reasons,
            Article.technical_eligible,
            Article.is_read,
            Article.is_favorite,
            Article.metrics["infrastructure"].label("infrastructure"),
            Article.metrics["discovery_channels"].label("discovery_channels"),
            Article.metrics["official_organization"].label("official_organization"),
        )
        .select_from(Repository)
        .join(Article, Repository.article_id == Article.id)
        .where(
            or_(
                Article.technical_eligible.is_(True) & (Article.status != "filtered"),
                Article.metrics["infrastructure"]["kind"].as_string() == "fixed",
            ),
            Repository.archived.is_(False),
            or_(
                Article.metrics["fork"].as_boolean().is_(None),
                Article.metrics["fork"].as_boolean().is_(False),
            ),
        )
    )
    if read is not None:
        query = query.where(Article.is_read.is_(read))
    if favorite is not None:
        query = query.where(Article.is_favorite.is_(favorite))
    if topic:
        query = query.where(article_topic(topic))
    if q.strip():
        escaped = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        query = query.where(
            (Repository.full_name.ilike(f"%{escaped}%", escape="\\"))
            | (Repository.description.ilike(f"%{escaped}%", escape="\\"))
        )
    result = await session.execute(
        query.order_by(Repository.observed_at.desc(), Repository.id).limit(CANDIDATE_LIMIT + 1)
    )
    projected = result.all()
    truncated = len(projected) > CANDIDATE_LIMIT
    rows = []
    for row in projected[:CANDIDATE_LIMIT]:
        values = dict(row._mapping)
        repo = SimpleNamespace(**{key: values.pop("repo__" + key) for key in repository_fields})
        metrics = {
            key: values.pop(key)
            for key in ("infrastructure", "discovery_channels", "official_organization")
        }
        metrics["discovery_channels"] = metrics["discovery_channels"] or []
        rows.append((repo, SimpleNamespace(**values, metrics=metrics)))
    identifiers = [repo.id for repo, _ in rows]
    snapshots = (
        (
            await session.execute(
                select(
                    StarSnapshot.repository_id, StarSnapshot.observed_at, StarSnapshot.stars
                ).where(
                    StarSnapshot.repository_id.in_(identifiers),
                    StarSnapshot.observed_at >= at - timedelta(days=9),
                    StarSnapshot.observed_at <= at,
                )
            )
        ).all()
        if identifiers
        else []
    )
    history = {}
    for snapshot in snapshots:
        history.setdefault(snapshot.repository_id, []).append(snapshot)
    results = [
        project_view(repo, article, history.get(repo.id, []), at, interests)
        for repo, article in rows
    ]
    tracking = (
        {
            row.full_name: tracking_view(row)
            for row in await session.scalars(
                select(RepositoryTracking).where(
                    RepositoryTracking.full_name.in_(
                        [tracking_key(repo.full_name) for repo, _ in rows]
                    )
                )
            )
        }
        if rows
        else {}
    )
    for item in results:
        item["tracking"] = tracking.get(tracking_key(item["name"]))
    results.sort(
        key=lambda row: (not row["momentum"]["is_rising"], -row["recommendation_score"], row["id"])
    )
    return results, truncated


def article_rank(article, at, interests, include_heat=True):
    score = article.technical_score * 0.5
    reasons = list(article.technical_reasons[:2])
    fresh = recency(
        activity_time(article), at, 24 if article.source.kind == "hackernews" else 7 * 24
    )
    score += 15 * fresh
    if set(article.technical_topics) & set(interests):
        score += 5
        reasons.append("匹配当前研究偏好")
    if article.score is not None and article.is_ai_related:
        score += min(10, article.score / 10)
    if article.source.trust == "official":
        score += 10
        reasons.append("官方原始发布，结论仍需独立验证")
    elif article.source.kind == "arxiv":
        body_length = getattr(article, "body_length", None)
        if body_length is None:
            body_length = len(article.body)
        score += 8 if body_length >= 200 else 3
        reasons.append("提供论文摘要与作者信息；预印本不等于已验证结论")
    elif article.source.kind in {"github", "github_discovery", "hf_models", "hf_datasets"}:
        score += 6
        reasons.append("可追溯的代码、模型或数据资源")
    if article.source.kind == "hf_models":
        reasons.append("依据 Hub 仓库更新时间，非官方模型发布日期；热度不证明性能")
    if include_heat and article.source.kind == "hackernews":
        points = article.metrics.get("points")
        comments = article.metrics.get("comments_count")
        if isinstance(points, int) and points >= 0:
            score += min(25, math.log1p(points) * 3) * math.sqrt(fresh)
            reasons.append(
                f"HN {points} points"
                + (f"、{comments} 条评论" if isinstance(comments, int) else "")
            )
        if isinstance(comments, int) and comments >= 0:
            score += min(10, math.log1p(comments) * 2) * math.sqrt(fresh)
    if article.is_read:
        score -= 5
    return round(max(0, min(100, score)), 2), reasons


def candidate_budgets(section_limits):
    active = {key: value for key, value in section_limits.items() if value > 0}
    total = sum(active.values())
    if not total:
        return {}
    budgets = {key: CANDIDATE_LIMIT * value // total for key, value in active.items()}
    for key in list(active)[: CANDIDATE_LIMIT - sum(budgets.values())]:
        budgets[key] += 1
    return budgets


async def recommendation_candidates(session, at, topic, policy, projects):
    activity = activity_timestamp(session.bind.dialect.name)
    kind = Article.metrics["kind"].as_string()
    resource = Article.metrics["resource"]["type"].as_string()
    project_ids = [
        p["article_id"] for p in projects if p["momentum"]["is_new"] or p["momentum"]["is_rising"]
    ]
    query = (
        select(Article.id)
        .join(Source, Source.id == Article.source_id)
        .where(
            Article.technical_eligible.is_(True),
            Article.status != "filtered",
            activity >= at - timedelta(days=30),
            activity <= at + timedelta(minutes=5),
            or_(kind.is_(None), kind != "repository", Article.id.in_(project_ids)),
        )
    )
    if topic:
        query = query.where(article_topic(topic))
    filters = {
        "hot": (Source.kind == "hackernews") & (Article.published_at >= at - timedelta(hours=72)),
        "papers": (Source.kind == "arxiv") & (Article.published_at >= at - timedelta(days=14)),
        "models": kind.in_(["model", "model_release"]),
        "tools": resource.in_(["tool", "plugin", "framework", "client", "application"]),
        "workflows": resource == "workflow",
        "official": Source.trust == "official",
        "discoveries": or_(kind.is_(None), kind != "repository"),
    }
    budgets = candidate_budgets(policy.section_limits)
    # Reserve bounded candidate space for the existing fresh-HN seats as well.
    if "hot" in budgets:
        fresh = (
            budgets["hot"] * min(2, policy.section_limits["hot"]) // policy.section_limits["hot"]
        )
        budgets["hot"] -= fresh
        budgets["hot_fresh"] = fresh
        filters["hot_fresh"] = filters["hot"] & (Article.published_at >= at - timedelta(hours=12))
    identifiers, coverage = set(), {}
    for key, budget in budgets.items():
        if not budget:
            continue
        candidates = list(
            (
                await session.scalars(
                    query.where(filters[key])
                    .order_by(
                        Article.technical_score.desc(), Article.published_at.desc(), Article.id
                    )
                    .limit(budget + 1)
                )
            ).all()
        )
        identifiers.update(candidates[:budget])
        coverage[key] = {
            "budget": budget,
            "loaded": min(len(candidates), budget),
            "truncated": len(candidates) > budget,
        }
    rows = (
        [
            projected_article(row)
            for row in await session.execute(
                article_candidate_query().where(Article.id.in_(identifiers)).order_by(Article.id)
            )
        ]
        if identifiers
        else []
    )
    return rows, coverage


async def recommendation_dashboard(session, at, interests, topic=None, view="full"):
    policy = await load_policy(session)
    projects, project_truncated = await ranked_projects(session, at, interests, topic)
    project_selection = [p for p in projects if p["momentum"]["is_rising"]][:6]
    selected_ids = {p["id"] for p in project_selection}
    emerging = [
        p
        for p in projects
        if p["momentum"]["is_new"]
        and p["id"] not in selected_ids
        and p["observed_at"] >= at - timedelta(hours=24)
    ][:4]
    rows, candidate_coverage = await recommendation_candidates(session, at, topic, policy, projects)
    truncated = any(item["truncated"] for item in candidate_coverage.values())
    rows_by_id = {row.id: row for row in rows}
    links = (
        (
            await session.scalars(
                select(ArticleLink).where(
                    ArticleLink.left_id.in_(rows_by_id),
                    ArticleLink.right_id.in_(rows_by_id),
                    ArticleLink.method.in_(
                        [
                            "same_url",
                            "same_content",
                            "title_similarity",
                            "model_reference",
                            "paper_reference",
                        ]
                    ),
                    ArticleLink.similarity >= 0.96,
                )
            )
        ).all()
        if rows
        else []
    )
    neighbors = {}
    for link in links:
        if distinct_model_ids(rows_by_id[link.left_id], rows_by_id[link.right_id]):
            continue
        neighbors.setdefault(link.left_id, set()).add(link.right_id)
        neighbors.setdefault(link.right_id, set()).add(link.left_id)
    seen = {p["article_id"] for p in project_selection + emerging}
    urls = {canonical_url(p["url"]) for p in project_selection + emerging}
    model_ids = set()
    exposures = await exposure_state(session, rows, at, policy.repeat_hours)
    topic_counts = {}
    ranks, topics_by_id, urls_by_id, model_ids_by_id = {}, {}, {}, {}
    interest_set = set(interests)
    for row in rows:
        ranks[row.id] = {heat: article_rank(row, at, interest_set, heat) for heat in (True, False)}
        model = row.metrics.get("model") or {}
        explicit = [key for key in row.technical_topics if key in policy.topic_weights]
        topics_by_id[row.id] = (
            [topic]
            if topic
            else explicit or model.get("topics") or row.technical_topics or ["other"]
        )
        urls_by_id[row.id] = canonical_url(row.original_url)
        model_id = model.get("id")
        model_ids_by_id[row.id] = model_id.casefold() if isinstance(model_id, str) else None

    def choose(candidates, limit=6, heat=True):
        if limit <= 0:
            return []

        def fair_key(row):
            focus = min(
                topics_by_id[row.id],
                key=lambda key: (topic_counts.get(key, 0) / policy.topic_weights.get(key, 1), key),
            )
            return (
                exposures[row.id]["recent"],
                topic_counts.get(focus, 0) / policy.topic_weights.get(focus, 1),
                -ranks[row.id][heat][0],
                row.id,
            ), focus

        ranked = list(candidates)
        selected = []
        while ranked:
            row = min(ranked, key=lambda row: fair_key(row)[0])
            ranked.remove(row)
            url = urls_by_id[row.id]
            model_id = model_ids_by_id[row.id]
            if row.id in seen or (url and url in urls) or neighbors.get(row.id, set()) & seen:
                continue
            if model_id and model_id in model_ids:
                continue
            seen.add(row.id)
            focus = fair_key(row)[1]
            topic_counts[focus] = topic_counts.get(focus, 0) + 1
            if url:
                urls.add(url)
            if model_id:
                model_ids.add(model_id)
            score, reasons = ranks[row.id][heat]
            selected.append(
                {
                    "article": row.id,
                    "recommendation_score": score,
                    "reasons": reasons,
                    "related_count": len(neighbors.get(row.id, set())),
                    "exposure": exposures[row.id],
                }
            )
            if len(selected) >= limit:
                break
        return selected

    hn = [
        row
        for row in rows
        if row.source.kind == "hackernews"
        and row.published_at
        and row.published_at >= at - timedelta(hours=72)
    ]
    hot_limit = policy.section_limits["hot"]
    hot = choose(hn, limit=max(0, hot_limit - min(2, hot_limit)))
    fresh = choose(
        [row for row in hn if row.published_at >= at - timedelta(hours=12)],
        limit=min(2, hot_limit),
        heat=False,
    )
    hot += fresh
    if len(hot) < hot_limit:
        hot += choose(hn, limit=hot_limit - len(hot))
    papers = choose(
        [
            row
            for row in rows
            if row.source.kind == "arxiv"
            and row.published_at
            and row.published_at >= at - timedelta(days=14)
        ],
        limit=policy.section_limits["papers"],
    )
    models = choose(
        [row for row in rows if row.metrics.get("kind") in {"model", "model_release"}],
        limit=policy.section_limits["models"],
        heat=False,
    )
    tools = choose(
        [
            row
            for row in rows
            if (row.metrics.get("resource") or {}).get("type")
            in {"tool", "plugin", "framework", "client", "application"}
        ],
        limit=policy.section_limits["tools"],
        heat=False,
    )
    workflows = choose(
        [row for row in rows if (row.metrics.get("resource") or {}).get("type") == "workflow"],
        limit=policy.section_limits["workflows"],
        heat=False,
    )
    official = choose(
        [row for row in rows if row.source.trust == "official"],
        limit=policy.section_limits["official"],
    )
    discoveries = choose(
        [row for row in rows if row.metrics.get("kind") != "repository"],
        limit=policy.section_limits["discoveries"],
        heat=False,
    )
    selected = hot + papers + models + tools + workflows + official + discoveries
    identifiers = [item["article"] for item in selected]
    if view == "list":
        articles = await list_articles(session, identifiers)
    else:
        full_rows = (
            (
                await session.scalars(
                    select(Article)
                    .where(Article.id.in_(identifiers))
                    .options(joinedload(Article.source).defer(Source.cursor, raiseload=True))
                )
            ).all()
            if identifiers
            else []
        )
        articles = {row.id: ArticleOut.model_validate(row).model_dump() for row in full_rows}
    for item in selected:
        item["article"] = articles[item["article"]]
    return {
        "generated_at": at,
        "topics": public_topics(),
        "interests": interests,
        "policy": policy.model_dump(),
        "projects": project_selection,
        "emerging_projects": emerging,
        "sections": [
            {
                "id": "models",
                "title": "模型发布与更新",
                "window": "近 30 天 · 区分官方发布与模型仓库更新",
                "items": models,
            },
            {
                "id": "tools",
                "title": "开发工具与应用",
                "window": "近 30 天 · 新项目与增长异动",
                "items": tools,
            },
            {
                "id": "workflows",
                "title": "创作工作流",
                "window": "近 30 天 · 原文依赖与运行说明",
                "items": workflows,
            },
            {
                "id": "hot",
                "title": "今日 AI 技术热点",
                "window": "近 72 小时 · 保留新帖席位",
                "items": hot,
            },
            {
                "id": "papers",
                "title": "最新前沿论文",
                "window": "近 14 天 · AI、工程与科学研究",
                "items": papers,
            },
            {
                "id": "official",
                "title": "官方模型与技术发布",
                "window": "近 30 天",
                "items": official,
            },
            {
                "id": "discoveries",
                "title": "高价值技术发现",
                "window": "近 30 天 · 技术与证据优先",
                "items": discoveries,
            },
        ],
        "counts": {
            "projects": len(projects),
            "growth_pending": sum(p["momentum"]["signal"] is None for p in projects),
            "rising": sum(p["momentum"]["is_rising"] for p in projects),
            "new": sum(p["momentum"]["is_new"] for p in projects),
        },
        "coverage": {
            "project_candidates_truncated": project_truncated,
            "article_candidates_truncated": truncated,
            "candidate_limit": CANDIDATE_LIMIT,
            "article_candidates_loaded": len(rows),
            "sections": candidate_coverage,
        },
    }


def project_pool(items, pool):
    if pool == "infrastructure":
        return [row for row in items if row["infrastructure"]]
    if pool in ("rising", "new"):
        return [row for row in items if row["momentum"][f"is_{pool}"]]
    return items
