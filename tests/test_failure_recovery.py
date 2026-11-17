import asyncio
import json
from datetime import timedelta

import httpx
import pytest
from frontiersignal.analysis import AnalysisPipeline
from frontiersignal.chinese_summaries import summary_coverage
from frontiersignal.llm import LLMProvider, ProviderError
from frontiersignal.models import AnalysisAttempt, Article, RawRecord, TaskRun, now
from sqlalchemy import func, select, text
from test_analysis import RESULT, configured
from test_chinese_summaries import Provider, enable_all, make_record


@pytest.mark.parametrize(
    "change, code, field",
    [
        ({"score": 101}, "schema", "score"),
        ({"summary_zh": "private upstream payload"}, "chinese", "summary_zh"),
        ({"title_zh": "private upstream payload"}, "chinese", "title_zh"),
        ({"category": "private upstream payload"}, "category", "category"),
        ({"private upstream payload": "sensitive"}, "schema", "<extra>"),
        (None, "content_json", "$"),
    ],
)
async def test_invalid_completion_retains_reported_usage_and_sanitized_fields(
    database, change, code, field
):
    db, settings = database
    article_id = await make_record(db, "validation")
    config = configured(settings)
    content = json.dumps({**RESULT, **change}) if change else "private upstream payload"
    provider = LLMProvider(
        config,
        httpx.MockTransport(
            lambda request: httpx.Response(
                200,
                json={
                    "choices": [{"message": {"content": content}}],
                    "usage": {"prompt_tokens": 123, "completion_tokens": 0},
                },
            )
        ),
    )
    assert await AnalysisPipeline(db, config, provider).process(article_id) == "failed"
    async with db.sessions() as session:
        attempt = await session.scalar(select(AnalysisAttempt))
        assert (attempt.input_tokens, attempt.output_tokens) == (123, 0)
        assert attempt.error_code == code and attempt.retryable is True
        assert attempt.validation_errors[0]["field"] == field
        assert (
            "private upstream payload" not in json.dumps(attempt.validation_errors) + attempt.error
        )
        assert attempt.result is None
        assert await session.scalar(select(func.count()).select_from(RawRecord)) == 1


@pytest.mark.parametrize(
    "usage, expected",
    [
        (None, (None, None)),
        ({}, (None, None)),
        ({"prompt_tokens": True, "completion_tokens": -1}, (None, None)),
        ({"prompt_tokens": "30", "completion_tokens": 2.5}, (None, None)),
        ({"prompt_tokens": 0, "completion_tokens": 25}, (0, 25)),
        ("invalid", (None, None)),
    ],
)
async def test_missing_or_invalid_usage_never_becomes_zero(database, usage, expected):
    _, settings = database
    provider = LLMProvider(
        configured(settings),
        httpx.MockTransport(
            lambda request: httpx.Response(
                200,
                json={
                    "choices": [],
                    "usage": usage,
                },
            )
        ),
    )
    with pytest.raises(ProviderError) as raised:
        await provider.analyze("title", "body", {"models": "Models"})
    error = raised.value
    assert error.code == "response_shape"
    assert (error.input_tokens, error.output_tokens) == expected


@pytest.mark.parametrize(
    "status, code, retryable", [(401, "http", False), (429, "http", True), (503, "http", True)]
)
async def test_provider_http_diagnostics_do_not_contain_response_body(
    database, status, code, retryable
):
    _, settings = database
    provider = LLMProvider(
        configured(settings),
        httpx.MockTransport(
            lambda request: httpx.Response(status, text="private upstream payload")
        ),
    )
    with pytest.raises(ProviderError) as raised:
        await provider.analyze("title", "body", {})
    assert raised.value.http_status == status and raised.value.code == code
    assert raised.value.retryable is retryable
    assert raised.value.input_tokens is None and "private" not in str(raised.value)


async def test_bulk_retry_matches_policy_deferred_and_due_selection(client, database):
    db, settings = database
    eligible = await make_record(db, "eligible", status="failed", analysis_attempts=3)
    filtered = await make_record(db, "filtered", status="filtered", analysis_attempts=3)
    analyzed = await make_record(db, "analyzed", status="analyzed", analysis_attempts=3)
    deferred = await make_record(db, "deferred", analysis_attempts=3)
    cooling = await make_record(
        db, "cooling", status="failed", analysis_attempts=3, retry_at=now() + timedelta(hours=1)
    )
    async with db.sessions() as session:
        row = await session.get(Article, deferred)
        row.metrics = {"analysis_deferred_hash": row.content_hash}
        await session.commit()
    response = (await client.post("/api/chinese-summaries/retry", json={"limit": 100})).json()
    assert response["queued"] == 1
    assert await AnalysisPipeline(db, configured(settings)).pending_ids() == [eligible]
    assert (await client.post("/api/chinese-summaries/retry", json={"limit": 100})).json()[
        "queued"
    ] == 0
    async with db.sessions() as session:
        assert (await session.get(Article, eligible)).analysis_attempts == 3
        for identifier in [filtered, analyzed, deferred, cooling]:
            assert (await session.get(Article, identifier)).analysis_retry_limit == 3
        report = await summary_coverage(session, settings)
        assert report["excluded"] == 2 and report["deferred"] == 1
        assert report["failed"] == 1 and report["requeueable"] == 0
    await client.patch("/api/chinese-summaries", json={"all_content": True})
    assert (await client.post("/api/chinese-summaries/retry", json={"limit": 100})).json()[
        "queued"
    ] == 3
    assert set(await AnalysisPipeline(db, configured(settings)).pending_ids()) == {
        eligible,
        filtered,
        analyzed,
        deferred,
    }
    async with db.sessions() as session:
        row = await session.get(Article, deferred)
        assert row.metrics["analysis_deferred_hash"] == row.content_hash


