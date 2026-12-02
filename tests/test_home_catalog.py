from datetime import UTC, datetime, timedelta

from frontiersignal.models import Article, Repository, Source, StarSnapshot
from sqlalchemy import insert

AT = datetime(2026, 11, 19, 12, 30, 0, 123456, tzinfo=UTC)


async def seed(database, projects=5):
    db, _ = database
    async with db.sessions() as session:
        for key, kind in [("gh", "github_discovery"), ("paper", "arxiv"), ("hf", "hf_models")]:
            session.add(Source(id=key, kind=kind, name=key, url="https://example.org"))
        await session.flush()
        repos, articles = [], []
        for i in range(projects):
            name = f"project-{i:04}"
            articles.append(
                dict(
                    id=name,
                    identity_key=name,
                    source_id="gh",
                    content_hash=name,
                    title=name,
                    technical_eligible=i % 2 == 0,
                    collected_at=AT,
                    technical_topics=["llm"],
                    metrics={
                        "kind": "repository",
                        "resource": {
                            "type": "plugin" if i == 0 else "workflow" if i == 1 else "project"
                        },
                    },
                )
            )
            history_time = {2: AT - timedelta(days=1), 3: AT + timedelta(hours=1)}.get(i, AT)
            history = (
                {
                    "observed_at": history_time.isoformat(),
                    "days": [{"date": "2026-11-18", "stars": {0: 0, 1: 30}.get(i, 88)}],
                }
                if i < 4
                else None
            )
            repos.append(
                dict(
                    id=str(i),
                    article_id=name,
                    full_name=f"owner/{name}",
                    url="https://example.org/" + name,
                    stars=(projects - i),
                    archived=i == 4,
                    forks=i,
                    observed_at=AT - timedelta(minutes=i),
                    pushed_at=AT - timedelta(hours=i),
                    first_seen_at=AT - timedelta(days=i),
                    created_at=AT - timedelta(days=100 if i == 0 else 2),
                    star_history=history,
                )
            )
        for i in range(7):
            key = f"paper-{i}" if i % 2 == 0 else f"model-{i}"
            articles.append(
                dict(
                    id=key,
                    identity_key=key,
                    source_id="paper" if i % 2 == 0 else "hf",
                    content_hash=key,
                    title=key,
                    technical_eligible=True,
                    collected_at=AT,
                    technical_topics=["audio"],
                    metrics={"kind": "paper", "citations": {"count": i}}
                    if i % 2 == 0
                    else {"kind": "model", "downloads": i},
                )
            )
        articles.append(
            dict(
                id="hidden",
                identity_key="hidden",
                source_id="paper",
                content_hash="hidden",
                title="hidden",
                technical_eligible=False,
                collected_at=AT,
                technical_topics=[],
                metrics={},
            )
        )
        await session.execute(insert(Article), articles)
        await session.execute(insert(Repository), repos)
        for i, first, last in [(0, 100, 90), (1, 10, 10), (2, 20, 60), (3, 5, 90), (4, 12, 100)]:
            end = AT - timedelta(hours=7 if i == 3 else 0)
            for when, n in [(end - timedelta(hours=31 if i == 4 else 24), first), (end, last)]:
                session.add(
                    StarSnapshot(
                        repository_id=str(i),
                        hour_bucket=when.replace(minute=0, second=0, microsecond=0),
                        observed_at=when,
                        stars=n,
                        forks=0,
                    )
                )
        await session.commit()


async def get(client, **params):
    response = await client.get("/api/catalog", params=params)
    assert response.status_code == 200, response.text
    return response.json()


async def test_inventory_is_complete_and_pages_partition_it(client, database, monkeypatch):
    monkeypatch.setattr("frontiersignal.catalog.now", lambda: AT)
    await seed(database, 1005)
    first = await get(client, page_size=6)
    assert first["total"] == 1012 and first["counts"]["projects"] == 1005
    assert first["counts"]["tools"] == first["counts"]["workflows"] == 1
    assert (await get(client, section="tools"))["items"][0]["id"] == "project-0000"
    assert [row["section"] for row in first["items"][:3]] == ["projects", "papers", "models"]
    assert all("body" not in r and "star_history" not in r for r in first["items"])
    other = await get(client, page_size=6, page=2)
    assert not {r["id"] for r in first["items"]} & {r["id"] for r in other["items"]}
    last = await get(client, section="projects", page=99999, page_size=100, sort="stars")
    assert last["page"] == 11 and [r["stars"] for r in last["items"]] == [5, 4, 3, 2, 1]
    assert (await get(client, section="projects", sort="stars", direction="asc", page_size=1))[
        "items"
    ][0]["stars"] == 1
    assert (await get(client, section="projects", q="owner/project-1004"))["total"] == 1
    assert (await get(client, topic="audio"))["total"] == 7
    assert (await get(client, section="new", basis="added", days=7))["total"] == 8
    assert (await get(client, section="new", basis="created", days=7))["total"] == 1004
    assert (await get(client, section="new", q="project-0000", basis="created", days=7))[
        "total"
    ] == 0
    assert (await client.get("/api/catalog?section=models&sort=stars")).status_code == 422
    assert (await get(client, section="papers", sort="citations"))["items"][0]["citations"] == 6


async def test_daily_acquisitions_and_snapshot_growth_have_distinct_evidence(
    client, database, monkeypatch
):
    monkeypatch.setattr("frontiersignal.catalog.now", lambda: AT)
    await seed(database)
    daily = await get(client, section="projects", sort="heat")
    assert daily["heat_day"] == "2026-11-18"
    assert [r["daily_stars"] for r in daily["items"]] == [30, 0, None, None, None]
    assert daily["items"][0]["id"] == "project-0001"
    for direction, values in [
        ("desc", [40, 0, -10, None, None]),
        ("asc", [-10, 0, 40, None, None]),
    ]:
        page = await get(client, section="projects", sort="growth24", direction=direction)
        assert [r["growth"] for r in page["items"]] == values
        assert all(r["baseline_at"] and r["growth_at"] for r in page["items"][:3])
    empty = await get(client, q="missing-keyword", page=30)
    assert empty["items"] == [] and empty["total"] == 0 and empty["page"] == 1
