#!/usr/bin/env node
/**
 * Build a ZSB shared package (`.zsb.json`) out of the raw WeChat study material
 * folder, plus a Markdown audit report.
 *
 * Usage:
 *   node scripts/build_zl_bundle.mjs [sourceDir] [outZsbJson] [outReportMd]
 *
 * Defaults: source `C:\Users\Administrator\Desktop\ZL`,
 *           out     `dist/zl_bundle.zsb.json`, `dist/zl_bundle_report.md`.
 *
 * Pipeline: walk (nested ZIP included, GB18030 file names) -> SHA-256 file
 * de-duplication -> PDF / DOCX / TXT text extraction -> text-quality gating
 * (scans and handwritten notes go to the vision-OCR worklist instead of the
 * knowledge base) -> cross-file superset detection -> `parseWechatTextToDraft`
 * + `cleanWechatDraft` -> item-level de-duplication -> deterministic uids.
 *
 * Zero third-party code beyond `pdfjs-dist`, `fflate` and `esbuild`, all of
 * which already ship inside `frontend/node_modules`.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FRONTEND = path.join(ROOT, "frontend");
const CMAP_DIR = path.join(FRONTEND, "public", "pdf-cmaps");
const DEFAULT_SOURCE = "C:\\Users\\Administrator\\Desktop\\ZL";
const DEFAULT_JSON = path.join(ROOT, "dist", "zl_bundle.zsb.json");
const DEFAULT_REPORT = path.join(ROOT, "dist", "zl_bundle_report.md");

const LICENSE = "CC-BY-4.0";
const MAX_ZIP_DEPTH = 6;
/** A file joins the knowledge base once it carries this much readable prose. */
const MIN_PROSE_CJK = 200;
/** Tabular sheets (vocabulary lists) never form prose lines but are usable. */
const MIN_TABLE_CJK = 400;
const MAX_TABLE_GIBBERISH = 0.05;
const SUPERSET_COVERAGE = 0.85;
const PARTIAL_COVERAGE = 0.35;
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"]);

const SUBJECT_KEYWORDS = [
  ["politics", /马哲|中特|政治|主观题|导论|第[一二三四五六七八九]章/],
  ["english", /英语|语法|搭配|作文|选词|状语|非谓语|词汇|写作|期中测|结业测|复习规划|呕心沥血|含梦/],
  ["math1", /高数|数学|矩阵|方程|积分|中值|曲面|求值域|切线|法平面|班提高|7月|答疑|期末/],
];
const SUBJECT_TITLES = { politics: "政治", english: "英语", math1: "高等数学（一）" };

const CJK = /[\u4e00-\u9fff]/u;
const GIBBERISH_TOKEN = /[A-Za-z0-9+\-*/=<>^·|~()\[\]{}]{4,}/gu;
const CJK_RUN = /[\u4e00-\u9fff]/u;

// ---------------------------------------------------------------- text tools

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const stripSpaces = (text) => text.replace(/\s+/gu, "");
const cjkCount = (text) => (text.match(/[\u4e00-\u9fff]/gu) ?? []).length;

/** Share of characters that look like a broken formula / handwriting OCR run. */
function gibberishRatio(line) {
  const compact = stripSpaces(line);
  if (!compact) return 0;
  let bad = 0;
  for (const token of line.match(GIBBERISH_TOKEN) ?? []) {
    const letters = /[A-Za-z]/.test(token), digits = /[0-9]/.test(token), caps = /[A-Z]/.test(token);
    if ((letters && digits) || (caps && token.length >= 5)) bad += token.length;
  }
  return bad / compact.length;
}

/** Share of 1-3 char alphanumeric tokens: broken formulas look like shrapnel. */
function shrapnelRatio(line) {
  const tokens = line.split(/\s+/u).filter(Boolean);
  if (!tokens.length) return 0;
  const short = tokens.filter((token) => token.length <= 3 && /[A-Za-z0-9]/u.test(token)).length;
  return short / tokens.length;
}

/** Lines worth keeping: real prose, or something clearly longer than a symbol. */
function keepLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (gibberishRatio(trimmed) >= 0.2 && cjkCount(trimmed) < 4) return false;
  return cjkCount(trimmed) >= 2 || /[A-Za-z]{3,}/u.test(trimmed);
}

/** Non-empty lines, in reading order, without the PDF watermark. */
function splitLines(text) {
  return text
    .replace(/含梦所有/gu, "")
    .replace(/[\uE000-\uF8FF\uFFFD]/gu, "")
    .split(/\r?\n/u)
    .map((line) => line.replace(/\s+$/u, ""))
    .filter((line) => line.trim());
}

/** Lines worth feeding to the parser. */
function cleanLines(text) {
  return splitLines(text).filter(keepLine);
}

