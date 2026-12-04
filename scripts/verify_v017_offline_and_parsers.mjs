#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles: [bundle] } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend),
  stdin: {
    resolveDir: fileURLToPath(frontend),
    contents: [
      'export { createOfflineApi } from "./src/lib/offlineEngine";',
      'export { parseRawPastPaperText } from "./src/lib/pastPaperIndex";',
      'export { parseWechatTextToDraft } from "./src/lib/wechatImport/parser";',
      'export { commitWechatDraft } from "./src/lib/wechatImport/commit";',
    ].join("\n"),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const { createOfflineApi, parseRawPastPaperText, parseWechatTextToDraft, commitWechatDraft } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64"));

const PAPER = "真题:2021高数题型复盘测试";
const LOPITAL = "题型:洛必达法则求极限";
const SUBJECT = { id: 1, code: "math1", name: "高数一" };

function fixture(questions = []) {
  const values = new Map();
  return createOfflineApi({
    seedBundle: {
      subjects: [SUBJECT],
      questions,
      exam_profiles: [{
        id: 1, name: "河北专升本", is_default: true,
        subject_configs_json: [{ subject_code: "math1", full_score: 150, duration_min: 60 }],
      }],
    },
    now: () => new Date("2026-12-04T08:00:00Z"),
    storage: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
  });
}

function question(id, tags, fields = {}) {
  return {
    id, uid: `v017-0${id}`, subject_id: SUBJECT.id, q_type: "single", stem_md: `测试题 ${id}`,
    tags_json: [PAPER, ...tags], options_json: { A: "甲", B: "乙" }, answer_json: { correct: "A" },
    ...fields,
  };
}

function breakdown(pattern, total, wrong, earned, maximum, loss, accuracy) {
  return {
    pattern, subject_code: "math1", total_count: total, wrong_count: wrong, earned_score: earned,
    max_score: maximum, loss_score: loss, accuracy_pct: accuracy,
  };
}

test("离线模考按题型聚合和排序，并读取旧模考题目的当前标签", async () => {
  const multiple = { q_type: "multiple", answer_json: { correct: ["A", "B"] } };
  const old = question(6, ["题型:"]);
  const api = fixture([
    question(1, ["题型:Z", "题型:A", "题型:主项", "题型:主项"]),
    question(2, ["题型:部分正确", "题型:主项"], multiple),
    question(3, ["题型:部分正确"], multiple),
    question(4, ["题型:主项"], {
      q_type: "calc", options_json: null, answer_json: { reference_md: "参考答案" },
    }),
    question(5, ["题型:A"]),
    old,
  ]);
  const paper = await api.generateExamPaper({ source_tag: PAPER });
  const { id } = await api.createExamSession({ paper_id: paper.id });
  await api.startExamSection(id, "math1");
  assert.deepEqual((await api.getExamReport(id)).pattern_breakdown, []);
  await api.submitExamSection(id, "math1", {
    client_submit_id: "v017-pattern-report",
    answers: {
      1: { selected: "B" }, 2: { selected: ["A"] }, 3: { selected: ["A"] },
      4: { text: "待人工复核" }, 5: { selected: "A" }, 6: { selected: "A" },
    },
  });
  const expected = [
    breakdown("主项", 3, 3, 12.5, 75, 62.5, 16.7),
    breakdown("部分正确", 2, 2, 25, 50, 25, 50),
    breakdown("A", 2, 1, 25, 50, 25, 50),
    breakdown("Z", 1, 1, 0, 25, 25, 0),
  ];
  assert.deepEqual((await api.getExamReport(id)).pattern_breakdown, expected);

  await api.updateQuestion(old.id, { stem_md: "新版本题干", tags_json: [PAPER, LOPITAL] });
  const report = await api.getExamReport(id);
  assert.deepEqual(report.pattern_breakdown, [...expected, breakdown("洛必达法则求极限", 1, 0, 25, 25, 0, 100)]);
  assert.equal(report.sections[0].items.at(-1).stem_md, old.stem_md);
});

const raw = "1. 求题中的极限。 A. 1 B. 2\n答案：A\n解析：使用洛必达法则求极限。";

test("纯文本真题补齐标准卷名及题型，保留原年份标签", () => {
  const meta = { year: 2021, origin: "past_exam", subjectCode: "math1" };
  const parsed = parseRawPastPaperText(raw, meta);
  assert.equal(parsed.length, 1);
  assert.deepEqual(new Set(parsed[0].tags_json), new Set(["真题:2021", "真题:2021河北高数一", LOPITAL]));

  for (const [subjectCode, name] of [["english", "英语"], ["politics", "政治"], ["it_intro", "信息"]]) {
    const [row] = parseRawPastPaperText(raw, { ...meta, subjectCode });
    assert.ok(row.tags_json.includes(`真题:2021河北${name}`));
  }
  const [named] = parseRawPastPaperText(raw, { ...meta, sourceNote: " 2020河北高数一回忆版 " });
  assert.deepEqual(new Set(named.tags_json), new Set(["真题:2021", "真题:2020河北高数一回忆版", LOPITAL]));
  const [sample] = parseRawPastPaperText(raw, { ...meta, origin: "official_sample" });
  assert.deepEqual(new Set(sample.tags_json), new Set(["样题:2021", LOPITAL]));
});

test("微信解析题型标签随草稿入库", async () => {
  const draft = parseWechatTextToDraft({
    text: raw, source_kind: "chat_text", source_name: "题型复习群", subject_override: "math1",
  });
  assert.equal(draft.questions.length, 1);
  assert.deepEqual(draft.questions[0].tags, [LOPITAL]);

  const api = fixture();
  const result = await commitWechatDraft({ ...draft, notes: [] }, {
    apiClient: api, isOffline: true, ai: async () => null,
  });
  assert.equal(result.inserted_questions, 1);
  assert.deepEqual((await api.listQuestions()).items[0].tags_json, [LOPITAL]);
});
