#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { outputFiles } = await require("esbuild").build({
  absWorkingDir: frontend, bundle: true, platform: "node", format: "cjs", write: false,
  stdin: {
    resolveDir: frontend,
    contents: ["aiPool", "aiPoolPresets", "wechatImport"].map((name) => `export * from "./src/lib/${name}";`).join("\n"),
  },
  plugins: [{
    name: "pdfjs-node",
    setup(build) {
      build.onResolve({ filter: /^pdfjs-dist\// }, ({ path }) => ({
        path: pathToFileURL(require.resolve(path)).href, external: true,
      }));
    },
  }],
});
const bundle = { exports: {} };
new Function("require", "module", outputFiles[0].text)(require, bundle);
const {
  AI_POOL_PRESETS, buildLanSharePoolPayload, parseLanSharePoolPayload, executeAiPoolJson,
  saveAiPoolConfig, loadAiPoolConfig, clearAiPoolConfig, testAiPoolNode, expandZipArchive,
  extractFromFile, parseWechatTextToDraft, enhanceDraftWithAi,
} = bundle.exports;

let passed = 0;
async function check(label, verify) {
  await verify();
  console.log(`PASS ${label}`);
  passed++;
}

async function withGlobal(name, value, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  try {
    return await run();
  } finally {
    if (original) Object.defineProperty(globalThis, name, original);
    else delete globalThis[name];
  }
}

const makeNode = (options = {}) => ({
  id: "buddy", name: "BuddyPool", preset: "buddypool", protocol: "openai_compat",
  base_url: "http://127.0.0.1:17863/v1", api_keys: [], models: ["test-model"],
  enabled: true, priority: 1, supports_vision: true, ...options,
});
const makeConfig = (...nodes) => ({ version: 1, enabled: true, strategy: "priority", cooldown_sec: 60, nodes });
const chatReply = (data) => Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] });

await check("BuddyPool 置顶预设与占位符", () => {
  assert.deepEqual(AI_POOL_PRESETS[0], {
    id: "local-buddypool", label: "本机 BuddyPool 号池（workbuddy2api）", preset: "buddypool",
    protocol: "openai_compat", base_url: "http://127.0.0.1:17863/v1",
    default_models: ["cn:deepseek-v4.1-flash", "deepseek-v4.1-flash"],
    requires_key: true, supports_vision: true, disable_thinking: true,
    description: "对接本机 workbuddy2api-panel 号池网关，自动关闭思考模式提速并兼容视觉 OCR。",
    placeholder_key: "sk-***",
  });
});

await check("局域网分享保留端口和路径，往返配置且拒绝无效分享码", () => {
  const config = makeConfig(
    makeNode({ disable_thinking: true }),
    makeNode({ id: "second", base_url: "https://localhost:443/proxy/v1/", disable_thinking: false }),
    makeNode({ id: "third", base_url: "https://example.invalid/localhost/v1" }),
  );
  const original = structuredClone(config);
  for (const host of ["192.168.1.10", "100.88.1.2", "study-box.local"]) {
    const payload = buildLanSharePoolPayload(config, host);
    assert.equal(payload.kind, "zsb_ai_pool_share_v1");
    assert.equal(new Date(payload.created_at).toISOString(), payload.created_at);
    assert.deepEqual(payload.config.nodes.map((node) => node.base_url), [
      `http://${host}:17863/v1`, `https://${host}:443/proxy/v1/`, original.nodes[2].base_url,
    ]);
    assert.deepEqual(parseLanSharePoolPayload(JSON.stringify(payload)), payload.config);
    assert.notEqual(payload.config.nodes[0].models, config.nodes[0].models);
  }
  assert.deepEqual(config, original);
  for (const host of [undefined, "203.0.113.5", "100.128.0.1", "10.0.0.256", "192.168.1.10:8080", "router.local/path"]) {
    assert.deepEqual(buildLanSharePoolPayload(config, host).config, original);
  }
  const payload = buildLanSharePoolPayload(config);
  assert.throws(() => parseLanSharePoolPayload("{"), /JSON/);
  assert.throws(() => parseLanSharePoolPayload(JSON.stringify({ ...payload, kind: "wrong" })), /类型无效/);
  assert.throws(() => parseLanSharePoolPayload(JSON.stringify({ ...payload, config: { ...config, version: 2 } })), /配置无效/);
  for (const node of [null, makeNode({ protocol: "unknown" }), makeNode({ disable_thinking: "false" }),
    makeNode({ api_keys: [1] }), makeNode({ models: "model" }), makeNode({ base_url: "http://public.example/v1" })]) {
    assert.throws(() => parseLanSharePoolPayload(JSON.stringify({ ...payload, config: makeConfig(node) })), /节点/);
  }
  assert.throws(() => parseLanSharePoolPayload(JSON.stringify({ ...payload, config: makeConfig(makeNode(), makeNode()) })), /重复/);
});

