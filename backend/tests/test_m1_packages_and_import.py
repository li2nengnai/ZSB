from io import BytesIO
import json
import sqlite3
from zipfile import ZIP_DEFLATED, ZipFile

from openpyxl import Workbook
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
import pytest

from conftest import API, add_node, add_question, result, subject_id, submit

CONTENTS = ("subjects", "knowledge_nodes", "questions", "knowledge_notes", "flashcards", "knowledge_edges")


def upload(client, filename, data, endpoint="import"):
    return client.post(f"{API}/{endpoint}/preview", files={"file": (filename, data)})


def package_preview(client, data):
    return upload(client, "test.zsb.json", json.dumps(data).encode("utf-8"), "packages")


def confirm(client, preview, endpoint="import"):
    return client.post(f"{API}/{endpoint}/confirm", json={"import_batch_id": preview["import_batch_id"]})


def exported(client, include_notes=True):
    response = client.get(f"{API}/packages/export", params={
        "subject_codes": "math1", "include_notes_content": include_notes,
    })
    package = result(response)
    assert response.headers["content-disposition"].endswith('.zsb.json"')
    assert response.headers["content-type"].startswith("application/json")
    return package


def test_package_privacy_links_and_duplicate_import(open_app):
    with open_app("source") as (client, _):
        sid = subject_id(client)
        parent = add_node(client, sid, "共享章节")
        child = add_node(client, sid, "共享子节点", parent_id=parent["id"])
        question = add_question(client, sid, node_id=child["id"], answer_json={
            "correct": "A", "api_key": "private-answer-marker",
        })
        submit(client, question, "private-submission", {"selected": "B", "draft": "private-attempt-marker"})
        wrong = next(row for row in result(client.get(f"{API}/wrong-book")) if row["question_id"] == question["id"])
        result(client.patch(f"{API}/wrong-book/{wrong['id']}", json={"user_note_md": "private-note-marker"}))
        result(client.put(f"{API}/workspace/state", json={
            "practice_cursors_json": {"math1": {"api_key": "private-credential-marker"}},
        }))
        note = result(client.post(f"{API}/knowledge/notes", json={
            "subject_id": sid, "node_id": child["id"], "title": "公共整理稿", "raw_text_md": "可共享的知识点",
        }), 201)
        card = result(client.post(f"{API}/flashcards", json={
            "subject_id": sid, "node_id": child["id"], "source_question_id": question["id"],
            "source_note_id": note["id"], "front_md": "共享题面", "back_md": "共享答案",
        }), 201)
        result(client.post(f"{API}/flashcards/{card['id']}/review", json={
            "rating": 3, "client_review_id": "private-review-marker",
        }))
        edge = result(client.post(f"{API}/knowledge/edges", json={
            "subject_id": sid, "source_node_id": parent["id"], "target_node_id": child["id"],
        }), 201)
        package = exported(client)
        without_notes = exported(client, include_notes=False)
        assert without_notes["knowledge_notes"] == []
        assert all(item["source_note_uid"] is None for item in without_notes["flashcards"])

    serialized = json.dumps(package)
    for forbidden in (
        "attempt_logs", "user_note_md", "wrong_count", "fsrs_state", "review_log", "workspace_state",
        "user_id", "client_submission_id", "api_key", "private-note-marker",
        "private-credential-marker", "private-attempt-marker", "private-review-marker", "private-answer-marker",
    ):
        assert forbidden not in serialized

    with open_app("destination", seeded=False) as (client, path):
        assert result(client.get(f"{API}/subjects")) == []
        initial = result(package_preview(client, package))
        expected = {key: len(package[key]) for key in CONTENTS}
        zeros = dict.fromkeys(CONTENTS, 0)
        assert initial["counts"] == expected
        assert initial["duplicate_counts"] == zeros
        assert result(confirm(client, initial, "packages")) == {"inserted": expected, "skipped": zeros}

        imported = exported(client)
        for key in CONTENTS:
            record_key = "code" if key == "subjects" else "uid"
            assert {row[record_key]: row for row in imported[key]} == {row[record_key]: row for row in package[key]}
        node = next(row for row in imported["knowledge_nodes"] if row["uid"] == child["uid"])
        item = next(row for row in imported["flashcards"] if row["uid"] == card["uid"])
        relation = next(row for row in imported["knowledge_edges"] if row["uid"] == edge["uid"])
        assert node["parent_uid"] == parent["uid"]
        assert (item["node_uid"], item["source_question_uid"], item["source_note_uid"]) == (
            child["uid"], question["uid"], note["uid"],
        )
        assert (relation["source_node_uid"], relation["target_node_uid"]) == (parent["uid"], child["uid"])
        repeat = result(package_preview(client, package))
        assert repeat["duplicate_counts"] == expected
        assert result(confirm(client, repeat, "packages")) == {"inserted": zeros, "skipped": expected}
        assert result(confirm(client, initial, "packages")) == {"inserted": zeros, "skipped": expected}
        with sqlite3.connect(path) as db:
            assert db.execute("PRAGMA foreign_key_check").fetchall() == []
            for key, count in expected.items():
                assert db.execute(f"SELECT count(*) FROM {key}").fetchone() == (count,)
            assert db.execute("SELECT count(*) FROM question_versions WHERE version = 1").fetchone() == (
                expected["questions"],
            )
            assert db.execute("SELECT count(*) FROM fsrs_states WHERE state = 'new'").fetchone() == (expected["flashcards"],)
            for table in ("wrong_book", "attempt_logs", "fsrs_review_logs"):
                assert db.execute(f"SELECT count(*) FROM {table}").fetchone() == (0,)


