import asyncio
import difflib
import re
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import Field, StringConstraints
from sqlalchemy import func, select, text

from .models import (
    CollectionItem,
    EvidenceEdition,
    ReportReview,
    ReportRevision,
    ResearchClip,
    ResearchReport,
    now,
)
from .report_evidence import clip_candidate, evidence_text, impacts, review_candidates
from .report_jobs import ACTIVE
from .research_api import Identifier, Ids, Input, require
from .research_clips import pin_edition
from .research_evidence import material_evidence

router = APIRouter(prefix="/api/research")


class ReportInput(Ids):
    ids: list[Identifier] = Field(min_length=1, max_length=8)
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    focus: Literal["技术路线", "证据与局限", "应用条件"] = "证据与局限"
    mode: Literal["compilation", "ai"] = "compilation"


class Edited(Input):
    markdown: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100000)
    ]
    expected_updated_at: str
    adopt: dict[int, str] = Field(default_factory=dict, max_length=24)


class Selection(Input):
    generation: int = Field(ge=1)
    chosen: list[str] = Field(max_length=24)


class Approval(Selection):
    mode: Literal["compilation", "ai"] = "compilation"


class Supplement(Input):
    generation: int = Field(ge=1)
    clip_id: Identifier


def summary_query():
    columns = (
        "id",
        "collection_id",
        "question",
        "focus",
        "mode",
        "status",
        "step",
        "error",
        "created_at",
        "updated_at",
    )
    return select(
        *(getattr(ResearchReport, k) for k in columns),
        func.json_array_length(ResearchReport.inputs).label("input_count"),
    )


@router.post("/collections/{key}/reports", status_code=202)
async def submit(key: str, value: ReportInput, request: Request):
    return await start_report(key, value, request, prepare=False)


@router.post("/collections/{key}/report-drafts", status_code=202)
async def draft(key: str, value: ReportInput, request: Request):
    return await start_report(key, value, request, prepare=True)


async def start_report(key, value, request, *, prepare):
    jobs, config = request.app.state.reports, request.app.state.settings
    async with jobs.lock, jobs.db.sessions() as session:
        jobs.capacity("compilation" if prepare else value.mode, config)
        if jobs.db.engine.dialect.name == "postgresql":
            await session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"))
        members = set(
            await session.scalars(
                select(CollectionItem.article_id).where(
                    CollectionItem.collection_id == key, CollectionItem.article_id.in_(value.ids)
                )
            )
        )
        if members != set(value.ids):
            raise HTTPException(422, "只能使用当前专题中明确选中的资料")
        inputs = await material_evidence(session, value.ids)
        row = ResearchReport(
            collection_id=key,
            question=value.question,
            focus=value.focus,
            mode=value.mode,
            inputs=inputs,
        )
        session.add(row)
        if prepare:
            await session.flush()
            candidates = await review_candidates(session, key, inputs)
            session.add(
                ReportReview(report_id=row.id, candidates=candidates, chosen=[], generation=0)
            )
        await session.commit()
        jobs.launch(row.id, config)
        return {"id": row.id, "status": "queued"}


async def editable_review(session, key, generation):
    row = await session.get(ResearchReport, key, with_for_update=True)
    review = await session.get(ReportReview, key)
    if not row or not review:
        raise HTTPException(404, "没有这份报告的审阅记录")
    if row.status != "review" or review.generation != generation:
        raise HTTPException(409, "审阅记录已经改变，请刷新后继续")
    return row, review


def selected(review, keys):
    by_key = {r["anchor"]["key"]: r for r in review.candidates}
    if len(keys) != len(set(keys)) or not set(keys) <= by_key.keys():
        raise HTTPException(422, "证据选择包含重复或未知条目")
    items = [by_key[k] for k in keys]
    if len({i["id"] for i in items}) > 8:
        raise HTTPException(422, "每份报告最多引用 8 条资料")
    return items


@router.get("/reports/{key}/review")
async def read_review(key: str, request: Request):
    async with request.app.state.db.sessions() as session:
        return await require(session, ReportReview, key)


@router.put("/reports/{key}/review")
async def save_review(key: str, value: Selection, request: Request):
    async with request.app.state.db.sessions() as session:
        row, review = await editable_review(session, key, value.generation)
        selected(review, value.chosen)
        review.chosen, review.generation = value.chosen, review.generation + 1
        row.updated_at = now()
        await session.commit()
        return review


