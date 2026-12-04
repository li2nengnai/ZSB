#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { build } = require("esbuild");
const { outputFiles } = await build({
  absWorkingDir: frontend,
  stdin: {
    contents: 'export * from "./src/lib/aiPool"; export * from "./src/lib/aiPoolTasks";'
      + 'export * from "./src/lib/wechatImport"; export * from "./src/lib/tauriWechatBridge";',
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
  clearAiPoolConfig, executeAiPoolJson, getAiPoolCooldownSnapshot, hasActiveAiPool,
  loadAiPoolConfig, parseApiKeysText, resetAiPoolCooldowns, saveAiPoolConfig, testAiPoolNode,
  enhanceDraftWithAi, parseWechatTextToDraft, openWechatApp, openExternalUrl, desktopAiHttpRequest,
  ocrQuestionViaPool, ocrAnnotationsViaPool, parseDocViaPool, explainWrongViaPool,
  generateVariantsViaPool, gradePoliticsViaPool, gradeEnglishViaPool,
} = bundle.exports;

const store = new Map();
const storage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, value),
  removeItem: (key) => store.delete(key),
};
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
let passed = 0;
async function check(label, run) {
  store.clear();
  resetAiPoolCooldowns();
  try {
    await run();
    console.log("PASS " + label);
    passed++;
  } finally {
    delete globalThis.window;
  }
}

const keys = ["fixture-ai-key-first", "fixture-ai-key-second"];
const node = (id = "primary", extra = {}) => ({
  id, name: id, preset: "custom", protocol: "openai_compat", base_url: `https://${id}.pool-provider.net/v1`,
  api_keys: keys, models: ["test-model"], priority: 1, enabled: true, ...extra,
});
const config = (...nodes) => ({ version: 1, enabled: true, strategy: "priority", cooldown_sec: 5, nodes });
const reply = (data) => Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] });
const dispatch = (fetchImpl, cfg, nowMs) =>
  executeAiPoolJson({ prompt: "JSON please" }, { config: cfg, fetchImpl, nowMs, useDesktopBridge: false });

await check("配置迁移、Key 去重和清空后的兼容状态", () => {
  assert.deepEqual(parseApiKeysText(" first, second\r\nfirst\n third "), ["first", "second", "third"]);
  assert.equal(hasActiveAiPool(), false);
  storage.setItem("zsb_mobile_ai_config_v1", JSON.stringify({
    enabled: true, provider: "openai_compatible", base_url: "https://api.pool-provider.net/v1",
    api_key: keys[0], model: "old-model",
  }));
  const migrated = loadAiPoolConfig();
  assert.equal(hasActiveAiPool(migrated), true);
  assert.equal(migrated.nodes[0].base_url, "https://api.pool-provider.net/v1");
  assert.deepEqual(migrated.nodes[0].models, ["old-model"]);
  assert.deepEqual(migrated.nodes[0].api_keys, [keys[0]]);
  assert.deepEqual(loadAiPoolConfig(), migrated);
  clearAiPoolConfig();
  assert.equal(hasActiveAiPool(), false);
});

await check("429 轮换 Key，冷却期间跳过，时间到恢复首选", async () => {
  let now = 1_000;
  const used = [];
  const cfg = config(node());
  const fetchImpl = async (_, req) => {
    used.push(req.headers.Authorization);
    return used.length === 1 ? Response.json({ error: keys[0] }, { status: 429 }) : reply({ ok: true });
  };
  const first = await dispatch(fetchImpl, cfg, () => now);
  assert.equal(first.meta.pool_key_slot, 2);
  assert.equal(first.meta.failover_count, 1);
  assert.equal(first.meta.used_fallback, true);
  assert.equal(getAiPoolCooldownSnapshot()[0].cooled_until_ms, 6_000);
  assert.equal((await dispatch(fetchImpl, cfg, () => now)).meta.pool_key_slot, 2);
  now = 6_000;
  assert.equal((await dispatch(fetchImpl, cfg, () => now)).meta.pool_key_slot, 1);
  assert.deepEqual(getAiPoolCooldownSnapshot(), []);
  assert.deepEqual(used, [keys[0], keys[1], keys[1], keys[0]].map((key) => "Bearer " + key));
});