def test_confirm_rolls_back_a_partial_transaction(open_app):
    with open_app() as (client, path):
        before = exported(client)
        package = {
            "exported_at": "2026-11-28T12:00:00Z", "meta": {"title": "事务验收"},
            "knowledge_nodes": [{"uid": "rollback-node", "title": "批量导入节点", "subject_code": "math1"}],
            "questions": [{"uid": "rollback-question", "subject_code": "math1", "node_uid": "rollback-node",
                           "q_type": "judge", "stem_md": "导入题", "answer_json": {"correct": True}}],
            "flashcards": [{"uid": "rollback-card", "subject_code": "math1", "node_uid": "rollback-node",
                            "source_question_uid": "rollback-question", "front_md": "题面", "back_md": "背面"}],
        }
        invalid = package | {"flashcards": [package["flashcards"][0] | {"source_question_uid": "missing"}]}
        assert result(package_preview(client, invalid), 400)["code"] == "ERR_IMPORT_REFERENCE"
        preview = result(package_preview(client, package))
        assert preview["counts"]["questions"] == 1

        with sqlite3.connect(path) as db:
            counts = {tab: db.execute(f"SELECT count(*) FROM {tab}").fetchone()
                      for tab in (*CONTENTS, "question_versions", "fsrs_states")}
            db.execute("""
                CREATE TRIGGER reject_test_card BEFORE INSERT ON flashcards
                WHEN NEW.uid = 'rollback-card' AND EXISTS (SELECT 1 FROM questions WHERE uid = 'rollback-question')
                BEGIN SELECT RAISE(ABORT, 'test constraint in flashcards'); END
            """)
        failed = result(confirm(client, preview, "packages"), 400)
        assert failed["code"] == "ERR_IMPORT_CONSTRAINT"
        assert "flashcards" in failed["detail"]
        with sqlite3.connect(path) as db:
            for table, previous in counts.items():
                assert db.execute(f"SELECT count(*) FROM {table}").fetchone() == previous
            db.execute("DROP TRIGGER reject_test_card")
        after = exported(client)
        assert all(after[key] == before[key] for key in CONTENTS)
        assert result(confirm(client, preview, "packages"))["inserted"]["flashcards"] == 1


def test_markdown_import_detects_duplicate_question_without_uid(client):
    node = add_node(client, subject_id(client), "模板章节")
    question = add_question(client, subject_id(client), node_id=node["id"], stem_md="已有客观题")
    data = """---
subject_code: math1
source_ref: 自编模板
license: CC-BY-4.0
---
[类型] 单选
[章节] 模板章节
[题干] 已有客观题
[选项]
A. 正确
B. 错误
[答案] A
[解析] 模板内重复内容
---
[类型] 判断
[章节] 模板章节
[题干] 新导入判断题
[答案] 对
[解析] 这是正确陈述
""".encode()
    preview = result(upload(client, "test.md", data))
    assert preview["file_type"] == "markdown"
    assert preview["counts"]["questions"] == 2
    assert preview["duplicate_counts"]["questions"] == 1
    assert preview["sample_questions"][1]["node_uid"] == node["uid"]
    imported = result(confirm(client, preview))
    assert imported["inserted"]["questions"] == imported["skipped"]["questions"] == 1
    assert result(confirm(client, preview))["skipped"]["questions"] == 2
    rows = exported(client)["questions"]
    assert next(item for item in rows if item["uid"] == question["uid"])["analysis_md"] == "初版解析"
    assert next(item for item in rows if item["stem_md"] == "新导入判断题")["answer_json"] == {"correct": True}


