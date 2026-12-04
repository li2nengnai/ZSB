import { enrichQuestionTags } from "../patternTagging";
import type {
  WechatDraftFlashcard, WechatDraftNote, WechatDraftQuestion, WechatImportDraft,
  WechatSourceKind, WechatSubjectCode,
} from "./types";

const subjects: [WechatSubjectCode, RegExp][] = [
  ["politics", /马克思主义|毛泽东思想|习近平|中国特色社会主义|唯物主义|唯物辩证法|社会主义|生产力|生产关系|新民主主义|党的领导|人民民主|认识论|政治(?:理论)?|实践与认识|改革开放/g],
  ["english", /英语|单词|词汇|语法|时态|从句|虚拟语气|介词|英译汉|汉译英|完形填空|\b(?:vocabulary|grammar|tense|synonym|clause|adjective|preposition|subjunctive|translate)\b/gi],
  ["math1", /高等数学|高数|极限|导数|微分|积分|级数|矩阵|行列式|洛必达|泰勒|函数连续|偏导|梯度|无穷小|概率分布|\blim\s*[_({]|∫/gi],
  ["it_intro", /信息导论|信息技术|计算机|数据结构|操作系统|数据库|二进制|十六进制|子网|编程|路由器|算法|网络协议|云计算|\b(?:CPU|HTML|SQL|TCP|IP|RAM|HTTP|Python|Excel)\b/gi],
];

export function detectSubjectCode(text: string): WechatSubjectCode {
  return detectSubject(text) ?? "politics";
}

function detectSubject(text: string): WechatSubjectCode | undefined {
  let best: WechatSubjectCode | undefined;
  let score = 0;
  for (const [subject, pattern] of subjects) {
    const weight = [...text.matchAll(pattern)].reduce((sum, [word]) => sum + Math.min(word.length, 6), 0);
    if (weight > score) {
      best = subject;
      score = weight;
    }
  }
  if (score === 0 && /\b[a-z]+\s+[-–—]\s+[\u3400-\u9fff]/i.test(text)) return "english";
  return best;
}

const senderLine = /^(?:(?:.{1,48}?\s+)?20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?\s+\d{1,2}:\d{2}(?::\d{2})?\s*[:：]?|\[20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?\](?:\s+.{1,48})?)$/;
const mediaLine = /^[\[【](?:图片|语音|视频|表情|动画表情|文件|链接|位置|撤回消息|小程序)(?:[:：][^\]】]*)?[\]】]$/;
const divider = /^(?:[-—─═=\s]{2,}(?:微信收藏|微信聊天记录|聊天记录|收藏)[:：]?[-—─═=\s]*|[—─═]{4,})$/;
const chatTitle = /^(?:「)?(?:.{1,72}的)?聊天记录(?:」)?$/;
const nestedChat = /^\[(?:聊天记录|合并转发)\]/;
const shortSender = /^[^:：]{1,48}?\s+(?:(?:今天|昨天|\d{1,2}月\d{1,2}日)\s+)?\d{1,2}:\d{2}(?::\d{2})?\s*[:：]?$/;
const senderName = /^([^:：#|[\]【】\d][^:：|[\]【】]{0,23})\s*[:：]$/;
const quoteDivider = /^(?:[-—]\s*){4,}$/;
const dateDivider = /^[-—─═]{2,}\s*(?:今天|昨天|(?:\d{4}年)?\d{1,2}月\d{1,2}日)\s*[-—─═]{2,}$/;
const noiseMessage = /^(?:收到(?:了)?|好(?:的)?|谢谢(?:老师)?|感谢(?:老师)?|(?:老师)?辛苦(?:了)?|明白了|打卡|哈{2,}|ok|[0-9]{1,2}|[\[【](?:动画)?表情[\]】])[\s。！!~～]*$/i;
const fileSuffix = /\.(?:docx?|pdf|txt|md|csv|xlsx?|html?|json|png|jpe?g|webp|heic|pptx?|zip|rar|7z)(?![\p{L}\p{N}_.])/u.source;
const taggedFile = new RegExp(/[\[【]文件[\]】]\s*/u.source
  + "(" + /[^\r\n<>:"/\\|?*]{1,180}?/u.source + fileSuffix + ")", "giu");
const bareFile = new RegExp("(" + /[\p{L}\p{N}_][-\p{L}\p{N}_.()（）]{0,179}/u.source + fileSuffix + ")", "giu");

function isChatSender(line: string) {
  const name = line.match(senderName)?.[1].trim();
  return senderLine.test(line) || shortSender.test(line)
    || !!name && !namedType.test(line) && !looksLikeCard(line)
      && !/^(?:Q\d*|A\d*|问|问题|答|回答|概念|单词|词汇|术语|解释|释义|定义|[A-HＡ-Ｈ])$/i.test(name)
      && !metadata.test(name);
}

function cleanText(text: string) {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")
    .split("\n").map((line) => line.trimEnd())
    .filter((line) => ![senderLine, mediaLine, divider].some((pattern) => pattern.test(line.trim())))
    .join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function parseMergedChat(text: string, forced: boolean) {
  const lines = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const messages: string[] = [];
  let body: string[] = [];
  let senderCount = 0, hasChatMarker = forced;
  const finish = () => {
    const message = body.join("\n").trim();
    if (message) messages.push(message);
    body = [];
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    if (chatTitle.test(line) || nestedChat.test(line)) {
      if (chatTitle.test(line) && !hasChatMarker && !senderCount) body = [];
      else finish();
      hasChatMarker = true;
    } else if (isChatSender(line)) {
      finish();
      senderCount++;
    } else if (/^「[^：:」]+[：:].*」$/.test(line) && quoteDivider.test(lines[index + 1]?.trim() ?? "")) {
      finish();
      hasChatMarker = true;
      index++;
    } else if (!quoteDivider.test(line) && !dateDivider.test(line) && !/^\[引用\s.+\]$/.test(line)) {
      body.push(lines[index]);
    }
  }
  finish();
  if (!hasChatMarker && senderCount < 2) return undefined;

  const mentionedFiles = new Set<string>();
  let filteredNoise = 0;
  const studyMessages: string[] = [];
  for (const message of messages) {
    if (message.split(/[，,、]/).every((part) => noiseMessage.test(part.trim()))) {
      filteredNoise++;
      continue;
    }
    const withoutTaggedFiles = message.replace(taggedFile, (_, file: string) => {
      mentionedFiles.add(file.trim());
      return "";
    });
    for (const [, file] of withoutTaggedFiles.matchAll(bareFile)) {
      mentionedFiles.add(file.replace(/^(?:请查收|请参考|参见|见)(?=.{2,}\.)/, ""));
    }
    const cleaned = cleanText(withoutTaggedFiles);
    if (cleaned && !mentionedFiles.has(cleaned)) studyMessages.push(cleaned);
  }
  return { studyMessages, mentionedFiles: [...mentionedFiles], messageCount: messages.length, filteredNoise };
}

function splitChatTopics(messages: string[], fallback: WechatSubjectCode) {
  const blocks: { subject?: WechatSubjectCode; messages: string[] }[] = [{ messages: [] }];
  let current = blocks[0];
  for (const message of messages) {
    const subject = detectSubject(message);
    if (subject && current.subject && subject !== current.subject) {
      current = { subject, messages: [] };
      blocks.push(current);
    }
    current.subject ??= subject;
    current.messages.push(message);
  }
  return blocks.map((block) => ({ subject: block.subject ?? fallback, text: block.messages.join("\n\n") }));
}

const numbered = /^(?:题\s*)?(?:[【（(]\d{1,4}[】）)]|\d{1,4}[.．、)）](?!\d))\s*(.+)$/;
const option = /([A-HＡ-Ｈ])[.．、:：)）]\s*/g;
const inlineField = /[【\[]?(参考答案|正确答案|答案|参考解析|答案解析|试题解析|解析|解答)(?:[】\]]\s*[:：]?|\s*[:：])\s*/g;
const answerKeys = /^[\s(（]*([A-H](?:[\s,、;；/和及]*[A-H])*)(?![A-Z\d])/;
const questionTypes = {
  单选题: "single", 多选题: "multiple", 判断题: "judge", 填空题: "fill", 简答题: "essay",
  论述题: "essay", 计算题: "calc", 解答题: "calc",
} as const;
type NamedQuestionType = keyof typeof questionTypes;
const namedType = /^(?:(?:第[一二三四五六七八九十\d]+[、.．部分]*|[一二三四五六七八九十]+[、.．])\s*)?[【\[(（]?(单选(?:题)?|多选(?:题)?|判断题|填空题|简答题|论述题|计算题|解答题)(?:\s*\d+(?=[】\])）]))?[】\])）]?\s*[:：、]?\s*(.*)$/;

function stripMarkup(line: string) {
  return line.trim().replace(/^(?:(?:#{1,6}|>|[-*+])\s+)+/, "")
    .replace(/^(?:\*\*|__)(.+?)(?:\*\*|__)([:：]?)/, "$1$2");
}

function looksLikeCard(line: string) {
  return /^(?:Q\d*|问|问题|概念|单词|词汇|术语|定义)\s*[:：]|^.{1,80}\s*::/i.test(line);
}

function fieldMarkers(line: string) {
  return Array.from(line.matchAll(inlineField)).filter((match) =>
    !match.index || /^[【\[]/.test(match[0]) || /[\s\u3400-\u9fffA-HＡ-Ｈ√×。！？）)]/.test(line[match.index - 1]));
}

function optionMarkers(line: string) {
  return Array.from(line.matchAll(option)).filter((match) =>
    !match.index || /[\s\u3400-\u9fff。！？）)]/.test(line[match.index - 1]));
}

function extractQuestions(lines: string[], subject: WechatSubjectCode, source: string) {
  const questions: WechatDraftQuestion[] = [];
  const used = new Set<number>();
  let sectionType: WechatDraftQuestion["q_type"] | undefined;
  let block: { type?: WechatDraftQuestion["q_type"]; entries: { line: string; index: number }[] } | undefined;

  function finish() {
    if (!block) return;
    const stem: string[] = [], answers: string[] = [], analysis: string[] = [];
    const options: Record<string, string> = {};
    let field: "stem" | "answer" | "analysis" = "stem";
    let currentOption = "";
    for (const { line } of block.entries) {
      const fields = fieldMarkers(line).map((match) =>
        ({ index: match.index, marker: match[1], length: match[0].length }));
      fields.push({ index: line.length, marker: "", length: 0 });
      let start = 0;
      for (const match of fields) {
        const part = line.slice(start, match.index).trim();
        if (part) {
          if (field === "answer") answers.push(part);
          else if (field === "analysis") analysis.push(part);
          else {
            const markers = optionMarkers(part);
            const intro = part.slice(0, markers[0]?.index ?? part.length).trim();
            if (intro) {
              if (currentOption) options[currentOption] += "\n" + intro;
              else stem.push(intro);
            }
            markers.forEach((marker, index) => {
              currentOption = marker[1].normalize("NFKC");
              options[currentOption] = part.slice(marker.index + marker[0].length, markers[index + 1]?.index).trim();
            });
          }
        }
        if (match.marker) field = match.marker.includes("解析") ? "analysis" : "answer";
        start = match.index + match.length;
      }
    }
    const stemText = stem.join("\n").trim();
    const rawAnswer = answers.join("\n").trim();
    const judge = rawAnswer.replace(/^[（(\s]+|[)）.。！!\s]+$/g, "").toLowerCase();
    const truth = /^(?:正确|对|是|true|t|√|✓)$/.test(judge);
    const falsehood = /^(?:错误|错|否|false|f|×|✗|x)$/.test(judge);
    let qType = block.type;
    let answer: Record<string, unknown> | undefined;
    if (Object.keys(options).length >= 2 && (!qType || qType === "single" || qType === "multiple")) {
      qType ??= "single";
      const keys = rawAnswer.normalize("NFKC").toUpperCase().match(answerKeys)?.[1].match(/[A-H]/g);
      const unique = [...new Set(keys ?? [])];
      if (unique.length && unique.every((key) => !!options[key])) {
        qType = qType === "multiple" || unique.length > 1 ? "multiple" : "single";
        answer = { correct: qType === "multiple" ? unique : unique[0] };
      }
    } else if ((qType === "judge" || !qType) && (truth || falsehood)) {
      qType = "judge";
      answer = { correct: truth };
    } else if (rawAnswer && (qType === "fill" || !qType && /_{2,}|＿{2,}/.test(stemText))) {
      qType = "fill";
      const blanks = rawAnswer.split(/\s*[;；]\s*/).map((blank) =>
        ({ acceptable: blank.split(/\s*[／/]\s*/).filter(Boolean) })).filter((blank) => blank.acceptable.length);
      if (blanks.length) answer = { blanks };
    } else if (rawAnswer && (qType === "essay" || qType === "calc")) {
      answer = { reference_md: rawAnswer };
    }
    if (qType && stemText) {
      const analysisMd = analysis.join("\n");
      questions.push({
        temp_id: "question-" + (questions.length + 1), selected: true, subject_code: subject, source_ref: source,
        q_type: qType, stem_md: stemText, options_json: Object.keys(options).length ? options : null,
        answer_json: answer ?? {}, analysis_md: analysisMd, difficulty: 3,
        tags: enrichQuestionTags([], { subjectCode: subject, stemMd: stemText, analysisMd }),
      });
      for (const { index } of block.entries) used.add(index);
    }
    block = undefined;
  }

  lines.forEach((raw, index) => {
    let line = stripMarkup(raw);
    if (!line) return;
    const typeHeading = line.match(namedType);
    if (typeHeading) {
      finish();
      const label = typeHeading[1];
      sectionType = questionTypes[(label.endsWith("题") ? label : label + "题") as NamedQuestionType];
      line = typeHeading[2].replace(/^[（(][^）)]*[）)]\s*$/, "");
      if (!line) return;
    }
    const number = line.match(numbered);
    if (number || typeHeading) {
      finish();
      block = { type: sectionType, entries: [{ line: number?.[1] ?? line, index }] };
    } else if (/^#{1,6}\s/.test(raw.trim()) || looksLikeCard(line)) {
      finish();
      sectionType = undefined;
    } else if (block) {
      const last = block.entries[block.entries.length - 1];
      if (index - last.index > 1 && !fieldMarkers(line).length && !optionMarkers(line).length
        && block.entries.some((entry) => fieldMarkers(entry.line).length)) {
        finish();
      } else block.entries.push({ line, index });
    }
  });
  finish();
  return { questions, used };
}

const questionCard = /^(?:Q\d*|问|问题)\s*[:：]\s*(.+)$/i;
const answerCard = /^(?:A\d*|答|回答)\s*[:：]\s*(.+)$/i;
const labeledPair = /^(概念|单词|词汇|术语)\s*[:：]\s*(.+)$/;
const pair = /^(.{1,80}?)\s*(::|：|:(?!\/)|\s+[-–—]\s+)\s*(.+)$/;
const metadata = /^(?:答案|解析|参考答案|说明|标题|来源|群聊名称|导出时间|整理时间|收藏时间|整理人|备注|注意(?:区分)?|重点|易错(?:点)?|易混(?:点)?|重要|提示|复习提示|使用提醒|考点|口诀|记忆法|三步口诀|一句话记忆|适用型别|背诵顺序建议)$/;

function extractFlashcards(lines: string[], used: Set<number>, subject: WechatSubjectCode, source: string) {
  const cards: WechatDraftFlashcard[] = [];
  const seen = new Set<string>();
  let front = "";
  let pendingType: WechatDraftFlashcard["card_type"] = "basic";
  const add = (rawFront: string, rawBack: string, card_type: WechatDraftFlashcard["card_type"]) => {
    const front_md = rawFront.trim(), back_md = rawBack.trim();
    const key = JSON.stringify([front_md, back_md].map((value) => value.normalize("NFKC").replace(/\s+/g, " ").toLowerCase()));
    if (!front_md || !back_md || seen.has(key)) return;
    seen.add(key);
    cards.push({
      temp_id: "flashcard-" + (cards.length + 1), selected: true, subject_code: subject, source_ref: source,
      card_type, front_md, back_md, mnemonic_hint: "", tags: [],
    });
  };
  let table = false;
  lines.forEach((raw, index) => {
    if (used.has(index)) { front = ""; return; }
    const line = stripMarkup(raw).replace(/^【\d{1,4}】\s*/, "");
    if (!line) { table = false; return; }
    if (line.startsWith("|") && line.endsWith("|")) {
      const cells = line.slice(1, -1).split("|").map((cell) => cell.trim());
      const next = lines[index + 1]?.trim() ?? "";
      if (/^\|(?:\s*:?-{3,}:?\s*\|){2,}$/.test(next)) {
        table = /^(?:概念|术语|单词|词汇|常见形式)$/.test(cells[0]);
      } else if (table && cells.length >= 2 && !/^:?-{3,}:?$/.test(cells[0])) {
        add(cells[0], cells[1], "pair");
      }
      return;
    }
    table = false;
    const question = line.match(questionCard);
    const answer = line.match(answerCard);
    const labeled = line.match(labeledPair);
    if (question) {
      const inline = question[1].match(/^(.+?)\s+(?:A\d*|答|回答)\s*[:：]\s*(.+)$/i);
      if (inline) {
        add(inline[1], inline[2], "basic");
        front = "";
      } else {
        front = question[1];
        pendingType = "basic";
      }
    } else if (answer || /^(?:解释|释义|定义)\s*[:：]/.test(line)) {
      if (front) add(front, answer?.[1] ?? line.replace(/^[^:：]+[:：]\s*/, ""), pendingType);
      front = "";
    } else if (labeled) {
      const entry = labeled[2].match(pair);
      pendingType = /单词|词汇/.test(labeled[1]) ? "vocab" : "pair";
      if (entry) {
        add(entry[1], entry[3], pendingType);
        front = "";
      } else {
        front = labeled[2];
      }
    } else {
      const entry = line.match(pair);
      if (entry && !metadata.test(entry[1].trim()) && !/^[#\d【\[（(]|[=|]/.test(entry[1])
        && (!/[-–—]/.test(entry[2]) || /\p{Script=Han}/u.test(entry[3]))) {
        add(entry[1], entry[3], /^[a-z][a-z -]*$/i.test(entry[1]) && /[-–—]/.test(entry[2]) ? "vocab" : "pair");
      }
      front = "";
    }
  });
  return cards;
}

function extractNotes(text: string, subject: WechatSubjectCode, source: string, hasImage: boolean) {
  const notes: WechatDraftNote[] = [];
  const noteText = text || (hasImage ? "图片暂无可用文本。可手动补充内容，或启用 AI OCR。" : "未提取到正文。可编辑此笔记补充内容。");
  const heading = /^\s*(?:#{1,6}\s+\S|(?:第[一二三四五六七八九十\d]+[章节部分]|[一二三四五六七八九十]+[、．.])\s*\S)/;
  let chunk: string[] = [];
  let length = 0;

  function finish() {
    const raw = chunk.join("\n").trim();
    chunk = [];
    length = 0;
    if (!raw) return;
    const annotations_json: WechatDraftNote["annotations_json"] = [];
    const confusable_pairs_json: WechatDraftNote["confusable_pairs_json"] = [];
    for (const match of raw.matchAll(/\*\*([^*\n]+)\*\*|(?:^|\n)\s*(重点|注意|重要|易混(?:点)?|易错(?:点)?|考点)[：:][ \t]*([^\n]+)/g)) {
      const label = match[2] ?? "重点";
      const value = match[1] ?? match[3].trim();
      if (!value) continue;
      const start = match.index + match[0].indexOf(value, match[2] ? match[0].indexOf(match[2]) + match[2].length : 0);
      if (!annotations_json.some((item) => start < item.end && start + value.length > item.start)) {
        annotations_json.push({ kind: label.startsWith("易") ? "bracket" : "underline", start, end: start + value.length, text: value, label });
      }
      if (label.startsWith("易")) {
        const [concept, detail] = value.split(/[：:]/, 2);
        confusable_pairs_json.push({ attr: label, concept: detail ? concept.trim() : value, note: detail?.trim() || value });
      }
    }
    const first = stripMarkup(raw.split("\n", 1)[0]);
    notes.push({
      temp_id: "note-" + (notes.length + 1), selected: true, subject_code: subject, source_ref: source,
      title: (heading.test(raw) || text ? first : source || "微信资料").slice(0, 60) || "微信资料",
      raw_text_md: raw, annotations_json, confusable_pairs_json,
    });
  }

  for (const line of noteText.split("\n")) {
    if (length && (heading.test(line) || length + line.length > 1800 && /\S/.test(line))) finish();
    // A single long WeChat message may have no line breaks.
    const characters = line.length > 1800 ? Array.from(line) : [];
    if (characters.length) {
      for (let offset = 0; offset < characters.length; offset += 1800) {
        if (offset) finish();
        const part = characters.slice(offset, offset + 1800).join("");
        chunk.push(part);
        length += part.length + 1;
      }
    } else {
      chunk.push(line);
      length += line.length + 1;
    }
  }
  finish();
  return notes;
}

export function parseWechatTextToDraft(input: {
  text: string;
  source_kind: WechatSourceKind;
  source_name: string;
  subject_override?: WechatSubjectCode;
  image_data_url?: string;
}): WechatImportDraft {
  const merged = parseMergedChat(input.text, input.source_kind === "merged_chat");
  const text = merged ? merged.studyMessages.join("\n\n") : cleanText(input.text);
  const subject = input.subject_override ?? detectSubjectCode(text);
  const topics = !input.subject_override && merged && merged.studyMessages.length > 1
    ? splitChatTopics(merged.studyMessages, subject)
    : [{ text, subject }];
  const notes: WechatDraftNote[] = [], flashcards: WechatDraftFlashcard[] = [], questions: WechatDraftQuestion[] = [];
  for (const topic of topics) {
    const lines = topic.text.split("\n");
    const parsed = extractQuestions(lines, topic.subject, input.source_name);
    notes.push(...extractNotes(topic.text, topic.subject, input.source_name, !!input.image_data_url));
    flashcards.push(...extractFlashcards(lines, parsed.used, topic.subject, input.source_name));
    questions.push(...parsed.questions);
  }
  for (const [kind, rows] of [["note", notes], ["flashcard", flashcards], ["question", questions]] as const) {
    rows.forEach((row, index) => { row.temp_id = kind + "-" + (index + 1); });
  }
  return {
    source_kind: merged ? "merged_chat" : input.source_kind, source_name: input.source_name, detected_subject_code: subject,
    raw_preview_text: text, extracted_char_count: text.length, used_ai: false,
    warnings: text ? [] : [input.image_data_url ? "图片暂无文字，可启用 AI OCR。" : "未提取到正文，已保留可编辑的笔记草稿。"],
    notes, flashcards, questions,
    ...(merged ? { mentioned_files: merged.mentionedFiles, chat_message_count: merged.messageCount,
      filtered_noise_count: merged.filteredNoise } : {}),
    ...(input.image_data_url ? { image_data_url: input.image_data_url } : {}),
  };
}