await check("408、5xx、网络失败按优先级切换到备用节点", async () => {
  const cfg = config(node("backup", { priority: 20 }), node(), node("proxy", { priority: 10, api_keys: [] }));
  const hosts = [];
  const fetchImpl = async (url) => {
    const host = new URL(url).hostname;
    hosts.push(host);
    if (host.startsWith("primary")) return new Response(null, { status: hosts.length === 1 ? 408 : 503 });
    if (host.startsWith("proxy")) throw new TypeError(keys[0]);
    return reply({ ok: true });
  };
  const { meta } = await dispatch(fetchImpl, cfg, () => 1_000);
  assert.equal(meta.pool_node_id, "backup");
  assert.equal(meta.failover_count, 3);
  assert.deepEqual(hosts, ["primary", "primary", "proxy", "backup"].map((id) => id + ".pool-provider.net"));
  assert.equal(getAiPoolCooldownSnapshot().length, 3);
});

await check("round_robin 分别轮换节点和节点内 Key", async () => {
  const cfg = { ...config(node(), node("second")), strategy: "round_robin" };
  const sequence = [];
  for (let i = 0; i < 4; i++) {
    const { meta } = await dispatch(async () => reply({ ok: true }), cfg);
    sequence.push([meta.pool_node_id, meta.pool_key_slot, meta.used_fallback]);
  }
  assert.deepEqual(sequence, [["primary", 1, false], ["second", 1, false], ["primary", 2, false], ["second", 2, false]]);
});

await check("400 和 422 在同 Key 回退非 JSON 模式，兼容 Gemini 和 Ollama", async () => {
  for (const [protocol, field, base, path, status] of [
    ["openai_compat", "response_format", "https://primary.pool-provider.net/v1", "/v1/chat/completions", 400],
    ["gemini", "generationConfig", "https://generativelanguage.googleapis.com", "/v1beta/models/test-model:generateContent", 422],
    ["ollama", "format", "http://localhost:11434/api", "/api/chat", 422],
  ]) {
    const cfg = config(node(protocol, { protocol, base_url: base }));
    const calls = [];
    const response = await dispatch(async (url, req) => {
      assert.equal(new URL(url).pathname, path);
      assert.equal(req.redirect, "error");
      calls.push({ hasMode: field in JSON.parse(req.body), headers: req.headers });
      if (calls.length === 1) return new Response(null, { status });
      if (protocol === "gemini") return Response.json({ candidates: [{ content: { parts: [
        { thought: true, text: "hidden reasoning" }, { text: '{"ok":true}' },
      ] } }] });
      if (protocol === "ollama") return Response.json({ message: { content: '{"ok":true}' } });
      return reply({ ok: true });
    }, cfg);
    assert.deepEqual(response.data, { ok: true });
    assert.equal(response.meta.pool_key_slot, 1);
    assert.deepEqual(calls.map((call) => call.hasMode), [true, false]);
    assert.deepEqual(calls[0].headers, calls[1].headers);
    assert.equal(calls[0].headers[protocol === "gemini" ? "x-goog-api-key" : "Authorization"],
      protocol === "gemini" ? keys[0] : "Bearer " + keys[0]);
  }
  assert.deepEqual(getAiPoolCooldownSnapshot(), []);
});

