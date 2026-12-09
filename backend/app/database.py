from collections.abc import AsyncGenerator
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.config import settings
from app.models.base import Base


engine = create_async_engine(
    settings.database_url,
    echo=False,
    future=True,
)


@event.listens_for(engine.sync_engine, "connect")
def _set_sqlite_pragma(dbapi_connection, _connection_record) -> None:
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.close()


AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session


async def init_db() -> None:
    import app.models  # noqa: F401  ensure all models are registered on Base.metadata

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        columns = await conn.exec_driver_sql("PRAGMA table_info(wrong_book)")
        if "error_tag" not in {column.name for column in columns}:
            await conn.exec_driver_sql("ALTER TABLE wrong_book ADD COLUMN error_tag VARCHAR(32) DEFAULT NULL")

        for table in ("knowledge_notes", "flashcards", "questions"):
            columns = {column.name for column in await conn.exec_driver_sql(f"PRAGMA table_info({table})")}
            if "source_origin" not in columns:
                await conn.exec_driver_sql(
                    f"ALTER TABLE {table} ADD COLUMN source_origin TEXT DEFAULT 'builtin_seed'"
                )
                await conn.exec_driver_sql(f"""UPDATE {table} SET source_origin = CASE
                    WHEN uid GLOB 'wechat-*' THEN 'user_import'
                    WHEN uid GLOB 'hb-research-*' THEN 'official_research'
                    ELSE 'builtin_seed' END""")
            if "needs_review" not in columns:
                await conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN needs_review INTEGER DEFAULT 0")
            if table == "questions" and "is_archived" not in columns:
                await conn.exec_driver_sql("ALTER TABLE questions ADD COLUMN is_archived BOOLEAN NOT NULL DEFAULT 0")
