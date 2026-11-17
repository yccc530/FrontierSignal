"""Exercise migrations and pgvector in a newly-created disposable PostgreSQL DB."""

import argparse
import asyncio
import os
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

import backup
import psycopg
from frontiersignal.config import Settings, settings
from frontiersignal.db import Database
from frontiersignal.models import AnalysisAttempt, Article, ArticleLink, Source
from frontiersignal.normalizer import RawItem
from frontiersignal.semantic import store_and_link
from frontiersignal.storage import ingest
from frontiersignal.tasks import TaskManager
from psycopg import sql
from sqlalchemy import func, select, text
from sqlalchemy.engine import make_url


async def verify(url):
    config = Settings(database_url=url, scheduler_enabled=False, _env_file=None)
    db = Database(config)
    try:
        first, second = TaskManager(db, config), TaskManager(db, config)
        await first.start()
        try:
            await second.start()
            raise AssertionError("Second scheduler unexpectedly acquired the lock")
        except RuntimeError:
            pass
        await first.ensure_owner()
        await first.owner.execute(text("SELECT pg_advisory_unlock(761849321)"))
        await first.owner.commit()
        try:
            await first.ensure_owner()
            raise AssertionError("Lost ownership was not detected")
        except ValueError:
            assert first.closing
        await first.stop()
        await second.stop()
        async with db.sessions() as session:
            version = await session.scalar(
                text("SELECT extversion FROM pg_extension WHERE extname='vector'")
            )
            for name, vector in [("first", [1.0, 0.0, 0.0]), ("second", [0.99, 0.01, 0.0])]:
                source = Source(id=name, name=name, kind="rss", url="https://example.com")
                session.add(source)
                await session.flush()
                article, _ = await ingest(
                    session,
                    source,
                    RawItem(
                        platform_id=name,
                        title=f"Fixture {name}",
                        body="Database integration fixture, not a real news item",
                    ),
                )
                await store_and_link(session, article, vector, "fixture-vector", 0.94)
            await session.commit()
            article = await session.scalar(select(Article).where(Article.source_id == "first"))
            article.status, article.analysis_attempts = "failed", 3
            session.add(
                AnalysisAttempt(
                    id="legacy-audit",
                    article_id=article.id,
                    content_hash=article.content_hash,
                    request_hash="fixture",
                    model="fixture",
                    prompt_version="fixture",
                    status="failed",
                    error="Historical failure",
                    input_tokens=11,
                    output_tokens=7,
                )
            )
            await session.commit()
            assert await session.scalar(select(func.count()).select_from(Article)) == 2
            assert await session.scalar(select(func.count()).select_from(ArticleLink)) == 1
            print(f"Fresh Alembic migrations and real pgvector {version} cosine query passed")
    finally:
        await db.engine.dispose()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--verify-backup",
        action="store_true",
        help="Also exercise pg_dump/pg_restore with compatible PostgreSQL client tools",
    )
    args = parser.parse_args()
    original = make_url(settings.database_url.get_secret_value())
    name = "fs_test_" + uuid.uuid4().hex
    admin = original.set(drivername="postgresql", database="postgres").render_as_string(
        hide_password=False
    )
    target = original.set(database=name).render_as_string(hide_password=False)
    with psycopg.connect(admin, autocommit=True) as conn:
        conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
    try:
        result = subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            env={**os.environ, "FS_DATABASE_URL": target},
            check=False,
            capture_output=True,
            text=True,
        )
        if result.returncode:
            raise RuntimeError("Disposable database migration failed; inspect the migrations")
        asyncio.run(verify(target))
        for direction, revision, expected in (
            ("downgrade", "d6b2a7019f44", False),
            ("upgrade", "head", True),
        ):
            subprocess.run(
                [sys.executable, "-m", "alembic", direction, revision],
                env={**os.environ, "FS_DATABASE_URL": target},
                check=True,
            )
            with psycopg.connect(
                make_url(target).set(drivername="postgresql").render_as_string(hide_password=False)
            ) as conn:
                index = conn.execute(
                    "SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_articles_timeline'"
                ).fetchone()[0]
                assert ("source_updated_at" in index) is expected
                assert conn.execute("SELECT count(*) FROM articles").fetchone()[0] == 2
                assert conn.execute("SELECT count(*) FROM raw_records").fetchone()[0] == 2
                assert conn.execute(
                    "SELECT error, input_tokens, output_tokens FROM analysis_attempts WHERE id = 'legacy-audit'"
                ).fetchone() == ("Historical failure", 11, 7)
                if expected:
                    assert conn.execute(
                        "SELECT analysis_attempts, analysis_retry_limit, analysis_in_progress FROM articles WHERE source_id = 'first'"
                    ).fetchone() == (3, 3, False)
                    assert conn.execute(
                        "SELECT error_code, validation_errors FROM analysis_attempts WHERE id = 'legacy-audit'"
                    ).fetchone() == (None, None)
        subprocess.run(
            [
                sys.executable,
                "-m",
                "pytest",
                "-q",
                "tests/test_read_performance.py",
                "tests/test_failure_recovery.py",
                "tests/test_repository_tracking.py",
                "tests/test_article_reading.py",
            ],
            env={**os.environ, "FS_TEST_DATABASE_URL": target},
            check=True,
        )
        if args.verify_backup:
            verify_failure_backup(target)
    finally:
        with psycopg.connect(admin, autocommit=True) as conn:
            # Only this invocation's random database is ever dropped.
            conn.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))
    print("Isolated fixture database removed; application database untouched")


def verify_failure_backup(target):
    backup.URL = make_url(target)
    with backup.connect() as conn:
        conn.execute("UPDATE articles SET analysis_retry_limit = 4 WHERE source_id = 'first'")
        conn.execute(
            "UPDATE analysis_attempts SET error_code = 'chinese', validation_errors = %s WHERE id = 'legacy-audit'",
            ('[{"field":"title_zh","code":"chinese_required"}]',),
        )
        conn.execute("""INSERT INTO repository_tracking
            (full_name, updated_at, next_attempt_at, consecutive_failures, sampling_tier, error_code, http_status)
            VALUES ('fixture/missing', now(), now() + interval '6 hours', 2, 'watch', 'not_found', 404)""")
    with tempfile.TemporaryDirectory(prefix="fs_failure_backup_") as temporary:
        path = Path(temporary) / "fixture.dump"
        metadata = backup.backup(path)
        assert metadata["counts"]["repository_tracking"] == 1
        name, created = "fs_test_restore_" + uuid.uuid4().hex, []
        try:
            assert (
                backup.restore(path, name, on_created=lambda: created.append(name))
                == metadata["counts"]
            )
            with backup.connect(name) as conn:
                assert conn.execute(
                    "SELECT error_code, validation_errors, input_tokens, output_tokens FROM analysis_attempts WHERE id = 'legacy-audit'"
                ).fetchone() == (
                    "chinese",
                    [{"field": "title_zh", "code": "chinese_required"}],
                    11,
                    7,
                )
                assert conn.execute(
                    "SELECT consecutive_failures, http_status FROM repository_tracking WHERE full_name = 'fixture/missing'"
                ).fetchone() == (2, 404)
                assert (
                    conn.execute(
                        "SELECT analysis_retry_limit FROM articles WHERE source_id = 'first'"
                    ).fetchone()[0]
                    == 4
                )
        finally:
            if name in created:
                with backup.connect("postgres", autocommit=True) as conn:
                    conn.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))
    print(
        "Failure diagnostics, retry budgets and repository backoff survived a verified backup/restore"
    )


if __name__ == "__main__":
    main()
