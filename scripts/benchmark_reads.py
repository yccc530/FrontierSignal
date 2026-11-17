"""Measure read APIs on an explicitly selected disposable snapshot database."""

import argparse
import asyncio
import json
import statistics
from datetime import datetime
from pathlib import Path
from time import perf_counter

from frontiersignal import discovery_api
from frontiersignal.config import Settings, settings
from frontiersignal.db import Database
from frontiersignal.main import create_app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.engine import make_url


async def measure(args):
    at = datetime.fromisoformat(args.at)
    if at.tzinfo is None:
        raise ValueError("--at must include a timezone")
    if not args.database.startswith("fs_read_"):
        raise ValueError("Use a disposable database with the fs_read_ prefix")
    url = make_url(settings.database_url.get_secret_value()).set(database=args.database)
    config = Settings(
        database_url=url.render_as_string(hide_password=False),
        scheduler_enabled=False,
        llm_model="",
        interest_topics=settings.interest_topics,
        _env_file=None,
    )
    db = Database(config)
    # No application lifespan: no scheduler, seeding, recovery, or model calls.
    app = create_app(config, db)
    discovery_api.now = lambda: at
    report = {
        "at": at.isoformat(),
        "database": args.database,
        "view": args.view,
        "interest_topics": config.interest_topics,
        "reads": {},
    }
    try:
        async with db.sessions() as session:
            report["articles"] = await session.scalar(text("SELECT count(*) FROM articles"))
            plans = []
            for _ in range(args.repeats + 1):
                plans.append(
                    (
                        await session.execute(
                            text("""EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
                    SELECT id FROM articles
                    ORDER BY coalesce(published_at, source_updated_at, collected_at) DESC, id
                    LIMIT 20""")
                        )
                    ).scalar_one()
                )
            report["timeline_plan"] = plans[-1]
            report["timeline_median_ms"] = statistics.median(
                plan[0]["Execution Time"] for plan in plans[1:]
            )
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://testserver", timeout=120
        ) as client:
            for path in (
                "/recommendations",
                "/recommendations?topic=audio",
                "/projects?pool=all",
                "/projects?pool=all&topic=audio",
                "/articles?page_size=20",
            ):
                request_path = "/api" + path
                if args.view == "list" and not path.startswith("/projects"):
                    request_path += ("&" if "?" in path else "?") + "view=list"
                timings = []
                for index in range(args.repeats + 1):
                    start = perf_counter()
                    response = await client.get(request_path)
                    elapsed = perf_counter() - start
                    response.raise_for_status()
                    if index:
                        timings.append(elapsed)
                data = response.json()
                ids = (
                    {s["id"]: [i["article"]["id"] for i in s["items"]] for s in data["sections"]}
                    if "sections" in data
                    else [i["id"] for i in data["items"]]
                )
                report["reads"][path] = {
                    "median_seconds": statistics.median(timings),
                    "seconds": timings,
                    "bytes": len(response.content),
                    "ids": ids,
                    "coverage": data.get("coverage"),
                    "total": data.get("total"),
                }
                if "sections" in data:
                    report["reads"][path]["selections"] = {
                        section["id"]: [
                            {
                                **{key: value for key, value in item.items() if key != "article"},
                                "id": item["article"]["id"],
                            }
                            for item in section["items"]
                        ]
                        for section in data["sections"]
                    }
                print(path, round(statistics.median(timings), 4), len(response.content), flush=True)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, indent=2), encoding="utf-8")
    finally:
        await db.engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True)
    parser.add_argument("--at", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--view", choices=["full", "list"], default="full")
    parser.add_argument("--repeats", type=int, default=3)
    arguments = parser.parse_args()
    if arguments.repeats < 1:
        parser.error("--repeats must be positive")
    asyncio.run(measure(arguments))
