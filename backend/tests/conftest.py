import asyncio
from contextlib import contextmanager
from pathlib import Path
import sys

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import event
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import database
from app.main import create_app
from app.services import seed

API = "/api/v1"


@pytest.fixture
def open_app(monkeypatch, tmp_path):
    @contextmanager
    def open_database(name="zsb", *, seeded=True):
        path = tmp_path / f"{name}.sqlite"
        engine = create_async_engine(f"sqlite+aiosqlite:///{path.as_posix()}")
        event.listen(engine.sync_engine, "connect", database._set_sqlite_pragma)
        sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
        with monkeypatch.context() as patch:
            patch.setattr(database, "engine", engine)
            patch.setattr(database, "AsyncSessionLocal", sessions)
            if not seeded:
                patch.setattr(seed, "SEED_DIR", tmp_path)
            try:
                with TestClient(create_app(), base_url="http://localhost") as client:
                    yield client, path
            finally:
                asyncio.run(engine.dispose())

    return open_database


@pytest.fixture
def client(open_app):
    with open_app() as (client, _path):
        yield client


def result(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def subject_id(client, code="math1"):
    return next(row["id"] for row in result(client.get(f"{API}/subjects")) if row["code"] == code)


def add_node(client, sid, title, **kwargs):
    return result(client.post(f"{API}/subjects/{sid}/nodes", json={"title": title, **kwargs}), 201)


def add_question(client, sid, **kwargs):
    data = {"subject_id": sid, "q_type": "single", "stem_md": "测试题干",
            "answer_json": {"correct": "A"}, "options_json": {"A": "正确", "B": "错误"},
            "analysis_md": "初版解析"}
    return result(client.post(f"{API}/questions", json=data | kwargs), 201)


def submit(client, question, key, answer, **kwargs):
    data = {
        "question_id": question["id"], "question_version": question["current_version"],
        "client_submission_id": key, "user_answer": answer, **kwargs,
    }
    return result(client.post(f"{API}/practice/submit", json=data))
