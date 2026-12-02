#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { constants, deflateRawSync, deflateSync } from "node:zlib";

const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const build = mkdtempSync(path.join(tmpdir(), "zsb-wechat-"));
let passed = 0;

async function check(label, verify) {
  await verify();
  console.log("PASS " + label);
  passed++;
}

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}

async function withGlobal(name, value, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  try {
    return await run();
  } finally {
    if (original) Object.defineProperty(globalThis, name, original);
    else delete globalThis[name];
  }
}

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function zip(entries) {
  const files = [], directory = [];
  let offset = 0;
  for (const [filename, text, options = {}] of entries) {
    const name = Buffer.from(filename), data = Buffer.from(text);
    const method = options.store ? 0 : 8;
    const compressed = options.store ? data : deflateRawSync(data, options.deflate);
    const checksum = (data.reduce((crc, byte) => crcTable[(crc ^ byte) & 255] ^ (crc >>> 8), -1) ^ -1) >>> 0;
    const size = options.declaredSize ?? data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(options.flags ?? 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(options.flags ?? 0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    files.push(local, name, compressed);
    directory.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const dir = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, dir, end]);
}

const wordXml = '<?xml version="1.0" encoding="UTF-8"?>'
  + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
  + '<w:p><w:r><w:t>求导 &amp; 积分</w:t><w:br/><w:t>第二行 😀</w:t></w:r></w:p>'
  + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>左栏</w:t></w:r></w:p></w:tc>'
  + '<w:tc><w:p><w:r><w:t>右栏</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
  + '<w:p><w:r><w:t>表后正文</w:t></w:r></w:p></w:body></w:document>';
const wordText = "求导 & 积分\n第二行 😀\n左栏\t右栏\n表后正文";
const docx = (xml = wordXml, options) => zip([
  ["[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>', { store: true }],
  ["_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>', { store: true }],
  ["word/document.xml", xml, options],
]);

function pdf(content, { flate = false, scan = false, toUnicode } = {}) {
  const raw = Buffer.from(content, "latin1");
  const stream = flate ? deflateSync(raw) : raw;
  const dataStream = (dict, bytes) => "<<" + dict + " /Length " + bytes.length + ">>\nstream\n" + bytes.toString("latin1") + "\nendstream";
  const objects = [
    "<</Type /Catalog /Pages 2 0 R>>",
    "<</Type /Pages /Count 1 /Kids [3 0 R]>>",
    "<</Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources "
      + (scan ? "<</XObject <</Im0 5 0 R>>>>" : "<</Font <</F1 5 0 R>>>>") + ">>",
    dataStream(flate ? "/Filter /FlateDecode" : "", stream),
    scan ? dataStream("/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8", Buffer.from([0]))
      : toUnicode ? "<</Type /Font /Subtype /Type0 /BaseFont /ZsbChinese /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R>>"
      : "<</Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding>>",
  ];
  if (toUnicode) {
    objects.push(
      "<</Type /Font /Subtype /CIDFontType2 /BaseFont /ZsbChinese /CIDSystemInfo <</Registry (Adobe) /Ordering (Identity) /Supplement 0>> /DW 1000>>",
      dataStream("/Filter /FlateDecode", deflateSync(toUnicode)),
    );
  }
  let result = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets = objects.map((object, index) => {
    const start = result.length;
    result += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
    return start;
  });
  const xref = result.length;
  result += "xref\n0 " + (offsets.length + 1) + "\n0000000000 65535 f \n"
    + offsets.map((offset) => String(offset).padStart(10, "0") + " 00000 n \n").join("")
    + "trailer\n<</Size " + (offsets.length + 1) + " /Root 1 0 R>>\nstartxref\n" + xref + "\n%%EOF\n";
  return Buffer.from(result, "latin1");
}

try {
  const entry = path.join(build, "wechat.cjs");
  await require("esbuild").build({
    absWorkingDir: frontend, bundle: true, platform: "node", target: "node22", format: "cjs", outfile: entry,
    plugins: [{
      name: "pdfjs-node",
      setup(build) {
        build.onResolve({ filter: /^pdfjs-dist\// }, ({ path }) => ({
          path: pathToFileURL(require.resolve(path)).href,
          external: true,
        }));
      },
    }],
    stdin: {
      resolveDir: frontend, loader: "ts",
      contents: [
        'export * from "./src/lib/wechatImport";',
        'export { expandZipArchive } from "./src/lib/wechatImport/binaryExtract";',
        'export { useWechatInboxStore } from "./src/stores/wechatInbox";',
        'export { payloadToFile, readLocalImportFile, readLocalImportFilesBatch, takePendingOpenFiles } from "./src/lib/tauriWechatBridge";',
        'export { createOfflineApi } from "./src/lib/offlineEngine";',
        'export { loadOfflineDb, OFFLINE_DB_KEY } from "./src/lib/offlineEngine/storage";',
      ].join("\n"),
    },
  });
  const {
    parseWechatTextToDraft, detectSubjectCode, extractFromFile, expandZipArchive, useWechatInboxStore, enhanceDraftWithAi,
    loadMobileAiConfig, saveMobileAiConfig, clearMobileAiConfig, commitWechatDraft, createOfflineApi, loadOfflineDb,
    repairMojibakeFilename, payloadToFile, readLocalImportFile, readLocalImportFilesBatch, takePendingOpenFiles, OFFLINE_DB_KEY,
  } = require(entry);
  const fromBytes = (name, bytes) => extractFromFile({ name, bytes: Buffer.from(bytes) });
  const filenames = [
    ["σ░ÅΦ»¡μ│ò(1).pdf", "小语法(1).pdf"],
    ["σ░ÅΦ»¡μ│ò.pdf", "小语法.pdf"],
    ["4τÅ¡σ¢║σ«ÜμÉ¡Θàì.pdf", "4班固定搭配.pdf"],
    ["Φüèσñ⌐-Φ«░σ╜ò.txt", "聊天-记录.txt"],
  ];
  const chat = [
    "张三 2026-04-01 10:22:15", "[图片]", "———— 微信收藏 ————", "操作系统复习",
    "1. 哪种数据结构先进先出？ A. 栈 B. 队列 C. 树 D. 图", "答案：B", "解析：队列保持到达顺序。",
    "李四 2026-04-01 10:24:15", "[语音]", "Q: CPU 是什么？", "A: 中央处理器。",
    "问：CPU 是什么？", "答：中央处理器。", "数据库 :: 结构化数据的集合",
  ].join("\r\n");
  const parse = (text, extra) => parseWechatTextToDraft({ text, source_kind: "chat_text", source_name: "备考群", ...extra });
  const draft = parse(chat);

  await check("聊天清洗时间、媒体占位符、收藏分隔线", () => {
    assert.doesNotMatch(draft.raw_preview_text, /张三|李四|2026|图片|语音|微信收藏/);
    assert.equal(draft.extracted_char_count, draft.raw_preview_text.length);
  });
  await check("聊天行内选项与分行答案解析", () => {
    assert.equal(draft.questions.length, 1);
    const question = draft.questions[0];
    assert.equal(question.q_type, "single");
    assert.equal(question.stem_md, "哪种数据结构先进先出？");
    assert.deepEqual(question.options_json, { A: "栈", B: "队列", C: "树", D: "图" });
    assert.deepEqual(question.answer_json, { correct: "B" });
    assert.equal(question.analysis_md, "队列保持到达顺序。");
  });
  await check("中英问答、术语及去重", () => {
    assert.deepEqual(draft.flashcards.map((row) => [row.front_md, row.back_md]), [
      ["CPU 是什么？", "中央处理器。"], ["数据库", "结构化数据的集合"],
    ]);
    assert.equal(draft.notes[0].raw_text_md, draft.raw_preview_text);
  });
  await check("合并聊天记录中保留四科笔记、题目和背卡，提取附件并统计闲聊", () => {
    const text = [
      "复制时间：2026-12-02 11:00", "群聊的聊天记录", "———— 12月2日 ————",
      "张三 10:20", "收到",
      "李四 昨天 10:20", "政治复习唯物辩证法", "Q: 实践和认识是什么关系？", "A: 实践是认识的基础。",
      "王五 12月2日 10:20", "[文件] 政治大纲.docx",
      "张三 2026/12/2 10:20", "[文件] 高数冲刺.pdf",
      "王五:", "[文件] 高数冲刺.pdf", "线代补充.doc",
      "[聊天记录]", "英语老师：", "英语语法复习虚拟语气", "单词：abandon - 放弃",
      "小禾 10:30", "「英语老师：重复转述」", "- - - - -", "固定搭配需要单独记忆。",
      "小禾 10:31", "收到，谢谢老师！",
      "[合并转发]", "高数老师 10:32", "高数复习积分与导数", "判断题 1. 函数可导必连续。", "答案：正确",
      "小禾 10:33", "1",
      "小禾 10:34", "[动画表情]",
      "信息老师 10:35", "[引用 高数老师：积分与导数]", "信息导论复习二进制与 CPU", "术语：CPU：中央处理器",
      "小禾 10:36", "ok",
    ].join("\n");
    const source = parse(text);
    assert.equal(source.source_kind, "merged_chat");
    assert.equal(source.chat_message_count, 13);
    assert.equal(source.filtered_noise_count, 5);
    assert.deepEqual(source.mentioned_files, ["政治大纲.docx", "高数冲刺.pdf", "线代补充.doc"]);
    assert.doesNotMatch(source.raw_preview_text, /复制时间|12月2日|重复转述|张三|10:20|谢谢老师|动画表情|\[引用|\.pdf|\.doc/i);
    assert.match(source.notes.find((note) => note.subject_code === "english").raw_text_md, /固定搭配需要单独记忆/);
    assert.deepEqual(source.notes.map((note) => note.subject_code), ["politics", "english", "math1", "it_intro"]);
    assert.deepEqual(source.flashcards.map((card) => card.subject_code), ["politics", "english", "it_intro"]);
    assert.deepEqual(source.questions.map((question) => [question.subject_code, question.answer_json.correct]), [["math1", true]]);
    assert.equal(new Set(source.notes.map((note) => note.temp_id)).size, source.notes.length);
    const overridden = parse(text, { subject_override: "math1" });
    assert.ok([...overridden.notes, ...overridden.flashcards, ...overridden.questions].every((item) => item.subject_code === "math1"));
  });
  await check("同份资料识别多选、判断、填空与简答", () => {
    const typed = parse([
      "一、多选题", "1、选择偶数。", "A. 2", "B. 3", "C. 4", "D. 5", "【参考答案】Ａ、Ｃ",
      "## 判断题", "2．所有偶数都是质数。 答案：错误",
      "填空题", "3. 水的化学式是 __。", "答案：H2O/水",
      "简答题", "4. 解释极限定义。", "答案：描述函数值在给定点附近的趋近行为。", "解析：注意量词顺序。",
    ].join("\n")).questions;
    assert.deepEqual(typed.map((q) => q.q_type), ["multiple", "judge", "fill", "essay"]);
    assert.deepEqual(typed.map((q) => q.answer_json), [
      { correct: ["A", "C"] }, { correct: false }, { blanks: [{ acceptable: ["H2O", "水"] }] },
      { reference_md: "描述函数值在给定点附近的趋近行为。" },
    ]);
  });
  await check("识别方括号时间、带题型编号和编号术语", () => {
    const source = parse([
      "[2026-11-18 20:12] 小禾", "【1】TCP：可靠的传输协议",
      "【单选】1. 哪项是传输协议？", "A. TCP", "B. 文本", "答案：A",
      "【判断题 2】TCP 提供可靠传输。 答案：正确",
    ].join("\n"));
    assert.doesNotMatch(source.raw_preview_text, /小禾/);
    assert.deepEqual(source.questions.map(({ q_type, answer_json }) => [q_type, answer_json.correct]), [["single", "A"], ["judge", true]]);
    assert.deepEqual(source.flashcards.map((card) => card.front_md), ["TCP"]);
  });
  await check("微信收藏 Markdown 分节，保留勾画偏移和易混点", () => {
    const source = parse("—— 微信收藏 ——\n# 基础\n😀 **唯物辩证法**\n易混点：物质：客观实在\n\n## 回顾\n概念：实践：认识的基础", { source_kind: "favorites" });
    assert.equal(source.notes.length, 2);
    assert.equal(source.notes[0].title, "基础");
    for (const item of source.notes[0].annotations_json) {
      assert.equal(source.notes[0].raw_text_md.slice(item.start, item.end), item.text);
    }
    assert.deepEqual(source.notes[0].confusable_pairs_json, [{ attr: "易混点", concept: "物质", note: "客观实在" }]);
    assert.equal(source.flashcards[0].front_md, "实践");
  });
  await check("收藏长行切分保留全部字符，词汇背卡可入库", () => {
    const content = "甲".repeat(4000);
    const source = parse("# 语法\nabandon - 放弃\n\n" + content, { source_kind: "favorites" });
    assert.equal(source.flashcards[0].card_type, "vocab");
    assert.equal(source.notes.slice(1).map((note) => note.raw_text_md).join(""), content);
    assert.ok(source.notes.length > 3);
  });
  await check("收藏 Markdown 概念表与公式列表", () => {
    const source = parse("# 高数\n| 概念 | 定义 |\n| :--- | --- |\n| 极限 | 趋近的值 |\n\n- cos x = 1 - x²/2", { source_kind: "favorites" });
    assert.deepEqual(source.flashcards.map((card) => [card.front_md, card.back_md]), [["极限", "趋近的值"]]);
    assert.match(source.notes[0].raw_text_md, /cos x/);
  });
  for (const [subject, words] of Object.entries({
    math1: "高数极限、导数、泰勒级数与积分", it_intro: "二进制、数据库 SQL、子网 IP、CPU",
    politics: "马克思主义、唯物辩证法和中国特色社会主义", english: "英语 grammar、虚拟语气、vocabulary、介词",
  })) {
    await check("科目识别 " + subject, () => assert.equal(detectSubjectCode(words), subject));
  }
  await check("科目默认、用户覆盖、无正文笔记兜底", () => {
    assert.equal(detectSubjectCode("杂乱短文本"), "politics");
    assert.equal(parse("随手记录").notes[0].raw_text_md, "随手记录");
    const empty = parse("[图片]", { subject_override: "math1", image_data_url: "data:image/png;base64,AQID" });
    assert.equal(empty.notes.length, 1);
    assert.equal(empty.notes[0].subject_code, "math1");
    assert.match(empty.warnings[0], /OCR/);
  });
  await check("File 文本 UTF-8 与 CSV GB18030 回退", async () => {
    const plain = await extractFromFile(new File(["高等数学\r\n积分"], "text.txt"));
    assert.equal(plain.text, "高等数学\n积分");
    assert.equal((await fromBytes("表格.csv", [0xd6, 0xd0, 0xce, 0xc4, 0x2c, 0x31])).text, "中文,1");
  });
  await check("HTML 剥标签、脚本、实体并保留换行", async () => {
    const html = "<h2>重点</h2><p>A &amp; B<br>第二行</p><script>ignore()</script>";
    assert.equal((await fromBytes("收藏.htm", html)).text, "重点\n\nA & B\n第二行");
  });
  await check("仅识别合规题库包 JSON，普通 JSON 保留文本", async () => {
    const data = JSON.stringify({ schema_version: "1.0", exported_at: "2026-04-01T00:00:00Z", meta: { title: "种子" }, questions: [] });
    assert.equal((await fromBytes("练习.zsb.json", data)).kind, "zsb_json");
    assert.equal((await fromBytes("练习.json", data)).kind, "zsb_json");
    assert.equal((await fromBytes("其他.json", '{"note":"原文"}')).text, '{"note":"原文"}');
    assert.equal((await fromBytes("损坏.zsb.json", '{"note":')).kind, "text");
  });
  await check("微信 JSON 消息数组和 messages 对象提取文本并保留消息边界", async () => {
    const messages = [
      { sender: "小禾", content: "高数：极限与导数" },
      { nickname: "小王", text: "收到" },
      { senderName: "小李", message: "政治复习：马克思主义" },
    ];
    for (const value of [messages, { messages }, messages.map((message) => message.content ?? message.text ?? message.message)]) {
      const result = await fromBytes("聊天导出.json", JSON.stringify(value));
      const source = parse(result.text, { source_kind: "file" });
      assert.equal(result.kind, "text");
      assert.equal(source.source_kind, "merged_chat");
      assert.equal(source.chat_message_count, 3);
      assert.equal(source.filtered_noise_count, 1);
      assert.deepEqual(source.notes.map((note) => note.subject_code), ["math1", "politics"]);
    }
  });
  await check("旧 Word DOC 提取 UTF-16LE、UTF-8、GBK 并提示另存", async () => {
    const header = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const gbkText = Buffer.from("d5fbc0edd7cac1cf", "hex");
    for (const [bytes, expected] of [
      [Buffer.from("\uFEFF高数资料：\r\n积分和导数。", "utf16le"), "高数资料：\n积分和导数。"],
      [Buffer.concat([header, Buffer.from([0, 0, 0]), Buffer.from("函数极限与积分。", "utf16le")]), "函数极限与积分。"],
      [Buffer.concat([header, Buffer.from([0, 0]), Buffer.from("政治复习：唯物辩证法。")]), "政治复习：唯物辩证法。"],
      [Buffer.concat([header, Buffer.from([0, 0]), gbkText]), "整理资料"],
    ]) {
      const result = await fromBytes("资料.doc", bytes);
      assert.equal(result.text, expected);
      assert.match(result.warnings.join(), /另存为 \.docx 或 PDF/);
    }
    const empty = await fromBytes("不可读.doc", Buffer.concat([header, Buffer.alloc(32)]));
    assert.equal(empty.text, "");
    assert.match(empty.warnings.join(), /另存为/);
  });
  await check("图片扩展名识别和 Base64 原样往返", async () => {
    for (const [ext, mime] of [["PNG", "png"], ["jpg", "jpeg"], ["jpeg", "jpeg"], ["webp", "webp"], ["heic", "heic"]]) {
      const image = await fromBytes("图片." + ext, [0, 255, 128, 1]);
      assert.equal(image.kind, "image");
      assert.equal(image.image_data_url, "data:image/" + mime + ";base64,AP+AAQ==");
    }
  });
  await check("合法 DOCX 保留段落、换行、表格及 Unicode", async () => {
    assert.equal((await fromBytes("资料.docx", docx())).text, wordText);
    assert.equal((await fromBytes("未压缩.docx", docx(wordXml, { store: true }))).text, wordText);
  });
  for (const [name, deflate, type] of [
    ["stored", { level: 0 }, 0], ["fixed", { strategy: constants.Z_FIXED }, 1], ["dynamic", {}, 2],
  ]) {
    await check("DOCX 无 DecompressionStream 时解码 " + name + " DEFLATE", async () => {
      const xml = type === 2 ? wordXml.replace("<w:body>", "<w:body><!--" + "dynamic deflate block ".repeat(200) + "-->") : wordXml;
      assert.equal((deflateRawSync(Buffer.from(xml), deflate)[0] >> 1) & 3, type);
      await withGlobal("DecompressionStream", undefined, async () => {
        const extracted = await fromBytes("资料.docx", docx(xml, { deflate }));
        assert.equal(extracted.text, wordText, extracted.warnings.join());
      });
    });
  }
  await check("截断 ZIP、损坏 CRC、缺失文档与未知文件降级", async () => {
    const broken = docx();
    const central = broken.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    const name = broken.indexOf("word/document.xml", central);
    broken[name - 46 + 16] ^= 1;
    assert.match((await fromBytes("CRC.docx", broken)).warnings.join(), /CRC/);
    assert.match((await fromBytes("截断.docx", docx().subarray(0, -8))).warnings.join(), /ZIP/);
    assert.match((await fromBytes("无正文.docx", zip([["readme.txt", "其他文件"]]))).warnings.join(), /word\/document.xml/);
    assert.match((await fromBytes("未知.zip", zip([["record.amr", "audio"]]))).warnings.join(), /没有可导入文件.*amr/);
  });
  await check("ZIP 炸弹拒绝过大声明与低报实际解压大小", async () => {
    const huge = 10 * 1024 * 1024 + 1;
    assert.match((await fromBytes("过大.docx", docx(wordXml, { declaredSize: huge }))).warnings.join(), /10 MB/);
    const bomb = docx("a".repeat(huge), { declaredSize: 100 });
    assert.match((await fromBytes("低报.docx", bomb)).warnings.join(), /解压超过/);
    await withGlobal("DecompressionStream", undefined, async () => {
      assert.match((await fromBytes("低报.docx", bomb)).warnings.join(), /解压超过/);
    });
  });
  const recordXml = '<recordinfo><title>备考群的聊天记录</title><datalist count="2">'
    + '<dataitem datatype="1"><sourcename><![CDATA[张三]]></sourcename><sourcetime>2026-04-01 10:22</sourcetime>'
    + '<datadesc><![CDATA[求导 x < 2\n积分]]></datadesc></dataitem>'
    + '<dataitem datatype="8"><sourcename>李四</sourcename><datatitle>复习 &amp; 总结.docx</datatitle></dataitem>'
    + '</datalist></recordinfo>';
  const wechatXml = '<msg><appmsg><recorditem><![CDATA['
    + recordXml.replaceAll("]]>", "]]]]><![CDATA[>") + ']]></recorditem></appmsg></msg>';
  const mergedChat = "备考群的聊天记录\n\n[聊天记录] 张三 2026-04-01 10:22\n求导 x < 2\n积分"
    + "\n\n[聊天记录] 李四\n复习 & 总结.docx";
  await check("微信合并转发 XML 和通用 XML 文本提取", async () => {
    assert.equal((await fromBytes("合并.xml", wechatXml)).text, mergedChat);
    assert.equal((await fromBytes("原始.xml", recordXml)).text, mergedChat);
    const xml = '<?xml version="1.0" encoding="UTF-16"?><chat><p>数学 &amp; 英语</p><p>复习</p></chat>';
    assert.equal((await fromBytes("普通.xml", Buffer.from("\ufeff" + xml, "utf16le"))).text, "数学 & 英语\n复习");
  });
  const workbook = zip([
    ["xl/sharedStrings.xml", "<sst><si><t>数学</t></si></sst>"],
    ["xl/worksheets/sheet1.xml", '<worksheet><sheetData><row><c t="s"><v>0</v></c><c/>'
      + '<c t="inlineStr"><is><t>积分 &amp; 求导</t></is></c><c><f>2+3</f><v>5</v></c></row></sheetData></worksheet>'],
  ]);
  const chatZip = zip([
    ["images/photo.png", Buffer.from([1, 2, 3])], ["附件.docx", docx(), { flags: 0x800 }],
    ["资料.xlsx", workbook], ["群聊/合并.xml", wechatXml, { flags: 0x800 }],
    [Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0x2e, 0x68, 0x74, 0x6d, 0x6c]), "<p>高等数学</p>"],
    ["视频.mp4", "video"], ["另一段.mp4", "video"], ["voice.silk", "audio"], ["nested.zip", "ignored"],
    ["__MACOSX/cache.txt", "ignored"], [".DS_Store", "ignored"], ["._hidden.html", "ignored"],
    ["../outside.txt", "ignored"], ["..\\outside.txt", "ignored"], ["C:\\outside.txt", "ignored"],
    ["/absolute.txt", "ignored"], ["folder/../outside.txt", "ignored"],
  ]);
  await check("微信 ZIP 跳过无效路径和音视频，按文本、文档、图片拆包", async () => {
    const { files, warnings } = await expandZipArchive(new File([chatZip], "聊天记录_备考群.zip"));
    assert.deepEqual(files.map(({ name, mime }) => [name, mime]), [
      ["合并.xml", "application/xml"], ["中文.html", "text/html"],
      ["附件.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
      ["资料.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], ["photo.png", "image/png"],
    ]);
    assert.deepEqual(warnings, ["ZIP 已跳过不支持的文件类型：mp4、silk、zip"]);
    assert.equal((await extractFromFile(files[0])).text, mergedChat);
    assert.equal((await extractFromFile(files[1])).text, "高等数学");
    assert.equal((await extractFromFile(files[2])).text, wordText);
    assert.equal((await extractFromFile(files[3])).text, "数学\t\t积分 & 求导\t5");
  });
  await check("微信 ZIP 还原未标记 UTF-8 的中文文件名", async () => {
    const archive = zip([
      ["聊天记录.txt", "聊天正文", { flags: 0 }],
      ["真题.pdf", "PDF", { flags: 0 }],
      [Buffer.from([0xd6, 0xd0, 0x2e, 0x74, 0x78, 0x74]), "GB18030", { flags: 0x800 }],
      [Buffer.from("Café.txt", "latin1"), "Latin-1", { flags: 0x800 }],
    ]);
    const { files, warnings } = await expandZipArchive({ name: "微信.zip", bytes: archive });
    assert.deepEqual(files.map(({ name }) => name), ["聊天记录.txt", "中.txt", "Café.txt", "真题.pdf"]);
    assert.deepEqual(warnings, []);
  });
  await check("修复真机 CP437 与 Latin-1 文件名，保留正常名称", () => {
    for (const [broken, fixed] of filenames) {
      assert.equal(repairMojibakeFilename(broken), fixed);
      assert.equal(repairMojibakeFilename(broken.replaceAll("μ", "µ")), fixed);
      assert.equal(repairMojibakeFilename(fixed), fixed);
    }
    assert.equal(repairMojibakeFilename(Buffer.from("小语法.pdf").toString("latin1")), "小语法.pdf");
    assert.equal(repairMojibakeFilename(Buffer.from("《》.txt").toString("latin1")), "《》.txt");
    for (const name of ["Café.txt", "notes.txt", "François.txt", "Ã©.txt", `\t${filenames[0][0]}`]) {
      assert.equal(repairMojibakeFilename(name), name);
    }
  });
  await check("双重编码 ZIP 与直接文件导入还原名称", async () => {
    const [broken, fixed] = filenames.at(-1);
    const file = new File(["聊天正文"], broken, { type: "text/plain" });
    const extracted = await extractFromFile(file);
    assert.equal(extracted.file_name, fixed);
    assert.equal(extracted.text, "聊天正文");
    assert.equal(file.name, broken);

    const archive = zip([[broken, "聊天正文", { flags: 0x800 }], [filenames[0][0], "PDF", { flags: 0 }]]);
    const { files, warnings } = await expandZipArchive({ name: "微信.zip", bytes: archive });
    assert.deepEqual(files.map(({ name }) => name), [fixed, filenames[0][1]]);
    assert.deepEqual(warnings, []);
  });
  await check("旧版 Tauri IPC 与待导入队列还原名称", async () => {
    const [broken, fixed] = filenames.at(-1);
    const payload = { name: broken, mime: "text/plain", base64: "YWJj", size_bytes: 3 };
    const repaired = { ...payload, name: fixed };
    const invoke = async (cmd) => {
      if (cmd === "take_pending_open_files" || cmd === "read_local_import_files_batch") return [payload];
      assert.equal(cmd, "read_local_import_file");
      return payload;
    };
    await withGlobal("window", { __TAURI_INTERNALS__: { invoke } }, async () => {
      assert.deepEqual(await takePendingOpenFiles(), [repaired]);
      assert.deepEqual(await readLocalImportFile("path"), repaired);
      assert.deepEqual(await readLocalImportFilesBatch(["path"]), [repaired]);
    });
    await withGlobal("window", { __TAURI_INTERNALS__: { invoke: async (cmd) => {
      if (cmd === "read_local_import_files_batch") throw new Error("unknown command");
      return invoke(cmd);
    } } }, async () => {
      assert.deepEqual(await readLocalImportFilesBatch(["path"]), [repaired]);
    });
    const file = payloadToFile(payload);
    assert.equal(file.name, fixed);
    assert.equal(await file.text(), "abc");
    const inbox = useWechatInboxStore.getState();
    try {
      inbox.enqueueFiles([payload]);
      assert.deepEqual(inbox.shiftFile(), repaired);
      assert.equal(payload.name, broken);
    } finally {
      inbox.clearPending();
    }
  });
  await check("选取 ZIP 后先预览聊天记录，再逐份消费附件", async () => {
    const inbox = useWechatInboxStore.getState();
    try {
      const extracted = await fromBytes("聊天记录_备考群.zip", chatZip);
      assert.equal(extracted.text, mergedChat);
      assert.match(extracted.warnings.join(), /mp4/);
      const files = useWechatInboxStore.getState().pendingFiles;
      assert.deepEqual(files.map((file) => file.name), ["中文.html", "附件.docx", "资料.xlsx", "photo.png"]);
      assert.equal(files.at(-1).base64, "AQID");
    } finally {
      inbox.clearPending();
    }
  });
  await check("ZIP 上限、空包、实际后缀和低报大小", async () => {
    await assert.rejects(expandZipArchive({ name: "空.zip", bytes: zip([]) }), /含文件后缀：无/);
    const tooMany = zip([
      ...Array.from({ length: 24 }, (_, id) => [`img${id}.png`, "image"]),
      ["chat.txt", "text"], ["huge.pdf", "fake", { declaredSize: 15 * 1024 * 1024 + 1 }],
    ]);
    const result = await expandZipArchive({ name: "附件.zip", bytes: tooMany });
    assert.equal(result.files.length, 24);
    assert.equal(result.files[0].name, "chat.txt");
    assert.match(result.warnings.join(), /已跳过 2 个/);
    await assert.rejects(expandZipArchive({ name: "low.zip", bytes: zip([
      ["chat.txt", "a".repeat(2048), { declaredSize: 100 }],
    ]) }), /解压超过/);
  });
  const page = "BT /F1 12 Tf 10 100 Td (Hello \\(ZSB\\) caf\\351) Tj 0 -18 Td [(Text) -350 (PDF)] TJ ET";
  const pageText = "Hello (ZSB) café\nText PDF";
  await check("真实 PDF 无压缩 BT/Tj/TJ 与 WinAnsi", async () => {
    assert.equal((await fromBytes("文字.pdf", pdf(page))).text, pageText);
  });
  await check("真实 PDF FlateDecode 不依赖 DecompressionStream", async () => {
    const compressed = pdf(page, { flate: true });
    assert.equal((await fromBytes("压缩.pdf", compressed)).text, pageText);
    await withGlobal("DecompressionStream", undefined, async () => {
      assert.equal((await fromBytes("压缩.pdf", compressed)).text, pageText);
    });
  });
  await check("PDF.js 从 FlateDecode 与 ToUnicode 精确提取中文和段落", async () => {
    const lines = ["高等数学极限与连续", "函数的极限", "连续函数的性质"];
    const hex = (code) => code.toString(16).padStart(4, "0");
    const cids = new Map([...new Set(lines.join(""))].map((character, index) => [character, hex(index + 1)]));
    const cmap = [
      "/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap",
      "/CMapName /ZsbChinese def", "/CMapType 2 def",
      "1 begincodespacerange", "<0000> <FFFF>", "endcodespacerange",
      cids.size + " beginbfchar",
      ...[...cids].map(([character, cid]) => "<" + cid + "> <" + hex(character.charCodeAt(0)) + ">"),
      "endbfchar", "endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end",
    ].join("\n");
    const show = (line) => "<" + [...line].map((character) => cids.get(character)).join("") + "> Tj";
    const content = [
      "BT /F1 12 Tf 10 145 Td", show(lines[0]),
      "0 -18 Td", show(lines[1]), "0 -32 Td", show(lines[2]), "ET",
    ].join("\n");
    const result = await fromBytes("高数.pdf", pdf(content, { flate: true, toUnicode: cmap }));
    assert.equal(result.text, lines[0] + "\n" + lines[1] + "\n\n" + lines[2]);
    assert.deepEqual(result.warnings, []);
  });
  await check("单字节 PDF 乱码不会进入笔记", async () => {
    const gibberish = "BT /F1 12 Tf 10 100 Td ([) Tj 0 -18 Td (\\326) Tj 0 -18 Td (p) Tj 0 -18 Td (9) Tj ET";
    const result = await fromBytes("乱码.pdf", pdf(gibberish));
    assert.equal(result.text, "");
    assert.deepEqual(result.warnings, ["该 PDF 可能为扫描图片版或特殊加密字库，请截图后开启 AI OCR 识别"]);
    const draft = parseWechatTextToDraft({ text: result.text, source_kind: "file", source_name: result.file_name });
    assert.equal(draft.raw_preview_text, "");
    assert.deepEqual(draft.notes.map(({ raw_text_md }) => raw_text_md), ["未提取到正文。可编辑此笔记补充内容。"]);
  });
  await check("扫描 PDF 为空并提示 OCR，错误 PDF 降级", async () => {
    const scanned = await fromBytes("扫描.pdf", pdf("q 50 0 0 50 5 5 cm /Im0 Do Q", { scan: true }));
    assert.equal(scanned.text, "");
    assert.match(scanned.warnings.join(), /扫描.*AI OCR/);
    assert.match((await fromBytes("坏.pdf", "not a PDF")).warnings.join(), /PDF 文件头无效/);
  });

  const config = { enabled: true, provider: "openai_compatible", base_url: "https://example.invalid/v1/", api_key: "test-only", model: "vision" };
  const aiData = {
    notes: [{ title: "AI 笔记", raw_text_md: "图中文字" }],
    flashcards: [{ front_md: "AI 背卡", back_md: "提炼后的定义", tags: ["核心"] }],
    questions: [{ q_type: "judge", stem_md: "来自 OCR 的判断题", answer_json: { correct: true } }],
  };
  const openAiResponse = (value = JSON.stringify(aiData)) => Response.json({ choices: [{ message: { content: value } }] });
  const geminiResponse = () => Response.json({
    candidates: [{ content: { parts: [{ thought: true, text: "Thinking" }, { text: JSON.stringify(aiData) }] } }],
  });
  const image = "data:image/png;base64,AQID";

  await check("BYOK 配置持久化、损坏配置及 Node 无存储", async () => {
    const storage = memoryStorage();
    await withGlobal("localStorage", storage, () => {
      saveMobileAiConfig(config);
      assert.equal(storage.getItem("zsb_mobile_ai_config_v1"), JSON.stringify(config));
      assert.deepEqual(loadMobileAiConfig(), config);
      clearMobileAiConfig();
      assert.equal(loadMobileAiConfig(), null);
      storage.setItem("zsb_mobile_ai_config_v1", "{broken");
      assert.equal(loadMobileAiConfig(), null);
    });
    await withGlobal("localStorage", undefined, () => {
      saveMobileAiConfig(config);
      clearMobileAiConfig();
      assert.equal(loadMobileAiConfig(), null);
    });
  });
  await check("OpenAI 文本 JSON 请求及增量合并", async () => {
    const enhanced = await enhanceDraftWithAi(draft, config, async (url, request) => {
      assert.equal(url, "https://example.invalid/v1/chat/completions");
      assert.equal(request.method, "POST");
      assert.equal(request.headers.Authorization, "Bearer test-only");
      const body = JSON.parse(request.body);
      assert.deepEqual(body.response_format, { type: "json_object" });
      assert.match(body.messages[0].content, /操作系统复习/);
      return openAiResponse();
    });
    assert.equal(enhanced.used_ai, true);
    assert.deepEqual(enhanced.notes.slice(0, -1), draft.notes);
    assert.equal(enhanced.notes.at(-1).title, "AI 笔记");
    assert.deepEqual(enhanced.flashcards.at(-1).tags, ["核心"]);
    assert.deepEqual(enhanced.questions.at(-1).answer_json, { correct: true });
    assert.equal(enhanced.questions.at(-1).source_origin, "ai_completed");
    assert.equal(enhanced.questions.at(-1).needs_review, true);
  });
  await check("OpenAI Vision image_url 和重复增强去重", async () => {
    const withImage = parse("", { source_kind: "image", image_data_url: image });
    const fetchImage = async (_, request) => {
      assert.deepEqual(JSON.parse(request.body).messages[0].content[1], { type: "image_url", image_url: { url: image } });
      return openAiResponse();
    };
    const enhanced = await enhanceDraftWithAi(withImage, config, fetchImage);
    assert.equal(enhanced.notes.at(-1).raw_text_md, "图中文字");
    assert.deepEqual(await enhanceDraftWithAi(enhanced, config, fetchImage), enhanced);
  });
  for (const hasImage of [false, true]) {
    await check("Gemini generateContent " + (hasImage ? "图片 OCR" : "文本拆题"), async () => {
      const input = hasImage ? { ...draft, image_data_url: image } : draft;
      const enhanced = await enhanceDraftWithAi(input, { ...config, provider: "gemini", model: "models/gemini-test", base_url: "" },
        async (url, request) => {
          assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent");
          assert.equal(request.headers["x-goog-api-key"], "test-only");
          const { contents, generationConfig } = JSON.parse(request.body);
          assert.equal(generationConfig.responseMimeType, "application/json");
          assert.match(contents[0].parts[0].text, /操作系统复习/);
          assert.deepEqual(contents[0].parts[1], hasImage ? { inline_data: { mime_type: "image/png", data: "AQID" } } : undefined);
          return geminiResponse();
        });
      assert.equal(enhanced.notes.at(-1).raw_text_md, "图中文字");
      assert.equal(enhanced.used_ai, true);
    });
  }
  await check("网络、HTTP、无效 JSON 回退保留所有草稿和密钥", async () => {
    const cases = [
      async () => { throw new Error(config.api_key); },
      async () => new Response(config.api_key, { status: 429 }),
      async () => openAiResponse("bad json"),
    ];
    for (const fetchImpl of cases) {
      const result = await enhanceDraftWithAi(draft, config, fetchImpl);
      assert.equal(result.warnings.length, draft.warnings.length + 1);
      assert.doesNotMatch(result.warnings.at(-1), /test-only/);
      assert.deepEqual({ ...result, warnings: draft.warnings }, draft);
    }
  });
  await check("部分无效 AI 条目被跳过，原草稿保留，禁用时不请求", async () => {
    const malformed = { ...aiData, questions: [{ q_type: "single", stem_md: "无有效答案", answer_json: { correct: "D" } }] };
    const result = await enhanceDraftWithAi(draft, config, async () => openAiResponse(JSON.stringify(malformed)));
    assert.deepEqual(result.questions, draft.questions);
    assert.match(result.warnings.at(-1), /1 条/);
    assert.equal(result.used_ai, true);
    assert.equal(await enhanceDraftWithAi(draft, { ...config, enabled: false }, assert.fail), draft);
  });

  await check("离线加载自愈分离与内嵌的历史导入报告和待整理名称", async () => {
    const storage = memoryStorage();
    loadOfflineDb({ storage });
    const [broken, fixed] = filenames[0];
    const [brokenInbox, fixedInbox] = filenames.at(-1);
    const report = { id: "legacy-report", source_name: broken, file_names: [broken, "Café.txt"],
      note_uids: [], question_uids: [], flashcard_uids: [], action_suggestions: [],
      updated_at: "2026-01-01T00:00:00Z" };
    const item = { id: "legacy-inbox", source_name: brokenInbox, raw_text: "历史内容", deleted: false,
      updated_at: "2026-01-02T00:00:00Z" };
    const expectedReport = { ...report, source_name: fixed, file_names: [fixed, "Café.txt"] };
    const expectedItem = { ...item, source_name: fixedInbox };
    storage.setItem("zsb_import_reports_v1", JSON.stringify([report]));
    storage.setItem("zsb_import_inbox_v1", JSON.stringify([item]));
    const verify = async () => {
      const db = loadOfflineDb({ storage });
      assert.deepEqual(db.import_reports, [expectedReport]);
      assert.deepEqual(db.import_inbox, [expectedItem]);
      const api = createOfflineApi({ storage });
      assert.deepEqual((await api.listImportReports())[0].file_names, expectedReport.file_names);
      assert.equal((await api.listImportReports())[0].source_name, fixed);
      assert.equal((await api.listImportInbox())[0].source_name, fixedInbox);
    };
    await verify();
    const db = JSON.parse(storage.getItem(OFFLINE_DB_KEY));
    storage.setItem(OFFLINE_DB_KEY, JSON.stringify({ ...db, import_reports: [report], import_inbox: [item] }));
    storage.removeItem("zsb_import_reports_v1");
    storage.removeItem("zsb_import_inbox_v1");
    await verify();
  });

  const storage = memoryStorage();
  const apiClient = createOfflineApi({ storage });
  const selected = { ...draft, flashcards: draft.flashcards.map((card, index) => ({ ...card, selected: index === 0 })) };
  const initial = loadOfflineDb({ storage });
  const offline = { isOffline: true, apiClient };
  await check("离线真实入库仅写勾选条目，保留来源和 FSRS 状态", async () => {
    const result = await commitWechatDraft(selected, offline);
    assert.equal(result.report.inserted_question_ids.length, 1);
    const { report, ...summary } = result;
    assert.deepEqual(summary, { inserted_notes: 1, inserted_flashcards: 1, inserted_questions: 1, skipped_duplicates: 0, warnings: [], mode: "offline" });
    const db = loadOfflineDb({ storage });
    assert.equal(db.knowledge_notes.length, initial.knowledge_notes.length + 1);
    assert.equal(db.flashcards.length, initial.flashcards.length + 1);
    assert.equal(db.questions.length, initial.questions.length + 1);
    assert.match(db.questions.at(-1).uid, /^wechat-question-[0-9a-f]{16}$/);
    assert.equal(db.flashcards.at(-1).source_ref, "备考群");
    assert.ok(db.flashcards.at(-1).fsrs_state);
    assert.equal(db.knowledge_notes.at(-1).raw_text_md, selected.notes[0].raw_text_md);
  });
  await check("重建离线 API 后重复导入仍跳过三类持久化 UID", async () => {
    const retry = parse(chat, { source_name: "同一内容重命名" });
    retry.flashcards[1].selected = false;
    const result = await commitWechatDraft(retry, { ...offline, apiClient: createOfflineApi({ storage }) });
    const { report, ...summary } = result;
    assert.equal(report.stats.exact_duplicates + report.stats.near_duplicates_skipped, 3);
    assert.deepEqual(summary, { inserted_notes: 0, inserted_flashcards: 0, inserted_questions: 0, skipped_duplicates: 3, warnings: [], mode: "offline" });
  });
  await check("空选择直接返回，全部 API 零调用", async () => {
    const result = await commitWechatDraft({ ...draft, notes: [], flashcards: [], questions: [] }, {
      isOffline: false, apiClient: { previewImportFile: assert.fail, confirmImport: assert.fail },
    });
    assert.equal(result.mode, "backend");
    assert.equal(result.skipped_duplicates, 0);
  });
  await check("在线通过真实 API 前端入口传送兼容包并汇总后端回执", async () => {
    const calls = [];
    await withGlobal("fetch", async (url, request) => {
      calls.push(url);
      if (url.endsWith("/packages/preview")) {
        const file = request.body.get("file");
        assert.match(file.name, /\.zsb\.json$/);
        const payload = JSON.parse(await file.text());
        const db = loadOfflineDb({ storage });
        assert.equal(payload.questions[0].uid, db.questions.at(-1).uid);
        assert.equal(payload.knowledge_notes[0].uid, db.knowledge_notes.at(-1).uid);
        assert.equal(payload.flashcards.length, 1);
        assert.equal(payload.flashcards[0].uid, db.flashcards.at(-1).uid);
        return Response.json({ import_batch_id: "wechat-test-batch", warnings: ["后端预览提示"] });
      }
      if (url.endsWith("/subjects") || url.endsWith("/knowledge/notes") || url.endsWith("/flashcards")) {
        return Response.json([]);
      }
      if (url.includes("/questions?")) return Response.json({ items: [], page_size: 100, total: 0 });
      if (url.endsWith("/import-reports")) return Response.json(JSON.parse(request.body));
      assert.deepEqual(JSON.parse(request.body), { import_batch_id: "wechat-test-batch", duplicate_policy: "skip", include_inserted_ids: true });
      return Response.json({ inserted: { knowledge_notes: 1, questions: 1 }, skipped: { flashcards: 1 },
        inserted_ids: { questions: [100], knowledge_notes: [101] } });
    }, async () => {
      const { report, ...committed } = await commitWechatDraft(selected, { isOffline: false, ai: async () => null });
      assert.deepEqual(report.inserted_question_ids, [100]);
      assert.deepEqual(committed, {
        mode: "backend", inserted_notes: 1, inserted_flashcards: 0, inserted_questions: 1,
        skipped_duplicates: 1, warnings: ["后端预览提示"],
      });
    });
    assert.deepEqual(calls.slice(-3), ["/api/v1/packages/preview", "/api/v1/packages/confirm", "/api/v1/import-reports"]);
  });
  console.log("\n" + passed + " checks passed.");
} finally {
  rmSync(build, { recursive: true, force: true });
}