await check("模型探测、响应、错误、运行元数据和冷却快照不泄露 Key", async () => {
  const cfg = config(node(keys[0], { name: keys[1] }));
  const status = await testAiPoolNode(node(), {
    useDesktopBridge: false,
    fetchImpl: async (_, req) => req.method === "GET"
      ? Response.json({ data: [{ id: keys[1] }] }) : reply({ ok: true }),
  });
  assert.equal(status.ok, true);
  assert.equal(status.active_key_slot, 1);
  assert.deepEqual(status.available_models, ["[已隐藏]"]);
  const result = await dispatch(async () => reply({ [keys[1]]: { value: keys[0] } }), cfg);
  assert.deepEqual(result.data, { "[已隐藏]": { value: "[已隐藏]" } });
  assert.equal(result.meta.provider_name, "[已隐藏]");
  await assert.rejects(dispatch(async () => { throw new TypeError(keys[0]); }, cfg), (error) => {
    assert.match(error.message, /网络请求失败/);
    assert.ok(!keys.some((key) => error.message.includes(key)));
    return true;
  });
  assert.ok(!keys.some((key) => JSON.stringify({ status, result, health: getAiPoolCooldownSnapshot() }).includes(key)));
});

await check("桌面通过原生 IPC，微信入口及桥接错误安全降级", async () => {
  const commands = [];
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true, value: { userAgent: "Mozilla/5.0 (Windows NT 10.0)", platform: "Win32" },
  });
  globalThis.window = {
    location: new URL("http://tauri.localhost"),
    __TAURI_INTERNALS__: { invoke: async (command, args) => {
      commands.push([command, args]);
      if (command === "open_external_url") return;
      return { status: 200, ok: true, body: await reply({ ok: true }).text(), latency_ms: 1 };
    } },
  };
  try {
    assert.deepEqual((await executeAiPoolJson({ prompt: "test" }, { config: config(node()), fetchImpl: assert.fail })).data, { ok: true });
    assert.equal(commands[0][0], "desktop_ai_http_request");
    assert.equal(commands[0][1].req.url, "https://primary.pool-provider.net/v1/chat/completions");
    assert.equal((await openWechatApp()).ok, true);
    assert.deepEqual(commands.at(-1), ["open_external_url", { url: "weixin://" }]);
    window.__TAURI_INTERNALS__.invoke = async () => { throw new Error(keys[0]); };
    await assert.rejects(desktopAiHttpRequest({ method: "GET", url: "https://primary.pool-provider.net/v1/models" }),
      { message: "原生 AI 请求失败" });
    delete window.__TAURI_INTERNALS__;
    assert.equal((await openExternalUrl("https://github.com/li2nengnai/ZSB-other")).ok, false);
    assert.equal((await openExternalUrl("shareddocuments://")).ok, true);
    assert.equal(window.location.href, "shareddocuments://");
  } finally {
    if (navigatorBefore) Object.defineProperty(globalThis, "navigator", navigatorBefore);
    else delete globalThis.navigator;
  }
});

await check("微信导入优先调用同一号池并增量合并", async () => {
  saveAiPoolConfig(config(node()));
  const draft = parseWechatTextToDraft({ text: "操作系统复习", source_name: "资料.txt", source_kind: "file" });
  const calls = [];
  const enhanced = await enhanceDraftWithAi(draft, null, async (url, req) => {
    calls.push(url);
    assert.match(JSON.parse(req.body).messages[0].content, /操作系统复习/);
    return reply({ notes: [{ title: "号池笔记", raw_text_md: "题目解析" }], flashcards: [], questions: [] });
  });
  assert.deepEqual(calls, ["https://primary.pool-provider.net/v1/chat/completions"]);
  assert.equal(enhanced.used_ai, true);
  assert.equal(enhanced.notes.at(-1).title, "号池笔记");
});

