from collections import Counter
import json
from pathlib import Path
import sqlite3
import subprocess
import sys

import pytest

from app.services.syllabus_classifier import (
    build_subject_note_flashcards, classify_node_uid, get_ordered_sections, get_subject_spine,
    resolve_canonical_node_uid, spine_weight_to_db_weight,
)
from conftest import API, result, subject_id


ROOT = Path(__file__).resolve().parents[2]
SEED_DIR = ROOT / "backend" / "seed_data"
SUBJECT_CODES = ("math1", "it_intro", "politics", "english")


@pytest.fixture(scope="module")
def seed_packages():
    return {
        path.name: json.loads(path.read_text(encoding="utf-8"))
        for path in sorted(SEED_DIR.glob("*.zsb.json"))
    }


def test_seed_notes_and_questions_cover_every_official_section(seed_packages):
    expected = {
        (code, section["uid"])
        for code in SUBJECT_CODES
        for section in get_ordered_sections(code)
    }
    assert len(expected) == 61
    for collection in ("knowledge_notes", "questions"):
        covered = {
            (item["subject_code"], item.get("node_uid"))
            for pack in seed_packages.values()
            for item in pack.get(collection, [])
        }
        assert not (missing := sorted(expected - covered)), (collection, missing)


def test_seed_logic_edges_cover_the_four_official_subjects(seed_packages):
    logic_edges = {code: [] for code in SUBJECT_CODES}
    edge_uids = Counter()
    for name, pack in seed_packages.items():
        nodes = {node["uid"]: node for node in pack.get("knowledge_nodes", [])}
        for edge in pack.get("knowledge_edges", []):
            uid = edge["uid"]
            code = edge["subject_code"]
            source, target = edge["source_node_uid"], edge["target_node_uid"]
            assert source != target, (name, uid)
            assert source in nodes and target in nodes, (name, uid)
            assert nodes[source]["subject_code"] == nodes[target]["subject_code"] == code, (name, uid)
            edge_uids[uid] += 1
            if uid.startswith("edge-v019logic-"):
                assert name.startswith("v019_hebei_highfreq_"), (name, uid)
                logic_edges[code].append(edge)

    for code, edges in logic_edges.items():
        counts = Counter(edge["relation_type"] for edge in edges)
        assert counts.total() >= 14, (code, counts)
        for relation, minimum in (("causes", 1), ("contrasts", 4), ("relates", 1), ("mnemonic_group", 2)):
            assert counts[relation] >= minimum, (code, relation, counts)
        sections = {section["uid"]: section["parent_uid"] for section in get_ordered_sections(code)}
        covered = set()
        for edge in edges:
            uid = edge["uid"]
            source, target = edge["source_node_uid"], edge["target_node_uid"]
            assert edge_uids[uid] == 1, uid
            assert source in sections and target in sections, uid
            covered.update((source, target))
            if edge["relation_type"] == "relates":
                assert sections[source] != sections[target], uid
                assert 8 <= len(edge["label"]) <= 18, uid
        assert covered == sections.keys(), (code, sorted(sections.keys() - covered))


@pytest.mark.parametrize(("code", "keyword", "expected", "first", "count"), [
    ("english", "完形填空", "node-english-ch5-s1", "node-english-ch1-s1", 12),
    ("math1", "格林公式", "node-math1-ch6-s3", "node-math1-ch1-s1", 20),
    ("it_intro", "vlookup", "node-it-ch6-s2", "node-it-ch2-s1", 18),
    ("politics", "新质生产力", "node-politics-ch3-s2", "node-politics-ch1-s1", 11),
])
def test_classification_across_subjects(code, keyword, expected, first, count):
    sections = get_ordered_sections(code)
    assert [section["step_order"] for section in sections] == list(range(1, count + 1))
    assert all(section["chapter_uid"] == section["parent_uid"] and section["stage_label"] for section in sections)
    assert classify_node_uid(code, title=keyword) == expected
    assert classify_node_uid(code, tags=[keyword]) == expected
    assert classify_node_uid(code, body=keyword) == expected
    assert classify_node_uid(code, body="ZZZ") == first
    assert resolve_canonical_node_uid(code, sections[0]["chapter_uid"]) == first
    assert resolve_canonical_node_uid(code, expected) == expected


