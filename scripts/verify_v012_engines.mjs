#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend),
  stdin: {
    resolveDir: fileURLToPath(frontend),
    contents: [
      'export * from "./src/lib/aiSubjectiveGrader.ts";',
      'export * from "./src/lib/pastPaperIndex.ts";',
      'export { loadAiPoolConfig, saveAiPoolConfig } from "./src/lib/aiPool.ts";',
    ].join("\n"),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const {
  buildSubjectiveGradePrompt,
  parseSubjectiveGradeResponse,
  gradeSubjectiveAnswer,
  loadAiPoolConfig,
  saveAiPoolConfig,
  extractQuestionYear,
  classifyQuestionOrigin,
  groupQuestionsByYear,
  filterQuestionsByYearAndOrigin,
  parseRawPastPaperText,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);

const essay = {
  subjectCode: "english",
  subjectName: "英语",
  qType: "essay",
  stem: "Write a letter to your classmate about studying together.",
  userAnswer: "Would you like study with me?",
  referenceAnswer: "Would you like to study with me?",
  scoringPoints: [{ point: "邀请同学一起学习", score: 4 }],
  maxScore: 10,
};

test("批改 JSON 从围栏及说明中提取，并保留嵌套采分点", () => {
  const response = {
    scoreObtained: 8.46,
    verdict: "partial",
    pointBreakdown: [{ point: "推导", hit: true, comment: "由 {条件} 可得" }],
    feedbackMd: "有一步需要补充",
    improvedAnswerMd: "补充理由",
  };
  const raw = ["评分（附加说明 {仅供参考}） {\"status\":\"ok\"}", "```json", JSON.stringify(response), "```", "批改结束"].join("\n");
  assert.deepEqual(parseSubjectiveGradeResponse(raw, 10, "model-a"), {
    ...response, scoreObtained: 8.5, maxScore: 10, modelUsed: "model-a",
  });
});

test("修复未转义 LaTeX，并保留 JSON 换行、引号与已转义公式", () => {
  const raw = String.raw`{"scoreObtained":9,"feedbackMd":"第一行\n第二行：$\frac{1}{2} \times \sqrt{x} \neq \beta$，\"引文\"","improvedAnswerMd":"$\\int_0^1 x$ 和 \(\alpha+\theta\)"}`;
  const result = parseSubjectiveGradeResponse(raw, 10, "math-model");
  assert.equal(result.feedbackMd, "第一行\n第二行：" + String.raw`$\frac{1}{2} \times \sqrt{x} \neq \beta$，"引文"`);
  assert.equal(result.improvedAnswerMd, String.raw`$\int_0^1 x$ 和 \(\alpha+\theta\)`);
  assert.equal(result.verdict, "correct");
});

test("无法解析时保留原文，字段异常时保留可用的采分点", () => {
  const raw = "模型未能完成评分。";
  assert.deepEqual(parseSubjectiveGradeResponse(raw, 12, "model-b"), {
    scoreObtained: 0, maxScore: 12, verdict: "wrong", pointBreakdown: [],
    feedbackMd: raw, improvedAnswerMd: "", modelUsed: "model-b",
  });
  const malformed = '{"scoreObtained":3,"pointBreakdown":[';
  assert.equal(parseSubjectiveGradeResponse(malformed, 12, "model-b").feedbackMd, malformed);
  const result = parseSubjectiveGradeResponse(JSON.stringify({
    scoreObtained: {}, verdict: "unknown", feedbackMd: 123, improvedAnswerMd: null,
    pointBreakdown: [null, { point: "概念", hit: "yes" }, { point: "论据", hit: false }],
  }), 12, "model-b");
  assert.equal(result.scoreObtained, 0);
  assert.equal(result.verdict, "wrong");
  assert.equal(result.feedbackMd, "");
  assert.deepEqual(result.pointBreakdown, [{ point: "论据", hit: false, comment: "" }]);
});

test("分数限制在满分内并保留一位小数，缺失判词按 85% 阈值推断", () => {
  const cases = [
    [30, 10, 10, "correct"],
    ["8.49", 10, 8.5, "correct"],
    [8.44, 10, 8.4, "partial"],
    [-3, 10, 0, "wrong"],
    [9, 6.25, 6.2, "correct"],
  ];
  for (const [score, max, expected, verdict] of cases) {
    const result = parseSubjectiveGradeResponse(JSON.stringify({ scoreObtained: score }), max, "model-c");
    assert.equal(result.scoreObtained, expected);
    assert.equal(result.verdict, verdict);
    assert.equal(result.maxScore, max);
  }
});

test("作文 prompt 要求四维点评和高分范文，高数与政治分别按步骤和采分点判分", () => {
  const prompt = buildSubjectiveGradePrompt(essay);
  assert.match(prompt, /feedbackMd.*内容.*语法.*词汇.*结构.*improvedAnswerMd.*范文.*润色/);
  assert.ok(prompt.includes(JSON.stringify(essay)));
  assert.match(buildSubjectiveGradePrompt({ ...essay, subjectCode: "math1", qType: "calc" }), /按步骤给分/);
  assert.match(buildSubjectiveGradePrompt({ ...essay, subjectCode: "politics" }), /论述.*采分点/);
});

test("真实号池故障转移，OpenAI 兼容请求强制关闭思考并返回实际模型名", async () => {
  const localStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const originalFetch = globalThis.fetch;
  const saved = new Map();
  const requests = [];
  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) },
    });
    saveAiPoolConfig({
      version: 1,
      enabled: true,
      strategy: "priority",
      cooldown_sec: 60,
      nodes: ["primary", "backup"].map((id, index) => ({
        id, name: id, preset: "custom", protocol: "openai_compat",
        base_url: `https://${id}.example.com/v1`, api_keys: [],
        models: [`${id}-model`], priority: index + 1, enabled: true, disable_thinking: false,
      })),
    });
    globalThis.fetch = async (url, init) => {
      const hostname = new URL(url).hostname;
      requests.push({ hostname, body: JSON.parse(init.body) });
      if (hostname === "primary.example.com") return new Response(null, { status: 503 });
      assert.equal(hostname, "backup.example.com");
      return Response.json({
        choices: [{ message: { content: '{"scoreObtained":7,"feedbackMd":"建议补充细节"}' } }],
      });
    };
    const result = await gradeSubjectiveAnswer(essay);
    assert.equal(result.scoreObtained, 7);
    assert.equal(result.modelUsed, "backup-model");
    assert.equal(result.feedbackMd, "建议补充细节");
    assert.deepEqual(requests.map(({ hostname }) => hostname), ["primary.example.com", "backup.example.com"]);
    for (const { body } of requests) {
      assert.equal(body.enable_thinking, false);
      assert.deepEqual(body.thinking, { type: "disabled" });
      assert.equal(body.messages[0].content, buildSubjectiveGradePrompt(essay));
    }
    assert.ok(loadAiPoolConfig().nodes.every((node) => node.disable_thinking === false));
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.localStorage;
    if (localStorageDescriptor) Object.defineProperty(globalThis, "localStorage", localStorageDescriptor);
  }
});

