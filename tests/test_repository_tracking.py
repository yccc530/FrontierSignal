import asyncio
import json
from datetime import timedelta

import pytest
from frontiersignal.collectors.github_discovery import GitHubDiscoveryCollector
from frontiersignal.config import Settings
from frontiersignal.models import (
    Article,
    Repository,
    RepositoryTracking,
    Source,
    StarSnapshot,
    TaskRun,
    WorkbenchState,
    now,
)
from frontiersignal.network import FetchError
from frontiersignal.projects import tracking_targets
from frontiersignal.recommendations import ranked_projects
from frontiersignal.repository_tracking import (
    TrackingOutcome,
    cooling_repositories,
    record_tracking_outcome,
    tracking_key,
)
from frontiersignal.tasks import TaskManager
from sqlalchemy import func, select, text


def collector_settings(**values):
    return Settings(
        github_queries_per_run=1,
        github_code_checks=0,
        github_history_checks=0,
        github_readme_checks=0,
        scheduler_enabled=False,
        _env_file=None,
        **values,
    )


def repo_payload(name, identifier=1):
    return {
        "id": identifier,
        "full_name": name,
        "html_url": f"https://github.com/{name}",
        "description": "LLM inference implementation",
        "stargazers_count": 50,
    }


async def seed_projects(db, count=3):
    at = now()
    async with db.sessions() as session:
        session.add(
            Source(
                id="github",
                name="GitHub",
                kind="github_discovery",
                url="https://api.github.com/search/repositories",
            )
        )
        await session.flush()
        session.add_all(
            [
                Article(
                    id=f"article-{i}",
                    source_id="github",
                    identity_key=str(i),
                    content_hash=str(i),
                    technical_eligible=True,
                    technical_topics=["llm"],
                    technical_score=80,
                    metrics={"kind": "repository"},
                    status="pending",
                )
                for i in range(count)
            ]
        )
        await session.flush()
        session.add_all(
            [
                Repository(
                    id=str(i),
                    article_id=f"article-{i}",
                    full_name=f"fixture/repo-{i}",
                    url=f"https://github.com/fixture/repo-{i}",
                    stars=50,
                    created_at=at - timedelta(days=2 if i % 2 else 500),
                    observed_at=at,
                )
                for i in range(count)
            ]
        )
        await session.commit()


async def test_repository_backoff_persists_without_article_and_success_resets_it(database):
    db, _ = database
    at = now()
    for index in range(3):
        async with db.sessions() as session:
            await record_tracking_outcome(
                session,
                TrackingOutcome(
                    "Fixture/Missing",
                    at + timedelta(days=index),
                    "watch",
                    "repository",
                    "not_found",
                    404,
                ),
            )
            await session.commit()
        async with db.sessions() as session:
            state = await session.get(RepositoryTracking, "fixture/missing")
            assert state.consecutive_failures == index + 1
            assert state.next_attempt_at - state.last_attempt_at == timedelta(hours=6 * 2**index)
            assert state.last_success_at is None
            assert await session.scalar(select(func.count()).select_from(Article)) == 0
    async with db.sessions() as session:
        success_at = at + timedelta(days=3)
        await record_tracking_outcome(
            session, TrackingOutcome("fixture/missing", success_at, "watch", "releases")
        )
        await session.commit()
        state = await session.get(RepositoryTracking, "fixture/missing")
        assert state.consecutive_failures == 0 and state.error_code is None
        assert state.last_success_at == success_at
        assert state.next_attempt_at == success_at + timedelta(hours=1)


@pytest.mark.parametrize("delay", [3600, 1e30])
async def test_rate_limit_does_not_count_as_repository_failure_or_fake_an_attempt(database, delay):
    db, _ = database
    async with db.sessions() as session:
        at = now()
        await record_tracking_outcome(
            session, TrackingOutcome("fixture/repo", at, "library", "repository", "http", 503)
        )
        await record_tracking_outcome(
            session,
            TrackingOutcome(
                "fixture/repo",
                at + timedelta(seconds=1),
                "library",
                "repository",
                "rate_limit",
                403,
                delay,
                False,
            ),
        )
        await session.commit()
        row = await session.get(RepositoryTracking, "fixture/repo")
        assert row.consecutive_failures == 1 and row.last_attempt_at == at
        if delay == 3600:
            assert row.next_attempt_at == at + timedelta(seconds=3601)
        else:
            if session.bind.dialect.name == "postgresql":
                await session.execute(text("SET LOCAL TIME ZONE 'Pacific/Kiritimati'"))
            await session.refresh(row)
            assert row.next_attempt_at.year == 9999
        assert row.last_success_at is None