def test_explicit_alias_and_pattern_precede_keywords():
    assert resolve_canonical_node_uid("math1", "node-m2-math1-ch7") == "node-math1-ch7-s1"
    assert resolve_canonical_node_uid("english", "node-m2-math1-ch7") is None
    assert classify_node_uid("math1", title="格林公式", tags=["题型:正项级数与幂级数收敛域"]) == "node-math1-ch7-s1"
    assert classify_node_uid("math1", title="格林公式", node_uid="node-m2-math1-ch7") == "node-math1-ch7-s1"
    assert classify_node_uid("math1", title="格林公式", node_uid="node-english-ch1-s1") == "node-math1-ch6-s3"
    assert classify_node_uid("other", title="格林公式") is None
    assert [spine_weight_to_db_weight(value) for value in (5.9, 6, 9.9, 10, 14, 20, 100)] == [1, 2, 2, 3, 4, 5, 5]


@pytest.mark.parametrize("browser_offsets", [True, False])
def test_cloze_uses_whole_sentence_and_supports_both_offset_formats(browser_offsets):
    raw = "## 固定搭配\n- 📝 The outcome depends on preparation. Review the result.\n答案：go。下一句。"
    target = "depends on preparation."
    before = raw[:raw.index(target)]
    start = len(before.encode("utf-16-le")) // 2 if browser_offsets else len(before)
    short = raw.index("go") + int(browser_offsets)
    cards = build_subject_note_flashcards("english", "动词搭配", raw, [
        {"kind": "box", "start": start, "end": start + len(target), "text": target},
        {"kind": "box", "start": short, "end": short + 2, "text": "go"},
    ], [])
    assert cards == [
        ("cloze", "📝 The outcome {{c1::depends on preparation.}}",
         "**答案**：depends on preparation.\n\n**完整语境**：📝 The outcome depends on preparation.", ["学科卡型:english_spell"]),
        ("cloze", "【动词搭配】答案：{{c1::go}}。", "**答案**：go\n\n**完整语境**：【动词搭配】答案：go。", ["学科卡型:english_spell"]),
    ]


@pytest.mark.parametrize(("code", "heading", "pair_heading", "mode"), [
    ("english", "笔试句法/语境辨析", "笔试词形/句式对比", "english_spell"),
    ("math1", "公式/定理条件默推", "题眼判型/公式条件", "math_derive"),
    ("it_intro", "笔试要点/排雷", "参数/正误排雷", "it_check"),
    ("politics", "主观采分骨架", "唯一帽词锁分", "politics_rubric"),
])
def test_underlines_pairs_and_legacy_notes_have_subject_prompts(code, heading, pair_heading, mode):
    raw = "## 考查条件\n甲条件：成立。乙条件：失效。"
    annotations = [{"kind": "underline", "start": raw.index(answer),
                    "end": raw.index(answer) + len(answer), "text": answer} for answer in ("成立", "失效")]
    first, second, pair = build_subject_note_flashcards(code, "考点", raw, annotations, [
        {"attr": "基本规律", "concept": "核心结论", "note": "注意前提"},
    ])
    assert first[0] == second[0] == "basic"
    assert first[1].startswith(f"【{heading} · 考点】")
    assert first[1] != second[1] and "考查条件" in first[1] and "考查条件" in second[1]
    assert (first[2], second[2]) == ("成立", "失效")
    assert pair == ("pair", f"【{pair_heading}】基本规律", "核心结论\n\n注意前提", [f"学科卡型:{mode}"])
    legacy = "\n".join(f"## 小节{index}\n- 第{index}条要点" for index in range(1, 5))
    cards = build_subject_note_flashcards(code, "历史笔记", legacy, [], [])
    assert cards == [("basic", f"【{heading} · 历史笔记】小节{index}", f"- 第{index}条要点", [f"学科卡型:{mode}"])
                     for index in range(1, 4)]