test("标准年份标签优先，支持自然年份、上下界和来源标注", () => {
  assert.equal(extractQuestionYear(["河北专升本2023", "真题:2024"], "2022年"), 2024);
  assert.equal(extractQuestionYear(null, "河北专升本2023"), 2023);
  assert.equal(extractQuestionYear(["2015年"]), 2015);
  assert.equal(extractQuestionYear(["样题：2030"]), 2030);
  assert.equal(extractQuestionYear(["样题:2031", "2014年", "编号120241"]), null);
  assert.equal(extractQuestionYear(), null);
  assert.equal(classifyQuestionOrigin(["样题:2025"], "河北专升本2024年真题"), "official_sample");
  assert.equal(classifyQuestionOrigin(null, "2024年公开真题（回忆整理版）"), "past_exam");
  assert.equal(classifyQuestionOrigin(null, "2025年《考试说明》样题"), "official_sample");
  assert.equal(classifyQuestionOrigin(null, "2025年真题模拟练习"), "practice");
  assert.equal(classifyQuestionOrigin(null, "河北专升本2023"), "practice");
});

test("年份桶降序，来源计数独立，过滤保留原题顺序", () => {
  const tagged = [
    { tags_json: ["真题:2024"] },
    { tags_json: ["样题:2025"] },
    { tags_json: ["样题:2024"] },
    { source_label: "2024年模拟题" },
    { tags_json: null, source_label: null },
  ].map((item, index) => ({ id: index + 1, subject_id: 1, q_type: "single", stem_md: "题干", ...item }));
  assert.deepEqual(groupQuestionsByYear(tagged), [
    { year: 2025, pastExamCount: 0, officialSampleCount: 1, totalCount: 1 },
    { year: 2024, pastExamCount: 1, officialSampleCount: 1, totalCount: 3 },
  ]);
  assert.deepEqual(filterQuestionsByYearAndOrigin(tagged, 2024), [tagged[0], tagged[2], tagged[3]]);
  assert.deepEqual(filterQuestionsByYearAndOrigin(tagged, 2024, "past_exam"), [tagged[0]]);
  assert.deepEqual(filterQuestionsByYearAndOrigin(tagged, null, "official_sample"), [tagged[1], tagged[2]]);
  assert.deepEqual(filterQuestionsByYearAndOrigin(tagged, null, "practice"), [tagged[3], tagged[4]]);
  assert.deepEqual(filterQuestionsByYearAndOrigin(tagged, 2022, "all"), []);
});