await check("号池端点只允许 HTTPS 和白名单内 HTTP", async () => {
  for (const host of ["127.0.0.1", "localhost", "10.0.0.1", "172.16.0.1", "172.31.255.254",
    "192.168.1.1", "100.64.0.1", "100.127.255.254", "gateway.office.local"]) {
    const base = `http://${host}:17863/v1`;
    const fetchImpl = async (url, request) => {
      assert.equal(url, `${base}/${request.method === "GET" ? "models" : "chat/completions"}`);
      return request.method === "GET" ? Response.json({ data: [{ id: "test-model" }] }) : chatReply({ ok: true });
    };
    assert.equal((await testAiPoolNode(makeNode({ base_url: base }), { fetchImpl, useDesktopBridge: false })).ok, true);
  }
  let requests = 0;
  const fetchImpl = async () => { requests++; return chatReply({ ok: true }); };
  for (const base_url of ["https://api.example.invalid/v1", "https://127.0.0.1/v1", "https://[::1]/v1"]) {
    await executeAiPoolJson({ prompt: "JSON" }, { config: makeConfig(makeNode({ base_url })), fetchImpl, useDesktopBridge: false });
  }
  assert.equal(requests, 3);
  for (const base_url of ["http://127.0.0.2", "http://[::1]", "http://example.invalid", "http://10.0.0.1.example.invalid",
    "http://172.15.0.1", "http://172.32.0.1", "http://100.63.0.1", "http://100.128.0.1", "http://192.169.0.1",
    "http://local", "http://gateway.local.example", "ftp://192.168.1.1", "https://user@example.invalid/v1",
    "https://user:placeholder@example.invalid/v1", "https://example.invalid/v1?x=1", "https://example.invalid/v1#"]) {
    await assert.rejects(executeAiPoolJson({ prompt: "JSON" }, {
      config: makeConfig(makeNode({ base_url })), fetchImpl, useDesktopBridge: false,
    }), /号池 API/);
  }
  assert.equal(requests, 3);
});

