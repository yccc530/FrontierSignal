"""Summarize the evidence saved with link-only entries and attribute its scope."""

import re
from urllib.parse import urlsplit

from .brief_text import HAN, OTHER_SCRIPT, Selection, choose_passages


def select_record(row, linked):
    chosen = choose_passages(row.title, row.body or "", row.kind, row.content_kind)
    if chosen.kind not in {"title", "unavailable"}:
        return chosen, None
    if linked and linked.id != row.id:
        other = choose_passages(linked.title, linked.body, linked.kind)
        if other.kind not in {"title", "unavailable"}:
            return other, ("linked", linked.id, linked.content_hash)
    for comment in (row.comments or [])[:3]:
        if not isinstance(comment, dict):
            continue
        other = choose_passages(None, str(comment.get("text") or "")[:1600], "comment")
        if other.passages:
            return other, ("comment", comment.get("id"), comment.get("author"))
    return chosen, None


def headline_input(row, selected):
    title = (row.title or "").strip()
    if selected.kind == "title" or not title or len(title) > 400:
        return None
    if row.kind == "hackernews" and not OTHER_SCRIPT.search(title) and not HAN.search(title):
        if len(re.findall(r"\b[a-zA-Z]{2,}\b", title)) >= 2:
            return title
    return None


def record_digest(row, heading):
    title = heading or row.title
    try:
        host = urlsplit(row.url or "").hostname
    except ValueError:
        host = None
    if not (title or host or row.author):
        return None, []
    name = f"《{title}》" if title else f"来自 {host or row.source_name} 的条目"
    author = f"{row.author} " if row.author else ""
    passages = [str(value) for value in (row.title, row.url) if value]
    if row.author:
        passages.append(f"作者：{row.author}")
    if row.kind == "hackernews":
        text = f"{author}在 Hacker News 分享了{name}。"
        if host and host != "news.ycombinator.com":
            text += f"帖子链接指向 {host}。"
        if isinstance(row.comments_count, int):
            text += f"入库快照记录了 {row.comments_count} 条评论。"
            passages.append(f"comments_count: {row.comments_count}")
    elif row.kind in {"hf_models", "hf_datasets"}:
        resource = "模型" if row.kind == "hf_models" else "数据集"
        text = f"Hugging Face 收录了{resource} {title or host}。"
        if row.pipeline:
            text += f"来源标注的任务为 {row.pipeline}。"
            passages.append(f"pipeline: {row.pipeline}")
        if isinstance(row.downloads, int):
            text += f"入库快照中的下载数为 {row.downloads:,}。"
            passages.append(f"downloads: {row.downloads}")
    elif row.kind in {"github", "github_discovery"}:
        text = f"GitHub 收录的项目条目为{name}。"
        if row.language and row.language.lower() != "unknown":
            text += f"仓库标注的主要语言为 {row.language}。"
            passages.append(f"Language: {row.language}")
    else:
        text = f"{row.source_name} 收录了{name}。"
        if row.published_at:
            text += f"来源标注的日期为 {row.published_at:%Y-%m-%d}。"
            passages.append(row.published_at.isoformat())
        if host:
            text += f"原文位于 {host}。"
    return text, passages


def render_record(row, selected: Selection, extra, translated, heading):
    passages = [s for s in selected.passages if selected.prepared or translated.get(s)]
    value = selected.prepared or " ".join(translated[s] for s in passages)
    engine = "OPUS-MT en-zh 1.9" if value and not selected.prepared else None
    if extra and value:
        if extra[0] == "comment":
            record, evidence = record_digest(row, heading)
            return "comment", f"{record} 已保存的评论节选提到：{value}", evidence + passages, engine
        return "linked", f"同一来源链接的库存资料记载：{value}", passages, engine
    if selected.kind in {"title", "unavailable"} or not value:
        record, evidence = record_digest(row, value if selected.kind == "title" else heading)
        return (
            "record" if record else "unavailable",
            record,
            evidence,
            engine or ("OPUS-MT en-zh 1.9" if heading else None),
        )
    return selected.kind, value, passages, engine
