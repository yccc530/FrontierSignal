from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import Field
from sqlalchemy import func, or_, select

from .article_reading import reading_revision
from .models import Article, Collection, CollectionItem, EvidenceEdition, ResearchClip, now
from .research_api import Identifier, Input, require
from .research_evidence import fingerprint

router = APIRouter(prefix="/api/research")


async def pin_edition(session, article_id, revision):
    key = fingerprint([article_id, revision])
    edition = await session.get(EvidenceEdition, key)
    if edition:
        return edition
    article = await session.scalar(
        select(Article).where(Article.id == article_id).with_for_update(of=Article)
    )
    if not article:
        raise HTTPException(404, "找不到来源资料")
    if reading_revision(article) != revision:
        raise HTTPException(409, "来源已有新版本，请在阅读器载入新版后重新选择原文")
    edition = await session.get(EvidenceEdition, key)
    if not edition:
        edition = EvidenceEdition(
            id=key,
            article_id=article_id,
            reading_revision=revision,
            title=article.title or "无标题资料",
            body=article.body,
            url=article.original_url or article.canonical_url,
        )
        session.add(edition)
        await session.flush()
    return edition


class Pin(Input):
    reading_revision: str = Field(pattern=r"^[0-9a-f]{64}$")


@router.post("/materials/{key}/edition")
async def pin(key: str, value: Pin, request: Request):
    async with request.app.state.db.sessions() as session:
        edition = await pin_edition(session, key, value.reading_revision)
        await session.commit()
        return {"edition_id": edition.id}


class ClipNote(Input):
    stance: Literal["支持", "反驳", "适用条件"]
    note: str = Field(default="", max_length=2000)


class ClipInput(Pin, ClipNote):
    collection_id: Identifier
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    quote: str = Field(min_length=1, max_length=4000)


@router.post("/materials/{key}/clips", status_code=201)
async def create_clip(key: str, value: ClipInput, request: Request):
    async with request.app.state.db.sessions() as session:
        collection = await session.get(Collection, value.collection_id, with_for_update=True)
        if not collection:
            raise HTTPException(404, "专题不存在")
        edition = await pin_edition(session, key, value.reading_revision)
        if (
            value.end - value.start != len(value.quote)
            or not value.quote.strip()
            or edition.body[value.start : value.end] != value.quote
        ):
            raise HTTPException(422, "所选文本与固定版本中的位置不一致")
        if not await session.get(CollectionItem, (collection.id, key)):
            session.add(CollectionItem(collection_id=collection.id, article_id=key))
        clip = ResearchClip(
            collection_id=collection.id,
            edition_id=edition.id,
            start=value.start,
            end=value.end,
            quote=value.quote,
            note=value.note.strip(),
            stance=value.stance,
        )
        session.add(clip)
        collection.updated_at = now()
        await session.commit()
        return {"id": clip.id, "edition_id": edition.id}


@router.get("/collections/{key}/clips")
async def clips(
    key: str, request: Request, q: str = Query("", max_length=200), page: int = Query(1, ge=1)
):
    async with request.app.state.db.sessions() as session:
        query = (
            select(
                ResearchClip,
                EvidenceEdition.article_id,
                EvidenceEdition.title,
                EvidenceEdition.reading_revision,
            )
            .join(EvidenceEdition)
            .where(ResearchClip.collection_id == key)
        )
        if q.strip():
            query = query.where(
                or_(
                    *(
                        column.icontains(q.strip(), autoescape=True)
                        for column in (
                            ResearchClip.quote,
                            ResearchClip.note,
                            ResearchClip.stance,
                            EvidenceEdition.title,
                        )
                    )
                )
            )
        total = await session.scalar(
            select(func.count()).select_from(query.with_only_columns(ResearchClip.id).subquery())
        )
        rows = await session.execute(
            query.order_by(ResearchClip.created_at.desc(), ResearchClip.id)
            .offset((page - 1) * 20)
            .limit(20)
        )
        return {
            "total": total,
            "items": [
                {
                    **{c.name: getattr(clip, c.name) for c in ResearchClip.__table__.columns},
                    "article_id": article_id,
                    "title": title,
                    "reading_revision": rev,
                }
                for clip, article_id, title, rev in rows
            ],
        }


@router.get("/editions/{key}")
async def edition(key: str, request: Request):
    async with request.app.state.db.sessions() as session:
        return await require(session, EvidenceEdition, key)


@router.patch("/clips/{key}")
async def edit_clip(key: str, value: ClipNote, request: Request):
    async with request.app.state.db.sessions() as session:
        clip = await require(session, ResearchClip, key)
        collection = await require(session, Collection, clip.collection_id)
        clip.note, clip.stance = value.note.strip(), value.stance
        collection.updated_at = now()
        await session.commit()
        return {"id": key, "note": clip.note, "stance": clip.stance}