const storage = new Map();
await withGlobal("localStorage", {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
}, async () => {
  await check("思考开关持久化、DeepSeek 默认关闭、显式 false 优先", async () => {
    for (const [disable_thinking, model, expected] of [
      [true, "test-model", true], [undefined, "cn:DeepSeek-v4.1-flash", true],
      [false, "deepseek-v4.1-flash", false], [undefined, "test-model", false],
    ]) {
      saveAiPoolConfig(makeConfig(makeNode({ disable_thinking, models: [model] })));
      assert.equal(loadAiPoolConfig().nodes[0].disable_thinking, disable_thinking);
      const bodies = [];
      await executeAiPoolJson({ prompt: "JSON" }, {
        useDesktopBridge: false,
        fetchImpl: async (_, { body }) => {
          bodies.push(JSON.parse(body));
          return bodies.length === 1 ? new Response(null, { status: 422 }) : chatReply({ ok: true });
        },
      });
      assert.deepEqual(bodies.map((body) => body.response_format), [{ type: "json_object" }, undefined]);
      for (const body of bodies) {
        assert.equal(body.enable_thinking, expected ? false : undefined);
        assert.deepEqual(body.thinking, expected ? { type: "disabled" } : undefined);
      }
    }
  });

  await check("扫描 PDF 逐页 OCR，失败后合并三类条目并报告进度", async () => {
    const source = await extractScannedPdfWithCanvas();
    const images = source.ocr_page_images.slice(0, 3);
    const draft = parseWechatTextToDraft({
      ...source, source_kind: "file", source_name: source.file_name, ocr_page_images: images,
    });
    assert.equal(draft.needs_ocr, true);
    assert.deepEqual(draft.ocr_page_images, images);
    clearAiPoolConfig();
    assert.equal(await enhanceDraftWithAi(draft, null, assert.fail, assert.fail), draft);
    saveAiPoolConfig(makeConfig(makeNode({ models: ["deepseek-v4.1-flash"] })));
    const progress = [], sent = [];
    const result = await enhanceDraftWithAi(draft, null, async (_, { body }) => {
      const { messages } = JSON.parse(body);
      const [prompt, image] = messages[0].content;
      const page = sent.length + 1;
      assert.equal(progress.length, page - 1);
      assert.match(prompt.text, new RegExp(`第 ${page}/3 张`));
      for (const delimiter of ["$...$", "$$...$$", "\\(...\\)", "\\[...\\]"]) assert.ok(prompt.text.includes(delimiter));
      sent.push(image.image_url.url);
      if (page === 2) return new Response(null, { status: 403 });
      return chatReply({
        notes: [{ title: `第 ${page} 页`, raw_text_md: `第 ${page} 页正文 $x^2$` }],
        flashcards: [{ front_md: "$x$", back_md: "变量" }],
        questions: page === 3 ? [{ q_type: "judge", stem_md: "$$x=x$$", answer_json: { correct: true } }] : [],
      });
    }, (done, total) => progress.push([done, total]));
    assert.deepEqual(sent, images);
    assert.deepEqual(progress, [[1, 3], [2, 3], [3, 3]]);
    assert.deepEqual(result.notes.slice(draft.notes.length).map((row) => row.raw_text_md), ["第 1 页正文 $x^2$", "第 3 页正文 $x^2$"]);
    assert.deepEqual(result.flashcards.map((row) => row.front_md), ["$x$"]);
    assert.deepEqual(result.questions.map((row) => [row.stem_md, row.needs_review]), [["$$x=x$$", true]]);
    assert.equal(new Set([...result.notes, ...result.questions, ...result.flashcards].map((row) => row.temp_id)).size,
      result.notes.length + result.questions.length + result.flashcards.length);
    assert.match(result.warnings.at(-1), /第 2 张图片识别失败.*403/);
    assert.equal(result.used_ai, true);
    assert.equal(draft.questions.length, 0);
  });
});

