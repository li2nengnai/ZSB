import { useWechatInboxStore } from "../../stores/wechatInbox";
import type { ExtractedBinaryDocument } from "./types";

const MAX_INFLATED_BYTES = 10 * 1024 * 1024;
const MAX_ZIP_ARCHIVE_BYTES = 80 * 1024 * 1024;
const MAX_ZIP_FILE_BYTES = 15 * 1024 * 1024;
const MAX_ZIP_EXTRACTED_BYTES = 40 * 1024 * 1024;
const MAX_ZIP_FILES = 24;
const utf8 = new TextDecoder();
const latin1 = new TextDecoder("latin1");
const imageTypes: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", heic: "image/heic",
};
const chatTextTypes = new Map(Object.entries({
  html: "text/html", htm: "text/html", txt: "text/plain", xml: "application/xml",
  json: "application/json", md: "text/markdown", csv: "text/csv",
}));
const documentTypes = new Map(Object.entries({
  pdf: "application/pdf", doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}));

type ImportFile = File | { name: string; bytes: Uint8Array; mime?: string };
type ExpandedFile = { name: string; bytes: Uint8Array; mime: string };

function fileExtension(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

async function fileBytes(file: ImportFile) {
  return "arrayBuffer" in file ? new Uint8Array(await file.arrayBuffer()) : file.bytes;
}

function encodeBase64(bytes: Uint8Array) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

export async function extractFromFile(file: ImportFile): Promise<ExtractedBinaryDocument> {
  const name = file.name;
  const ext = fileExtension(name);
  const result: ExtractedBinaryDocument = { kind: "text", file_name: name, ext, text: "", warnings: [] };
  try {
    if (ext === "zip") {
      const { files, warnings } = await expandZipArchive(file);
      const first = files.findIndex((entry) =>
        fileExtension(entry.name) !== "json" || !isZsbPackage(decodeText(entry.bytes)));
      const pending = files.filter((_, index) => index !== first);
      const inbox = useWechatInboxStore.getState();
      const available = Math.max(0, MAX_ZIP_FILES - inbox.pendingFiles.length);
      inbox.enqueueFiles(pending.slice(0, available).map(({ name, mime, bytes }) => ({
        name, mime, base64: encodeBase64(bytes), size_bytes: bytes.byteLength,
      })));
      if (pending.length > available) warnings.push(`导入队列已满，未加入 ${pending.length - available} 份 ZIP 文件。`);
      if (first === -1) {
        // The workbench imports ZSB packages from the original File object.
        result.warnings = [...warnings, "ZIP 内的 ZSB 题库包已加入队列。关闭此预览后逐份导入。"];
        return result;
      }
      const extracted = await extractFromFile(files[first]);
      return { ...extracted, warnings: [...warnings, ...extracted.warnings] };
    }
    const bytes = await fileBytes(file);
    if (Object.prototype.hasOwnProperty.call(imageTypes, ext)) {
      return { ...result, kind: "image", image_data_url: `data:${imageTypes[ext]};base64,${encodeBase64(bytes)}` };
    }
    if (ext === "docx") {
      result.text = await extractDocx(bytes);
    } else if (ext === "xlsx") {
      result.text = await extractXlsx(bytes);
    } else if (ext === "doc") {
      result.text = extractLegacyDoc(bytes, result.warnings);
    } else if (ext === "pdf") {
      result.text = await extractPdf(bytes, result.warnings);
    } else if (chatTextTypes.has(ext)) {
      result.text = decodeText(bytes).replace(/\r\n?/g, "\n");
      if (/^html?$/.test(ext)) result.text = htmlText(result.text);
      if (ext === "xml") result.text = extractChatXml(result.text);
      if (ext === "json" && isZsbPackage(result.text)) result.kind = "zsb_json";
      else if (name.toLowerCase().endsWith(".zsb.json")) result.warnings.push("文件不符合 .zsb.json 题库包格式，已按文本读取。");
      else if (ext === "json") result.text = extractChatJson(result.text) ?? result.text;
    } else {
      result.warnings.push(`不支持的文件类型：${ext || name}`);
      return result;
    }
    if (!result.text.trim() && result.warnings.length === 0) result.warnings.push("文件没有可提取的文本。");
  } catch (error) {
    result.warnings.push(`无法读取 ${name}：${error instanceof Error ? error.message : String(error)}`);
  }
  return result;
}

function decodeText(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  const text = utf8.decode(bytes);
  if (!text.includes("\ufffd")) return text;
  try {
    return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
  } catch {
    return text;
  }
}

function xmlText(xml: string, separator = "\n") {
  const tokens = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE\s+(?:[^>"'\[]|"[^"]*"|'[^']*'|\[[\s\S]*?\])*>|<\/?[\w:.-]+(?:[^>"']|"[^"]*"|'[^']*')*>|([^<]+)|</gi;
  let text = "";
  for (const [token, literal, body] of xml.matchAll(tokens)) {
    if (literal !== undefined) text += literal;
    else if (body !== undefined) text += decodeEntities(body);
    else if (/^<\/?[\w:.-]/.test(token)) text += separator;
  }
  return text.replace(/\n[ \t]*\n(?:\s*\n)*/g, "\n").trim();
}

function extractChatXml(xml: string) {
  const wrapped = xml.match(/<recorditem\b[^>]*>([\s\S]*?)<\/recorditem\s*>/i)?.[1].trim();
  const source = wrapped && /^(?:<!\[CDATA\[|&lt;)/i.test(wrapped) ? xmlText(wrapped, "") : xml;
  const record = source.match(/<recordinfo\b[^>]*>[\s\S]*<\/recordinfo\s*>/i)?.[0];
  const list = record?.match(/<datalist\b[^>]*>([\s\S]*?)<\/datalist\s*>/i)?.[1];
  if (!list) return xmlText(xml);

  const title = xmlText(record?.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] ?? "");
  const messages = [];
  for (const [, item] of list.matchAll(/<dataitem\b[^>]*>([\s\S]*?)<\/dataitem\s*>/gi)) {
    const fields = new Map<string, string>();
    for (const [, tag, content] of item.matchAll(/<(sourcename|sourcetime|datadesc|datatitle)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
      fields.set(tag.toLowerCase(), xmlText(content));
    }
    const heading = [fields.get("sourcename"), fields.get("sourcetime")].filter(Boolean).join(" ").replace(/\s+/g, " ");
    const body = [...new Set([fields.get("datatitle"), fields.get("datadesc")])].filter(Boolean).join("\n");
    if (body) messages.push(`[聊天记录]${heading ? " " + heading : ""}\n${body}`);
  }
  return messages.length ? [title || "聊天记录", ...messages].join("\n\n") : xmlText(xml);
}

const entities: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", middot: "·", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", times: "×", divide: "÷", le: "≤", ge: "≥", infin: "∞",
};

function decodeEntities(text: string) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] !== "#") return Object.prototype.hasOwnProperty.call(entities, name) ? entities[name] : entity;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "�";
  });
}