const latinCount = (text) => (text.match(/[A-Za-z]/gu) ?? []).length;

function proseMetrics(lines) {
  const prose = lines.filter((line) => cjkCount(line) >= 8 && gibberishRatio(line) < 0.1);
  const proseCjk = prose.reduce((total, line) => total + cjkCount(line), 0);
  const allCjk = lines.reduce((total, line) => total + cjkCount(line), 0);
  const gibberish = lines.length
    ? lines.reduce((total, line) => total + gibberishRatio(line) * stripSpaces(line).length, 0)
      / Math.max(1, lines.reduce((total, line) => total + stripSpaces(line).length, 0))
    : 0;
  const proseLatin = lines
    .filter((line) => latinCount(line) >= 30 && gibberishRatio(line) < 0.1)
    .reduce((total, line) => total + latinCount(line), 0);
  const latinLines = lines.filter((line) => latinCount(line) >= 12).length;
  const cjkLines = lines.filter((line) => cjkCount(line) >= 8);
  const badLines = cjkLines.filter((line) => shrapnelRatio(line) > 0.45).length;
  return {
    lines: lines.length, proseLines: prose.length, proseCjk, allCjk, gibberish, proseLatin, latinLines,
    badLineRatio: cjkLines.length ? badLines / cjkLines.length : 0,
  };
}

/** Deterministic short uid: same content always yields the same uid. */
const stableUid = (prefix, key) => `${prefix}-zl-${sha256(key).slice(0, 16)}`;

function normalizeKey(text) {
  return stripSpaces(text).normalize("NFKC").toLowerCase();
}

/** 30-char shingles on a step of 10, used by the superset detector. */
function shingles(text) {
  const set = new Set();
  for (let index = 0; index + 30 <= text.length; index += 10) set.add(text.slice(index, index + 30));
  return set;
}

function coverage(small, big) {
  if (!small.size) return 0;
  let hit = 0;
  for (const gram of small) if (big.has(gram)) hit++;
  return hit / small.size;
}

// ------------------------------------------------------------------ zip files

function listZip(buffer) {
  for (let index = buffer.length - 22; index >= 0; index--) {
    if (buffer.readUInt32LE(index) !== 0x06054b50) continue;
    const count = buffer.readUInt16LE(index + 10);
    const offset = buffer.readUInt32LE(index + 16);
    const entries = [];
    let cursor = offset;
    for (let item = 0; item < count; item++) {
      const flags = buffer.readUInt16LE(cursor + 8);
      const method = buffer.readUInt16LE(cursor + 10);
      const compressedSize = buffer.readUInt32LE(cursor + 20);
      const nameLength = buffer.readUInt16LE(cursor + 28);
      const extraLength = buffer.readUInt16LE(cursor + 30);
      const commentLength = buffer.readUInt16LE(cursor + 32);
      const localOffset = buffer.readUInt32LE(cursor + 42);
      const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLength);
      const name = flags & 0x800 ? rawName.toString("utf8") : decodeLegacyName(rawName);
      entries.push({ name, method, compressedSize, localOffset });
      cursor += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  }
  throw new Error("不是有效的 ZIP 文件");
}

/** GB18030 first (WeChat / Windows writers), then UTF-8. */
function decodeLegacyName(bytes) {
  try {
    return new TextDecoder("gb18030").decode(bytes);
  } catch {
    return Buffer.from(bytes).toString("utf8");
  }
}

function readZipEntry(buffer, entry) {
  const nameLength = buffer.readUInt16LE(entry.localOffset + 26);
  const extraLength = buffer.readUInt16LE(entry.localOffset + 28);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  const raw = buffer.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return Buffer.from(raw);
  if (entry.method === 8) return inflateRawSync(raw);
  throw new Error(`不支持的 ZIP 压缩方法 ${entry.method}`);
}

function decodeTextBuffer(buffer) {
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
  const replaced = (utf8.match(/\uFFFD/gu) ?? []).length;
  if (replaced <= Math.max(2, utf8.length * 0.002)) return utf8;
  try {
    return new TextDecoder("gb18030").decode(buffer);
  } catch {
    return utf8;
  }
}

// ------------------------------------------------------------- doc extraction

