from datetime import UTC, datetime, timedelta

import pytest
from frontiersignal.models import (
    Article,
    ArticleLink,
    RecommendationView,
    Repository,
    Source,
    WorkbenchState,
)
from frontiersignal.queries import activity_timestamp
from frontiersignal.read_models import article_candidate_query, projected_article
from frontiersignal.recommendation_state import SECTION_LIMITS, revision_hash
from frontiersignal.recommendations import (
    activity_time,
    article_rank,
    ranked_projects,
    recommendation_dashboard,
)
from sqlalchemy import event, insert, select, text

AT = datetime(2026, 11, 13, 7, 14, 14, tzinfo=UTC)


def item(identifier, source="perf-paper", **changes):
    return {
        "id": identifier,
        "source_id": source,
        "identity_key": identifier,
        "title": identifier,
        "body": "Research abstract " * 20,
        "original_url": f"https://example.com/{identifier}",
        "content_hash": identifier,
        "status": "analyzed",
        "technical_eligible": True,
        "technical_score": 60,
        "technical_topics": ["audio"],
        "technical_reasons": ["fixture"],
        "published_at": AT - timedelta(days=1),
        "collected_at": AT,
        "updated_at": AT,
        "metrics": {},
        **changes,
    }


async def sources(session):
    session.add_all(
        [
            Source(
                id="perf-paper",
                name="Papers",
                kind="arxiv",
                url="https://example.com/papers",
                cursor={"large": "x" * 200000},
            ),
            Source(
                id="perf-hn", name="Discussion", kind="hackernews", url="https://example.com/hn"
            ),
            Source(
                id="perf-model", name="Models", kind="hf_models", url="https://example.com/models"
            ),
        ]
    )
    await session.flush()


def section(dashboard, name):
    return next(value["items"] for value in dashboard["sections"] if value["id"] == name)


@pytest.mark.parametrize(
    "crowd", ["other_topic", "old", "future", "outside_paper_window", "other_section"]
)
async def test_filter_and_section_budget_precede_thousand_candidate_cap(database, crowd):
    db, _ = database
    async with db.sessions() as session:
        await sources(session)
        changes = {
            "other_topic": {"technical_topics": ["llm"]},
            "old": {"published_at": AT - timedelta(days=60)},
            "future": {"published_at": AT + timedelta(days=1)},
            "outside_paper_window": {"published_at": AT - timedelta(days=20)},
            "other_section": {
                "source_id": "perf-model",
                "published_at": None,
                "source_updated_at": AT,
                "metrics": {"kind": "model"},
            },
        }[crowd]
        await session.execute(
            insert(Article),
            [item(f"crowd-{index}", technical_score=100, **changes) for index in range(1005)],
        )
        await session.execute(insert(Article), [item("audio-paper", technical_score=40)])
        dashboard = await recommendation_dashboard(session, AT, ["audio"], "audio", view="list")
        assert "audio-paper" in [row["article"]["id"] for row in section(dashboard, "papers")]
        assert dashboard["coverage"]["article_candidates_loaded"] <= 1000
        assert sum(v["budget"] for v in dashboard["coverage"]["sections"].values()) == 1000
        if crowd == "other_section":
            assert dashboard["coverage"]["article_candidates_truncated"]
            assert not dashboard["coverage"]["sections"]["papers"]["truncated"]


async def test_hot_fresh_seats_have_a_candidate_budget(database):
    db, _ = database
    async with db.sessions() as session:
        await sources(session)
        await session.execute(
            insert(Article),
            [
                item(
                    f"older-{i}",
                    source="perf-hn",
                    technical_score=100,
                    published_at=AT - timedelta(hours=48),
                )
                for i in range(1005)
            ]
            + [
                item(
                    f"fresh-{i}",
                    source="perf-hn",
                    technical_score=20,
                    published_at=AT - timedelta(hours=1),
                )
                for i in range(2)
            ],
        )
        data = await recommendation_dashboard(session, AT, [], view="list")
        assert {"fresh-0", "fresh-1"} <= {i["article"]["id"] for i in section(data, "hot")}


async def test_project_topic_is_applied_before_candidate_cap(database):
    db, _ = database
    async with db.sessions() as session:
        await sources(session)
        articles = [item(f"repo-{i}", technical_topics=["llm"]) for i in range(1005)]
        articles.append(item("audio-repo"))
        await session.execute(insert(Article), articles)
        await session.execute(
            insert(Repository),
            [
                {
                    "id": value["id"],
                    "article_id": value["id"],
                    "full_name": value["id"],
                    "url": value["original_url"],
                    "stars": 1,
                    "observed_at": AT,
                    "created_at": AT - timedelta(days=1),
                }
                for value in articles
            ],
        )
        projects, truncated = await ranked_projects(session, AT, [], topic="audio")
        assert [row["id"] for row in projects] == ["audio-repo"]
        assert not truncated


