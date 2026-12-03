#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { outputFiles } = await require("esbuild").build({
  absWorkingDir: frontend,
  stdin: {
    contents: [
      'export * from "./src/lib/spatialModels";',
      'export * from "./src/lib/aiStudyTutor";',
      'export { saveAiPoolConfig } from "./src/lib/aiPool";',
    ].join("\n"),
    resolveDir: frontend,
  },
  bundle: true,
  format: "cjs",
  platform: "node",
  packages: "external",
  write: false,
});
const bundle = { exports: {} };
new Function("require", "module", outputFiles[0].text)(require, bundle);
const {
  SPATIAL_CONFIG_STORAGE_KEY, loadSpatialUniverseConfig, saveSpatialUniverseConfig,
  toggleBuiltinNodeVisibility, addCustomSpatialNode, removeCustomSpatialNode, resetSpatialUniverseConfig,
  normalizeLatexDelimiters, parseExplainPayload, parseVariantPayload,
  explainWrongQuestion, generateVariantDrill, saveAiPoolConfig,
} = bundle.exports;

const entries = new Map();
const storage = {
  getItem: (key) => entries.get(key) ?? null,
  setItem: (key, value) => entries.set(key, value),
};
const initial = resetSpatialUniverseConfig();
const input = {
  title: "微积分知识点整理与典型错题复习专用",
  subtitle: " 自定义标本 ",
  route: " /practice?subject=math ",
  morphology: "octa",
  paletteKey: "amethyst",
};

assert.deepEqual(loadSpatialUniverseConfig(storage), initial);
const hidden = toggleBuiltinNodeVisibility(initial, "math");
assert.deepEqual(hidden.hiddenNodeIds, ["math"]);
assert.deepEqual(initial.hiddenNodeIds, []);
assert.equal(toggleBuiltinNodeVisibility(hidden, "core"), hidden);
assert.deepEqual(toggleBuiltinNodeVisibility(hidden, "math"), initial);
assert.equal(addCustomSpatialNode(initial, { ...input, title: " " }), initial);
assert.equal(addCustomSpatialNode(initial, { ...input, route: "//example.com" }), initial);

const first = addCustomSpatialNode(hidden, input).customNodes[0];
assert.match(first.id, /^custom_/);
assert.equal(first.title, "微积分知识点整理与典型错题复习专");
assert.equal(first.shortTitle, "微积分知识点");
assert.equal(first.subtitle, "自定义标本");
assert.equal(first.route, "/practice?subject=math");
assert.equal(first.morphology, input.morphology);
assert.equal(first.paletteKey, input.paletteKey);
assert(Number.isFinite(first.createdAt));

const occupied = [first.position, [-4.6, 2.15, 2.65], [4.8, -1.85, 2.55]];
let config = hidden;
for (let index = 0; index < 24; index++) {
  const next = addCustomSpatialNode(config, input, occupied);
  assert.equal(next.customNodes.length, config.customNodes.length + 1);
  const [x, y, z] = next.customNodes.at(-1).position;
  const radius = Math.hypot(x, z);
  assert(radius >= 6.6 && radius <= 7.8);
  assert(y >= -2.2 && y <= 2.4);
  for (const [otherX, otherY, otherZ] of [...occupied, ...config.customNodes.map((node) => node.position)]) {
    assert(Math.hypot(x - otherX, y - otherY, z - otherZ) >= 1.65);
  }
  config = next;
}
assert.equal(new Set(config.customNodes.map((node) => node.id)).size, config.customNodes.length);

const removedId = config.customNodes[0].id;
const removed = removeCustomSpatialNode(config, removedId);
assert.deepEqual(removed.customNodes, config.customNodes.slice(1));
assert.equal(removeCustomSpatialNode(removed, removedId), removed);
saveSpatialUniverseConfig(removed, { setItem: storage.setItem });
assert.deepEqual(loadSpatialUniverseConfig({ getItem: storage.getItem }), removed);
const withCoreHidden = { ...removed, hiddenNodeIds: ["core", "math"] };
saveSpatialUniverseConfig(withCoreHidden, storage);
assert.deepEqual(JSON.parse(storage.getItem(SPATIAL_CONFIG_STORAGE_KEY)).hiddenNodeIds, ["math"]);
storage.setItem(SPATIAL_CONFIG_STORAGE_KEY, JSON.stringify({
  ...withCoreHidden,
  customNodes: [first, { ...first, position: [0, 0] }],
}));
assert.deepEqual(loadSpatialUniverseConfig(storage), { ...hidden, customNodes: [first] });
storage.setItem(SPATIAL_CONFIG_STORAGE_KEY, "{坏 JSON");
assert.deepEqual(loadSpatialUniverseConfig(storage), initial);
assert.deepEqual(resetSpatialUniverseConfig(), initial);
const localStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
try {
  delete globalThis.localStorage;
  assert.deepEqual(loadSpatialUniverseConfig(), initial);
  assert.doesNotThrow(() => saveSpatialUniverseConfig(removed));
} finally {
  if (localStorageDescriptor) Object.defineProperty(globalThis, "localStorage", localStorageDescriptor);
}
console.log("PASS 3D 节点增删、core 保护、坐标避让和持久化");

