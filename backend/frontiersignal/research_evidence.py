"""Read a bounded set of materials once, with separate source and analyst evidence."""

import hashlib
import json
import re
from collections import defaultdict
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import joinedload, load_only

from .article_reading import reading_revision
from .models import Annotation, Article, PersonalTag, Repository, Source, StarSnapshot
from .projects import snapshot_growth


def fingerprint(value):
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def text_join(values):
    return "\n".join(str(value) for value in values if value) or None


def quotes(data, *kinds):
    return text_join(
        item.get("text") for item in data.get("quotes", []) if item.get("kind") in kinds
    )


def explicit_sentence(body, pattern):
    for sentence in re.split(r"(?<=[.!?。！？])\s+|\n+", body[:8000]):
        if len(sentence) <= 800 and re.search(pattern, sentence, re.I):
            return sentence.strip()
    return None


def project_fields(repo, resource, history):
    fields = {
        "用途": quotes(resource, "purpose") or (repo.description if repo else None),
        "主要语言与依赖": text_join(
            [repo.language if repo else None, quotes(resource, "dependencies")]
        ),
        "许可证声明": repo.license if repo else None,
        "累计 Stars（观测值）": f"{repo.stars:,} · {repo.observed_at.isoformat()}"
        if repo
        else None,
    }
    for label, hours in [("约 24h Stars 净增", 24), ("约 7d Stars 净增", 168)]:
        growth = snapshot_growth(history, repo.observed_at, hours) if repo else {}
        fields[label] = (
            f"{growth['value']:+,} · {growth['baseline_at'].isoformat()} → {growth['observed_at'].isoformat()}"
            if growth.get("value") is not None
            else None
        )
    return fields


def typed_fields(article, repo, history):
    metrics = article.metrics or {}
    resource, model, paper = (metrics.get(key) or {} for key in ("resource", "model", "research"))
    if repo or resource or article.source.kind == "github_discovery":
        return "项目", project_fields(repo, resource, history)
    if model or metrics.get("kind") in ("model", "model_release"):
        modalities = model.get("modalities") or {}
        access = {"gated_weights": "权重需授权", "public_weights": "公开权重文件"}.get(
            model.get("access")
        )
        return "模型", {
            "任务": model.get("task_label") or model.get("task"),
            "输入模态": text_join(modalities.get("inputs", [])),
            "输出模态": text_join(modalities.get("outputs", [])),
            "访问条件": access,
            "许可证声明": model.get("license"),
            "来源声明": text_join(
                [
                    model.get("release_evidence"),
                    *[s.get("text") for s in model.get("specifications", [])],
                ]
            ),
            "模型卡提交": model.get("card_revision"),
            "模型仓库提交": model.get("revision"),
        }
    if article.source.kind == "arxiv" or metrics.get("kind") == "paper":
        return "论文", {
            "研究问题": quotes(paper, "problem")
            or explicit_sentence(
                article.body,
                r"\b(?:we (?:study|investigate|address)|research question)\b|研究问题|本文研究",
            ),
            "方法（作者声明）": quotes(paper, "claim", "method"),
            "实验和基准证据": quotes(paper, "experiment", "benchmark"),
            "局限（作者声明）": quotes(paper, "limitations")
            or explicit_sentence(article.body, r"\b(?:limitation[s]?|limited by)\b|局限"),
            "复现线索": quotes(paper, "reproduction"),
        }
    return "资讯", {"作者": article.author, "来源原标题": article.title}


async def material_evidence(session, ids):
    articles = {
        a.id: a
        for a in await session.scalars(
            select(Article)
            .options(
                load_only(
                    Article.id,
                    Article.title,
                    Article.title_zh,
                    Article.body,
                    Article.original_url,
                    Article.canonical_url,
                    Article.author,
                    Article.content_hash,
                    Article.analysis_hash,
                    Article.analyzed_at,
                    Article.evidence,
                    Article.summary_zh,
                    Article.local_brief,
                    Article.metrics,
                ),
                joinedload(Article.source).load_only(Source.name, Source.kind),
            )
            .where(Article.id.in_(ids))
        )
    }
    if len(articles) != len(ids):
        raise HTTPException(404, "所选资料中有记录已不存在")
    repos = {
        r.article_id: r
        for r in await session.scalars(select(Repository).where(Repository.article_id.in_(ids)))
    }
    history = defaultdict(list)
    if repos:
        windows = [
            and_(
                StarSnapshot.repository_id == r.id,
                StarSnapshot.observed_at.between(r.observed_at - timedelta(days=9), r.observed_at),
            )
            for r in repos.values()
        ]
        for sample in await session.execute(
            select(StarSnapshot.repository_id, StarSnapshot.observed_at, StarSnapshot.stars).where(
                or_(*windows)
            )
        ):
            history[sample.repository_id].append(sample)
    notes = {
        r.article_id: r.note
        for r in await session.scalars(select(Annotation).where(Annotation.article_id.in_(ids)))
    }
    tags = defaultdict(list)
    for tag in await session.scalars(
        select(PersonalTag).where(PersonalTag.article_id.in_(ids)).order_by(PersonalTag.label)
    ):
        tags[tag.article_id].append(tag.label)
    result = []
    for key in ids:
        a, repo = articles[key], repos.get(key)
        kind, fields = typed_fields(a, repo, history.get(repo.id, []) if repo else [])
        summary = a.summary_zh or ""
        brief = a.local_brief or {}
        if summary and brief.get("text") == summary and brief.get("kind") == "record":
            summary = f"条目摘要（依据库存标题与来源记录）：{summary}"
        item = {
            "id": key,
            "title": (a.title_zh or a.title or "无标题资料")[:500],
            "kind": kind,
            "source": a.source.name,
            "url": a.original_url or a.canonical_url,
            "reading_revision": reading_revision(a),
            "fields": {k: v[:2000] if v else None for k, v in fields.items()},
            "excerpt": a.body[:8000],
            "summary": summary[:2000],
            "analysis": (a.evidence or "")[:1200],
            "note": notes.get(key, ""),
            "tags": tags[key],
        }
        item["version"] = fingerprint(item)
        result.append(item)
    return result