await check("PPTX 纯前端按页码合并文本和讲者备注，可从 ZIP 导入", async () => {
  const paragraph = (...runs) => `<a:p>${runs.map((run) => `<a:r><a:t>${run}</a:t></a:r>`).join("")}</a:p>`;
  const pptx = zip([
    ["ppt/slides/slide10.xml", paragraph("末页")],
    ["ppt/notesSlides/notesSlide2.xml", paragraph("讲者备注 &#x03C0;")],
    ["ppt/slides/slide2.xml", paragraph("积分 ", "&amp; 极限") + paragraph("下一段")],
    ["ppt/notesSlides/notesSlide10.xml", paragraph("末页备注")],
  ]);
  const output = await extractFromFile({ name: "讲义.PPTX", bytes: pptx });
  assert.equal(output.text, "## 第 2 页\n积分 & 极限\n下一段\n讲者备注 π\n\n## 第 10 页\n末页\n末页备注");
  assert.deepEqual(output.warnings, []);
  const archive = zip([["课件/讲义.pptx", pptx]]);
  const { files } = await expandZipArchive({ name: "资料.zip", bytes: archive });
  assert.equal(files[0].mime, "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  assert.equal((await extractFromFile(files[0])).text, output.text);
  const missing = await extractFromFile({ name: "空.pptx", bytes: zip([["ppt/unrelated.xml", "<xml/>"]]) });
  assert.match(missing.warnings.join(), /PPTX 缺少幻灯片/);
});

await check("PDF OCR 阈值为 40 个非空白字符，无 canvas 也保留页数", async () => {
  const extract = (text) => extractFromFile({ name: "文字.pdf", bytes: pdf(1, text) });
  const short = await extract("AB ".repeat(19) + "A");
  const enough = await extract("AB ".repeat(20));
  assert.equal(short.text.replace(/\s/g, "").length, 39);
  assert.equal(short.needs_ocr, true);
  assert.equal(short.pdf_page_count, 1);
  assert.equal(short.ocr_page_images, undefined);
  assert.equal(enough.text.replace(/\s/g, "").length, 40);
  assert.equal(enough.needs_ocr, undefined);
  const scan = await extractFromFile({ name: "扫描.pdf", bytes: pdf(10) });
  assert.equal(scan.text, "");
  assert.equal(scan.pdf_page_count, 10);
  assert.equal(scan.needs_ocr, true);
  assert.match(scan.warnings.join(), /AI OCR/);
});

async function extractScannedPdfWithCanvas() {
  const { createCanvas, loadImage } = require("@napi-rs/canvas");
  const source = await withGlobal("document", { createElement: (tag) => {
    assert.equal(tag, "canvas");
    return createCanvas(1, 1);
  } }, () => extractFromFile({ name: "扫描.pdf", bytes: pdf(10) }));
  assert.equal(source.pdf_page_count, 10);
  assert.equal(source.needs_ocr, true);
  assert.equal(source.ocr_page_images.length, 8);
  assert.equal(new Set(source.ocr_page_images).size, 8);
  assert.match(source.warnings.join(), /前 8 页/);
  assert.match(source.ocr_page_images[0], /^data:image\/jpeg;base64,/);
  const image = await loadImage(source.ocr_page_images[0]);
  assert.deepEqual([image.width, image.height], [128, 64]);
  const context = createCanvas(128, 64).getContext("2d");
  context.drawImage(image, 0, 0);
  assert.ok(context.getImageData(8, 40, 1, 1).data[0] < 32);
  return source;
}

function zip(entries) {
  const files = [], directory = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const filename = Buffer.from(name), bytes = Buffer.from(content), compressed = deflateRawSync(bytes);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(bytes), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(filename.length, 26);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 28);
    central.writeUInt32LE(offset, 42);
    files.push(local, filename, compressed);
    directory.push(central, filename);
    offset += local.length + filename.length + compressed.length;
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, central, end]);
}

function pdf(pageCount, text) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", ""];
  const ids = [];
  const stream = (dict, data) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;
  const resource = text === undefined
    ? "<< /XObject << /Im0 3 0 R >> >>"
    : "<< /Font << /F1 3 0 R >> >>";
  objects.push(text === undefined
    ? stream("/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8", "\x00")
    : "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const width = text === undefined ? 80 : 800;
  for (let index = 0; index < pageCount; index++) {
    const id = objects.length + 1;
    ids.push(`${id} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} 40] /Contents ${id + 1} 0 R /Resources ${resource} >>`);
    objects.push(stream("", text === undefined
      ? `q 20 0 0 20 ${index + 2} 5 cm /Im0 Do Q`
      : `BT /F1 12 Tf 4 20 Td (${text}) Tj ET`));
  }
  objects[1] = `<< /Type /Pages /Count ${pageCount} /Kids [${ids.join(" ")}] >>`;
  let result = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = result.length;
    result += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const xref = result.length;
  result += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join("")}`;
  result += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(result, "latin1");
}

console.log(`\n${passed} 项 V09 引擎检查全部通过。`);