function htmlText(html: string) {
  return decodeEntities(html
    .replace(/<!--[\s\S]*?-->|<(head|script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(?:br|p|div|section|article|h[1-6]|li|ul|ol|tr|table|blockquote|pre|hr)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, "\n")
    .replace(/<\/t[dh]\s*>/gi, "\t")
    .replace(/<!doctype[^>]*>|<\/?[a-z][\w:-]*(?:[^>"']|"[^"]*"|'[^']*')*>/gi, ""))
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function isZsbPackage(text: string) {
  try {
    const value = JSON.parse(text);
    return value?.meta && typeof value.meta.title === "string" && value.meta.title.trim()
      && (value.schema_version ?? "1.0") === "1.0"
      && typeof value.exported_at === "string" && Number.isFinite(Date.parse(value.exported_at));
  } catch {
    return false;
  }
}

function extractChatJson(text: string) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const messages = Array.isArray(value) ? value : value?.messages;
  if (!Array.isArray(messages)) return undefined;
  const entries: string[] = [];
  for (const message of messages) {
    const body = typeof message === "string" ? message
      : [message?.content, message?.text, message?.message].find((field) => typeof field === "string" && field.trim());
    if (!body?.trim()) continue;
    const sender = [message?.sender, message?.nickname, message?.senderName]
      .find((field) => typeof field === "string" && field.trim());
    entries.push("[聊天记录]" + (sender ? " " + sender.replace(/\s+/g, " ").trim() : "") + "\n" + body.trim());
  }
  return entries.length ? ["聊天记录", ...entries].join("\n\n") : undefined;
}

function extractLegacyDoc(bytes: Uint8Array, warnings: string[]) {
  const sample = bytes.subarray(0, MAX_INFLATED_BYTES);
  const utf16 = new TextDecoder("utf-16le");
  const gbk = new TextDecoder("gbk");
  const extract = (decoded: string) => {
    const runs = decoded.matchAll(/[\u0020-\u007e\p{Script=Han}，。！？：；、（）《》「」“”‘’—…·%±×÷≤≥√∞\t\r\n]{4,}/gu);
    const paragraphs = new Set<string>();
    let score = 0;
    for (const [run] of runs) {
      for (const part of run.replace(/\r\n?/g, "\n").split("\n")) {
        const line = part.trim();
        const letters = line.match(/[A-Za-z\p{Script=Han}]/gu)?.length ?? 0;
        if (letters < 4 || letters * 2 < line.length || paragraphs.has(line)) continue;
        paragraphs.add(line);
        const separators = line.match(/[ ，。！？：；、]/g)?.length ?? 0;
        score += Math.min(letters, 100) + Math.min(separators, 12) * 8;
      }
    }
    return { text: [...paragraphs].join("\n"), score };
  };

  const bom = sample[0] === 0xff && sample[1] === 0xfe;
  const decoded = utf8.decode(sample);
  const candidates = bom ? [utf16.decode(sample)]
    : [decoded, utf16.decode(sample), utf16.decode(sample.subarray(1)), gbk.decode(sample)];
  const result = candidates.map(extract).reduce((best, candidate) => candidate.score > best.score ? candidate : best);
  const compound = sample[0] === 0xd0 && sample[1] === 0xcf && sample[2] === 0x11 && sample[3] === 0xe0;
  if (result.text.length < 24 || compound || sample.length < bytes.length) {
    warnings.push("旧版 .doc 仅提取可读文字，复杂排版或加密内容可能缺失。建议另存为 .docx 或 PDF 后重新导入。");
  }
  return result.text;
}

function zipFileName(bytes: Uint8Array, flags: number) {
  if (flags & 0x800) return utf8.decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030").decode(bytes);
  }
}

interface ZipEntry {
  name: string;
  size: number;
  flags: number;
  method: number;
  checksum: number;
  local: number;
  compressedSize: number;
  directory: boolean;
  symlink: boolean;
}

function readZipDirectory(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 22 - 65535)) {
    if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length) break;
    end--;
  }
  if (end < Math.max(0, bytes.length - 22 - 65535)) throw new Error("ZIP 目录缺失");
  const entries = u16(end + 10);
  const centralStart = u32(end + 16);
  const centralEnd = centralStart + u32(end + 12);
  if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== entries || centralEnd > end) {
    throw new Error("ZIP 中央目录无效");
  }
  const entriesByOrder: ZipEntry[] = [];
  let at = centralStart;
  for (let entry = 0; entry < entries; entry++) {
    if (at + 46 > centralEnd || u32(at) !== 0x02014b50) throw new Error("ZIP 条目无效");
    const flags = u16(at + 8), method = u16(at + 10), checksum = u32(at + 16);
    const compressedSize = u32(at + 20), size = u32(at + 24), local = u32(at + 42);
    const nameEnd = at + 46 + u16(at + 28);
    const attributes = u32(at + 38);
    const directory = !!(attributes & 0x10) || (attributes >>> 28) === 4;
    const symlink = (attributes >>> 28) === 10;
    const name = zipFileName(bytes.subarray(at + 46, nameEnd), flags);
    at = nameEnd + u16(at + 30) + u16(at + 32);
    if (at > centralEnd) throw new Error("ZIP 条目越界");
    entriesByOrder.push({ name, size, flags, method, checksum, local, compressedSize, directory, symlink });
  }

  async function read(entry: ZipEntry) {
    const { flags, local, method, compressedSize, size, checksum } = entry;
    if (flags & 1 || local + 30 > centralStart || u32(local) !== 0x04034b50
      || u16(local + 6) & 1 || method !== u16(local + 8)) {
      throw new Error("ZIP 本地条目无效或已加密");
    }
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start + compressedSize > centralStart) throw new Error("ZIP 数据越界");
    const compressed = bytes.subarray(start, start + compressedSize);
    if (method !== 0 && method !== 8) throw new Error("ZIP 压缩方式不受支持");
    const data = method === 0 ? compressed : await decompress(compressed, "deflate-raw", size);
    if (data.length !== size || crc32(data) !== checksum) throw new Error("ZIP 大小或 CRC 校验失败");
    return data;
  }
  return { entries: entriesByOrder, read };
}