async def test_cooling_repositories_are_excluded_before_candidate_cap(database):
    db, _ = database
    await seed_projects(db, 1005)
    at = now()
    async with db.sessions() as session:
        session.add_all(
            [
                RepositoryTracking(
                    full_name=f"fixture/repo-{i}",
                    updated_at=at,
                    next_attempt_at=at + timedelta(hours=1),
                )
                for i in range(1003)
            ]
        )
        await session.commit()
        targets = await tracking_targets(session, 2)
        assert {item["id"] for item in targets} == {"1003", "1004"}
        assert await tracking_targets(session, 0) == []


async def test_reducing_sampling_keeps_library_and_real_observations(database):
    db, _ = database
    await seed_projects(db)
    at = now()
    async with db.sessions() as session:
        repo = await session.get(Repository, "0")
        observed_at = repo.observed_at
        repo.tracked = False
        session.add(
            StarSnapshot(
                repository_id="0",
                hour_bucket=at.replace(minute=0, second=0, microsecond=0),
                observed_at=at,
                stars=50,
                forks=0,
            )
        )
        await record_tracking_outcome(
            session, TrackingOutcome("fixture/repo-1", at, "watch", "releases", "http", 503)
        )
        await session.commit()
        assert {row["id"] for row in await tracking_targets(session, 3)} == {"2"}
        projects, _ = await ranked_projects(session, at, [])
        assert {row["id"] for row in projects} == {"0", "1", "2"}
        assert next(row for row in projects if row["id"] == "0")["sampling_tier"] == "disabled"
        failed = next(row for row in projects if row["id"] == "1")
        assert failed["tracking"]["http_status"] == 503
        assert repo.observed_at == observed_at
        assert repo.last_tracked_at is None
        assert await session.scalar(select(func.count()).select_from(StarSnapshot)) == 1


async def test_watch_and_library_success_have_different_sampling_intervals(database):
    db, _ = database
    at = now()
    async with db.sessions() as session:
        for tier, hours in [("watch", 1), ("library", 6)]:
            await record_tracking_outcome(
                session, TrackingOutcome(f"fixture/{tier}", at, tier, "releases")
            )
            row = await session.get(RepositoryTracking, f"fixture/{tier}")
            assert row.next_attempt_at == at + timedelta(hours=hours)


async def test_fixed_failure_yields_slot_without_raw_item_and_is_visible(client, database):
    db, _ = database

    class MissingFetcher:
        settings = collector_settings(github_track_per_run=1, github_fixed_per_run=1)

        def __init__(self):
            self.calls = []

        async def json(self, url, headers):
            self.calls.append(url)
            if "/search/" in url:
                return {"items": []}
            if "comfyanonymous/ComfyUI" in url:
                raise FetchError("private response text", 404)
            return [] if "/releases" in url else repo_payload("ggml-org/llama.cpp", 2)

    manager = client._transport.app.state.tasks
    fetcher = MissingFetcher()
    manager.fetcher, manager.settings = fetcher, fetcher.settings
    async with db.sessions() as session:
        session.add(
            Source(
                id="fixed",
                name="Fixed",
                kind="github_discovery",
                url="https://api.github.com/search/repositories",
            )
        )
        await session.commit()
    first = await manager.submit("fixed")
    await asyncio.gather(*manager.workers)
    async with db.sessions() as session:
        assert (await session.get(TaskRun, first.id)).status == "failed"
        assert await session.scalar(select(func.count()).select_from(Article)) == 0
        row = await session.get(RepositoryTracking, "comfyanonymous/comfyui")
        assert row.http_status == 404 and row.next_attempt_at > now()
        source = await session.get(Source, "fixed")
        source.cursor = {**source.cursor, "fixed_tick": 0}
        await session.commit()
    second = await manager.submit("fixed")
    await asyncio.gather(*manager.workers)
    assert len([url for url in fetcher.calls if "comfyanonymous/ComfyUI" in url]) == 1
    async with db.sessions() as session:
        assert (await session.get(TaskRun, second.id)).status == "success"
    response = (await client.get("/api/discovery/github-tracking")).json()
    assert response["items"][0]["error_code"] == "not_found"
    assert "private response text" not in json.dumps(response)