def import_package(client, *, before_confirm=None, **contents):
    package = {"exported_at": "2026-12-06T00:00:00Z", "meta": {"title": "v0.19 测试"}, **contents}
    preview = result(client.post(f"{API}/packages/preview", files={"file": ("v019.zsb.json", json.dumps(package))}))
    if before_confirm:
        before_confirm()
    return result(client.post(f"{API}/packages/confirm", json={"import_batch_id": preview["import_batch_id"]}))


def test_package_backfills_duplicates_and_note_conversion_uses_leaf(open_app):
    with open_app(seeded=False) as (client, path):
        question = {"uid": "v019-question", "subject_code": "math1", "q_type": "judge",
                    "stem_md": "平面曲线积分与格林公式", "answer_json": {"correct": True}, "tags": ["先导入", "共用"]}
        note = {"uid": "v019-note", "subject_code": "math1", "title": "格林公式", "raw_text_md": "## 适用条件\n闭域边界方向一致。"}
        card = {"uid": "v019-card", "subject_code": "math1", "front_md": "格林公式", "back_md": "核对适用条件"}
        import_package(client, subjects=[{"code": "math1", "name": "高等数学（一）"}],
                       questions=[question], knowledge_notes=[note], flashcards=[card])
        sid = subject_id(client)
        with sqlite3.connect(path) as db:
            assert all(db.execute(f"SELECT node_id FROM {table}").fetchone() == (None,)
                       for table in ("questions", "knowledge_notes", "flashcards"))

        def check_preview_only():
            with sqlite3.connect(path) as db:
                assert db.execute("SELECT node_id, tags_json FROM questions").fetchone()[0] is None
                assert db.execute("SELECT count(*) FROM knowledge_nodes").fetchone() == (0,)

        chapter, first, leaf = "node-math1-ch6", "node-math1-ch6-s1", "node-math1-ch6-s3"
        nodes = [{"uid": uid, "subject_code": "math1", "title": uid,
                  "parent_uid": parent, "level": 2 if parent else 1}
                 for uid, parent in ((chapter, None), (first, chapter), (leaf, chapter))]
        merged = import_package(client, before_confirm=check_preview_only, knowledge_nodes=nodes,
                                questions=[question | {"tags": ["共用", "后导入", "后导入"]}],
                                knowledge_notes=[note], flashcards=[card | {"node_uid": chapter}])
        assert all(merged["skipped"][table] == 1 for table in ("questions", "knowledge_notes", "flashcards"))
        with sqlite3.connect(path) as db:
            leaf_id, = db.execute("SELECT id FROM knowledge_nodes WHERE uid = ?", (leaf,)).fetchone()
            first_id, = db.execute("SELECT id FROM knowledge_nodes WHERE uid = ?", (first,)).fetchone()
            note_id, note_node = db.execute("SELECT id, node_id FROM knowledge_notes").fetchone()
            question_node, tags = db.execute("SELECT node_id, tags_json FROM questions").fetchone()
            assert note_node == question_node == leaf_id
            assert json.loads(tags) == ["先导入", "共用", "后导入"]
            assert db.execute("SELECT node_id FROM flashcards").fetchone() == (first_id,)
            db.execute("UPDATE knowledge_notes SET node_id = NULL WHERE id = ?", (note_id,))

        created = result(client.post(f"{API}/knowledge/notes", json={
            "subject_id": sid, "title": "格林公式", "raw_text_md": "## 条件\n依次核对方向和区域。",
        }), 201)
        assert created["node_id"] == leaf_id
        url = f"{API}/knowledge/notes/{note_id}/to-flashcards"
        generated, repeated = result(client.post(url)), result(client.post(url))
        assert generated["created_count"] == repeated["skipped_count"] == 1
        assert repeated["created_count"] == 0 and generated["card_ids"] == repeated["card_ids"]
        with sqlite3.connect(path) as db:
            assert db.execute("SELECT node_id FROM knowledge_notes WHERE id = ?", (note_id,)).fetchone() == (leaf_id,)
            link, tags = db.execute("SELECT node_id, tags_json FROM flashcards WHERE source_note_id = ?", (note_id,)).fetchone()
            assert link == leaf_id and json.loads(tags) == ["学科卡型:math_derive"]