async function loadDocumentModule() {
  const require = createRequire(pathToFileURL(path.join(FRONTEND, "package.json")).href);
  const esbuild = require("esbuild");
  const pdfjs = await import(pathToFileURL(path.join(FRONTEND, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs")).href);
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(FRONTEND, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs")).href;

  const staging = mkdtempSync(path.join(tmpdir(), "zsb-zl-import-"));
  const parserPath = path.join(FRONTEND, "src", "lib", "wechatImport", "parser").replace(/\\/gu, "/");
  const cleanerPath = path.join(FRONTEND, "src", "lib", "wechatImport", "cleaner").replace(/\\/gu, "/");
  const entry = path.join(staging, "entry.ts");
  writeFileSync(entry, [
    `export { parseWechatTextToDraft } from ${JSON.stringify(parserPath)};`,
    `export { cleanWechatDraft, importSimilarity, normalizeImportText, questionCompleteness } from ${JSON.stringify(cleanerPath)};`,
  ].join("\n"), "utf8");
  const bundle = path.join(staging, "entry.cjs");
  await esbuild.build({
    entryPoints: [entry], bundle: true, format: "cjs", platform: "node", target: "node20",
    outfile: bundle, logLevel: "error", absWorkingDir: FRONTEND,
  });
  const library = require(bundle);
  return { pdfjs, ...library };
}

/**
 * Rebuild one text line.  A space is inserted only where the horizontal gap
 * exceeds a quarter em, so ``matri`` + ``x`` stays one word while separate
 * columns (and the shrapnel of a broken formula) keep their gaps.
 */
function joinItems(items) {
  let out = "";
  let previousEnd = null;
  for (const item of items) {
    const size = Math.hypot(item.transform[0], item.transform[1]) || item.height || 10;
    if (previousEnd !== null && item.transform[4] - previousEnd > size * 0.25) out += " ";
    out += item.str;
    previousEnd = item.transform[4] + (item.width || 0);
  }
  return out;
}

/** Rebuild line structure from the PDF text layer (y groups, left to right). */
async function extractPdf(pdfjs, buffer) {
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    cMapUrl: pathToFileURL(CMAP_DIR + path.sep).href,
    cMapPacked: true,
    verbosity: 0,
  }).promise;
  const pages = [];
  for (let index = 1; index <= doc.numPages; index++) {
    let lines = [];
    try {
      const page = await doc.getPage(index);
      const width = page.getViewport({ scale: 1 }).width;
      const content = await page.getTextContent();
      const items = content.items.filter((item) => typeof item.str === "string" && item.str.trim());
      // Study materials are often two-column: reading order is the whole left
      // column first, then the right one, not a line-by-line interleave.
      const mid = width * 0.5;
      const rightShare = items.length ? items.filter((item) => item.transform[4] >= mid).length / items.length : 0;
      const twoColumn = items.length >= 24 && rightShare >= 0.2 && rightShare <= 0.8;
      const rows = new Map();
      for (const item of items) {
        const block = twoColumn && item.transform[4] >= mid ? 1 : 0;
        const bucket = block * 1000000 + Math.round(item.transform[5] / 3);
        if (!rows.has(bucket)) rows.set(bucket, []);
        rows.get(bucket).push(item);
      }
      lines = [...rows.entries()]
        .sort((left, right) => (Math.floor(left[0] / 1_000_000) - Math.floor(right[0] / 1_000_000))
          || ((right[0] % 1_000_000) - (left[0] % 1_000_000)))
        .map(([, row]) => joinItems(row.sort((left, right) => left.transform[4] - right.transform[4])))
        .filter(Boolean);
    } catch (error) {
      lines = [];
    }
    pages.push({ index, lines });
  }
  await doc.loadingTask?.destroy?.();
  return { numPages: doc.numPages, pages, text: pages.map((page) => page.lines.join("\n")).join("\n") };
}

function extractDocx(require, buffer) {
  const { unzipSync, strFromU8 } = require("fflate");
  const files = unzipSync(new Uint8Array(buffer));
  const xml = files["word/document.xml"];
  if (!xml) throw new Error("DOCX 缺少 word/document.xml");
  const text = strFromU8(xml)
    .replace(/<w:tab\/>/gu, "\t")
    .replace(/<w:br\/>/gu, "\n")
    .replace(/<\/w:p>/gu, "\n")
    .replace(/<[^>]+>/gu, "")
    .replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&amp;/gu, "&").replace(/&quot;/gu, '"').replace(/&apos;/gu, "'");
  return { numPages: 0, pages: [], text };
}

const EXAM_ITEM_RE = /^\s*(\d{1,3})\s*[.．、]\s*/u;
const OPTION_MARK_RE = /(?:^|\s)([A-H])[.．、]/gu;

/**
 * Exam papers carry stems and options but no answer key, and the WeChat parser
 * refuses a question it cannot type. Harvest those items as unpublished
 * candidates (empty answer_json => needs_review) instead of dropping the paper.
 */
function extractChoiceQuestions(lines) {
  const found = [];
  let current = null;
  const flush = () => {
    if (!current) return;
    const text = current.body.join(" ").replace(/\s+/gu, " ").trim();
    current = null;
    const marks = [...text.matchAll(/(?:^|\s)([A-H])[.．、]/gu)];
    if (marks.length < 3) return;
    const stemEnd = marks[0].index + (marks[0][0].length - 2);
    const stem = text.slice(0, stemEnd).trim();
    if ((stem.match(/[\u4e00-\u9fff]/gu) ?? []).length + stem.replace(/[^A-Za-z]/gu, "").length < 6) return;
    const options = [];
    for (let i = 0; i < marks.length; i++) {
      const start = marks[i].index + marks[i][0].length;
      const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
      const body = text.slice(start, end).trim();
      if (body) options.push({ label: marks[i][1], body });
    }
    if (options.length < 2) return;
    found.push({ q_type: "single", stem_md: stem, options_json: options, answer_json: {}, analysis_md: "" });
  };
  for (const line of lines) {
    const match = EXAM_ITEM_RE.exec(line);
    if (match) {
      flush();
      current = { body: [line.slice(match[0].length)] };
      continue;
    }
    if (current) {
      if (!line.trim()) continue;
      if (current.body.length >= 3) { flush(); continue; }
      current.body.push(line);
    }
  }
  flush();
  return found;
}

// --------------------------------------------------------------- main script

function subjectFromName(name, fallback) {
  for (const [code, pattern] of SUBJECT_KEYWORDS) if (pattern.test(name)) return code;
  return fallback;
}

function titleFromLines(lines, fallback) {
  for (const line of lines) {
    const trimmed = line.replace(/^[\s\d.、:：）)]+/u, "").trim();
    if (cjkCount(trimmed) >= 4) return trimmed.slice(0, 48);
  }
  return fallback;
}

