"""Advance two synthetic source observations in an explicitly selected Playwright test DB."""

import argparse
import asyncio
import os
import uuid

from frontiersignal.config import Settings
from frontiersignal.db import Database
from frontiersignal.models import Article
from frontiersignal.research_evidence import fingerprint
from sqlalchemy.engine import make_url


async def run(tag, stage):
    url = os.environ["FS_E2E_FIXTURE_DATABASE_URL"]
    if not make_url(url).database.startswith("fs_test_"):
        raise ValueError("The browser fixture requires an fs_test_ database")
    db = Database(Settings(_env_file=None, database_url=url))
    paper = "B" if stage == "second" else "A"
    article_id = str(uuid.uuid5(uuid.NAMESPACE_OID, f"{tag}-{paper}"))
    quote = "端侧设备的平均延迟为 12 ms。" if paper == "A" else "热约束下观察到推理延迟回升。"
    body = (
        ("实验设置与设备上下文。\n" * 740)
        + "【受控观测】\n"
        + quote
        + "\n以上为测试夹具的测量陈述。"
    )
    try:
        async with db.sessions() as session:
            if stage == "revise":
                item = await session.get(Article, article_id)
                item.body = body.replace("12 ms", "18 ms")
                item.content_hash = fingerprint(item.body)
            else:
                session.add(
                    Article(
                        id=article_id,
                        source_id="arxiv-research",
                        identity_key=fingerprint(article_id),
                        title=f"{tag} 边缘推理论文 {paper}",
                        body=body,
                        content_hash=fingerprint(body),
                        summary_zh="受控论文摘要",
                        technical_eligible=True,
                        metrics={"kind": "paper"},
                    )
                )
            await session.commit()
    finally:
        await db.engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("tag")
    parser.add_argument("stage", choices=("first", "second", "revise"))
    args = parser.parse_args()
    asyncio.run(run(args.tag, args.stage))
