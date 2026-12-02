"""Evaluate saved views against local observations, independently of collection jobs."""

import asyncio
import logging
from datetime import datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

from .models import Article, InboxEvent, Repository, SavedView, ViewWatch, now
from .queries import filtered_articles
from .recommendations import project_pool, ranked_projects
from .research_evidence import fingerprint

router = APIRouter(prefix="/api/research")
logger = logging.getLogger(__name__)


def as_bool(value):
    return {"true": True, "false": False}.get(value)


async def matches(session, view, timezone, interests):
    f = dict(view.filters)
    if view.scope == "projects":
        items, _ = await ranked_projects(
            session,
            now(),
            interests,
            f.get("topic"),
            f.get("q", ""),
            read=as_bool(f.get("read")),
            favorite=as_bool(f.get("favorite")),
        )
        ids = [r["article_id"] for r in project_pool(items, f.get("pool", "rising"))]
        query = select(Article).where(Article.id.in_(ids))
    else:
        f.setdefault("technical", "true" if view.scope == "feed" else "all")
        if view.scope == "favorites":
            f["favorite"] = "true"
        for k in ("technical", "favorite", "read", "has_summary"):
            f[k] = as_bool(f.get(k))
        if "days" in f:
            f["days"] = int(f["days"])
        for key, column in (("from", "after"), ("to", "before")):
            if key in f:
                local = datetime.fromisoformat(f.pop(key)).replace(tzinfo=ZoneInfo(timezone))
                if key != "to" or local.date() != datetime.max.date():
                    f[column] = local + timedelta(days=int(key == "to"))
        query = filtered_articles(session.bind.dialect.name, **f)
    query = query.with_only_columns(
        Article.id,
        Article.content_hash,
        Article.metrics["model"].label("card"),
        Repository.stars,
        Repository.forks,
        Repository.observed_at,
    ).outerjoin(Repository, Repository.article_id == Article.id)
    result = {}
    for item in await session.execute(query):
        card = item.card or {}
        result[item.id] = {
            "body": item.content_hash,
            "card": {
                k: card[k]
                for k in (
                    "card_revision",
                    "license",
                    "task",
                    "access",
                    "release_evidence",
                    "specifications",
                    "modalities",
                )
                if card.get(k) is not None
            },
            "metrics": {
                "stars": item.stars,
                "forks": item.forks,
                "observed_at": item.observed_at.isoformat(),
            }
            if item.observed_at
            else None,
        }
    return result


def changes(old, new):
    if old is None:
        yield "match", None, new["body"]
        return
    for field in ("body", "card"):
        if old[field] != new[field]:
            yield field, old[field], new[field]
    a, b = old["metrics"], new["metrics"]
    if (
        a
        and b
        and b["observed_at"] > a["observed_at"]
        and any(a[k] != b[k] for k in ("stars", "forks"))
    ):
        yield "metrics", a, b


async def scan(app):
    created = 0
    async with app.state.watch_lock, app.state.db.sessions() as session:
        rows = (
            await session.execute(
                select(ViewWatch, SavedView)
                .join(SavedView)
                .order_by(ViewWatch.view_id)
                .with_for_update()
            )
        ).all()
        for watch, view in rows:
            current = await matches(
                session, view, watch.timezone, app.state.settings.interest_topics
            )
            for article_id, state in current.items():
                for kind, before, after in changes(watch.baseline.get(article_id), state):
                    key = fingerprint([article_id, kind, after])
                    event = await session.get(InboxEvent, key)
                    if not event:
                        event = InboxEvent(
                            id=key,
                            article_id=article_id,
                            kind=kind,
                            views={},
                            details={"before": before, "after": after},
                        )
                        session.add(event)
                        created += 1
                    event.views = {**event.views, view.id: view.name}
            if watch.baseline != current:
                watch.baseline = current
            watch.checked_at = now()
        await session.commit()
        return {"checked": len(rows), "created": created}


async def watch_loop(app):
    while True:
        await asyncio.sleep(60)
        try:
            await scan(app)
        except SQLAlchemyError:
            logger.exception("Local research watch scan failed")


class Follow(BaseModel):
    timezone: str = Field(default="UTC", max_length=80)


@router.get("/watches")
async def watches(request: Request):
    async with request.app.state.db.sessions() as session:
        return (
            (await session.execute(select(ViewWatch.view_id, ViewWatch.checked_at)))
            .mappings()
            .all()
        )


@router.put("/views/{key}/watch")
async def follow(key: str, value: Follow, request: Request):
    try:
        ZoneInfo(value.timezone)
    except (ValueError, ZoneInfoNotFoundError):
        raise HTTPException(422, "时区无效") from None
    async with request.app.state.watch_lock, request.app.state.db.sessions() as session:
        view = await session.get(SavedView, key, with_for_update=True)
        if not view:
            raise HTTPException(404, "找不到保存视图")
        watch = await session.get(ViewWatch, key)
        if not watch:
            watch = ViewWatch(
                view_id=key,
                timezone=value.timezone,
                baseline=await matches(
                    session, view, value.timezone, request.app.state.settings.interest_topics
                ),
            )
            session.add(watch)
        await session.commit()
        return {"view_id": key, "matched": len(watch.baseline), "checked_at": watch.checked_at}


@router.delete("/views/{key}/watch")
async def unfollow(key: str, request: Request):
    async with request.app.state.watch_lock, request.app.state.db.sessions() as session:
        watch = await session.get(ViewWatch, key)
        if watch:
            await session.delete(watch)
        await session.commit()
        return {"view_id": key}


@router.post("/inbox/scan")
async def check_now(request: Request):
    return await scan(request.app)


Status = Literal["open", "handled", "ignored"]


@router.get("/inbox")
async def inbox(
    request: Request,
    status: Status = "open",
    page: int = Query(1, ge=1),
    kind: Literal["match", "body", "card", "metrics"] | None = None,
):
    async with request.app.state.db.sessions() as session:
        where = [InboxEvent.status == status]
        if kind:
            where.append(InboxEvent.kind == kind)
        rows = await session.execute(
            select(InboxEvent, func.coalesce(Article.title_zh, Article.title))
            .join(Article)
            .where(*where)
            .order_by(InboxEvent.created_at.desc(), InboxEvent.id)
            .limit(20)
            .offset((page - 1) * 20)
        )
        return {
            "items": [
                {
                    **{c.name: getattr(event, c.name) for c in InboxEvent.__table__.columns},
                    "title": title,
                }
                for event, title in rows
            ],
            "total": await session.scalar(select(func.count(InboxEvent.id)).where(*where)),
        }


class Disposition(BaseModel):
    status: Status


@router.patch("/inbox/{key}")
async def dispose(key: str, value: Disposition, request: Request):
    async with request.app.state.db.sessions() as session:
        event = await session.get(InboxEvent, key)
        if not event:
            raise HTTPException(404, "找不到这条提醒")
        event.status = value.status
        await session.commit()
        return {"status": event.status}