def test_excel_import_with_flashcards(client):
    workbook = Workbook()
    questions = workbook.active
    questions.title = "questions"
    questions.append(["subject_code", "node_path", "q_type", "stem_md", "options_json_or_abcd",
                      "answer", "analysis_md", "difficulty", "source_ref", "license"])
    questions.append(["math1", None, "multiple", "表格多选", '{"A":"甲","B":"乙"}', "AB", "两项", 3, "自编", "CC0"])
    flashcards = workbook.create_sheet("flashcards")
    flashcards.append(["subject_code", "front_md", "back_md"])
    flashcards.append(["math1", "表格卡面", "表格卡背"])
    data = BytesIO()
    workbook.save(data)
    preview = result(upload(client, "test.xlsx", data.getvalue()))
    assert preview["file_type"] == "excel"
    assert preview["sample_questions"][0]["answer_json"] == {"correct": ["A", "B"]}
    inserted = result(confirm(client, preview))["inserted"]
    assert inserted["questions"] == inserted["flashcards"] == 1


@pytest.mark.parametrize(("suffix", "maximum"), [("md", 10), ("pdf", 20)])
def test_upload_size_limits(client, suffix, maximum):
    response = upload(client, f"oversize.{suffix}", b"x" * (maximum * 1024 * 1024 + 1))
    assert result(response, 413)["code"] == "ERR_UPLOAD_TOO_LARGE"


def test_item_limit_and_zip_expansion(client):
    too_many = {"exported_at": "2026-11-28T12:00:00Z", "meta": {"title": "超限"}, "questions": [{}] * 5001}
    assert result(package_preview(client, too_many), 413)["code"] == "ERR_IMPORT_ITEM_LIMIT"
    data = BytesIO()
    with ZipFile(data, "w", ZIP_DEFLATED) as archive:
        archive.writestr("xl/worksheets/sheet1.xml", b" " * (2 * 1024 * 1024))
    assert result(upload(client, "oversize.xlsx", data.getvalue()), 413)["code"] == "ERR_IMPORT_EXPANSION_LIMIT"


def test_blank_pdf_and_expired_preview(client, monkeypatch):
    pdf = PdfWriter()
    pdf.add_blank_page(width=300, height=300)
    data = BytesIO()
    pdf.write(data)
    error = result(upload(client, "scan.pdf", data.getvalue()), 400)
    assert error["code"] == "ERR_PDF_TEXT_REQUIRED"
    assert "M2" in error["detail"]

    monkeypatch.setattr("app.services.importers.monotonic", lambda: 1000)
    preview = result(package_preview(client, exported(client)))
    monkeypatch.setattr("app.routers.packages.monotonic", lambda: 1000 + 30 * 60)
    assert result(confirm(client, preview, "packages"), 404)["code"] == "ERR_IMPORT_BATCH_EXPIRED"


def test_text_pdf_import(client):
    pdf = PdfWriter()
    page = pdf.add_blank_page(width=300, height=300)
    cmap = DecodedStreamObject()
    cmap.set_data(b"""
        begincmap
        1 begincodespacerange
        <00> <FF>
        endcodespacerange
        4 beginbfchar
        <57> <7B54>
        <58> <6848>
        <59> <89E3>
        <5A> <6790>
        endbfchar
        endcmap
    """)
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
        NameObject("/ToUnicode"): pdf._add_object(cmap),
    })
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): font}),
    })
    text = DecodedStreamObject()
    text.set_data(b"""BT /F1 10 Tf 13 TL 30 250 Td
        (subject_code: math1) Tj T*
        (1. Pick the smaller number.) Tj T*
        (A. 2) Tj T*
        (B. 3) Tj T*
        (WX: A) Tj T*
        (YZ: Two is less than three.) Tj ET""")
    page.replace_contents(text)
    data = BytesIO()
    pdf.write(data)
    preview = result(upload(client, "text.pdf", data.getvalue()))
    assert preview["file_type"] == "pdf_text"
    question = preview["sample_questions"][0]
    assert question["stem_md"] == "Pick the smaller number."
    assert question["options_json"] == {"A": "2", "B": "3"}
    assert question["answer_json"] == {"correct": "A"}
    assert question["analysis_md"] == "Two is less than three."
    assert result(confirm(client, preview))["inserted"]["questions"] == 1