def test_reorganization_dry_run_rolls_back_and_commit_is_idempotent(open_app, tmp_path):
    chapter = "node-math1-ch1"
    leaf = "node-math1-ch1-s1"
    old = "node-m2-math1-ch7"
    other = "node-politics-outdated"
    with open_app(seeded=False) as (client, path):
        import_package(client, subjects=[{"code": "math1", "name": "高数一"}, {"code": "politics", "name": "政治"}],
                       knowledge_nodes=[
                           {"uid": chapter, "title": "旧章名", "subject_code": "math1"},
                           {"uid": leaf, "title": "旧节名", "subject_code": "math1", "level": 2, "parent_uid": chapter},
                           {"uid": old, "title": "M2 级数", "subject_code": "math1"},
                           {"uid": other, "title": "思修法治", "subject_code": "politics"},
                       ], questions=[{"uid": "migrate-q", "subject_code": "math1", "node_uid": old,
                                      "stem_md": "审敛", "q_type": "judge", "answer_json": {"correct": True}}],
                       knowledge_notes=[{"uid": "migrate-n", "subject_code": "math1", "node_uid": chapter,
                                         "title": "历史讲义", "raw_text_md": "考点整理"}],
                       flashcards=[
                           {"uid": "migrate-f", "subject_code": "math1", "front_md": "格林公式", "back_md": "写出条件"},
                           {"uid": "migrate-p", "subject_code": "politics", "node_uid": other,
                            "front_md": "新质生产力", "back_md": "写出采分点"},
                       ], knowledge_edges=[{"uid": "migrate-edge", "subject_code": "math1", "source_node_uid": old,
                                             "target_node_uid": leaf}])

    empty = tmp_path / "empty.sqlite"
    empty.touch()
    command = [sys.executable, "-X", "utf8", str(ROOT / "scripts/reorganize_syllabus_and_orphans.py"), "--db", str(path)]
    with sqlite3.connect(path) as db:
        before = list(db.iterdump())
        original_ids = dict(db.execute("SELECT uid, id FROM knowledge_nodes WHERE uid IN (?, ?)", (chapter, leaf)))

        dry = subprocess.run([*command, "--dry-run", "--db", str(empty)], check=True, capture_output=True, encoding="utf-8")
        assert "已回滚" in dry.stdout and "缺少数据表" in dry.stdout
        assert list(db.iterdump()) == before
        subprocess.run(command, check=True, capture_output=True)

        assert db.execute("SELECT count(*) FROM subjects").fetchone() == (4,)
        assert db.execute("SELECT level, count(*) FROM knowledge_nodes GROUP BY level ORDER BY level").fetchall() == [(1, 25), (2, 61)]
        assert dict(db.execute("SELECT uid, id FROM knowledge_nodes WHERE uid IN (?, ?)", (chapter, leaf))) == original_ids
        assert db.execute("SELECT title, weight, summary_md FROM knowledge_nodes WHERE uid = ?", (leaf,)).fetchone() == (
            get_ordered_sections("math1")[0]["title"], spine_weight_to_db_weight(get_ordered_sections("math1")[0]["weight"]),
            f"【{get_ordered_sections('math1')[0]['score_label']}】{get_ordered_sections('math1')[0]['exam_focus']}",
        )
        assert db.execute("SELECT title FROM knowledge_nodes WHERE uid = ?", (chapter,)).fetchone() == (
            get_subject_spine("math1")["chapters"][0]["title"],
        )
        for table, uid, expected in (
            ("questions", "migrate-q", "node-math1-ch7-s1"), ("knowledge_notes", "migrate-n", leaf),
            ("flashcards", "migrate-f", "node-math1-ch6-s3"), ("flashcards", "migrate-p", "node-politics-ch3-s2"),
        ):
            assert db.execute(f"SELECT n.uid FROM {table} AS i JOIN knowledge_nodes AS n ON n.id = i.node_id WHERE i.uid = ?",
                              (uid,)).fetchone() == (expected,)
        assert db.execute("SELECT relation_type, label, count(*) FROM knowledge_edges GROUP BY relation_type ORDER BY relation_type").fetchall() == [
            ("causes", "先修递进", 57), ("contains", "章节包含", 61),
        ]
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        after = list(db.iterdump())
        subprocess.run(command, check=True, capture_output=True)
        assert list(db.iterdump()) == after
