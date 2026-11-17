from contextlib import contextmanager
from datetime import UTC, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from frontiersignal.article_reading import reading_revision, reading_state
from frontiersignal.models import Article, Source, WorkbenchState
from sqlalchemy import event, text


@pytest.fixture
async def reading_article(client, database):
    db, _ = database
    async with db.sessions() as session:
        session.add(Source(id="reading", name="Reading", kind="rss", url="https://example.com"))
        await session.flush()
        session.add(
            Article(
                id="reading",
                source_id="reading",
                identity_key="reading",
                content_hash="original-v1",
                title="Original title",
                body="Original body " * 30000,
                metrics={"large": "x" * 200000},
                status="failed",
                analysis_attempts=3,
            )
        )
        source = await session.get(Source, "reading")
        source.cursor = {"large": "x" * 200000}
        await session.commit()
    return "reading"


@contextmanager
def sql_statements(db):
    statements = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement.lower())

    event.listen(db.engine.sync_engine, "before_cursor_execute", capture)
    try:
        yield statements
    finally:
        event.remove(db.engine.sync_engine, "before_cursor_execute", capture)


async def test_state_is_bounded_projection_and_matches_detail(client, database, reading_article):
    db, _ = database
    detail = (await client.get("/api/articles/reading")).json()
    with sql_statements(db) as statements:
        response = await client.get("/api/articles/reading/state")
    assert response.status_code == 200
    assert len(response.content) < 1500
    assert len(response.content) < len(str(detail).encode()) / 100
    assert response.json()["reading_revision"] == detail["reading_revision"]
    assert response.json()["summary_processing"]["can_retry"]
    assert len(statements) == 2
    assert all("sources" not in sql and "articles.body" not in sql for sql in statements)
    assert all(", articles.metrics," not in sql for sql in statements)
    assert all(not sql.startswith(("update", "insert", "delete")) for sql in statements)


async def test_revision_changes_only_with_reading_content(client, database, reading_article):
    db, _ = database

    async def revision():
        return (await client.get("/api/articles/reading/state")).json()["reading_revision"]

    initial = await revision()
    await client.patch(
        "/api/articles/reading?view=flags", json={"is_read": True, "is_favorite": True}
    )
    async with db.sessions() as session:
        article = await session.get(Article, "reading")
        article.metrics = {"stars": 1000}
        article.updated_at = datetime.now(UTC)
        article.status, article.analysis_attempts = "processing", 4
        await session.commit()
    assert await revision() == initial
    async with db.sessions() as session:
        article = await session.get(Article, "reading")
        article.title_zh, article.summary_zh = "中文标题", "新的中文摘要"
        article.analysis_hash, article.analyzed_at = "analysis-v1", datetime.now(UTC)
        article.status = "analyzed"
        await session.commit()
    analyzed = await revision()
    assert analyzed != initial
    async with db.sessions() as session:
        article = await session.get(Article, "reading")
        article.analyzed_at += timedelta(seconds=1)
        await session.commit()
    assert await revision() != analyzed
    async with db.sessions() as session:
        article = await session.get(Article, "reading")
        article.content_hash, article.body = "original-v2", "Updated original"
        article.title_zh = article.summary_zh = article.analysis_hash = None
        await session.commit()
    assert await revision() not in {initial, analyzed}


def test_revision_timestamp_uses_utc():
    at = datetime(2026, 11, 13, tzinfo=UTC)
    fingerprints = {
        reading_revision(
            SimpleNamespace(content_hash="same", analysis_hash="same", analyzed_at=value)
        )
        for value in [at, at.astimezone(timezone(timedelta(hours=14))), at.replace(tzinfo=None)]
    }
    assert len(fingerprints) == 1


async def test_state_with_postgres_session_timezone(database, reading_article):
    db, _ = database
    if db.engine.dialect.name != "postgresql":
        pytest.skip("PostgreSQL session timezone")
    async with db.sessions() as session:
        article = await session.get(Article, "reading")
        article.analyzed_at = datetime(2026, 11, 13, tzinfo=UTC)
        await session.commit()
        before = await reading_state(session, "reading")
        await session.execute(text("SET LOCAL TIME ZONE 'Pacific/Kiritimati'"))
        after = await reading_state(session, "reading")
        assert before["reading_revision"] == after["reading_revision"]


@pytest.mark.parametrize(
    "status,all_content,deferred,allowed",
    [
        ("failed", False, False, True),
        ("filtered", False, False, False),
        ("analyzed", False, False, False),
        ("failed", False, True, False),
        ("filtered", True, False, True),
    ],
)
async def test_state_keeps_retry_policy(
    client, database, reading_article, status, all_content, deferred, allowed
):
    db, _ = database
    async with db.sessions() as session:
        article = await session.get(Article, "reading")
        article.status = status
        if deferred:
            article.metrics = {"analysis_deferred_hash": article.content_hash}
        policy = await session.get(WorkbenchState, "chinese-summaries")
        if policy:
            policy.value = {"all_content": all_content}
        else:
            session.add(WorkbenchState(id="chinese-summaries", value={"all_content": all_content}))
        await session.commit()
    result = (await client.get("/api/articles/reading/state")).json()
    assert result["summary_processing"]["can_retry"] is allowed


async def test_flags_response_is_compact_and_legacy_response_compatible(
    client, database, reading_article
):
    db, _ = database
    with sql_statements(db) as statements:
        response = await client.patch(
            "/api/articles/reading?view=flags", json={"is_favorite": True}
        )
    assert response.json() == {"id": "reading", "is_favorite": True, "is_read": False}
    assert len(response.content) < 100
    assert not any("sources" in sql or "articles.body" in sql for sql in statements)
    with sql_statements(db) as unchanged_statements:
        await client.patch("/api/articles/reading?view=flags", json={"is_favorite": True})
    assert len(unchanged_statements) == 1
    assert unchanged_statements[0].startswith("select")
    unchanged = await client.patch("/api/articles/reading?view=flags", json={"is_read": None})
    assert unchanged.json() == response.json()
    legacy = await client.patch("/api/articles/reading", json={"is_read": True})
    assert legacy.json()["body"].startswith("Original body")
    assert legacy.json()["source"]["id"] == "reading"
    assert legacy.json()["is_read"] and legacy.json()["is_favorite"]


async def test_reading_routes_validate_requests(client):
    assert (await client.get("/api/articles/missing/state")).status_code == 404
    assert (
        await client.patch("/api/articles/missing?view=flags", json={"is_read": True})
    ).status_code == 404
    assert (await client.patch("/api/articles/missing?view=other", json={})).status_code == 422
    assert (
        await client.patch("/api/articles/missing?view=flags", json={"body": "oops"})
    ).status_code == 422