async def test_projection_preserves_scores_and_dynamic_weighted_fairness(database, monkeypatch):
    db, _ = database
    async with db.sessions() as session:
        await sources(session)
        session.add(
            WorkbenchState(
                id="recommendations",
                value={
                    "section_limits": {**dict.fromkeys(SECTION_LIMITS, 0), "models": 4},
                    "topic_weights": {"image": 3, "audio": 1},
                },
            )
        )
        values = []
        for topic in ("image", "audio"):
            for index in range(4):
                values.append(
                    item(
                        f"{topic}-{index}",
                        source="perf-model",
                        technical_topics=[topic],
                        technical_score=90 - index if topic == "image" else 70 - index,
                        metrics={
                            "kind": "model",
                            "model": {
                                "id": f"org/{topic}-{index}",
                                "topics": [topic],
                                "hub_updated_at": AT.isoformat(),
                                "revision": "a",
                            },
                        },
                    )
                )
        await session.execute(insert(Article), values)
        full = {row.id: row for row in (await session.scalars(select(Article))).all()}
        for row in await session.execute(article_candidate_query()):
            projected = projected_article(row)
            for heat in (True, False):
                assert article_rank(projected, AT, ["audio"], heat) == article_rank(
                    full[row.id], AT, ["audio"], heat
                )
        calls = []
        original = article_rank

        def counted(*args):
            calls.append(args[0].id)
            return original(*args)

        monkeypatch.setattr("frontiersignal.recommendations.article_rank", counted)
        dashboard = await recommendation_dashboard(session, AT, ["audio"], view="list")
        chosen = [row["article"]["id"] for row in section(dashboard, "models")]
        assert chosen == ["image-0", "audio-0", "image-1", "image-2"]
        assert len(calls) == 2 * len(values)


async def test_exposure_multi_topics_and_dedup_semantics(database):
    db, _ = database
    async with db.sessions() as session:
        await sources(session)
        session.add(
            WorkbenchState(
                id="recommendations",
                value={
                    "section_limits": {**dict.fromkeys(SECTION_LIMITS, 0), "papers": 5},
                },
            )
        )
        values = [
            item("a", technical_score=100, technical_topics=["image", "audio"]),
            item("b", technical_score=95, technical_topics=["audio"]),
            item("c", technical_score=90, technical_topics=["image"]),
            item(
                "duplicate-url",
                technical_score=99,
                original_url="https://example.com/a?utm_source=test",
            ),
            item("linked", technical_score=98),
            item("repeat", technical_score=100, technical_topics=["llm"]),
            item("d", technical_score=80),
        ]
        await session.execute(insert(Article), values)
        session.add(
            ArticleLink(left_id="a", right_id="linked", method="same_content", similarity=1)
        )
        repeated = await session.get(Article, "repeat")
        session.add(
            RecommendationView(
                article_id="repeat",
                revision_hash=revision_hash(repeated),
                first_shown_at=AT,
                last_shown_at=AT,
                count=1,
            )
        )
        data = await recommendation_dashboard(session, AT, [], view="list")
        assert [row["article"]["id"] for row in section(data, "papers")] == [
            "a",
            "c",
            "b",
            "d",
            "repeat",
        ]
        assert section(data, "papers")[0]["related_count"] == 1


@pytest.mark.parametrize(
    "value",
    [
        None,
        "invalid-time",
        "now",
        "2026-09-01T00:00:00Z",
        "2026-11-13T14:14:14+08:00",
        "2026-11-13T06:14:14",
        "2026-11-13",
    ],
)
async def test_hub_activity_sql_matches_scoring_without_local_refresh(database, value):
    db, _ = database
    async with db.sessions() as session:
        if session.bind.dialect.name == "postgresql":
            await session.execute(text("SET LOCAL TIME ZONE 'Asia/Shanghai'"))
        await sources(session)
        await session.execute(
            insert(Article),
            [
                item(
                    "hub",
                    source="perf-model",
                    published_at=None,
                    metrics={"kind": "model", "model": {"hub_updated_at": value}},
                )
            ],
        )
        row = await session.get(Article, "hub")
        sql_time = await session.scalar(
            select(activity_timestamp(session.bind.dialect.name))
            .select_from(Article)
            .join(Source, Source.id == Article.source_id)
        )
        assert sql_time == activity_time(row)
        data = await recommendation_dashboard(session, AT, [], view="list")
        expected = value in {"2026-11-13T14:14:14+08:00", "2026-11-13T06:14:14", "2026-11-13"}
        assert bool(section(data, "models")) == expected