function collectEntries(sourceDir) {
  const documents = [];
  const images = [];
  const skipped = [];

  const add = (name, buffer, origin, insideZip) => {
    const extension = path.extname(name).toLowerCase();
    const record = { sourcePath: origin, name: path.basename(name), extension, buffer, insideZip };
    if (extension === ".pdf" || extension === ".docx" || extension === ".txt" || extension === ".md") documents.push(record);
    else if (IMAGE_EXTENSIONS.has(extension)) images.push(record);
    else skipped.push(record);
  };

  const walkZip = (buffer, origin, depth) => {
    if (depth > MAX_ZIP_DEPTH) throw new Error(`ZIP 嵌套超过 ${MAX_ZIP_DEPTH} 层：${origin}`);
    for (const entry of listZip(buffer)) {
      if (entry.name.endsWith("/")) continue;
      const childOrigin = `${origin.replace(/\.zip$/iu, "")}/${entry.name}`;
      const data = readZipEntry(buffer, entry);
      if (path.extname(entry.name).toLowerCase() === ".zip") walkZip(data, childOrigin, depth + 1);
      else add(entry.name, data, childOrigin, true);
    }
  };

  const walk = (directory) => {
    for (const name of readdirSync(directory).sort()) {
      const full = path.join(directory, name);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else if (path.extname(name).toLowerCase() === ".zip") walkZip(readFileSync(full), name, 1);
      else add(name, readFileSync(full), name, false);
    }
  };
  walk(sourceDir);
  return { documents, images, skipped };
}

/**
 * Decide whether a document may enter the knowledge base.
 *
 * Handwritten / scanned math material does have a text layer, but the formulas
 * come out as shrapnel (``21 01 0 1 or 23 2 0xx`` is a real sample).  Importing
 * that would poison notes and flashcards, so math files face two extra gates:
 * the share of lines carrying formula shrapnel and the characters-per-page
 * ratio of a scan.
 */
function gateDocument(record, lines, subject, numPages) {
  const metrics = proseMetrics(lines);
  if (metrics.allCjk === 0) return { importable: false, metrics, reason: "无文字层（扫描件）" };
  if (metrics.badLineRatio >= 0.7) {
    return { importable: false, metrics, reason: `表格/公式碎片占正文 ${(metrics.badLineRatio * 100).toFixed(0)}%，文字层不可用` };
  }
  if (subject === "math1") {
    if (metrics.badLineRatio >= 0.15) {
      return { importable: false, metrics, reason: `公式字形丢失（${(metrics.badLineRatio * 100).toFixed(0)}% 的正文行含公式碎片）` };
    }
    const charsPerPage = numPages ? metrics.allCjk / numPages : metrics.allCjk;
    if (numPages && charsPerPage < 40) {
      return { importable: false, metrics, reason: `扫描/手写页（每页仅 ${charsPerPage.toFixed(0)} 个汉字）` };
    }
    if (metrics.proseCjk < 400) {
      return { importable: false, metrics, reason: "可读正文过薄，建议视觉 OCR" };
    }
  }
  if (subject === "english") {
    // 英语卷面/词表几乎不含汉字，用拉丁字母量判定；中文讲解的英语攻略继续走下方中文正文判定。
    if (metrics.proseLatin >= 800) return { importable: true, metrics, reason: "英文正文可用" };
    if (metrics.latinLines >= 10 && metrics.gibberish <= 0.15) {
      return { importable: true, metrics, reason: "英文词表/语法表格" };
    }
  }
  if (metrics.proseCjk >= MIN_PROSE_CJK) return { importable: true, metrics, reason: "正文可用" };
  if (metrics.allCjk >= MIN_TABLE_CJK && metrics.gibberish <= MAX_TABLE_GIBBERISH) {
    return { importable: true, metrics, reason: "结构化表格（无成段正文）" };
  }
  return { importable: false, metrics, reason: "文字层为手写/公式乱码，低于可读阈值" };
}