async def test_manual_retry_adds_exactly_one_round_without_resetting_history(
    client, database, monkeypatch
):
    db, settings = database
    article_id = await make_record(db, "retry", status="failed", analysis_attempts=3)
    provider = Provider(failure=True)
    manager = client._transport.app.state.tasks
    manager.settings = configured(settings)
    monkeypatch.setattr(LLMProvider, "analyze", provider.analyze)
    first = await client.post(f"/api/articles/{article_id}/retry")
    assert first.status_code == 202
    await asyncio.gather(*manager.workers)
    assert provider.calls == 1
    assert (await client.post(f"/api/articles/{article_id}/retry")).status_code == 409
    assert (await client.post("/api/chinese-summaries/retry", json={"limit": 1})).json()[
        "queued"
    ] == 0
    assert await AnalysisPipeline(db, manager.settings, provider).pending_ids() == []
    async with db.sessions() as session:
        row = await session.get(Article, article_id)
        assert row.analysis_attempts == row.analysis_retry_limit == 4
        assert row.analysis_in_progress is False
        assert await session.scalar(select(func.count()).select_from(AnalysisAttempt)) == 1
        assert (await session.get(TaskRun, first.json()["id"])).failed == 1


@pytest.mark.parametrize(
    "state", ["filtered", "analyzed", "deferred", "cooling", "running", "ready"]
)
async def test_single_retry_cannot_bypass_policy_or_cooldown(client, database, state):
    db, settings = database
    identifier = await make_record(
        db,
        state,
        status=state if state in {"filtered", "analyzed"} else "failed",
        analysis_attempts=3,
    )
    async with db.sessions() as session:
        row = await session.get(Article, identifier)
        if state == "deferred":
            row.metrics = {"analysis_deferred_hash": row.content_hash}
        elif state == "cooling":
            row.retry_at = now() + timedelta(hours=1)
        elif state == "running":
            row.analysis_in_progress = True
        elif state == "ready":
            row.title_zh, row.summary_zh = "标题", "摘要"
        await session.commit()
    client._transport.app.state.tasks.settings = configured(settings)
    assert (await client.post(f"/api/articles/{identifier}/retry")).status_code == 409
    async with db.sessions() as session:
        assert (await session.get(Article, identifier)).analysis_retry_limit == 3
        assert await session.scalar(select(func.count()).select_from(AnalysisAttempt)) == 0


async def test_concurrent_filtered_summary_is_claimed_once_and_keeps_exclusion(database):
    db, settings = database
    identifier = await make_record(db, "claim", status="filtered", is_ai_related=False)
    await enable_all(db)
    entered, release = asyncio.Event(), asyncio.Event()

    class WaitingProvider(Provider):
        async def analyze(self, *args):
            entered.set()
            await release.wait()
            return await super().analyze(*args)

    provider = WaitingProvider()
    pipeline = AnalysisPipeline(db, configured(settings), provider)
    first = asyncio.create_task(pipeline.process(identifier))
    try:
        await asyncio.wait_for(entered.wait(), 5)
        assert await pipeline.process(identifier) == "skipped"
        assert await pipeline.pending_ids() == []
        async with db.sessions() as session:
            report = await summary_coverage(session, settings)
            assert report["processing"] == 1
            assert (await session.get(Article, identifier)).status == "filtered"
    finally:
        release.set()
        assert await first == "filtered"
    assert provider.calls == 1


async def test_failed_attempt_details_expose_diagnostics_and_actual_usage(client, database):
    db, settings = database
    identifier = await make_record(db, "detail")
    config = configured(settings)
    provider = LLMProvider(
        config,
        httpx.MockTransport(
            lambda request: httpx.Response(
                200,
                json={
                    "choices": [
                        {"message": {"content": json.dumps({**RESULT, "title_zh": "English only"})}}
                    ],
                    "usage": {"prompt_tokens": 12, "completion_tokens": 34},
                },
            )
        ),
    )
    await AnalysisPipeline(db, config, provider).process(identifier)
    detail = (await client.get(f"/api/articles/{identifier}")).json()
    assert detail["attempts"][0]["validation_errors"] == [
        {"field": "title_zh", "code": "chinese_required"}
    ]
    assert detail["attempts"][0]["input_tokens"] == 12
    assert detail["summary_processing"]["can_retry"] is False
    assert detail["summary_processing"]["rounds"] == 1


async def test_long_server_retry_after_preserves_failure_without_timestamp_overflow(database):
    db, settings = database
    identifier = await make_record(db, "long-cooldown")
    config = configured(settings)
    provider = LLMProvider(
        config,
        httpx.MockTransport(lambda request: httpx.Response(429, headers={"Retry-After": "1e30"})),
    )
    pipeline = AnalysisPipeline(db, config, provider)
    assert await pipeline.process(identifier) == "failed"
    assert await pipeline.pending_ids() == []
    async with db.sessions() as session:
        if session.bind.dialect.name == "postgresql":
            await session.execute(text("SET LOCAL TIME ZONE 'Pacific/Kiritimati'"))
        row = await session.get(Article, identifier)
        assert row.retry_at.year == 9999 and row.analysis_in_progress is False
        assert row.analysis_retry_limit == row.analysis_attempts == 1
        assert (await session.scalar(select(AnalysisAttempt))).http_status == 429