@router.post("/reports/{key}/review/clips")
async def add_counterevidence(key: str, value: Supplement, request: Request):
    async with request.app.state.db.sessions() as session:
        row, review = await editable_review(session, key, value.generation)
        clip = await require(session, ResearchClip, value.clip_id)
        if not row.collection_id or clip.collection_id != row.collection_id:
            raise HTTPException(422, "只能补充当前专题的摘录")
        edition = await require(session, EvidenceEdition, clip.edition_id)
        (material,) = await material_evidence(session, [edition.article_id])
        entry = clip_candidate(material, clip, edition)
        identity = entry["anchor"]["key"]
        if all(r["anchor"]["key"] != identity for r in review.candidates):
            if len(review.candidates) >= 128:
                raise HTTPException(422, "本次候选证据已达上限")
            review.candidates = [*review.candidates, entry]
        chosen = list(dict.fromkeys([*review.chosen, identity]))
        if len(chosen) > 24:
            raise HTTPException(422, "每次最多确认 24 项证据")
        selected(review, chosen)
        review.chosen, review.generation = chosen, review.generation + 1
        row.updated_at = now()
        await session.commit()
        return review


@router.post("/reports/{key}/approve", status_code=202)
async def approve(key: str, value: Approval, request: Request):
    jobs, config = request.app.state.reports, request.app.state.settings
    async with jobs.lock, jobs.db.sessions() as session:
        row, review = await editable_review(session, key, value.generation)
        jobs.capacity(value.mode, config)
        if not value.chosen:
            raise HTTPException(422, "请至少确认一项证据")
        row.inputs = selected(review, value.chosen)
        review.chosen, review.generation = value.chosen, review.generation + 1
        row.mode, row.status, row.step, row.updated_at = (
            value.mode,
            "queued",
            "已确认本次证据",
            now(),
        )
        await session.commit()
        jobs.launch(key, config)
        return {"status": "queued", "id": key}


@router.get("/reports")
async def reports(request: Request, collection_id: str | None = None, page: int = Query(1, ge=1)):
    async with request.app.state.db.sessions() as session:
        where = ResearchReport.collection_id == collection_id if collection_id else True
        rows = await session.execute(
            summary_query()
            .where(where)
            .order_by(ResearchReport.created_at.desc(), ResearchReport.id)
            .offset((page - 1) * 20)
            .limit(20)
        )
        return {
            "items": rows.mappings().all(),
            "total": await session.scalar(select(func.count(ResearchReport.id)).where(where)),
        }


@router.get("/reports/{key}")
async def report(
    key: str,
    request: Request,
    view: Literal["full", "state"] = "full",
    revision: int | None = Query(None, ge=1),
):
    async with request.app.state.db.sessions() as session:
        if view == "state":
            row = (
                (await session.execute(summary_query().where(ResearchReport.id == key)))
                .mappings()
                .one_or_none()
            )
            if row is None:
                raise HTTPException(404, "报告不存在")
            return row
        row = await require(session, ResearchReport, key)
        history = (
            (
                await session.execute(
                    select(ReportRevision.number, ReportRevision.created_at)
                    .where(ReportRevision.report_id == key)
                    .order_by(ReportRevision.number.desc())
                )
            )
            .mappings()
            .all()
        )
        latest = history[0]["number"] if history else None
        snapshot = await require(session, ReportRevision, (key, revision)) if revision else None
        return {
            **{col.name: getattr(row, col.name) for col in ResearchReport.__table__.columns},
            **(
                {
                    "markdown": snapshot.markdown,
                    "inputs": snapshot.inputs,
                    "updated_at": row.updated_at if revision == latest else snapshot.created_at,
                }
                if snapshot
                else {}
            ),
            "revision": revision or latest,
            "revisions": history,
            "input_count": len(snapshot.inputs if snapshot else row.inputs),
        }


@router.get("/reports/{key}/differences")
async def differences(
    key: str, request: Request, left: int = Query(ge=1), right: int = Query(ge=1)
):
    async with request.app.state.db.sessions() as session:
        a = await require(session, ReportRevision, (key, left))
        b = await require(session, ReportRevision, (key, right))
        diff = list(
            difflib.unified_diff(
                a.markdown.splitlines(),
                b.markdown.splitlines(),
                fromfile=f"v{left}",
                tofile=f"v{right}",
                lineterm="",
            )
        )
        changed = [
            i + 1
            for i in range(max(len(a.inputs), len(b.inputs)))
            if a.inputs[i : i + 1] != b.inputs[i : i + 1]
        ]
        return {"lines": diff, "changed_citations": changed}


@router.get("/reports/{key}/impacts")
async def changed_sources(key: str, request: Request, revision: int = Query(ge=1)):
    async with request.app.state.db.sessions() as session:
        row = await require(session, ReportRevision, (key, revision))
        changes = await impacts(session, row.inputs, row.markdown)
        return [
            {
                **{k: v for k, v in r.items() if k != "replacement"},
                "version": r["replacement"]["version"] if r["replacement"] else None,
            }
            for r in changes
        ]