function formulaSoup(text) {
  let run = 0, worst = 0;
  for (const char of text) {
    if (CJK_RUN.test(char)) run = 0;
    else if (++run > worst) worst = run;
  }
  return worst >= 30 && cjkCount(text) / Math.max(1, stripSpaces(text).length) < 0.35;
}

function buildDraftRows(library, record, text, subject, warnings, isStructured) {
  const lines = cleanLines(text).filter((line) => keepLine(line));
  const joined = lines.join("\n");
  if (!joined.trim()) return { notes: [], flashcards: [], questions: [], inbox: 0, lines };
  const draft = library.parseWechatTextToDraft({
    text: joined,
    source_kind: "file",
    source_name: record.sourcePath,
    subject_override: subject,
  });
  const cleaned = library.cleanWechatDraft(draft);
  const noteTitle = titleFromLines(lines, record.name.replace(/\.[^.]+$/u, ""));

  const notes = cleaned.notes
    .map((note) => ({
      ...note,
      title: noteTitle,
      raw_text_md: (note.raw_text_md || joined).split("\n").filter(keepLine).join("\n").trim(),
    }))
    .filter((note) => stripSpaces(note.raw_text_md).length >= (isStructured ? 40 : 120));

  const questions = isStructured ? [] : cleaned.questions.filter((row) => {
    const stem = row.stem_md ?? "";
    if (cjkCount(stem) < 4 || formulaSoup(stem)) return false;
    const answer = row.answer_json && Object.keys(row.answer_json).length;
    const options = Object.keys(row.options_json ?? {}).length;
    if (!answer && options < 2) return false;
    if (stripSpaces(stem).length < 6) return false;
    return true;
  });

  const flashcards = cleaned.flashcards.filter((row) => {
    const back = row.back_md ?? "", front = row.front_md ?? "";
    if (!front.trim() || !back.trim()) return false;
    if (formulaSoup(front) || formulaSoup(back)) return false;
    return back.length <= 300 && front.length <= 160;
  });

  if (!notes.length && !questions.length && !flashcards.length) warnings.push("解析后无有效条目");
  return { notes, flashcards, questions, inbox: cleaned.inbox.length, lines, droppedInbox: cleaned.inbox.length };
}

function dedupeItems(items, keyOf, qualityOf) {
  const map = new Map();
  let dropped = 0;
  for (const item of items) {
    const key = keyOf(item);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, item);
      continue;
    }
    dropped++;
    if (qualityOf(item) > qualityOf(existing)) map.set(key, item);
  }
  return { kept: [...map.values()], dropped };
}

function nearDuplicate(library, kept, keyOf, threshold = 0.92) {
  let dropped = 0;
  const survivors = [];
  for (const item of kept) {
    const text = keyOf(item);
    const hit = survivors.find((other) => library.importSimilarity(keyOf(other), text) >= threshold);
    if (hit) {
      dropped++;
      continue;
    }
    survivors.push(item);
  }
  return { kept: survivors, dropped };
}

function toPackageNote(note, subject) {
  return {
    uid: stableUid("note", `${subject}|${normalizeKey(note.raw_text_md)}`),
    subject_code: subject,
    title: note.title || "未命名笔记",
    raw_text_md: note.raw_text_md,
    annotations_json: [],
    mnemonic_text: "",
    confusable_pairs_json: [],
    source_ref: note.source_ref || "ZL 微信资料",
    license: LICENSE,
    verification_status: "unverified",
    source_origin: "user_import",
    needs_review: false,
  };
}