export async function expandZipArchive(file: ImportFile): Promise<{ files: ExpandedFile[]; warnings: string[] }> {
  const size = "arrayBuffer" in file ? file.size : file.bytes.byteLength;
  if (size > MAX_ZIP_ARCHIVE_BYTES) throw new Error("ZIP 超过 80 MB 上限");
  const archive = readZipDirectory(await fileBytes(file));
  const extensions = new Set<string>();
  const unsupported = new Set<string>();
  const candidates = [];
  for (const entry of archive.entries) {
    const parts = entry.name.split(/[\\/]/);
    const name = parts[parts.length - 1];
    if (!name || entry.directory || entry.symlink) continue;
    const ext = fileExtension(name);
    extensions.add(ext || "无后缀");
    if (!parts[0] || entry.name.includes("\0") || parts.some((part) =>
      part === ".." || part.includes(":") || part === "__MACOSX" || part === ".DS_Store" || part.startsWith("._"))) continue;
    const textType = chatTextTypes.get(ext);
    const documentType = documentTypes.get(ext);
    const imageType = Object.prototype.hasOwnProperty.call(imageTypes, ext) ? imageTypes[ext] : undefined;
    const mime = textType ?? documentType ?? imageType;
    if (!mime) {
      unsupported.add(ext || "无后缀");
      continue;
    }
    candidates.push({ name, mime, entry, priority: textType ? 0 : documentType ? 1 : 2 });
  }
  candidates.sort((a, b) => a.priority - b.priority);

  const files: ExpandedFile[] = [];
  const warnings: string[] = [];
  let total = 0, limited = 0;
  for (const { name, mime, entry } of candidates) {
    if (files.length === MAX_ZIP_FILES || entry.size === 0 || entry.size > MAX_ZIP_FILE_BYTES
      || total + entry.size > MAX_ZIP_EXTRACTED_BYTES) {
      limited++;
      continue;
    }
    const bytes = await archive.read(entry);
    files.push({ name, mime, bytes });
    total += bytes.length;
  }
  if (!files.length) {
    throw new Error(`ZIP 内没有可导入文件（含文件后缀：${[...extensions].sort().join("、") || "无"}）。请确认文件格式和大小。`);
  }
  if (unsupported.size) warnings.push(`ZIP 已跳过不支持的文件类型：${[...unsupported].sort().join("、")}`);
  if (limited) warnings.push(`ZIP 已跳过 ${limited} 个空文件或超限文件（单份 15 MB、总计 40 MB、最多 24 份）`);
  return { files, warnings };
}