@router.post("/reports/{key}/cancel")
async def cancel(key: str, request: Request):
    jobs = request.app.state.reports
    async with jobs.lock, jobs.db.sessions() as session:
        row = await require(session, ResearchReport, key)
        if row.status == "review":
            row.status, row.step, row.updated_at = "cancelled", "审阅已暂停", now()
            await session.commit()
            return {"id": key, "status": row.status}
        if row.status not in ACTIVE:
            raise HTTPException(409, "报告已经结束")
        task = jobs.workers.get(key)
        if task:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        await jobs.change(key, status="cancelled", step="用户已取消")
        await session.refresh(row)
        return {"id": key, "status": row.status}


@router.post("/reports/{key}/retry", status_code=202)
async def retry(key: str, request: Request):
    jobs, config = request.app.state.reports, request.app.state.settings
    async with jobs.lock, jobs.db.sessions() as session:
        row = await require(session, ResearchReport, key)
        if row.status not in ("failed", "cancelled"):
            raise HTTPException(409, "仅可重试失败或取消的报告")
        if row.step == "审阅已暂停":
            row.status, row.step, row.updated_at = "review", "等待确认本次引用证据", now()
            await session.commit()
            return {"id": key, "status": row.status}
        review = await session.get(ReportReview, key)
        jobs.capacity("compilation" if review and review.generation == 0 else row.mode, config)
        row.status, row.step, row.error, row.updated_at = "queued", "重新读取固定输入", None, now()
        await session.commit()
        jobs.launch(key, config)
        return {"id": key, "status": "queued"}


@router.patch("/reports/{key}")
async def edit(key: str, value: Edited, request: Request):
    async with request.app.state.db.sessions() as session:
        row = await session.scalar(
            select(ResearchReport).where(ResearchReport.id == key).with_for_update()
        )
        if not row:
            raise HTTPException(404, "报告不存在")
        if row.status != "succeeded":
            raise HTTPException(409, "只能编辑已完成的报告")
        if row.updated_at.isoformat().replace("+00:00", "Z") != value.expected_updated_at.replace(
            "+00:00", "Z"
        ):
            raise HTTPException(409, "报告已在其他页面更改，请刷新并核对后保存")
        if any(
            not 1 <= int(n) <= len(row.inputs)
            for n in re.findall(r"\[S(\d{1,9})\]", value.markdown)
        ):
            raise HTTPException(422, "引用编号超出固定资料范围")
        if value.adopt:
            changes = {
                change["ref"]: change["replacement"]
                for change in await impacts(session, row.inputs, row.markdown)
            }
            inputs = list(row.inputs)
            for ref, version in value.adopt.items():
                replacement = changes.get(ref)
                if not replacement or replacement["version"] != version:
                    raise HTTPException(409, "来源再次变化，请重新核对新版证据")
                if replacement.get("anchor", {}).get("edition_id"):
                    await pin_edition(session, replacement["id"], replacement["reading_revision"])
                inputs[ref - 1] = replacement
            row.inputs = inputs
        row.markdown, row.updated_at = value.markdown, now()
        number = (
            await session.scalar(
                select(func.max(ReportRevision.number)).where(ReportRevision.report_id == key)
            )
            or 0
        ) + 1
        session.add(
            ReportRevision(
                report_id=key,
                number=number,
                markdown=row.markdown,
                inputs=row.inputs,
                created_at=row.updated_at,
            )
        )
        await session.commit()
        return {"updated_at": row.updated_at, "revision": number}


@router.get("/reports/{key}/markdown")
async def export(key: str, request: Request, revision: int | None = Query(None, ge=1)):
    async with request.app.state.db.sessions() as session:
        row = await require(session, ResearchReport, key)
        if row.status != "succeeded":
            raise HTTPException(409, "报告尚未完成")
        number = revision or await session.scalar(
            select(func.max(ReportRevision.number)).where(ReportRevision.report_id == key)
        )
        snapshot = await require(session, ReportRevision, (key, number))
        citations = []
        for n, item in enumerate(snapshot.inputs, 1):
            target = f"{request.base_url}#/favorites/reports/{key}?cite={n}&revision={number}"
            citations.append(f"[S{n}]: <{target}>")
            citations.append(
                f"\n- [S{n}] {item['title']} · {item['source']} · `{item['version']}`"
                + (f" · <{item['url']}>" if item["url"] else "")
            )
            if item.get("anchor"):
                citations.append(f"\n> {evidence_text(item)}")
        return Response(
            snapshot.markdown + "\n\n## 固定输入与来源\n\n" + "\n\n".join(citations) + "\n",
            media_type="text/markdown; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="research-{row.id}-v{number}.md"'
            },
        )