function toPackageQuestion(row, subject) {
  const answer = row.answer_json ?? {};
  return {
    uid: stableUid("q", `${subject}|${normalizeKey(row.stem_md)}|${normalizeKey(JSON.stringify(answer))}`),
    subject_code: subject,
    q_type: row.q_type ?? "single",
    stem_md: row.stem_md,
    options_json: row.options_json ?? null,
    answer_json: answer,
    analysis_md: row.analysis_md ?? "",
    scoring_points_json: [],
    difficulty: Number.isInteger(row.difficulty) ? Math.min(5, Math.max(1, row.difficulty)) : 3,
    source_ref: row.source_ref || "ZL 微信资料",
    license: LICENSE,
    verification_status: "unverified",
    tags: [],
    source_origin: "user_import",
    needs_review: Object.keys(answer).length === 0,
  };
}

function toPackageFlashcard(row, subject) {
  return {
    uid: stableUid("card", `${subject}|${normalizeKey(row.front_md)}|${normalizeKey(row.back_md)}`),
    subject_code: subject,
    card_type: row.card_type ?? "basic",
    front_md: row.front_md,
    back_md: row.back_md,
    mnemonic_hint: row.mnemonic_hint ?? "",
    source_ref: row.source_ref || "ZL 微信资料",
    license: LICENSE,
    tags: Array.isArray(row.tags) && row.tags.length ? row.tags : ["zl_import"],
    source_origin: "user_import",
    needs_review: false,
  };
}

