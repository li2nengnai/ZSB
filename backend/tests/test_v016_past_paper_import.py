import json
import sqlite3

import pytest

from app.services.pattern_tagging import enrich_question_tags, load_subject_patterns, normalize_paper_tag
from conftest import API, result
from test_m2_ai_security_and_routing import LOCAL, completion, provider, routes, set_transport


@pytest.mark.parametrize(("key", "expected"), [
    (None, None),
    ("", None),
    ("  \t", None),
    ("真题： 真题: ", None),
    (" 2025河北高数一 ", "真题:2025河北高数一"),
    ("真题: 真题：2025河北高数一", "真题:2025河北高数一"),
    ("卷" * 63 + "😀附录", "真题:" + "卷" * 63 + "😀"),
])
def test_normalize_paper_tag(key, expected):
    assert normalize_paper_tag(key) == expected


def test_enrich_keeps_legal_tags_and_normalizes_duplicates():
    tags = [" 复习 ", "", "题型： 分部积分法", "题型:分部积分法", " 真题:2025河北高数一 ", "复习"]
    assert enrich_question_tags(
        tags, subject_code="math1", stem_md="利用洛必达法则求极限", paper_key="真题：2025河北高数一",
    ) == ["复习", "题型:分部积分法", "真题:2025河北高数一"]


@pytest.mark.parametrize(("tags", "subject_code", "stem", "analysis", "expected"), [
    ([], "math1", "利用洛必达法则求极限", "", "题型:洛必达法则求极限"),
    (["题型：积分技巧"], "math1", "计算下列积分", "先用分部积分法计算", "题型:分部积分法"),
    (["题型:定语从句"], "english", "Choose a relative pronoun.", "", "题型:定语从句关系词选择"),
    ([], "it_intro", "Compare unicode with UTF-8.", "", "题型:Unicode与UTF-8"),
    ([], "math1", "极限", "", None),
    ([], "unknown", "利用洛必达法则求极限", "", None),
])
def test_enrich_falls_back_to_taxonomy(tags, subject_code, stem, analysis, expected):
    assert enrich_question_tags(
        tags, subject_code=subject_code, stem_md=stem, analysis_md=analysis,
    ) == ([expected] if expected else [])


def test_disable_auto_tagging_still_adds_paper_tag():
    assert enrich_question_tags(
        ["题型：分部积分法", "题型：分部积分法"], subject_code="math1",
        stem_md="利用洛必达法则求极限", paper_key="2025河北高数一", auto_tag_patterns=False,
    ) == ["题型：分部积分法", "真题:2025河北高数一"]


def test_parse_doc_commit_and_find_past_paper(open_app):
    paper_key = "2025河北高数一"
    paper_tag = f"真题:{paper_key}"
    model_questions = [
        {"subject_code": "english", "q_type": "judge", "stem_md": "本题可以用洛必达法则求极限。",
         "answer_json": {"correct": True}, "tags": ["复习", "题型:未收录的题型"]},
        {"q_type": "judge", "stem_md": "此式可用分部积分法。", "answer_json": {"correct": True},
         "tags": ["题型：分部积分法", "题型:分部积分法", paper_tag]},
    ]

    def model_response(request):
        prompt = json.loads(request.content)["messages"][0]["content"]
        instructions, _, context = prompt.partition("\n输入：")
        assert "最贴合的题型" in instructions and "必须包含输入中的 paper_tag" in instructions
        assert json.loads(context) == {
            "subject_code": "math1", "document": "两道数学判断题",
            "allowed_patterns": load_subject_patterns("math1"), "paper_tag": paper_tag,
        }
        return completion(request, {"questions_preview": model_questions})

    with open_app() as (client, path):
        local = provider(client, "v016 本地模型", LOCAL, provider_type="ollama")
        routes(client, ["parse_doc"], local["id"], model="test-model")
        set_transport(client, model_response)
        parsed = result(client.post(f"{API}/ai/parse-doc", files={
            "file": ("past-paper.txt", "两道数学判断题".encode(), "text/plain"),
        }, data={"paper_key": paper_key, "auto_tag_patterns": "true"}))
        batch_id = parsed["import_batch_id"]
        expected_tags = [["复习", "题型:洛必达法则求极限", paper_tag], ["题型:分部积分法", paper_tag]]
        assert [draft["subject_code"] for draft in parsed["questions_preview"]] == ["math1", "math1"]
        assert [draft["tags"] for draft in parsed["questions_preview"]] == expected_tags
        batch = client.app.state.import_batches[batch_id]
        assert [question.tags for question in batch.source.package.questions] == expected_tags

        committed = result(client.post(f"{API}/import/commit", json={
            "import_batch_id": batch_id, "include_inserted_ids": True,
        }))
        assert committed["inserted"]["questions"] == 2
        with sqlite3.connect(path) as db:
            rows = db.execute("SELECT tags_json FROM questions WHERE id IN (?, ?) ORDER BY id",
                              committed["inserted_ids"]["questions"])
            assert [json.loads(tags) for (tags,) in rows] == expected_tags
        papers = result(client.get(f"{API}/exams/past-papers", params={"subject_code": "math1"}))
        paper = next(row for row in papers if row["source_tag"] == paper_tag)
        assert (paper["paper_key"], paper["year"], paper["question_count"], paper["q_type_counts"]) == (
            paper_key, 2025, 2, {"judge": 2},
        )
