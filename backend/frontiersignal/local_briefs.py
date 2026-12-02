"""Prepare edition-bound reading text in small offline batches, outside GET requests."""

import asyncio
import hashlib
import json
import logging

from sqlalchemy import case, func, or_, select, update

from .brief_text import LocalTranslator
from .chinese_summaries import published_local_summary
from .models import Article, Source
from .record_summaries import headline_input, render_record, select_record

VERSION = "local-summary/en-zh-1.9/v1"
BATCH = 24
log = logging.getLogger(__name__)


def needs_brief():
    data = Article.local_brief
    return or_(
        func.nullif(func.trim(Article.summary_zh), "").is_(None), published_local_summary()
    ) & or_(
        func.coalesce(data["version"].as_string(), "") != VERSION,
        func.coalesce(data["content_hash"].as_string(), "") != Article.content_hash,
        func.nullif(func.trim(Article.summary_zh), "").is_(None) & data["text"].as_string().is_not(None),
    )


def prepare_texts(rows, translate, linked):
    selections = [select_record(row, linked.get(row.url)) for row in rows]
    headings = [
        headline_input(row, selection) for row, (selection, _) in zip(rows, selections, strict=True)
    ]
    inputs = list(
        dict.fromkeys(
            [s for item, _ in selections if not item.prepared for s in item.passages]
            + [s for s in headings if s]
        )
    )
    translated = dict(zip(inputs, translate(inputs), strict=True)) if inputs else {}
    results = []
    for row, (item, extra), headline in zip(rows, selections, headings, strict=True):
        kind, value, passages, engine = render_record(
            row, item, extra, translated, translated.get(headline)
        )
        data = {
            "version": VERSION,
            "content_hash": row.content_hash,
            "kind": kind,
            "text": value or None,
            "passages": list(passages),
            "engine": engine,
            "source_ref": extra,
        }
        if value:
            data["fingerprint"] = hashlib.sha256(
                json.dumps(data, sort_keys=True).encode()
            ).hexdigest()
        else:
            data["reason"] = "translation" if item.passages else "source"
        results.append(data)
    return results


class LocalBriefQueue:
    def __init__(self, database, directory):
        self.db, self.directory = database, directory
        self.translator = None
        self.task = None
        self.wake = asyncio.Event()
        self.closing = False
        self.busy = False
        self.error = None

    @property
    def installed(self):
        return bool(
            self.directory
            and (self.directory / "model" / "model.bin").is_file()
            and (self.directory / "sentencepiece.model").is_file()
        )

    def start(self):
        if not self.installed:
            return False
        if not self.task or self.task.done():
            self.closing = False
            self.task = asyncio.create_task(self.run())
        self.wake.set()
        return True

    async def stop(self):
        self.closing = True
        self.wake.set()
        if self.task:
            await self.task

    def prepare(self, rows, linked):
        if self.translator is None:
            self.translator = LocalTranslator(self.directory)
        return prepare_texts(rows, self.translator, linked)

    async def batch(self):
        async with self.db.sessions() as session:
            rows = (
                await session.execute(
                    select(
                        Article.id,
                        Article.content_hash,
                        Article.updated_at,
                        Article.title,
                        func.substr(Article.body, 1, 14000).label("body"),
                        Source.kind,
                        Source.name.label("source_name"),
                        Article.author,
                        Article.published_at,
                        Article.original_url.label("url"),
                        Article.metrics["comments_sample"].label("comments"),
                        Article.metrics["comments_count"].as_integer().label("comments_count"),
                        Article.metrics["downloads"].as_integer().label("downloads"),
                        Article.metrics["language"].as_string().label("language"),
                        Article.metrics["pipeline"].as_string().label("pipeline"),
                        Article.metrics["kind"].as_string().label("content_kind"),
                    )
                    .join(Source, Source.id == Article.source_id)
                    .where(needs_brief())
                    .order_by(
                        Article.is_favorite.desc(),
                        Article.technical_eligible.desc(),
                        Article.collected_at.desc(),
                        Article.id,
                    )
                    .limit(BATCH)
                )
            ).all()
            urls = {row.url for row in rows if row.url and len(row.body or "") < 80}
            linked = {}
            if urls:
                donors = await session.execute(
                    select(
                        Article.id,
                        Article.content_hash,
                        Article.title,
                        func.substr(Article.body, 1, 14000).label("body"),
                        Article.original_url,
                        Source.kind,
                    )
                    .join(Source, Source.id == Article.source_id)
                    .where(Article.original_url.in_(urls), func.length(Article.body) >= 80)
                    .order_by(Article.collected_at.desc(), Article.id)
                )
                for donor in donors:
                    linked.setdefault(donor.original_url, donor)
        if not rows:
            return 0
        self.busy = True
        try:
            outputs = await asyncio.to_thread(self.prepare, rows, linked)
            async with self.db.sessions() as session:
                for row, data in zip(rows, outputs, strict=True):
                    await session.execute(
                        update(Article)
                        .where(
                            Article.id == row.id,
                            Article.content_hash == row.content_hash,
                            Article.updated_at == row.updated_at,
                            needs_brief(),
                        )
                        .values(local_brief=data, summary_zh=data["text"])
                    )
                await session.commit()
            return len(rows)
        finally:
            self.busy = False

    async def run(self):
        while not self.closing:
            self.wake.clear()
            try:
                processed = await self.batch()
                self.error = None
                delay = 0.25 if processed else 30
            except Exception as exc:
                log.exception("Local reading batch failed")
                self.error = f"本地预读处理失败（{type(exc).__name__}）"
                delay = 60
            if not self.closing:
                try:
                    await asyncio.wait_for(self.wake.wait(), delay)
                except TimeoutError:
                    pass

    async def coverage(self, session):
        state = case(
            (needs_brief(), "pending"),
            (published_local_summary(), Article.local_brief["kind"].as_string()),
            (func.nullif(func.trim(Article.summary_zh), "").is_not(None), "analysis"),
            else_=Article.local_brief["kind"].as_string(),
        )
        counts = dict((await session.execute(select(state, func.count()).group_by(state))).all())
        return {
            "ready": sum(counts.values()) - counts.get("pending", 0) - counts.get("unavailable", 0),
            "installed": self.installed,
            "busy": self.busy,
            "error": self.error,
            **{
                key: counts.get(key, 0)
                for key in (
                    "pending",
                    "analysis",
                    "translation",
                    "facts",
                    "dataset",
                    "release",
                    "source",
                    "title",
                    "unavailable",
                    "record",
                    "comment",
                    "linked",
                )
            },
        }
