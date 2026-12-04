from contextlib import closing
import json
from pathlib import Path
import sqlite3
import subprocess
import sys

from conftest import API, add_node, add_question, result, subject_id


ROOT = Path(__file__).resolve().parents[2]
PAPER = "真题:2021高数题型复盘测试"


def test_exam_report_pattern_breakdown(client):
    sid = subject_id(client)
    wrong = add_question(client, sid, uid="v017-01", tags_json=[
        PAPER, "题型:Z", "题型:A", "题型:主项", "题型:主项",
    ])
    partials = [add_question(
        client, sid, uid=f"v017-0{index}", q_type="multiple", answer_json={"correct": ["A", "B"]},
        tags_json=[PAPER, "题型:部分正确", *(["题型:主项"] if index == 2 else [])],
    ) for index in (2, 3)]
    pending = add_question(client, sid, uid="v017-04", q_type="calc", options_json=None,
                           answer_json={"reference_md": "参考答案"}, tags_json=[PAPER, "题型:主项"])
    right = add_question(client, sid, uid="v017-05", tags_json=[PAPER, "题型:A"])
    old = add_question(client, sid, uid="v017-06", tags_json=[PAPER, "题型:"])
    paper = result(client.post(f"{API}/exams/papers/generate", json={"source_tag": PAPER}), 201)
    session = result(client.post(f"{API}/exams/sessions", json={"paper_id": paper["id"]}), 201)
    url = f"{API}/exams/sessions/{session['id']}"
    section = f"{url}/sections/math1"
    result(client.post(f"{section}/start"))
    assert result(client.get(f"{url}/report"))["pattern_breakdown"] == []
    result(client.post(f"{section}/submit", json={
        "client_submit_id": "v017-pattern-report",
        "answers": {
            str(wrong["id"]): {"selected": "B"},
            **{str(row["id"]): {"selected": ["A"]} for row in partials},
            str(pending["id"]): {"text": "待人工复核"},
            str(right["id"]): {"selected": "A"},
            str(old["id"]): {"selected": "A"},
        },
    }))
    expected = [
        breakdown("主项", 3, 3, 12.5, 75, 62.5, 16.7),
        breakdown("部分正确", 2, 2, 25, 50, 25, 50),
        breakdown("A", 2, 1, 25, 50, 25, 50),
        breakdown("Z", 1, 1, 0, 25, 25, 0),
    ]
    assert result(client.get(f"{url}/report"))["pattern_breakdown"] == expected

    updated = result(client.put(f"{API}/questions/{old['id']}", json={
        "stem_md": "新版本题干", "tags_json": [PAPER, "题型:洛必达法则求极限"],
    }))
    assert updated["current_version"] == old["current_version"] + 1
    report = result(client.get(f"{url}/report"))
    assert report["pattern_breakdown"] == [*expected, breakdown("洛必达法则求极限", 1, 0, 25, 25, 0, 100)]
    assert report["sections"][0]["items"][-1]["stem_md"] == old["stem_md"]


def breakdown(pattern, total, wrong, earned, maximum, loss, accuracy):
    return {
        "pattern": pattern, "subject_code": "math1", "total_count": total, "wrong_count": wrong,
        "earned_score": earned, "max_score": maximum, "loss_score": loss, "accuracy_pct": accuracy,
    }


def test_backfill_preview_write_and_idempotency(open_app):
    with open_app(seeded=False) as (client, path):
        package = {
            "exported_at": "2026-11-30T00:00:00Z", "meta": {"title": "回填测试科目"},
            "subjects": [{"code": code, "name": code} for code in ("math1", "english")],
        }
        batch = result(client.post(f"{API}/packages/preview", files={
            "file": ("subjects.zsb.json", json.dumps(package), "application/json"),
        }))
        result(client.post(f"{API}/import/confirm", json={"import_batch_id": batch["import_batch_id"]}))
        sid = subject_id(client)
        vector = add_node(client, sid, "旧版章节标题", uid="node-math1-ch5-s1")["id"]
        legacy_vector = add_node(client, sid, "考纲：向量代数", uid="legacy-vector")["id"]
        limits = add_node(client, sid, "数列与函数极限", uid="node-math1-ch1-s2")["id"]
        good = "题型:洛必达法则求极限"
        add_question(client, sid, uid="existing", tags_json=[good, "旧标签"])
        add_question(client, sid, uid="keyword", analysis_md="可以用洛必达法则求极限",
                     tags_json=["旧标签", "旧标签", PAPER])
        add_question(client, sid, uid="node-uid", node_id=vector)
        add_question(client, sid, uid="node-title", node_id=legacy_vector)
        add_question(client, sid, uid="ambiguous", node_id=limits, stem_md="求极限")
        english = subject_id(client, "english")
        clauses = add_node(client, english, "从句与非谓语", uid="node-english-ch2-s2")["id"]
        add_question(client, english, uid="other-subject", node_id=clauses, stem_md="下列选项正确的是",
                     tags_json=[good])

    def run(*args):
        return subprocess.run(
            [sys.executable, str(ROOT / "scripts/backfill_pattern_tags.py"), "--db", str(path), *args],
            check=True, capture_output=True, text=True, encoding="utf-8",
        ).stdout

    def read_rows():
        with closing(sqlite3.connect(path)) as db:
            return {
                uid: (json.loads(tags), version) for uid, tags, version in db.execute(
                    "SELECT uid, tags_json, current_version FROM questions"
                )
            }

    before = read_rows()
    preview = run("--dry-run")
    assert "All: total=6 existing=1 added=3 coverage=1/6 (16.7%) -> 4/6 (66.7%)" in preview
    assert "math1: total=5 existing=1 added=3" in preview
    assert "english: total=1 existing=0 added=0" in preview
    assert read_rows() == before
    assert "total=6 existing=1 added=3" in run()
    after = read_rows()
    assert after == before | {
        "keyword": (["旧标签", PAPER, good], 1),
        "node-uid": (["题型:向量点积叉积"], 1),
        "node-title": (["题型:向量点积叉积"], 1),
    }
    assert "total=6 existing=4 added=0" in run()
    assert read_rows() == after
