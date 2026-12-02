import asyncio
import threading

import pytest
from frontiersignal.brief_text import LocalTranslator, choose_passages
from frontiersignal.chinese_summaries import ChineseSummaryPolicy, summary_pending
from frontiersignal.local_briefs import LocalBriefQueue
from frontiersignal.models import AnalysisAttempt, Article, Source
from frontiersignal.normalizer import RawItem
from frontiersignal.storage import ingest
from sqlalchemy import func, select

INTRO = "The paper studies the memory cost of retaining every token."
METHOD = "We propose a shared cache to reuse tokens across requests."
RESULT = "Our results show that the cache reduces memory use on the evaluated workloads."
BODY = f"arXiv:1234.56789v1 Announce Type: new\nAbstract: {INTRO} {METHOD} {RESULT}"


def test_model_gist_depends_on_declared_tags_not_repo_name():
    body = "任务：text-generation\narxiv:2507.07955, byte-level, tokenizer-free"
    result = choose_passages("org/model", body, "hf_models")
    assert "按字节" in result.prepared and body.splitlines()[1] in result.passages
    plain = choose_passages("org/byte-level-gguf-roleplay", "任务：text-generation", "hf_models")
    assert "按字节" not in plain.prepared and "角色" not in plain.prepared


def test_select_actual_text_and_respect_source_scope():
    rich = BODY.replace(INTRO, INTRO + " " + "Observations cover A, B, C, and D. " * 8)
    assert choose_passages("Original", rich, "arxiv").passages == (METHOD, RESULT)
    title = choose_passages("How the system stores language model results", "", "hackernews")
    assert title.kind == "title" and not title.prepared
    assert choose_passages("project/v1", "", "github").kind == "unavailable"
    assert choose_passages("これは日本語のタイトルです", "", "rss").kind == "unavailable"
    assert choose_passages("项目发布", "这是作者提供的中文项目介绍。", "rss").kind == "source"
    facts = choose_passages("org/model", "任务：text-to-image\n许可证声明：未声明", "hf_models")
    assert facts.passages == ("任务：text-to-image",) and "文生图" in facts.prepared
    assert choose_passages("org/repo: v3.2", "", "github", "release").kind == "release"
    assert (
        choose_passages("org/data", "size_categories:1K<n<10K, format:csv", "hf_datasets").kind
        == "dataset"
    )


def test_protect_product_names_and_retry_a_damaged_placeholder():
    translator = LocalTranslator.__new__(LocalTranslator)
    calls = []

    def decode(lines):
        calls.append(lines)
        return ["使用 ZXQ0X。", "未保留专名。"] if len(calls) == 1 else ["原句重译。"]

    translator.decode = decode
    assert translator(["We use QuickCache.", "We use OpenTools."]) == [
        "使用 QuickCache。",
        "原句重译。",
    ]
    assert calls[1] == ["We use OpenTools."]


async def insert_paper(db):
    async with db.sessions() as session:
        source = Source(
            id="brief-paper", name="Test papers", kind="arxiv", url="https://example.org"
        )
        session.add(source)
        article, _ = await ingest(
            session, source, RawItem(platform_id="p", title="LLM cache", body=BODY)
        )
        article.technical_eligible = True
        article.status = "pending"
        await session.commit()
        return article.id


