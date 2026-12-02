import os
import uuid

import pytest
from frontiersignal.config import Settings
from frontiersignal.db import Database
from frontiersignal.main import create_app
from frontiersignal.models import Base
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.engine import make_url


@pytest.fixture
async def database(tmp_path):
    url = os.environ.get("FS_TEST_DATABASE_URL")
    schema = None
    if url:
        parsed = make_url(url)
        if parsed.get_backend_name() != "postgresql" or not (parsed.database or "").startswith(
            "fs_test_"
        ):
            raise ValueError(
                "FS_TEST_DATABASE_URL must select a disposable fs_test_ PostgreSQL database"
            )
        schema = "case_" + uuid.uuid4().hex
    settings = Settings(
        database_url=url or f"sqlite+aiosqlite:///{tmp_path / 'test.db'}",
        scheduler_enabled=False,
        local_brief_model=None,
        collector_concurrency=1,
        _env_file=None,
    )
    db = Database(settings)
    try:
        if schema:
            async with db.engine.begin() as conn:
                await conn.execute(text(f'CREATE SCHEMA "{schema}"'))
            db.engine = db.engine.execution_options(schema_translate_map={None: schema})
            db.sessions.configure(bind=db.engine)
        async with db.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        yield db, settings
    finally:
        if schema:
            async with db.engine.begin() as conn:
                await conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await db.engine.dispose()


@pytest.fixture
async def client(database):
    db, settings = database
    app = create_app(settings, db)
    async with app.router.lifespan_context(app):
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://testserver",
            headers={"X-FrontierSignal": "1"},
        ) as client:
            yield client