test("原文拆分混合编号、行内选项、跨行解析和参考答案", () => {
  const raw = [
    "河北专升本高数",
    "1. 下列何者为偶数？",
    "A. 1",
    "B. 2",
    "C. 3",
    "D. 5",
    "答案：B",
    "解析：2 可被 2 整除。",
    "只有 B 符合。",
    "2、选出全部偶数。 A. 2 B. 3 C. 4 D. 5 答案：A、C 解析：检查余数。",
    "(3) 求 $x+1=2$ 的解。",
    "参考答案：$x=1$。",
    "解析：两边减 1。",
  ].join("\r\n");
  const questions = parseRawPastPaperText(raw, {
    year: 2024, origin: "past_exam", subjectCode: "math1", sourceNote: "公开回忆整理版",
  });
  const metadata = { difficulty: 3, tags_json: ["真题:2024", "真题:2024河北高数一"],
    source_label: "2024年河北专升本真题（公开回忆整理版）" };
  assert.deepEqual(questions, [
    {
      ...metadata, q_type: "single", stem_md: "下列何者为偶数？",
      options_json: { A: "1", B: "2", C: "3", D: "5" },
      answer_json: { correct: "B" }, analysis_md: "2 可被 2 整除。\n只有 B 符合。",
    },
    {
      ...metadata, q_type: "multiple", stem_md: "选出全部偶数。",
      options_json: { A: "2", B: "3", C: "4", D: "5" },
      answer_json: { correct: ["A", "C"] }, analysis_md: "检查余数。",
    },
    {
      ...metadata, q_type: "calc", stem_md: "求 $x+1=2$ 的解。",
      options_json: null, answer_json: { reference_md: "$x=1$。" }, analysis_md: "两边减 1。",
    },
  ]);
});

test("样题保留判断、填空、论述答案结构，空输入返回空数组", () => {
  const meta = { year: 2025, origin: "official_sample", subjectCode: "politics" };
  const raw = [
    "一、判断题", "1、项目前提成立。", "答案：错误。",
    "二、填空题", "(1) A 为____，B 为____。", "答案：甲；乙",
    "三、论述题", "1. 说明两个要点。", "答案：观点一。", "观点二。",
  ].join("\n");
  const questions = parseRawPastPaperText(raw, meta);
  assert.deepEqual(questions.map(({ q_type }) => q_type), ["judge", "fill", "essay"]);
  assert.deepEqual(questions.map(({ answer_json }) => answer_json), [
    { correct: false },
    { blanks: [{ acceptable: ["甲"] }, { acceptable: ["乙"] }] },
    { reference_md: "观点一。\n观点二。" },
  ]);
  for (const question of questions) {
    assert.deepEqual(question.tags_json, ["样题:2025"]);
    assert.equal(question.source_label, "2025年河北专升本样题");
    assert.equal(classifyQuestionOrigin(question.tags_json, question.source_label), "official_sample");
  }
  assert.deepEqual(parseRawPastPaperText(" \n河北专升本 2025\n", meta), []);
  const [incomplete] = parseRawPastPaperText("1. 题干\nA. 甲\nB. 乙\n答案：A、D", meta);
  assert.deepEqual(incomplete.answer_json, {});
});