async def test_offline_backfill_survives_refresh_and_preserves_model_work(client, database):
    db, _ = database
    key = await insert_paper(db)
    queue = LocalBriefQueue(db, None)
    calls = []

    def translate(texts):
        calls.extend(texts)
        return ["共享缓存可复用词元。", "实测内存占用下降。"]

    queue.translator = translate
    path = f"/api/articles/{key}"
    initial = (await client.get(path)).json()
    assert initial["local_brief"] is None
    assert (await client.post("/api/chinese-summaries/prepare")).status_code == 409
    assert await queue.batch() == 1
    assert await LocalBriefQueue(db, None).batch() == 0 and calls == [METHOD, RESULT]
    detail = (await client.get(path)).json()
    assert (
        detail["summary_zh"] == detail["local_brief"]["text"] and detail["body"] == initial["body"]
    )
    assert detail["status"] == "pending" and detail["attempts"] == []
    assert (await client.get("/api/articles?has_summary=true")).json()["total"] == 1
    assert detail["local_brief"]["passages"] == [METHOD, RESULT]
    assert detail["reading_revision"] != initial["reading_revision"]
    assert (await client.get(path + "/state")).json()["reading_revision"] == detail[
        "reading_revision"
    ]
    for _ in range(2):
        page = (await client.get("/api/catalog?section=papers&q=共享缓存")).json()
        assert page["items"][0]["excerpt"] == detail["local_brief"]["text"]
        assert page["items"][0]["brief_kind"] == "translation"
    listing = (await client.get("/api/articles?view=list&q=共享缓存")).json()["items"][0]
    assert set(listing["local_brief"]) == {"kind", "text"}
    async with db.sessions() as session:
        assert (
            await session.scalar(select(Article.id).where(summary_pending(ChineseSummaryPolicy())))
            == key
        )
        assert not await session.scalar(select(func.count()).select_from(AnalysisAttempt))
        source = await session.get(Source, "brief-paper")
        changed, _ = await ingest(
            session,
            source,
            RawItem(platform_id="p", title="New edition", body="Changed paper text"),
        )
        assert changed.local_brief is None
        await session.commit()
    assert (await client.get(path)).json()["local_brief"] is None


@pytest.mark.parametrize("change", ["edition", "online_summary"])
async def test_background_write_rechecks_edition_and_existing_summary(database, change):
    db, _ = database
    key = await insert_paper(db)
    entered, resume = threading.Event(), threading.Event()
    queue = LocalBriefQueue(db, None)

    def translate(texts):
        entered.set()
        assert resume.wait(10)
        return ["片段译文。"] * len(texts)

    queue.translator = translate
    work = asyncio.create_task(queue.batch())
    try:
        assert await asyncio.to_thread(entered.wait, 10)
        async with db.sessions() as session:
            article = await session.get(Article, key)
            if change == "edition":
                article.content_hash = "another-edition"
            else:
                article.summary_zh = "已生成的完整摘要"
            await session.commit()
    finally:
        resume.set()
        await work
    async with db.sessions() as session:
        assert (await session.get(Article, key)).local_brief is None


async def test_translation_failure_leaves_batch_retryable(database):
    db, _ = database
    await insert_paper(db)
    queue = LocalBriefQueue(db, None)

    def fail(_):
        raise RuntimeError("fixture failure")

    queue.translator = fail
    with pytest.raises(RuntimeError, match="fixture failure"):
        await queue.batch()
    assert not queue.busy
    async with db.sessions() as session:
        assert (await queue.coverage(session))["pending"] == 1
    queue.translator = lambda texts: ["缓存。"] * len(texts)
    assert await queue.batch() == 1


async def test_record_scope_and_comment_upgrade(client, database):
    db, _ = database
    item = RawItem(platform_id="42", title="How memory caches work", url="https://example.org/cache", author="Reader", metrics={"comments_count": 0})
    async with db.sessions() as session:
        src = Source(id="thread", kind="hackernews", name="HN", url="https://example.org")
        session.add(src)
        article, _ = await ingest(session, src, item)
        key = article.id
        await session.commit()
    queue = LocalBriefQueue(db, None)
    queue.translator = lambda texts: ["这篇资料讨论缓存的工作原理。"] * len(texts)
    assert await queue.batch() == 1
    record = (await client.get(f"/api/articles/{key}")).json()
    assert "0 条评论" in record["summary_zh"] and record["local_brief"]["kind"] == "record"
    assert (await client.get("/api/articles?summary_scope=record")).json()["total"] == 1
    item.metrics = {"comments_count": 1, "comments_sample": [{"id": 12, "text": "The cache stores the most recent result."}]}
    async with db.sessions() as session:
        await ingest(session, await session.get(Source, "thread"), item)
        await session.commit()
    assert await queue.batch() == 1
    detail = (await client.get(f"/api/articles/{key}")).json()
    assert detail["local_brief"]["kind"] == "comment" and "评论节选" in detail["summary_zh"]
    assert (await client.get("/api/articles?summary_scope=record")).json()["total"] == 0
    assert detail["reading_revision"] != record["reading_revision"]