await check("AI 工坊七项执行器返回对应结构", async () => {
  saveAiPoolConfig(config(node()));
  const originalFetch = globalThis.fetch;
  const question = { q_type: "judge", stem_md: "测试题", answer_json: { correct: true } };
  const image = new File([Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jL1sAAAAASUVORK5CYII=", "base64",
  )], "test.png", { type: "image/png" });
  let calls = 0;
  globalThis.fetch = async (_, req) => {
    calls++;
    const content = JSON.parse(req.body).messages[0].content;
    const prompt = Array.isArray(content) ? content[0].text : content;
    if (/识别图片|手绘标记/.test(prompt)) assert.match(content[1].image_url.url, /^data:image\/png;base64,/);
    if (prompt.includes("识别图片")) return reply({ draft: question });
    if (prompt.includes("手绘标记")) return reply({ raw_text_md: "甲😀乙", annotations_json: [
      { kind: "box", start: 5, end: 6, text: "😀" },
    ] });
    if (prompt.includes("按原文顺序")) {
      assert.match(prompt, /原文题干/);
      return reply({ questions_preview: [question] });
    }
    if (prompt.includes("解释错误")) return reply({ explanation_md: "纠错", key_steps: ["检查条件"] });
    if (prompt.includes("生成同类变式")) return reply({ variants: [question] });
    if (prompt.includes("核对作答")) return reply({ total_awarded: 4, max_score: 5, point_hits: [
      { keyword: "正确", awarded_score: 4, max_score: 5, matched: true },
    ] });
    return reply({ estimated_score: 15, feedback_md: "Good" });
  };
  try {
    assert.equal((await ocrQuestionViaPool(image, "english")).draft.subject_code, "english");
    assert.deepEqual((await ocrAnnotationsViaPool(image, "politics")).annotations_json,
      [{ kind: "box", start: 1, end: 2, text: "😀", label: "" }]);
    const doc = await parseDocViaPool(new File(["原文题干"], "test.txt"), "math1");
    assert.equal(doc.import_batch_id, null);
    assert.equal(doc.questions_preview[0].stem_md, "测试题");
    assert.deepEqual((await explainWrongViaPool(question)).key_steps, ["检查条件"]);
    assert.equal((await generateVariantsViaPool(question, 1)).variants.length, 1);
    assert.equal((await gradePoliticsViaPool(question, "试答")).point_hits[0].awarded_score, 4);
    assert.equal((await gradeEnglishViaPool("Topic", "Essay", 20)).max_score, 20);
    assert.equal(calls, 7);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

await check("真题拆题使用科目词典打标，关闭自动匹配时仍附卷名", async () => {
  saveAiPoolConfig(config(node()));
  const originalFetch = globalThis.fetch;
  const file = new File(["数学原卷"], "paper.txt");
  const paperTag = "真题:2025河北高数一";
  const draft = {
    subject_code: "english", q_type: "judge", stem_md: "使用洛必达法则求极限。",
    answer_json: { correct: true }, tags: ["复习", "题型：未收录", "复习"],
  };
  const contexts = [];
  globalThis.fetch = async (_, req) => {
    const prompt = JSON.parse(req.body).messages[0].content;
    contexts.push(JSON.parse(prompt.split("\n").at(-1)));
    assert.match(prompt, /必须包含输入中的 paper_tag/);
    return reply({ questions_preview: [draft] });
  };
  try {
    const paperKey = " 真题： 真题:2025河北高数一 ";
    const enabled = await parseDocViaPool(file, "math1", { paperKey });
    assert.equal(enabled.questions_preview[0].subject_code, "math1");
    assert.deepEqual(enabled.questions_preview[0].tags, ["复习", "题型:洛必达法则求极限", paperTag]);
    assert.ok(contexts[0].allowed_patterns.includes("洛必达法则求极限"));
    const disabled = await parseDocViaPool(file, "math1", { paperKey, autoTagPatterns: false });
    assert.deepEqual(disabled.questions_preview[0].tags, ["复习", "题型：未收录", paperTag]);
    assert.deepEqual(contexts[1], { subject_code: "math1", document_text: "数学原卷", paper_tag: paperTag });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

console.log(`${passed} 项号池检查全部通过`);
