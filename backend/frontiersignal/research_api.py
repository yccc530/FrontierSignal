"""User-owned filters, annotations and explicit collection membership."""

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError

from .models import (
    Annotation,
    Article,
    Collection,
    CollectionItem,
    EvidenceEdition,
    PersonalTag,
    ResearchClip,
    ResearchReport,
    SavedView,
    Source,
    ViewWatch,
    now,
)
from .publishers import PUBLISHERS
from .queries import personal_match
from .research_evidence import material_evidence
from .research_watches import matches
from .topics import TOPICS

router = APIRouter(prefix="/api/research")
Scope = Literal["feed", "projects", "favorites"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Identifier = Annotated[str, StringConstraints(min_length=1, max_length=36)]
Tag = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Named(Input):
    name: Name


class ViewInput(Named):
    scope: Scope
    filters: dict[str, Annotated[str, Field(max_length=200)]]


class ViewPatch(Input):
    name: Name | None = None
    filters: dict[str, Annotated[str, Field(max_length=200)]] | None = None


class Ids(Input):
    ids: list[Identifier] = Field(min_length=1, max_length=100)

    @field_validator("ids")
    @classmethod
    def unique(cls, ids):
        if len(ids) != len(set(ids)):
            raise ValueError("重复资料")
        return ids


class BulkInput(Ids):
    action: Literal["read", "favorite", "add", "remove"]
    collection_id: Identifier | None = None


class CompareInput(Ids):
    ids: list[Identifier] = Field(min_length=2, max_length=4)
    collection_id: Identifier | None = None


@router.post("/compare")
async def compare(value: CompareInput, request: Request):
    async with request.app.state.db.sessions() as session:
        materials = await material_evidence(session, value.ids)
        # Bound the clip preview per column; all selected materials use one query.
        rank = func.row_number().over(
            partition_by=EvidenceEdition.article_id,
            order_by=(ResearchClip.created_at.desc(), ResearchClip.id),
        )
        query = (
            select(
                ResearchClip.id,
                ResearchClip.collection_id,
                ResearchClip.edition_id,
                ResearchClip.quote,
                ResearchClip.stance,
                ResearchClip.note,
                ResearchClip.start,
                ResearchClip.end,
                EvidenceEdition.article_id,
                Collection.name.label("collection_name"),
                rank.label("position"),
                func.count().over(partition_by=EvidenceEdition.article_id).label("total"),
            )
            .select_from(ResearchClip)
            .join(EvidenceEdition)
            .join(Collection)
            .where(EvidenceEdition.article_id.in_(value.ids))
        )
        if value.collection_id:
            query = query.where(ResearchClip.collection_id == value.collection_id)
        ranked = query.subquery()
        rows = (
            (
                await session.execute(
                    select(ranked).where(ranked.c.position <= 3).order_by(ranked.c.position)
                )
            )
            .mappings()
            .all()
        )
        return [{**m, "clips": [r for r in rows if r["article_id"] == m["id"]]} for m in materials]


class NoteInput(Input):
    note: str = Field(max_length=6000)
    tags: list[Tag] = Field(max_length=16)


async def require(session, model, key):
    row = await session.get(model, key)
    if row is None:
        raise HTTPException(404, "找不到这条记录")
    return row


async def commit_named(session):
    try:
        await session.commit()
    except IntegrityError:
        raise HTTPException(409, "名称已存在，请换一个名称") from None


def checked_filters(value):
    shared = {"q", "topic", "sort", "read", "favorite"}
    allowed = shared | (
        {"pool"}
        if value.scope == "projects"
        else {
            "source",
            "category",
            "publisher",
            "status",
            "from",
            "to",
            "technical",
            "content_type",
            "days",
            "has_summary",
            "summary_scope",
            "personal",
        }
    )
    options = {
        "topic": TOPICS,
        "publisher": PUBLISHERS,
        "read": ("true", "false"),
        "favorite": ("true", "false"),
        "has_summary": ("true", "false"),
        "summary_scope": ("record",),
        "technical": ("all", "true", "false"),
        "content_type": ("models", "tools", "projects", "workflows", "papers", "datasets"),
        "pool": ("all", "rising", "new", "infrastructure"),
        "status": ("pending", "processing", "analyzed", "filtered", "failed"),
        "sort": ("recommended", "stars", "growth24", "growth7", "updated")
        if value.scope == "projects"
        else (
            "published",
            "oldest",
            "collected",
            "score",
            "technical",
            "citations",
            "downloads",
            "likes",
            "points",
            "comments",
        ),
    }
    for key, item in value.filters.items():
        if key not in allowed or not item.strip() or (key in options and item not in options[key]):
            raise HTTPException(422, "不支持的筛选条件")
        if key == "days" and (
            not item.isascii() or not item.isdigit() or not 1 <= int(item) <= 365
        ):
            raise HTTPException(422, "时间窗口应为 1 至 365 天")
        if key in ("from", "to"):
            try:
                date.fromisoformat(item)
            except ValueError:
                raise HTTPException(422, "日期无效") from None
    if value.filters.get("from", "") > value.filters.get("to", "9999-12-31"):
        raise HTTPException(422, "开始日期晚于结束日期")
    return value.filters


@router.get("/views")
async def views(scope: Scope, request: Request):
    async with request.app.state.db.sessions() as session:
        return (
            await session.scalars(
                select(SavedView).where(SavedView.scope == scope).order_by(SavedView.name)
            )
        ).all()


@router.post("/views", status_code=201)
async def save_view(value: ViewInput, request: Request):
    async with request.app.state.db.sessions() as session:
        row = SavedView(name=value.name, scope=value.scope, filters=checked_filters(value))
        session.add(row)
        await commit_named(session)
        return row


@router.patch("/views/{key}")
async def update_view(key: str, value: ViewPatch, request: Request):
    async with request.app.state.watch_lock, request.app.state.db.sessions() as session:
        row = await require(session, SavedView, key)
        if value.name is not None:
            row.name = value.name
        if value.filters is not None:
            row.filters = checked_filters(
                ViewInput(scope=row.scope, name=row.name, filters=value.filters)
            )
            watch = await session.get(ViewWatch, key, with_for_update=True)
            if watch:
                watch.baseline = await matches(
                    session, row, watch.timezone, request.app.state.settings.interest_topics
                )
                watch.checked_at = now()
        await commit_named(session)
        return row


@router.delete("/views/{key}")
async def delete_view(key: str, request: Request):
    async with request.app.state.watch_lock, request.app.state.db.sessions() as session:
        await session.execute(delete(ViewWatch).where(ViewWatch.view_id == key))
        await session.delete(await require(session, SavedView, key))
        await session.commit()
        return {"deleted": key}


@router.get("/collections")
async def collections(request: Request):
    async with request.app.state.db.sessions() as session:
        rows = await session.execute(
            select(
                Collection.id,
                Collection.name,
                Collection.updated_at,
                func.count(CollectionItem.article_id).label("count"),
            )
            .outerjoin(CollectionItem)
            .group_by(Collection.id, Collection.name, Collection.updated_at)
            .order_by(Collection.updated_at.desc(), Collection.id)
        )
        return rows.mappings().all()


@router.post("/collections", status_code=201)
async def create_collection(value: Named, request: Request):
    async with request.app.state.db.sessions() as session:
        row = Collection(name=value.name)
        session.add(row)
        await commit_named(session)
        return row


@router.patch("/collections/{key}")
async def rename_collection(key: str, value: Named, request: Request):
    async with request.app.state.db.sessions() as session:
        row = await require(session, Collection, key)
        row.name, row.updated_at = value.name, now()
        await commit_named(session)
        return row


@router.delete("/collections/{key}")
async def delete_collection(key: str, request: Request):
    async with request.app.state.db.sessions() as session:
        row = await require(session, Collection, key)
        await session.execute(delete(ResearchClip).where(ResearchClip.collection_id == key))
        await session.execute(delete(CollectionItem).where(CollectionItem.collection_id == key))
        await session.execute(
            update(ResearchReport)
            .where(ResearchReport.collection_id == key)
            .values(collection_id=None)
        )
        await session.delete(row)
        await session.commit()
        return {"deleted": key}


async def tag_map(session, ids):
    tags = {}
    for article_id, label in await session.execute(
        select(PersonalTag.article_id, PersonalTag.label)
        .where(PersonalTag.article_id.in_(ids))
        .order_by(PersonalTag.label)
    ):
        tags.setdefault(article_id, []).append(label)
    return tags


@router.get("/collections/{key}")
async def collection_detail(
    key: str, request: Request, q: str = Query("", max_length=200), page: int = Query(1, ge=1)
):
    async with request.app.state.db.sessions() as session:
        collection = await require(session, Collection, key)
        query = (
            select(Article.id)
            .join(CollectionItem, CollectionItem.article_id == Article.id)
            .where(CollectionItem.collection_id == key)
        )
        if term := q.strip():
            query = query.where(
                or_(
                    personal_match(term),
                    Article.title.icontains(term, autoescape=True),
                    Article.title_zh.icontains(term, autoescape=True),
                )
            )
        total = await session.scalar(select(func.count()).select_from(query.subquery()))
        changed = func.coalesce(Annotation.updated_at, CollectionItem.added_at)
        rows = (
            (
                await session.execute(
                    query.join(Source, Source.id == Article.source_id)
                    .outerjoin(Annotation, Annotation.article_id == Article.id)
                    .with_only_columns(
                        Article.id,
                        Article.title,
                        Article.title_zh,
                        Source.name.label("source"),
                        Source.kind,
                        Article.summary_zh,
                        Article.local_brief["kind"].as_string().label("brief_kind"),
                        Article.local_brief["text"].as_string().label("brief_text"),
                        Annotation.note,
                        Annotation.updated_at.label("annotated_at"),
                        CollectionItem.added_at,
                    )
                    .order_by(changed.desc(), CollectionItem.added_at.desc(), Article.id)
                    .offset((page - 1) * 20)
                    .limit(20)
                )
            )
            .mappings()
            .all()
        )
        tags = await tag_map(session, [r.id for r in rows])
        return {
            "collection": collection,
            "total": total,
            "items": [{**r, "tags": tags.get(r.id, [])} for r in rows],
        }


@router.get("/materials/{key}")
async def material(key: str, request: Request):
    async with request.app.state.db.sessions() as session:
        if not await session.scalar(select(Article.id).where(Article.id == key)):
            raise HTTPException(404, "资料不存在")
        note = await session.get(Annotation, key)
        memberships = (
            await session.scalars(
                select(CollectionItem.collection_id).where(CollectionItem.article_id == key)
            )
        ).all()
        return {
            "note": note.note if note else "",
            "tags": (await tag_map(session, [key])).get(key, []),
            "collections": memberships,
            "updated_at": note.updated_at if note else None,
        }


@router.put("/materials/{key}")
async def annotate(key: str, value: NoteInput, request: Request):
    async with request.app.state.db.sessions() as session:
        if not await session.scalar(select(Article.id).where(Article.id == key).with_for_update()):
            raise HTTPException(404, "资料不存在")
        at = now()
        await session.merge(Annotation(article_id=key, note=value.note, updated_at=at))
        await session.execute(delete(PersonalTag).where(PersonalTag.article_id == key))
        labels = list(dict.fromkeys(value.tags))
        session.add_all(PersonalTag(article_id=key, label=label) for label in labels)
        await session.execute(
            update(Collection)
            .where(
                Collection.id.in_(
                    select(CollectionItem.collection_id).where(CollectionItem.article_id == key)
                )
            )
            .values(updated_at=at)
        )
        await session.commit()
        return {"note": value.note, "tags": labels, "updated_at": at}


@router.post("/batch")
async def bulk(value: BulkInput, request: Request):
    async with request.app.state.db.sessions() as session:
        ids = set(
            await session.scalars(
                select(Article.id)
                .where(Article.id.in_(value.ids))
                .order_by(Article.id)
                .with_for_update()
            )
        )
        if value.action in ("add", "remove"):
            group = await session.scalar(
                select(Collection).where(Collection.id == value.collection_id).with_for_update()
            )
            if not group:
                raise HTTPException(404, "专题不存在")
            existing = set(
                await session.scalars(
                    select(CollectionItem.article_id).where(
                        CollectionItem.collection_id == group.id, CollectionItem.article_id.in_(ids)
                    )
                )
            )
            if value.action == "add":
                changed = ids - existing
                session.add_all(
                    CollectionItem(collection_id=group.id, article_id=i) for i in changed
                )
            else:
                changed = existing
                await session.execute(
                    delete(CollectionItem).where(
                        CollectionItem.collection_id == group.id,
                        CollectionItem.article_id.in_(changed),
                    )
                )
            if changed:
                group.updated_at = now()
        else:
            field = Article.is_read if value.action == "read" else Article.is_favorite
            changed = set(
                await session.scalars(
                    update(Article)
                    .where(Article.id.in_(ids), field.is_(False))
                    .values({field: True})
                    .returning(Article.id)
                )
            )
        await session.commit()
        return {
            "changed": sorted(changed),
            "unchanged": sorted(ids - changed),
            "missing": sorted(set(value.ids) - ids),
        }