async function main(argv) {
  const [sourceArg, jsonArg, reportArg] = argv;
  const sourceDir = path.resolve(sourceArg ?? DEFAULT_SOURCE);
  const outJson = path.resolve(jsonArg ?? DEFAULT_JSON);
  const outReport = path.resolve(reportArg ?? DEFAULT_REPORT);
  const library = await loadDocumentModule();
  const require = createRequire(pathToFileURL(path.join(FRONTEND, "package.json")).href);

  const { documents, images, skipped } = collectEntries(sourceDir);
  const hashes = new Map();
  const fileRows = [];
  const ocrPdf = [];

  for (const record of documents) {
    const hash = sha256(record.buffer);
    if (hashes.has(hash)) {
      fileRows.push({ ...record, status: "文件级重复（SHA-256 相同）", by: hashes.get(hash), metrics: null, produced: { notes: 0, flashcards: 0, questions: 0 } });
      continue;
    }
    hashes.set(hash, record.sourcePath);
    let extracted;
    try {
      if (record.extension === ".pdf") extracted = await extractPdf(library.pdfjs, record.buffer);
      else if (record.extension === ".docx") extracted = extractDocx(require, record.buffer);
      else extracted = { numPages: 0, pages: [], text: decodeTextBuffer(record.buffer) };
    } catch (error) {
      fileRows.push({ ...record, status: `解析失败：${error.message.slice(0, 80)}`, metrics: null, produced: { notes: 0, flashcards: 0, questions: 0 } });
      continue;
    }
    const rawLines = splitLines(extracted.text);
    const lines = rawLines.filter(keepLine);
    const subject = subjectFromName(record.name, "math1");
    const gate = gateDocument(record, rawLines, subject, extracted.numPages);
    if (process.env.ZL_DEBUG) {
      console.error(`[metrics] ${record.name} subj=${subject} bad=${gate.metrics.badLineRatio.toFixed(2)} prose=${gate.metrics.proseCjk} all=${gate.metrics.allCjk} cpp=${(gate.metrics.allCjk / Math.max(1, extracted.numPages)).toFixed(0)} import=${gate.importable} ${gate.reason ?? ""}`);
    }
    const row = {
      ...record, subject, numPages: extracted.numPages, lines, text: extracted.text,
      metrics: gate.metrics, importable: gate.importable, status: "", produced: { notes: 0, flashcards: 0, questions: 0 },
      warnings: [],
    };
    if (!gate.importable) {
      row.status = record.extension === ".pdf" && gate.metrics.allCjk === 0 ? "纯图待OCR" : "低文本待OCR";
      row.reason = gate.reason;
      if (record.extension === ".pdf") ocrPdf.push(row);
    }
    fileRows.push(row);
  }

  // ---- cross-file superset detection (same subject only) ----
  const importable = fileRows.filter((row) => row.importable);
  importable.sort((left, right) => right.metrics.proseCjk - left.metrics.proseCjk);
  const accepted = new Map(); // subject -> [{row, shingles}]
  const superseded = [];
  for (const row of importable) {
    const normalized = normalizeKey(row.lines.join(""));
    const grams = shingles(normalized);
    const peers = accepted.get(row.subject) ?? [];
    let best = null;
    for (const peer of peers) {
      const cover = coverage(grams, peer.grams);
      if (!best || cover > best.cover) best = { peer, cover };
    }
    if (best && best.cover >= SUPERSET_COVERAGE) {
      row.status = "被超集覆盖去重";
      row.reason = `内容已被 ${best.peer.row.sourcePath} 覆盖 ${(best.cover * 100).toFixed(1)}%`;
      superseded.push(row);
      continue;
    }
    if (best && best.cover >= PARTIAL_COVERAGE) {
      row.status = "部分重叠（仅补录差集）";
      row.reason = `与 ${best.peer.row.sourcePath} 重叠 ${(best.cover * 100).toFixed(1)}%`;
    } else {
      row.status = "已入库";
    }
    peers.push({ row, grams });
    accepted.set(row.subject, peers);
  }

  // ---- parse survivors ----
  const allNotes = [], allQuestions = [], allFlashcards = [];
  const inboxTotal = { count: 0 };
  for (const row of importable) {
    if (row.status === "被超集覆盖去重") continue;
    const structured = row.metrics.proseCjk < MIN_PROSE_CJK && row.metrics.allCjk >= MIN_TABLE_CJK;
    const produced = buildDraftRows(library, row, row.text, row.subject, row.warnings, structured);
    if (!produced.questions.length && row.subject !== "math1") {
      const examItems = extractChoiceQuestions(row.lines);
      if (process.env.ZL_DEBUG) console.error(`[exam] ${row.name} items=${examItems.length}`);
      if (examItems.length >= 3) {
        produced.questions.push(...examItems);
        row.warnings.push(`试卷题面 ${examItems.length} 题（暂无答案，待复核）`);
      }
    }
    row.produced = { notes: produced.notes.length, flashcards: produced.flashcards.length, questions: produced.questions.length };
    const total = row.produced.notes + row.produced.flashcards + row.produced.questions;
    if (!total) row.status = "无可提取条目（答案册/纯图表）";
    inboxTotal.count += produced.inbox;
    for (const note of produced.notes) allNotes.push({ ...toPackageNote(note, row.subject), source_ref: row.sourcePath });
    for (const question of produced.questions) allQuestions.push({ ...toPackageQuestion(question, row.subject), source_ref: row.sourcePath });
    for (const card of produced.flashcards) allFlashcards.push({ ...toPackageFlashcard(card, row.subject), source_ref: row.sourcePath });
  }

  // ---- item-level de-duplication ----
  const noteDedup = dedupeItems(allNotes,
    (row) => `${row.subject_code}|${normalizeKey(row.raw_text_md).slice(0, 400)}`,
    (row) => row.raw_text_md.length);
  const noteNear = nearDuplicate(library, noteDedup.kept, (row) => row.raw_text_md.slice(0, 600), 0.95);
  const questionDedup = dedupeItems(allQuestions,
    (row) => `${row.subject_code}|${normalizeKey(row.stem_md)}`,
    (row) => row.analysis_md.length + row.stem_md.length);
  const questionNear = nearDuplicate(library, questionDedup.kept, (row) => row.stem_md, 0.95);
  // A line split mid-sentence can still look like a card; such shrapnel is not
  // worth a review slot, so require a real word on the front and a real answer.
  const cardsWithBody = allFlashcards.filter((row) => row.front_md.trim().length >= 4
    && row.back_md.trim().length >= 8 && /[\p{L}\p{N}]/u.test(row.front_md));
  const fragmentCards = allFlashcards.length - cardsWithBody.length;
  const cardDedup = dedupeItems(cardsWithBody,
    (row) => `${row.subject_code}|${normalizeKey(row.front_md)}|${normalizeKey(row.back_md)}`,
    (row) => row.back_md.length);

  const notes = noteNear.kept, questions = questionNear.kept, flashcards = cardDedup.kept;
  const dedupStats = {
    notes: noteDedup.dropped + noteNear.dropped,
    questions: questionDedup.dropped + questionNear.dropped,
    flashcards: cardDedup.dropped,
    fragments: fragmentCards,
  };

  // ---- package ----
  const bySubject = {};
  for (const row of [...notes, ...questions, ...flashcards]) bySubject[row.subject_code] = (bySubject[row.subject_code] ?? 0) + 1;
  const pkg = {
    schema_version: "1.0",
    exported_at: new Date().toISOString(),
    meta: {
      title: "ZL 微信资料全量整理包",
      exam_year_ref: 2027,
      joint_group: "ligong3",
      license: LICENSE,
      source_ref: "微信资料 ZL（脚本 scripts/build_zl_bundle.mjs 生成）",
    },
    subjects: Object.entries(SUBJECT_TITLES).map(([code, name], index) => ({
      code, name, category: code === "politics" || code === "english" ? "common" : "professional", sort_order: index + 1,
    })),
    knowledge_nodes: [],
    knowledge_edges: [],
    knowledge_notes: notes,
    questions,
    flashcards,
  };

  mkdirSync(path.dirname(outJson), { recursive: true });
  writeFileSync(outJson, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");

  // ---- report ----
  const imageGroups = new Map();
  for (const image of images) {
    const group = image.sourcePath.split("/").slice(0, -1).join("/") || "(根目录)";
    const entry = imageGroups.get(group) ?? { count: 0, bytes: 0 };
    entry.count++;
    entry.bytes += image.buffer.length;
    imageGroups.set(group, entry);
  }
  const totalDocs = fileRows.length;
  const lines = [];
  lines.push("# ZL 微信资料整理报告", "");
  lines.push(`生成时间：${new Date().toISOString()}  `);
  lines.push(`源目录：\`${sourceDir}\`  `);
  lines.push(`输出包：\`${outJson}\``, "");
  lines.push("## 汇总", "");
  lines.push("| 指标 | 数量 |", "| --- | --- |");
  lines.push(`| 扫描文件（PDF/DOCX/TXT/MD） | ${totalDocs} |`);
  lines.push(`| 图片（PNG/JPG，待视觉 OCR） | ${images.length} |`);
  lines.push(`| 其他类型已忽略 | ${skipped.length} |`);
  lines.push(`| 已入库文件 | ${importable.filter((row) => row.status !== "被超集覆盖去重").length} |`);
  lines.push(`| 被超集覆盖去重 | ${importable.filter((row) => row.status === "被超集覆盖去重").length} |`);
  lines.push(`| 待 OCR PDF | ${fileRows.filter((row) => row.status.endsWith("待OCR")).length} |`);
  lines.push(`| 产出笔记 / 闪卡 / 题目 | ${notes.length} / ${flashcards.length} / ${questions.length} |`);
  lines.push(`| 条目级去重删除 | 笔记 ${dedupStats.notes} / 闪卡 ${dedupStats.flashcards} / 题目 ${dedupStats.questions} |`);
  lines.push(`| 碎片卡片过滤 | ${dedupStats.fragments} |`);
  lines.push(`| 清洗隔离（cleanWechatDraft inbox） | ${inboxTotal.count} |`, "");
  lines.push("## 逐文件处理清单", "");
  lines.push("| # | 来源路径 | 科目 | 页数 | 正文汉字 | 状态 | 笔记 | 闪卡 | 题目 | 备注 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  fileRows.forEach((row, index) => {
    lines.push(`| ${index + 1} | \`${row.sourcePath}\` | ${row.subject ?? "-"} | ${row.numPages || "-"} | ${row.metrics?.proseCjk ?? "-"} | ${row.status || "待处理"} | ${row.produced?.notes ?? 0} | ${row.produced?.flashcards ?? 0} | ${row.produced?.questions ?? 0} | ${row.reason ?? (row.warnings ?? []).join("；")} |`);
  });
  lines.push("", "## 待 AI 视觉 OCR 图片 / 扫描清单", "");
  lines.push("### 无文字层或低文本 PDF", "");
  lines.push("| 来源路径 | 页数 | 全部汉字 | 判定 |", "| --- | --- | --- | --- |");
  for (const row of ocrPdf) lines.push(`| \`${row.sourcePath}\` | ${row.numPages} | ${row.metrics.allCjk} | ${row.reason} |`);
  lines.push("", "### 截图目录（按子包统计张数）", "");
  lines.push("| 子包目录 | 图片张数 | 体积 |", "| --- | --- | --- |");
  for (const [group, stat] of [...imageGroups.entries()].sort()) {
    lines.push(`| \`${group}\` | ${stat.count} | ${(stat.bytes / 1024 / 1024).toFixed(1)} MiB |`);
  }
  lines.push("");
  lines.push("## 去重与版本甄别", "");
  for (const row of superseded) {
    lines.push(`- \`${row.sourcePath}\` → ${row.reason}`);
  }
  if (!superseded.length) lines.push("- 未发现被完整覆盖的文件");
  lines.push("");
  mkdirSync(path.dirname(outReport), { recursive: true });
  writeFileSync(outReport, lines.join("\n"), "utf8");

  console.log(`扫描文件 ${totalDocs}，图片 ${images.length}，忽略 ${skipped.length}`);
  console.log(`入库：笔记 ${notes.length} / 闪卡 ${flashcards.length} / 题目 ${questions.length}`);
  console.log(`去重：笔记 ${dedupStats.notes} / 闪卡 ${dedupStats.flashcards} / 题目 ${dedupStats.questions}；碎片卡片 ${dedupStats.fragments}；超集覆盖文件 ${superseded.length}`);
  console.log(`待 OCR PDF ${ocrPdf.length} 份，截图 ${images.length} 张`);
  console.log(`输出：${outJson}`);
  console.log(`报告：${outReport}`);
  return 0;
}

main(process.argv.slice(2)).then((code) => process.exit(code)).catch((error) => {
  console.error(`[build_zl_bundle] ${error?.stack ?? error}`);
  process.exit(1);
});