async function extractDocx(bytes: Uint8Array) {
  const archive = readZipDirectory(bytes);
  const document = archive.entries.find((entry) => entry.name === "word/document.xml");
  if (!document) throw new Error("DOCX 缺少 word/document.xml");
  if (document.size > MAX_INFLATED_BYTES) throw new Error("DOCX 解压超过 10 MB 上限");
  return wordText(utf8.decode(await archive.read(document)));
}

async function extractXlsx(bytes: Uint8Array) {
  const archive = readZipDirectory(bytes);
  const sheets = archive.entries.filter((entry) => /^xl\/worksheets\/sheet\d+\.xml$/.test(entry.name));
  if (!sheets.length) throw new Error("XLSX 缺少工作表");
  const shared = archive.entries.find((entry) => entry.name === "xl/sharedStrings.xml");
  const parts = shared ? [shared, ...sheets] : sheets;
  if (parts.reduce((sum, entry) => sum + entry.size, 0) > MAX_INFLATED_BYTES) {
    throw new Error("XLSX 解压超过 10 MB 上限");
  }
  const stringXml = shared ? utf8.decode(await archive.read(shared)) : "";
  const strings = [...stringXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(([, item]) => xmlText(item, ""));
  const lines: string[] = [];
  for (const sheet of sheets) {
    const xml = utf8.decode(await archive.read(sheet));
    for (const [, row] of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const [, attrs, body] of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const value = body === undefined ? "" : xmlText(body.replace(/<f\b[^>]*>[\s\S]*?<\/f>/g, ""), "");
        cells.push(/\bt=(["'])s\1/.test(attrs) && value ? strings[Number(value)] ?? "" : value);
      }
      if (cells.some(Boolean)) lines.push(cells.join("\t"));
    }
  }
  return lines.join("\n");
}

function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

function wordText(xml: string) {
  const document = xml.match(/<(?:([\w.-]+):)?document\b/);
  if (!document) throw new Error("DOCX 文档 XML 无效");
  const prefix = document[1] ? document[1].replace(/\./g, "\\.") + ":" : "";
  const token = new RegExp(`<${prefix}t(?:\\s[^>]*)?>([\\s\\S]*?)</${prefix}t\\s*>|<${prefix}(tab|br|cr)\\b[^>]*/>|<(/?)${prefix}(p|tc|tr)\\b[^>]*>`, "g");
  const lines: string[] = [];
  const rows: { cells: string[]; paragraphs: string[] }[] = [];
  let paragraph = "";
  for (const [, text, control, closing, tag] of xml.matchAll(token)) {
    const row = rows[rows.length - 1];
    if (text !== undefined) paragraph += decodeEntities(text);
    else if (control) paragraph += control === "tab" ? "\t" : "\n";
    else if (tag === "p" && closing) {
      (row?.paragraphs ?? lines).push(paragraph);
      paragraph = "";
    } else if (tag === "tc" && closing && row) {
      row.cells.push(row.paragraphs.join("\n"));
      row.paragraphs.length = 0;
    } else if (tag === "tr" && !closing) {
      rows.push({ cells: [], paragraphs: [] });
    } else if (tag === "tr" && row) {
      rows.pop();
      (rows[rows.length - 1]?.paragraphs ?? lines).push(row.cells.join("\t"));
    }
  }
  return lines.join("\n").trim();
}

async function decompress(bytes: Uint8Array, format: "deflate" | "deflate-raw", limit: number) {
  let stream: DecompressionStream | undefined;
  if (typeof DecompressionStream !== "undefined") {
    try {
      stream = new DecompressionStream(format);
    } catch {
      // Older WebKit versions expose DecompressionStream without deflate-raw.
    }
  }
  if (!stream) return format === "deflate" ? inflateZlib(bytes, limit) : inflateRaw(bytes, limit);
  const reader = new Blob([Uint8Array.from(bytes)]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error("解压超过声明大小或允许上限");
    }
    chunks.push(value);
  }
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function inflateZlib(bytes: Uint8Array, limit: number) {
  const header = (bytes[0] << 8) | bytes[1];
  if (bytes.length < 6 || (bytes[0] & 15) !== 8 || (bytes[0] >> 4) > 7 || header % 31 || (bytes[1] & 32)) {
    throw new Error("无效的 zlib 流");
  }
  const output = inflateRaw(bytes.subarray(2, -4), limit);
  let a = 1, b = 0;
  for (const value of output) {
    a = (a + value) % 65521;
    b = (b + a) % 65521;
  }
  const checksum = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(bytes.length - 4);
  if (((b << 16 | a) >>> 0) !== checksum) throw new Error("zlib 校验失败");
  return output;
}

const lengthBases = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const codeLengthOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function huffman(lengths: number[]) {
  const counts = Array<number>(16).fill(0);
  for (const length of lengths) if (length) counts[length]++;
  const first = counts.map(() => 0);
  for (let bits = 1; bits <= 15; bits++) {
    first[bits] = (first[bits - 1] + counts[bits - 1]) << 1;
    if (first[bits] + counts[bits] > 1 << bits) throw new Error("无效的 DEFLATE Huffman 树");
  }
  const codes = new Map<number, number>();
  lengths.forEach((length, symbol) => {
    if (length) codes.set((1 << length) | first[length]++, symbol);
  });
  return codes;
}

const fixedLiterals = huffman(Array.from({ length: 288 }, (_, symbol) => symbol < 144 ? 8 : symbol < 256 ? 9 : symbol < 280 ? 7 : 8));
const fixedDistances = huffman(Array<number>(32).fill(5));

function inflateRaw(bytes: Uint8Array, limit: number) {
  let offset = 0, pending = 0, available = 0, size = 0;
  let output = new Uint8Array(Math.min(limit, 4096));
  function read(bits: number) {
    while (available < bits) {
      if (offset >= bytes.length) throw new Error("DEFLATE 数据截断");
      pending |= bytes[offset++] << available;
      available += 8;
    }
    const value = pending & ((1 << bits) - 1);
    pending >>>= bits;
    available -= bits;
    return value;
  }
  function symbol(tree: Map<number, number>) {
    let code = 1;
    for (let bits = 1; bits <= 15; bits++) {
      code = (code << 1) | read(1);
      const value = tree.get(code);
      if (value !== undefined) return value;
    }
    throw new Error("无效的 DEFLATE Huffman 编码");
  }
  function reserve(length: number) {
    if (size + length > limit) throw new Error("解压超过声明大小或允许上限");
    if (size + length <= output.length) return;
    const next = new Uint8Array(Math.min(limit, Math.max(size + length, output.length * 2)));
    next.set(output);
    output = next;
  }
  let last: number;
  do {
    last = read(1);
    const type = read(2);
    if (type === 0) {
      read(available % 8);
      const length = read(16);
      if ((length ^ 0xffff) !== read(16)) throw new Error("无效的 DEFLATE 数据块长度");
      reserve(length);
      for (let i = 0; i < length; i++) output[size++] = read(8);
      continue;
    }
    if (type === 3) throw new Error("不支持的 DEFLATE 数据块");
    let literals = fixedLiterals, distances = fixedDistances;
    if (type === 2) {
      const literalCount = read(5) + 257, distanceCount = read(5) + 1, codeCount = read(4) + 4;
      const alphabet = Array<number>(19).fill(0);
      for (let i = 0; i < codeCount; i++) alphabet[codeLengthOrder[i]] = read(3);
      const tree = huffman(alphabet);
      const lengths: number[] = [];
      while (lengths.length < literalCount + distanceCount) {
        const code = symbol(tree);
        if (code < 16) lengths.push(code);
        else {
          const previous = code === 16 ? lengths[lengths.length - 1] : 0;
          const repeat = code === 18 ? 11 + read(7) : 3 + read(code === 16 ? 2 : 3);
          if (previous === undefined || lengths.length + repeat > literalCount + distanceCount) {
            throw new Error("无效的 DEFLATE 重复编码");
          }
          for (let i = 0; i < repeat; i++) lengths.push(previous);
        }
      }
      literals = huffman(lengths.slice(0, literalCount));
      distances = huffman(lengths.slice(literalCount));
    }
    while (true) {
      const code = symbol(literals);
      if (code === 256) break;
      if (code < 256) {
        reserve(1);
        output[size++] = code;
        continue;
      }
      const index = code - 257;
      if (index >= lengthBases.length) throw new Error("无效的 DEFLATE 长度编码");
      const length = lengthBases[index] + read(index === 28 ? 0 : Math.max(0, (index >> 2) - 1));
      const distanceCode = symbol(distances);
      if (distanceCode > 29) throw new Error("无效的 DEFLATE 距离编码");
      const extra = Math.max(0, (distanceCode >> 1) - 1);
      const distance = (distanceCode < 4 ? distanceCode : ((2 + (distanceCode & 1)) << extra)) + 1 + read(extra);
      if (distance > size) throw new Error("无效的 DEFLATE 回溯距离");
      reserve(length);
      for (let i = 0; i < length; i++, size++) output[size] = output[size - distance];
    }
  } while (!last);
  return output.subarray(0, size);
}

async function extractPdf(bytes: Uint8Array, warnings: string[]) {
  const pdf = latin1.decode(bytes);
  if (!pdf.startsWith("%PDF-")) throw new Error("PDF 文件头无效");
  const streams = /\b\d+\s+\d+\s+obj\s*(<<(?:(?!\bendobj\b)[\s\S])*?>>)\s*stream(?:\r\n|\n|\r)/g;
  const pages: string[] = [];
  let remaining = MAX_INFLATED_BYTES;
  let unreadable = false;
  for (let match = streams.exec(pdf); match; match = streams.exec(pdf)) {
    const [, dictionary] = match;
    const start = streams.lastIndex;
    const length = dictionary.match(/\/Length\s+(\d+)\b(?!\s+\d+\s+R)/)?.[1];
    let end = length === undefined ? -1 : start + Number(length);
    if (end < start || !/^\s*endstream\b/.test(pdf.slice(end, end + 32))) {
      end = pdf.indexOf("endstream", start);
      if (end === -1) { unreadable = true; break; }
      if (bytes[end - 1] === 10) end--;
      if (bytes[end - 1] === 13) end--;
    }
    streams.lastIndex = end;
    if (/\/Subtype\s*\/Image\b|\/Type\s*\/(?:ObjStm|XRef)\b/.test(dictionary)) continue;
    const filter = dictionary.match(/\/Filter\s*(\[[^\]]*\]|\/\w+)/)?.[1];
    if (filter && !/^(?:\[\s*)?\/(?:FlateDecode|Fl)(?:\s*\])?$/.test(filter)) {
      unreadable = true;
      continue;
    }
    try {
      const raw = bytes.subarray(start, end);
      const content = filter ? await decompress(raw, "deflate", remaining) : raw;
      if (content.length > remaining) throw new Error("PDF 文本流超过 10 MB 上限");
      remaining -= content.length;
      const text = pdfText(latin1.decode(content), content);
      if (text) pages.push(text);
    } catch {
      unreadable = true;
    }
  }
  if (unreadable) warnings.push("部分 PDF 内容流无法解析，原因可能是压缩格式不受支持、文件损坏或超过 10 MB 上限。");
  if (!pages.length) warnings.push("PDF 未提取到文字，可能是扫描版或使用了自定义字体编码。可将页面转为图片后启用 AI OCR。");
  return pages.join("\n\n");
}

function pdfText(stream: string, bytes: Uint8Array) {
  const tokens = /%[^\r\n]*|\s+|\/[^\s()[\]<>/%]+|<[^<>]*>|<<|>>|[()[\]<>'"]|[^\s()[\]<>/%'"]+|[/%]/g;
  const lines: string[] = [];
  let inText = false, line = "", operand: string | undefined;
  let pieces: string[] | undefined;
  function newLine() {
    if (line.trim()) lines.push(line.trim());
    line = "";
  }
  for (let match = tokens.exec(stream); match; match = tokens.exec(stream)) {
    const token = match[0];
    if (/^[%\s]/.test(token)) continue;
    if (token === "(") {
      const literal = pdfLiteral(bytes, tokens.lastIndex);
      tokens.lastIndex = literal.end;
      if (inText) operand = pdfString(literal.bytes);
    } else if (token.startsWith("<") && token.endsWith(">") && /^<[\da-f\s]*>$/i.test(token)) {
      if (inText) {
        const hex = token.slice(1, -1).replace(/\s/g, "");
        operand = pdfString(Uint8Array.from((hex.length % 2 ? hex + "0" : hex).match(/../g) ?? [], (pair) => parseInt(pair, 16)));
      }
    } else if (token === "BT") {
      inText = true;
      operand = undefined;
      pieces = undefined;
    } else if (inText) {
      if (token === "[") pieces = [];
      else if (token === "ET") { newLine(); inText = false; }
      else if (token === "TJ") {
        line += pieces?.join("") ?? "";
        pieces = undefined;
      }
      else if (token === "Tj" || token === "'" || token === '"') {
        if (token !== "Tj") newLine();
        line += operand ?? "";
      } else if (/^(T\*|Td|TD|Tm)$/.test(token)) newLine();
      else if (pieces && /^-\d+(?:\.\d+)?$/.test(token) && Number(token) <= -120) pieces.push(" ");
      if (token !== "]") operand = undefined;
    }
    if (pieces && operand !== undefined) {
      pieces.push(operand);
      operand = undefined;
    }
  }
  return lines.join("\n");
}

function pdfLiteral(input: Uint8Array, start: number) {
  const bytes: number[] = [];
  let depth = 1, end = start;
  while (end < input.length && depth) {
    const byte = input[end++];
    if (byte === 92) {
      const escaped = input[end++];
      if (escaped === 10 || escaped === 13) {
        if (escaped === 13 && input[end] === 10) end++;
      } else if (escaped >= 48 && escaped <= 55) {
        let octal = escaped - 48;
        for (let digit = 1; digit < 3 && input[end] >= 48 && input[end] <= 55; digit++) octal = octal * 8 + input[end++] - 48;
        bytes.push(octal & 255);
      } else {
        const control = "nrtbf".indexOf(String.fromCharCode(escaped));
        bytes.push(control === -1 ? escaped : [10, 13, 9, 8, 12][control]);
      }
    } else {
      if (byte === 40) depth++;
      if (byte === 41) depth--;
      if (depth) bytes.push(byte);
    }
  }
  return { bytes: Uint8Array.from(bytes), end };
}

function pdfString(bytes: Uint8Array) {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}