async def test_fixed_alias_uses_same_cooldown(database):
    db, _ = database
    await seed_projects(db, 3)
    async with db.sessions() as session:
        (await session.get(Repository, "0")).full_name = "Comfy-Org/ComfyUI"
        (await session.get(Repository, "1")).full_name = "ggml-org/llama.cpp"
        await record_tracking_outcome(
            session,
            TrackingOutcome("comfyanonymous/ComfyUI", now(), "watch", "releases", "http", 503),
        )
        await session.commit()
        assert {target["id"] for target in await tracking_targets(session, 3)} == {"1", "2"}
        assert {
            target["id"] for target in await tracking_targets(session, 3, exclude_fixed=True)
        } == {"2"}
        names = await cooling_repositories(session)
        assert tracking_key("Comfy-Org/ComfyUI") in names


async def test_shared_rate_limit_stops_other_core_calls_without_penalizing_other_repos():
    class LimitedFetcher:
        settings = collector_settings(github_track_per_run=2)

        def __init__(self):
            self.calls = []

        async def json(self, url, headers):
            self.calls.append(url)
            if "/search/" in url:
                return {"items": []}
            raise FetchError("shared cooldown", 403, 3600, rate_limited=True, attempted=False)

    fetcher = LimitedFetcher()
    collector = GitHubDiscoveryCollector(fetcher)
    collector.targets = [{"full_name": f"fixture/repo-{i}"} for i in range(2)]
    result = await collector.collect(Source(config={}, cursor={}))
    assert len(result.tracking_outcomes) == 1 and result.tracking_outcomes[0].attempted is False
    assert len(fetcher.calls) == 2


async def test_completed_failure_survives_later_cancellation(database):
    db, settings = database
    entered = asyncio.Event()

    class InterruptedFetcher:
        settings = collector_settings(github_track_per_run=2)

        async def json(self, url, headers):
            if "/search/" in url:
                return {"items": []}
            if "missing" in url:
                raise FetchError("not found", 404)
            entered.set()
            await asyncio.Event().wait()

    manager = TaskManager(db, settings)
    collector = GitHubDiscoveryCollector(InterruptedFetcher())
    collector.on_tracking_outcome = manager._record_repository_tracking
    collector.targets = [{"full_name": "fixture/missing"}, {"full_name": "fixture/interrupted"}]
    task = asyncio.create_task(collector.collect(Source(config={}, cursor={})))
    await asyncio.wait_for(entered.wait(), 5)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    async with db.sessions() as session:
        assert (await session.get(RepositoryTracking, "fixture/missing")).error_code == "not_found"
        assert (
            await session.get(RepositoryTracking, "fixture/interrupted")
        ).error_code == "interrupted"


async def test_shared_cooldowns_survive_restart_and_keep_search_scope(database):
    db, settings = database
    first = TaskManager(db, settings)
    await first.start()
    headers = {"Authorization": "Bearer fixture-private-token"}
    first.fetcher._response_error(
        "https://api.github.com/search/repositories",
        headers,
        403,
        {"Retry-After": "3600", "X-RateLimit-Remaining": "0", "X-RateLimit-Resource": "search"},
    )
    await first._save_github_cooldowns()
    await first.stop()
    second = TaskManager(db, settings)
    try:
        await second.start()
        with pytest.raises(FetchError) as raised:
            second.fetcher._check_github_cooldown(
                "https://api.github.com/search/repositories", headers
            )
        assert raised.value.attempted is False and raised.value.delay > 3500
        second.fetcher._check_github_cooldown("https://api.github.com/repos/fixture/repo", headers)
        second.fetcher._check_github_cooldown("https://api.github.com/search/repositories", {})
        async with db.sessions() as session:
            stored = await session.get(WorkbenchState, "github-cooldowns")
            assert "fixture-private-token" not in str(stored.value)
    finally:
        await second.stop()
