import json

import pytest

from conftest import API, add_question, result, subject_id


@pytest.fixture
def existing_question(client):
    question = add_question(client, subject_id(client), tags_json=["基础", "题型:极限"])
    return read_question(client, question)


def preview_package(client, question, tags):
    package = {
        "exported_at": "2026-12-05T00:00:00Z",
        "meta": {"title": "重复题标签补全"},
        "questions": [{
            "uid": question["uid"], "subject_code": "math1", "q_type": "single",
            "stem_md": "云端题干", "answer_json": {"correct": "B"},
            "analysis_md": "云端解析", "tags": tags,
        }],
    }
    preview = result(client.post(f"{API}/packages/preview", files={
        "file": ("tags.zsb.json", json.dumps(package).encode("utf-8")),
    }))
    assert preview["duplicate_counts"]["questions"] == 1
    return preview["import_batch_id"]


def confirm_package(client, batch_id):
    imported = result(client.post(f"{API}/packages/confirm", json={"import_batch_id": batch_id}))
    assert imported["inserted"]["questions"] == 0
    assert imported["skipped"]["questions"] == 1


def read_question(client, question):
    rows = result(client.get(f"{API}/questions", params={"subject_id": question["subject_id"], "page_size": 200}))
    return next(row for row in rows["items"] if row["uid"] == question["uid"])


def test_duplicate_question_appends_tags_and_preserves_content(client, existing_question):
    original = existing_question
    incoming = ["题型:导数", "基础", "真题:2021河北高数一", "题型:导数"]
    confirm_package(client, preview_package(client, original, incoming))

    saved = read_question(client, original)
    assert saved["tags_json"] == [*original["tags_json"], "题型:导数", "真题:2021河北高数一"]
    for field in ("stem_md", "answer_json", "analysis_md", "current_version"):
        assert saved[field] == original[field]


def test_duplicate_question_with_identical_tags_is_idempotent(client, existing_question):
    confirm_package(client, preview_package(client, existing_question, existing_question["tags_json"]))

    saved = read_question(client, existing_question)
    assert saved["tags_json"] == existing_question["tags_json"]
    assert saved["updated_at"] == existing_question["updated_at"]


def test_preview_duplicate_question_leaves_tags_unchanged(client, existing_question):
    preview_package(client, existing_question, ["题型:导数", "真题:2021河北高数一"])

    saved = read_question(client, existing_question)
    assert saved["tags_json"] == existing_question["tags_json"]
    assert saved["updated_at"] == existing_question["updated_at"]
