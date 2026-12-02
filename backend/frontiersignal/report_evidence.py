"""Report citations are individual, versioned passages or named material fields."""

import re

from fastapi import HTTPException
from sqlalchemy import select

from .models import Article, EvidenceEdition, ResearchClip
from .research_clips import pin_edition
from .research_evidence import fingerprint, material_evidence


def sealed(item):
    item.pop("version", None)
    return {**item, "version": fingerprint(item)}


def candidate(material, kind, label, value, **anchor):
    item = {k: material[k] for k in ("id", "title", "source", "url", "kind", "reading_revision")}
    item.update(fields={}, excerpt="", summary="", analysis="", note="", tags=[])
    item["anchor"] = {
        "key": fingerprint([item["id"], kind, anchor.get("clip_id", label)]),
        "type": kind,
        "label": label,
        **anchor,
    }
    if kind == "field":
        item["fields"] = {label: value}
    else:
        item[{"clip": "excerpt", "passage": "excerpt"}.get(kind, kind)] = value
    return item


def placement(edition, start, end):
    return {
        "edition_id": edition.id,
        "start": start,
        "end": end,
        "prefix": edition.body[max(0, start - 64) : start],
        "suffix": edition.body[end : end + 64],
    }


def exact_placement(edition, value):
    if not edition or not value:
        return {}
    start = edition.body.find(value)
    if start < 0 or edition.body.find(value, start + 1) >= 0:
        return {}
    return placement(edition, start, start + len(value))


def clip_candidate(material, clip, edition):
    original = {
        **material,
        "reading_revision": edition.reading_revision,
        "title": edition.title,
        "url": edition.url,
    }
    item = candidate(
        original,
        "clip",
        "原文摘录",
        clip.quote,
        clip_id=clip.id,
        stance=clip.stance,
        **placement(edition, clip.start, clip.end),
    )
    item["note"] = clip.note
    return sealed(item)


async def review_candidates(session, collection_id, materials):
    by_id = {item["id"]: item for item in materials}
    clips = await session.execute(
        select(ResearchClip, EvidenceEdition)
        .join(EvidenceEdition)
        .where(ResearchClip.collection_id == collection_id, EvidenceEdition.article_id.in_(by_id))
        .order_by(ResearchClip.created_at.desc(), ResearchClip.id)
        .limit(32)
    )
    result = [clip_candidate(by_id[e.article_id], c, e) for c, e in clips]
    for item in materials:
        edition = None
        if item["excerpt"].strip():
            edition = await pin_edition(session, item["id"], item["reading_revision"])
            text = item["excerpt"][:1400]
            result.append(
                sealed(
                    candidate(item, "passage", "来源正文", text, **placement(edition, 0, len(text)))
                )
            )
        for label, value in item["fields"].items():
            if value:
                result.append(
                    sealed(
                        candidate(item, "field", label, value, **exact_placement(edition, value))
                    )
                )
        for kind, label in (
            ("summary", "已有中文摘要"),
            ("analysis", "已有分析"),
            ("note", "个人笔记"),
        ):
            if item[kind]:
                result.append(sealed(candidate(item, kind, label, item[kind])))
    if not result:
        raise HTTPException(422, "所选资料没有可供审阅的正文、结构化字段或笔记")
    return result


def evidence_text(item):
    anchor = item["anchor"]
    if anchor["type"] in ("clip", "passage"):
        return item["excerpt"]
    if anchor["type"] == "field":
        return item["fields"].get(anchor["label"])
    return item[anchor["type"]]


def locate(anchor, old, body):
    start, end = anchor["start"], anchor["end"]
    if body[start:end] == old:
        return start, end
    offset = body.find(old)
    if offset >= 0 and body.find(old, offset + 1) < 0:
        return offset, offset + len(old)
    prefix, suffix = anchor["prefix"], anchor["suffix"]
    left = body.find(prefix) if prefix else 0
    if left < 0 or (prefix and body.find(prefix, left + 1) != -1):
        return None
    left += len(prefix)
    right = body.find(suffix, left) if suffix else len(body)
    if right <= left or right - left > 4000 or (suffix and body.find(suffix, right + 1) != -1):
        return None
    return left, right


async def impacts(session, inputs, markdown):
    refs = {int(n) for n in re.findall(r"\[S(\d{1,9})\]", markdown)}
    cited = [(n, item) for n, item in enumerate(inputs, 1) if n in refs]
    ids = list(dict.fromkeys(item["id"] for _, item in cited))
    if not ids:
        return []
    articles = {a.id: a for a in await session.scalars(select(Article).where(Article.id.in_(ids)))}
    live = {m["id"]: m for m in await material_evidence(session, list(articles))}
    result = []
    for n, item in cited:
        a, current = articles.get(item["id"]), live.get(item["id"])
        anchor = item.get("anchor")
        # Earlier reports cite a whole fixed material, so compare each captured field explicitly.
        if not anchor:
            old = {k: item[k] for k in ("excerpt", "summary", "analysis", "fields", "note", "tags")}
            new = {k: current[k] for k in old} if current else None
            if new == old:
                continue
            label, replacement = "历史整条资料", current
        else:
            label, old = anchor["label"], evidence_text(item)
            replacement = None
            new = None
            if current and a and anchor["type"] in ("clip", "passage"):
                span = locate(anchor, old, a.body)
                if span:
                    start, end = span
                    new = a.body[start:end]
                    if new == old:
                        continue
                    # The new edition is materialized only if the user adopts this observation.
                    eid = fingerprint([a.id, current["reading_revision"]])
                    updated = {
                        **anchor,
                        "edition_id": eid,
                        "start": start,
                        "end": end,
                        "prefix": a.body[max(0, start - 64) : start],
                        "suffix": a.body[end : end + 64],
                    }
                    replacement = sealed(
                        {
                            **item,
                            "excerpt": new,
                            "reading_revision": current["reading_revision"],
                            "anchor": updated,
                        }
                    )
            elif current:
                kind = anchor["type"]
                new = current["fields"].get(label) if kind == "field" else current[kind]
                if new == old:
                    continue
                if new:
                    replacement = sealed(candidate(current, kind, label, new))
        conclusions = list(
            dict.fromkeys(
                line.strip()
                for line in markdown.splitlines()
                if f"[S{n}]" in line and not line.startswith("#")
            )
        )
        result.append(
            {
                "ref": n,
                "label": label,
                "before": old,
                "after": new,
                "replacement": replacement,
                "conclusions": conclusions,
            }
        )
    return result
