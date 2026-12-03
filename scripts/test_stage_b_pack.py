"""Exercise the Stage B CLI with local SQLite and mocked BuddyPool HTTP."""

from contextlib import closing, redirect_stderr, redirect_stdout
from io import BytesIO, StringIO
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from scripts import generate_study_pack_from_notes as generator
from scripts import import_zsb_json_to_sqlite as importer


SCHEMA = """
CREATE TABLE subjects (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE);
CREATE TABLE knowledge_notes (
    id INTEGER PRIMARY KEY, subject_id INTEGER NOT NULL REFERENCES subjects(id),
    title TEXT NOT NULL, raw_text_md TEXT NOT NULL
);
CREATE TABLE questions (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
    subject_id INTEGER NOT NULL REFERENCES subjects(id), node_id INTEGER,
    q_type TEXT NOT NULL, current_version INTEGER NOT NULL, stem_md TEXT NOT NULL,
    options_json TEXT, answer_json TEXT NOT NULL, analysis_md TEXT NOT NULL,
    scoring_points_json TEXT NOT NULL, difficulty INTEGER NOT NULL, source_ref TEXT NOT NULL,
    license TEXT NOT NULL, verification_status TEXT NOT NULL, content_hash TEXT NOT NULL,
    tags_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    source_origin TEXT, needs_review INTEGER
);
CREATE TABLE flashcards (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL,
    subject_id INTEGER NOT NULL REFERENCES subjects(id), node_id INTEGER,
    source_question_id INTEGER, source_note_id INTEGER, card_type TEXT NOT NULL,
    front_md TEXT NOT NULL, back_md TEXT NOT NULL, mnemonic_hint TEXT NOT NULL,
    source_ref TEXT NOT NULL, license TEXT NOT NULL, tags_json TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, source_origin TEXT, needs_review INTEGER
);
"""


def question(stem, **fields):
    return {
        "q_type": "single", "stem_md": stem,
        "options_json": dict(zip("ABCD", ("甲", "乙", "丙", "丁"))),
        "answer_json": {"correct": "A"}, "analysis_md": "依据笔记中的定义，甲成立。",
        "difficulty": 3, **fields,
    }


def card(front, **fields):
    return {"card_type": "qa", "front_md": front, "back_md": "笔记中的定义", "mnemonic_hint": "", **fields}


def http_response(questions, flashcards, *, fenced=False):
    content = json.dumps({"questions": questions, "flashcards": flashcards}, ensure_ascii=False)
    if fenced:
        content = f"```json\n{content}\n```"
    return BytesIO(json.dumps({"choices": [{"message": {"content": content}}]}).encode("utf-8"))


class StageBPackTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.db = root / "zsb.db"
        self.cache = root / "cache"
        self.output = root / "dist" / "study.zsb.json"
        with closing(sqlite3.connect(self.db)) as connection, connection:
            connection.executescript(SCHEMA)
            connection.execute("INSERT INTO subjects VALUES (1, 'politics'), (2, 'math1')")
            connection.execute("INSERT INTO knowledge_notes VALUES (1, 1, '笔记一', '第一个定义')")
        environment = patch.dict("os.environ", BUDDY_POOL_BASE_URL="http://127.0.0.1:12345/v1",
                                 BUDDY_POOL_API_KEY="test-key")
        environment.start()
        self.addCleanup(environment.stop)

    def run_generator(self, *extra, questions=1, cards=1):
        stdout, stderr = StringIO(), StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            status = generator.main([
                "--db", str(self.db), "--subjects", "politics",
                "--per-subject-questions", f"politics:{questions}",
                "--per-subject-cards", json.dumps({"politics": cards}),
                "--cache-dir", str(self.cache), "--output", str(self.output), *extra,
            ])
        self.assertNotIn("test-key", stdout.getvalue() + stderr.getvalue())
        return status, stdout.getvalue(), stderr.getvalue()

    def read_pack(self):
        return json.loads(self.output.read_text(encoding="utf-8"))

    def test_dry_run_only_prints_plan(self):
        with patch.object(generator, "buddy_pool") as settings, patch.object(generator, "urlopen") as send:
            status, stdout, stderr = self.run_generator("--dry-run", questions=7, cards=3)
        self.assertEqual(status, 0, stderr)
        self.assertIn("politics: 可用笔记 1，首轮抽样 1", stdout)
        self.assertIn("题目配额 7，闪卡配额 3", stdout)
        self.assertIn("note_id: 1", stdout)
        settings.assert_not_called()
        send.assert_not_called()
        self.assertFalse(self.cache.exists())
        self.assertFalse(self.output.exists())

    def test_normalizes_latex_and_strips_bad_glyphs(self):
        generated = question("计算 \\(x+1\\)\ue123", options_json=dict(zip("ABCD", (r"\(2\)", "3", "4", "5"))),
                             analysis_md="由公式 \\[\nx+1=2\n\\]\ufffd 得出。")
        flashcard = card("何时使用 \\(x+1\\)\uf8ff？", back_md=r"\[x+1=2\]", mnemonic_hint=r"代入 \(x=1\)")
        with patch.object(generator, "urlopen", return_value=http_response([generated], [flashcard], fenced=True)) as send:
            status, _, stderr = self.run_generator()
        self.assertEqual(status, 0, stderr)
        request = send.call_args.args[0]
        request_data = json.loads(request.data)
        self.assertEqual(request.full_url, "http://127.0.0.1:12345/v1/chat/completions")
        self.assertEqual(request.get_header("Authorization"), "Bearer test-key")
        self.assertEqual(request_data["model"], "cn:deepseek-v4.1-flash")
        self.assertIs(request_data["enable_thinking"], False)
        self.assertEqual(request_data["thinking"], {"type": "disabled"})

        pack = self.read_pack()
        generated, = pack["questions"]
        flashcard, = pack["flashcards"]
        self.assertEqual(generated["stem_md"], "计算 $x+1$")
        self.assertEqual(generated["options_json"]["A"], "$2$")
        self.assertEqual(generated["analysis_md"], "由公式 $$\nx+1=2\n$$ 得出。")
        self.assertEqual(flashcard["front_md"], "何时使用 $x+1$？")
        self.assertEqual(flashcard["back_md"], "$$x+1=2$$")
        self.assertEqual(flashcard["mnemonic_hint"], "代入 $x=1$")

    def test_filters_invalid_choice_answers(self):
        questions = [
            question("单选答案不存在", answer_json={"correct": "E"}),
            question("多选答案不存在", q_type="multiple", answer_json={"correct": ["A", "E"]}),
            question("多选答案重复", q_type="multiple", answer_json={"correct": ["A", "A"]}),
            question("多选只有一个答案", q_type="multiple", answer_json={"correct": ["A"]}),
            question("选项不齐", options_json={"A": "唯一选项"}),
            question("合法多选", q_type="multiple", answer_json={"correct": ["A", "C"]}),
        ]
        with patch.object(generator, "urlopen", return_value=http_response(questions, [])):
            status, stdout, stderr = self.run_generator(cards=0)
        self.assertEqual(status, 0, stderr)
        self.assertIn("剔除无效 5 条", stdout)
        self.assertEqual([row["stem_md"] for row in self.read_pack()["questions"]], ["合法多选"])

    def test_samples_backup_after_rejecting_unclosed_math(self):
        with closing(sqlite3.connect(self.db)) as connection, connection:
            connection.execute("INSERT INTO knowledge_notes VALUES (2, 1, '笔记二', '第二个定义')")
        responses = [http_response([question(r"计算 \(x+1")], [card("有效卡面")]),
                     http_response([question("有效题干")], [])]
        with patch.object(generator, "urlopen", side_effect=responses) as send:
            status, stdout, stderr = self.run_generator()
        self.assertEqual(status, 0, stderr)
        self.assertIn("剔除无效 1 条", stdout)
        self.assertEqual(send.call_count, 2)
        payload = json.loads(send.call_args.args[0].data)
        self.assertEqual(json.loads(payload["messages"][1]["content"])["limits"],
                         {"questions": 1, "flashcards": 0})
        self.assertEqual(self.read_pack()["questions"][0]["stem_md"], "有效题干")

    def test_pool_uses_local_config_for_missing_env_values(self):
        config = self.db.with_name("config.json")
        config.write_text(json.dumps({"listen": ":17863", "api_key": "fixture-key"}), encoding="utf-8")
        with patch.object(generator, "BUDDY_POOL_CONFIG", config):
            with patch.dict("os.environ", BUDDY_POOL_BASE_URL=""):
                self.assertEqual(generator.buddy_pool(), ("http://127.0.0.1:17863/v1/chat/completions", "test-key"))
            with patch.dict("os.environ", BUDDY_POOL_API_KEY=""):
                self.assertEqual(generator.buddy_pool(), ("http://127.0.0.1:12345/v1/chat/completions", "fixture-key"))

    def test_dedupes_against_database_and_within_pack(self):
        with closing(sqlite3.connect(self.db)) as connection, connection:
            seed = importer.Importer(connection, False)
            seed.import_questions([question("ＡＢＣ，概念？", subject_code="math1")])
            seed.import_flashcards([card(r"定义 \(x\) 是什么？", subject_code="politics")])

        questions = [question("abc 概念"), question("新概念？"), question("新 概念！"), question("其他概念？")]
        flashcards = [card("定义 $x$ 是 什么"), card("新卡片？"), card("新 卡片。"), card("其他卡片？")]
        with patch.object(generator, "urlopen", return_value=http_response(questions, flashcards)):
            status, stdout, stderr = self.run_generator(questions=2, cards=2)
        self.assertEqual(status, 0, stderr)
        self.assertIn("重复 4 条", stdout)
        pack = self.read_pack()
        self.assertEqual([row["stem_md"] for row in pack["questions"]], ["新概念？", "其他概念？"])
        self.assertEqual([row["front_md"] for row in pack["flashcards"]], ["新卡片？", "其他卡片？"])

    def test_resumes_after_partial_http_failure(self):
        with closing(sqlite3.connect(self.db)) as connection, connection:
            connection.execute("INSERT INTO knowledge_notes VALUES (2, 1, '笔记二', '第二个定义')")

        def answer_request(request, *, timeout):
            title = json.loads(json.loads(request.data)["messages"][1]["content"])["title"]
            if title == "笔记二" and failing:
                raise HTTPError(request.full_url, 503, "upstream unavailable", {}, None)
            return http_response([question(f"{title}的题{index}") for index in (1, 2)], [])

        failing = True
        with patch.object(generator, "urlopen", side_effect=answer_request) as send:
            status, _, stderr = self.run_generator(questions=4, cards=0)
        self.assertEqual(status, 1)
        self.assertEqual(send.call_count, 2)
        self.assertIn("note_id=2: BuddyPool HTTP 503", stderr)
        cached, = list(self.cache.glob("*.jsonl"))
        lines = cached.read_text(encoding="utf-8").splitlines()
        self.assertEqual(len(lines), 1)
        self.assertEqual(json.loads(lines[0])["note_id"], 1)
        self.assertNotIn("test-key", lines[0])
        self.assertFalse(self.output.exists())

        failing = False
        with patch.object(generator, "urlopen", side_effect=answer_request) as send:
            status, _, stderr = self.run_generator(questions=4, cards=0)
        self.assertEqual(status, 0, stderr)
        send.assert_called_once()
        questions = self.read_pack()["questions"]
        self.assertEqual(len(questions), 4)
        with patch.object(generator, "buddy_pool") as settings, patch.object(generator, "urlopen") as send:
            status, _, stderr = self.run_generator(questions=4, cards=0)
        self.assertEqual(status, 0, stderr)
        settings.assert_not_called()
        send.assert_not_called()
        self.assertEqual(self.read_pack()["questions"], questions)

    def test_pack_schema_and_real_importer_dry_run(self):
        flashcards = [card("缺少挖空标记", card_type="cloze"),
                      card("笔记定义中的条件是 {{c1::甲}}。", card_type="cloze")]
        with patch.object(generator, "urlopen", return_value=http_response([question("一道题？")], flashcards)):
            status, stdout, stderr = self.run_generator()
        self.assertEqual(status, 0, stderr)
        self.assertIn("剔除无效 1 条", stdout)
        pack = self.read_pack()
        self.assertEqual(set(pack), {"schema_version", "package_name", "generated_at", "source_origin", "license",
                                     "notes", "questions", "flashcards"})
        self.assertEqual(pack["schema_version"], "1.0")
        self.assertEqual(pack["source_origin"], "user_import")
        self.assertEqual(pack["license"], "CC-BY-4.0")
        self.assertEqual(pack["notes"], [])
        self.assertRegex(pack["generated_at"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
        generated, = pack["questions"]
        flashcard, = pack["flashcards"]
        self.assertRegex(generated["uid"], r"^stageb_q_politics_[0-9a-f]+$")
        self.assertRegex(flashcard["uid"], r"^stageb_card_politics_[0-9a-f]+$")
        self.assertEqual(flashcard["card_type"], "cloze")
        self.assertIn("{{c1::甲}}", flashcard["front_md"])
        self.assertEqual(set(generated), {"uid", "subject_code", "q_type", "stem_md", "options_json", "answer_json",
                                          "analysis_md", "difficulty", "source_ref"})
        self.assertEqual(set(flashcard), {"uid", "subject_code", "card_type", "front_md", "back_md", "mnemonic_hint"})

        result = subprocess.run([sys.executable, "-X", "utf8", str(Path(importer.__file__)), str(self.output),
                                 "--db", str(self.db), "--dry-run"], capture_output=True, encoding="utf-8")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("合计新增 2 条", result.stdout)
        self.assertNotIn("[WARN]", result.stdout)
        with closing(sqlite3.connect(self.db)) as connection:
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM questions").fetchone()[0], 0)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM flashcards").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