assert.equal(
  normalizeLatexDelimiters("行内 \\(x+1\\) 与 $y$。\n\\[a+b\n=c\\]\n$$d$$"),
  "行内 $x+1$ 与 $y$。\n$$a+b\n=c$$\n$$d$$",
);
assert.equal(normalizeLatexDelimiters("未闭合 \\(x"), "未闭合 \\(x");

const explain = {
  keyPoint: "代入 \\(x=1\\)",
  mistakeReason: "忽略符号",
  fastTrick: "先化简",
  pitfall: "检查定义域",
  markdown: "## 解析\n\n\\[x+1=2\\]",
};
const parsedExplain = { ...explain, keyPoint: "代入 $x=1$", markdown: "## 解析\n\n$$x+1=2$$" };
assert.deepEqual(parseExplainPayload(JSON.stringify(explain)), parsedExplain);
assert.deepEqual(parseExplainPayload("讲解如下。\n```JSON\n" + JSON.stringify(explain) + "\n```"), parsedExplain);
const codeMarkdown = "```js\nconst x = 1;\n```";
assert.equal(parseExplainPayload("```json\n" + JSON.stringify({ markdown: codeMarkdown }) + "\n```").markdown, codeMarkdown);
assert.deepEqual(parseExplainPayload(JSON.stringify({ keyPoint: "代入 \\(x=1\\)", fastTrick: null })), {
  keyPoint: "代入 $x=1$", mistakeReason: "", fastTrick: "", pitfall: "", markdown: "### 核心考点\n\n代入 $x=1$",
});
const malformed = '  {"markdown": "原式 \\(x\\)"\n';
assert.deepEqual(parseExplainPayload(malformed), {
  keyPoint: "", mistakeReason: "", fastTrick: "", pitfall: "", markdown: '  {"markdown": "原式 $x$"\n',
});

const variant = {
  stem: "求 \\(x\\)",
  options: { A: "\\(1\\)", B: 2 },
  answer: "A",
  analysis: "\\[x=1\\]",
  flashcardFront: "\\(x\\) 的值？",
  flashcardBack: "\\(1\\)",
};
const parsedVariant = {
  stem: "求 $x$", options: { A: "$1$" }, answer: "A", analysis: "$$x=1$$",
  flashcardFront: "$x$ 的值？", flashcardBack: "$1$",
};
assert.deepEqual(parseVariantPayload("~~~json\n" + JSON.stringify(variant) + "\n~~~"), parsedVariant);
assert.deepEqual(parseVariantPayload('{"stem":"填空题"}'), {
  stem: "填空题", options: {}, answer: "", analysis: "", flashcardFront: "", flashcardBack: "",
});
assert.deepEqual(parseVariantPayload("原题 \\(x+1\\)\n坏 JSON"), {
  stem: "原题 $x+1$\n坏 JSON", options: {}, answer: "", analysis: "", flashcardFront: "", flashcardBack: "",
});
console.log("PASS LaTeX 定界符、JSON 围栏、缺字段和原文回退");

const requests = [];
const replies = [null, explain, variant];
const originalFetch = globalThis.fetch;
try {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  saveAiPoolConfig({
    version: 1,
    enabled: true,
    strategy: "priority",
    cooldown_sec: 60,
    nodes: ["primary", "backup"].map((id, index) => ({
      id, name: id, preset: "custom", enabled: true, priority: index + 1,
      protocol: "openai_compat", base_url: "https://" + id + ".example.com/v1",
      models: ["tutor-model"], api_keys: [], disable_thinking: true,
    })),
  });
  globalThis.fetch = async (url, request) => {
    requests.push({ url, body: JSON.parse(request.body) });
    const response = replies.shift();
    return response === null
      ? new Response(null, { status: 503 })
      : Response.json({ choices: [{ message: { content: JSON.stringify(response) } }] });
  };

  const question = { subjectName: "高等数学", stem: "已知 x+1=2，求 x", userAnswer: "2", correctAnswer: "1" };
  assert.deepEqual(await explainWrongQuestion(question), { ...parsedExplain, providerName: "backup" });
  assert.deepEqual(await generateVariantDrill(question), { ...parsedVariant, providerName: "backup" });
  assert.deepEqual(requests.map(({ url }) => new URL(url).hostname), [
    "primary.example.com", "backup.example.com", "backup.example.com",
  ]);
  for (const { body } of requests) {
    assert.equal(body.enable_thinking, false);
    assert.deepEqual(body.thinking, { type: "disabled" });
    assert(body.messages[0].content.includes(JSON.stringify(question)));
  }
} finally {
  globalThis.fetch = originalFetch;
  delete globalThis.localStorage;
  if (localStorageDescriptor) Object.defineProperty(globalThis, "localStorage", localStorageDescriptor);
}
console.log("PASS BuddyPool 精讲、变式、disable_thinking 和故障转移");