async def test_list_api_omits_heavy_fields_and_preserves_legacy_and_details(
    client, database, monkeypatch
):
    db, _ = database
    monkeypatch.setattr("frontiersignal.discovery_api.now", lambda: AT)
    async with db.sessions() as session:
        await sources(session)
        await session.execute(
            insert(Article),
            [
                item(
                    "large-paper",
                    metrics={"authors": ["Author"], "raw_blob": "x" * 200000},
                    body="B" * 100000,
                    title_zh="测试论文",
                    summary_zh="中文摘要",
                )
            ],
        )
        await session.commit()
    statements = []
    result_columns = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)
        result_columns.extend(column[0] for column in cursor.description or [])

    event.listen(db.engine.sync_engine, "after_cursor_execute", capture)
    try:
        compact = await client.get("/api/recommendations?view=list&topic=audio")
        listing = await client.get("/api/articles?view=list&topic=audio")
    finally:
        event.remove(db.engine.sync_engine, "after_cursor_execute", capture)
    assert compact.status_code == listing.status_code == 200
    assert not any(".cursor" in sql for sql in statements)
    assert not {"body", "metrics", "cursor"}.intersection(result_columns)
    full = (await client.get("/api/recommendations?topic=audio")).json()
    light_item = section(compact.json(), "papers")[0]
    full_item = section(full, "papers")[0]
    assert light_item["recommendation_score"] == full_item["recommendation_score"]
    assert light_item["exposure"] == full_item["exposure"]
    article = light_item["article"]
    assert "body" not in article and "raw_blob" not in article["metrics"]
    assert article["metrics"]["authors"] == ["Author"]
    assert article["id"] == listing.json()["items"][0]["id"]
    legacy = (await client.get("/api/articles?topic=audio")).json()["items"][0]
    detail = (await client.get("/api/articles/large-paper")).json()
    assert legacy["body"] == full_item["article"]["body"] == detail["body"] == "B" * 100000
    assert detail["metrics"]["raw_blob"] == "x" * 200000
    assert (
        len(compact.content)
        < len((await client.get("/api/recommendations?topic=audio")).content) / 5
    )


async def test_sql_length_and_typed_heat_preserve_original_scores(database):
    db, _ = database
    async with db.sessions() as session:
        await sources(session)
        await session.execute(
            insert(Article),
            [
                item("short-paper", body="文" * 199),
                item("long-paper", body="文" * 200),
                item("numeric-heat", source="perf-hn", metrics={"points": 40, "comments_count": 5}),
                item(
                    "text-heat", source="perf-hn", metrics={"points": "40", "comments_count": "5"}
                ),
            ],
        )
        originals = {row.id: row for row in (await session.scalars(select(Article))).all()}
        for row in await session.execute(article_candidate_query()):
            projected = projected_article(row)
            for heat in (True, False):
                assert article_rank(projected, AT, [], heat) == article_rank(
                    originals[row.id], AT, [], heat
                )
        assert (
            article_rank(originals["long-paper"], AT, [])[0]
            - article_rank(originals["short-paper"], AT, [])[0]
            == 5
        )


async def test_list_and_full_pagination_filter_and_sort_match(client, database):
    db, _ = database
    async with db.sessions() as session:
        await sources(session)
        await session.execute(
            insert(Article),
            [
                item("first-paper", metrics={"citations": {"count": 30}}, title_zh="音频研究"),
                item("second-paper", published_at=AT - timedelta(days=2), is_favorite=True),
                item(
                    "hub-model",
                    source="perf-model",
                    published_at=None,
                    source_updated_at=AT,
                    metrics={
                        "kind": "model",
                        "downloads": 3,
                        "likes": 4,
                        "model": {"publisher_id": "qwen"},
                    },
                ),
                item("discussion", source="perf-hn", metrics={"points": 20, "comments_count": 2}),
            ],
        )
        await session.commit()
    filters = [
        {"sort": sort}
        for sort in (
            "published",
            "oldest",
            "citations",
            "downloads",
            "likes",
            "points",
            "comments",
            "technical",
            "collected",
            "score",
        )
    ] + [
        {"favorite": True},
        {"topic": "audio", "publisher": "qwen", "content_type": "models"},
        {"q": "音频研究"},
        {"q": "Research"},
        {"after": AT.isoformat()},
    ]
    for params in filters:
        for page in (1, 2):
            params = {**params, "page_size": 1, "page": page}
            full_response = await client.get("/api/articles", params=params)
            light_response = await client.get("/api/articles", params={**params, "view": "list"})
            assert full_response.status_code == light_response.status_code == 200
            full, light = full_response.json(), light_response.json()
            assert full["total"] == light["total"]
            assert [row["id"] for row in full["items"]] == [row["id"] for row in light["items"]]
            for original, compact in zip(full["items"], light["items"], strict=True):
                assert original["summary_zh"] == compact["summary_zh"]
                assert "body" not in compact
