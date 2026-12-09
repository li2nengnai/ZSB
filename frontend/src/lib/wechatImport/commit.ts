import { isStandaloneOfflineMode } from "../../api/client";
import { api } from "../../api/endpoints";
import { offlineApi } from "../offlineEngine";
import { enrichQuestionTags } from "../patternTagging";
import { classifyNodeUid } from "../syllabusClassifier";
import type { ImportStats, QuestionUpdate } from "../../api/types";
import { requestWechatAiJson } from "./aiEnhance";
import { cleanWechatDraft, completeImportQuestions, importSimilarity, NEAR_DUPLICATE_THRESHOLD,
  questionCompleteness, type ImportAi } from "./cleaner";
import { generateImportReport } from "./reportGenerator";
import type { WechatCommitResult, WechatDraftQuestion, WechatImportDraft, WechatSubjectCode } from "./types";

type ImportClient = Pick<typeof api, "previewImportFile" | "confirmImport">
  & Partial<Pick<typeof api, "getSubjects" | "listQuestions" | "getKnowledgeNotes" | "listFlashcards"
    | "updateQuestion" | "updateKnowledgeNote" | "updateFlashcard" | "saveImportReport" | "saveImportInboxItem">>;

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_, item: unknown) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0));
  });
}

const encoder = new TextEncoder();

function uidFor(kind: string, ...content: unknown[]) {
  // FNV-1a uses the same UTF-8 bytes in a browser, WKWebView and Node.
  let hash = 0xcbf29ce484222325n;
  for (const byte of encoder.encode(canonicalJson(content))) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return "wechat-" + kind + "-" + hash.toString(16).padStart(16, "0");
}


function deduplicate<T extends { id?: number; subject_code: string }>(
  incoming: T[], existing: T[], title: (row: T) => string, key: (row: T) => unknown[],
  score: (row: T) => number, stats: ImportStats, type?: (row: T) => string,
  merge?: (incoming: T, existing: T) => T,
) {
  const output: T[] = [];
  const catalogue = [...existing];
  const exact = (row: T) => canonicalJson([row.subject_code, ...key(row)]);
  for (const row of incoming) {
    if (catalogue.some((other) => exact(other) === exact(row))) {
      stats.exact_duplicates++;
      continue;
    }
    let match: T | undefined;
    let similarity = 0;
    for (const other of catalogue) {
      if (other.subject_code !== row.subject_code || type?.(row) !== type?.(other)) continue;
      const value = importSimilarity(title(row), title(other));
      if (value >= NEAR_DUPLICATE_THRESHOLD && value > similarity) {
        match = other;
        similarity = value;
      }
    }
    if (!match) {
      catalogue.push(row);
      output.push(row);
    } else if (score(row) > score(match)) {
      const enriched = { ...(merge?.(row, match) ?? row), id: match.id };
      catalogue[catalogue.indexOf(match)] = enriched;
      const index = output.indexOf(match);
      if (index < 0) output.push(enriched);
      else output[index] = enriched;
      stats.near_duplicates_merged++;
    } else {
      stats.near_duplicates_skipped++;
    }
  }
  return output;
}

async function existingQuestions(client: ImportClient) {
  if (!client.listQuestions) return [];
  const first = await client.listQuestions({ page: 1, page_size: 100 });
  const rows = [...first.items];
  for (let page = 2; (page - 1) * first.page_size < first.total; page++) {
    rows.push(...(await client.listQuestions({ page, page_size: first.page_size })).items);
  }
  return rows;
}

export async function commitWechatDraft(
  draft: WechatImportDraft,
  deps: { isOffline?: boolean; apiClient?: ImportClient; ai?: ImportAi; fileCount?: number } = {},
): Promise<WechatCommitResult> {
  const offline = deps.isOffline ?? isStandaloneOfflineMode();
  const client = deps.apiClient ?? (offline ? offlineApi : api);
  const ai = deps.ai ?? requestWechatAiJson;
  const result: WechatCommitResult = {
    inserted_notes: 0, inserted_flashcards: 0, inserted_questions: 0, skipped_duplicates: 0,
    warnings: [...draft.warnings], mode: offline ? "offline" : "backend",
  };
  const cleaned = cleanWechatDraft(draft);
  const stats: ImportStats = {
    inserted_notes: 0, inserted_flashcards: 0, inserted_questions: 0, exact_duplicates: 0,
    near_duplicates_merged: 0, near_duplicates_skipped: 0, ai_completed_count: 0,
    inbox_quarantined: cleaned.inbox.length,
  };
  const [subjects, oldQuestions, oldNotes, oldCards] = await Promise.all([
    client.getSubjects?.() ?? [], client.updateQuestion ? existingQuestions(client) : [],
    client.updateKnowledgeNote ? client.getKnowledgeNotes?.() ?? [] : [],
    client.updateFlashcard ? client.listFlashcards?.() ?? [] : [],
  ]);
  const codes = new Map(subjects.map((row) => [row.id, row.code as WechatSubjectCode]));
  const subjectCode = <T extends { id: number; subject_id: number }>(row: T) =>
    ({ ...row, subject_code: codes.get(row.subject_id)!, selected: true, temp_id: String(row.id) });
  const questionKey = (row: WechatDraftQuestion) => [row.q_type, row.stem_md, row.options_json, row.answer_json];
  const questions = deduplicate(cleaned.questions as Array<WechatDraftQuestion & { id?: number }>,
    oldQuestions.filter((row) => codes.has(row.subject_id)).map(subjectCode),
    (row) => row.stem_md, (row) => [...questionKey(row), row.analysis_md], questionCompleteness, stats, (row) => row.q_type,
    (row, previous) => ({
      ...row,
      analysis_md: row.analysis_md.length >= previous.analysis_md.length ? row.analysis_md : previous.analysis_md,
      source_origin: previous.source_origin === "ai_completed" && row.analysis_md.length < previous.analysis_md.length
        ? previous.source_origin : row.source_origin,
      needs_review: row.needs_review || (previous.source_origin === "ai_completed"
        && row.analysis_md.length < previous.analysis_md.length ? previous.needs_review : undefined),
    }));
  const notes = deduplicate(cleaned.notes.map((row) => ({ ...row, id: undefined as number | undefined })),
    oldNotes.filter((row) => codes.has(row.subject_id)).map(subjectCode),
    (row) => row.title, (row) => [row.title, row.raw_text_md],
    (row) => row.raw_text_md.length + 12 * (row.annotations_json.length + row.confusable_pairs_json.length), stats);
  const cards = deduplicate(cleaned.flashcards.map((row) => ({ ...row, id: undefined as number | undefined })),
    oldCards.filter((row) => codes.has(row.subject_id)).map((row) =>
      ({ ...subjectCode(row), tags: row.tags_json, mnemonic_hint: row.mnemonic_hint ?? "" })),
    (row) => row.front_md, (row) => [row.card_type, row.front_md, row.back_md],
    (row) => row.back_md.length + row.mnemonic_hint.length, stats, (row) => row.card_type);

  stats.ai_completed_count = await completeImportQuestions(questions, ai);
  for (const item of cleaned.inbox) await client.saveImportInboxItem?.(item);

  const questionPatch = (row: WechatDraftQuestion): QuestionUpdate => ({
    stem_md: row.stem_md, options_json: row.options_json, answer_json: row.answer_json, analysis_md: row.analysis_md,
    needs_review: row.needs_review ?? false, source_origin: row.source_origin,
  });
  for (const row of questions) {
    if (row.id !== undefined) await client.updateQuestion!(row.id, questionPatch(row));
  }
  for (const row of notes) {
    if (row.id === undefined) continue;
    await client.updateKnowledgeNote!(row.id, { title: row.title, raw_text_md: row.raw_text_md,
      annotations_json: row.annotations_json, confusable_pairs_json: row.confusable_pairs_json });
  }
  for (const row of cards) {
    if (row.id === undefined) continue;
    await client.updateFlashcard!(row.id, { front_md: row.front_md, back_md: row.back_md, mnemonic_hint: row.mnemonic_hint });
  }

  const knowledge_notes = notes.filter((row) => row.id === undefined).map(({ id, temp_id, selected, ...row }) => ({
    ...row,
    title: row.title.slice(0, 256),
    uid: uidFor("note", row.subject_code, row.title, row.raw_text_md),
    node_uid:
      classifyNodeUid(row.subject_code, {
        title: row.title,
        body: row.raw_text_md,
        nodeUid: (row as { node_uid?: string | null }).node_uid ?? null,
      }) ?? undefined,
    license: "",
  }));
  const flashcards = cards.filter((row) => row.id === undefined).map(({ id, temp_id, selected, ...row }) => ({
    ...row,
    uid: uidFor("flashcard", row.subject_code, row.card_type, row.front_md, row.back_md),
    node_uid:
      classifyNodeUid(row.subject_code, {
        title: row.front_md,
        body: row.back_md,
        tags: row.tags,
        nodeUid: (row as { node_uid?: string | null }).node_uid ?? null,
      }) ?? undefined,
    license: "",
  }));
  const packagedQuestions = questions.filter((row) => row.id === undefined)
    .map(({ id, temp_id, selected, ...row }) => {
      const enrichedTags = enrichQuestionTags(row.tags ?? [], {
        subjectCode: row.subject_code, stemMd: row.stem_md, analysisMd: row.analysis_md,
      });
      return {
        ...row,
        uid: uidFor("question", row.subject_code, ...questionKey({ ...row, temp_id, selected })),
        license: "",
        tags: enrichedTags,
        node_uid:
          classifyNodeUid(row.subject_code, {
            title: row.stem_md,
            body: row.analysis_md,
            tags: enrichedTags,
            nodeUid: (row as { node_uid?: string | null }).node_uid ?? null,
          }) ?? undefined,
      };
    });
  const ids = { inserted_note_ids: [] as number[], inserted_question_ids: [] as number[], inserted_flashcard_ids: [] as number[] };
  if (knowledge_notes.length || flashcards.length || packagedQuestions.length) {
    const payload = {
      schema_version: "1.0", exported_at: new Date().toISOString(),
      meta: { title: draft.source_name.trim().slice(0, 256) || "微信资料", source_ref: draft.source_name, license: "" },
      knowledge_notes, flashcards, questions: packagedQuestions,
    };
    const file = new File([JSON.stringify(payload)], "wechat-import.zsb.json", { type: "application/json" });
    const preview = await client.previewImportFile(file, true);
    result.warnings.push(...preview.warnings);
    const { inserted, skipped, inserted_ids } = await client.confirmImport({
      import_batch_id: preview.import_batch_id, duplicate_policy: "skip", include_inserted_ids: true,
    }, true);
    stats.inserted_notes = inserted.knowledge_notes ?? 0;
    stats.inserted_flashcards = inserted.flashcards ?? 0;
    stats.inserted_questions = inserted.questions ?? 0;
    stats.exact_duplicates += (skipped.knowledge_notes ?? 0) + (skipped.flashcards ?? 0) + (skipped.questions ?? 0);
    ids.inserted_note_ids = inserted_ids?.knowledge_notes ?? [];
    ids.inserted_question_ids = inserted_ids?.questions ?? [];
    ids.inserted_flashcard_ids = inserted_ids?.flashcards ?? [];
  }
  Object.assign(result, { inserted_notes: stats.inserted_notes, inserted_flashcards: stats.inserted_flashcards,
    inserted_questions: stats.inserted_questions, skipped_duplicates: stats.exact_duplicates + stats.near_duplicates_skipped });
  if (client.saveImportReport && (cleaned.notes.length || cleaned.flashcards.length || cleaned.questions.length || cleaned.inbox.length)) {
    const report = await generateImportReport({ ...draft, notes, questions, flashcards: cards, file_count: deps.fileCount }, stats, ids, ai);
    result.report = await client.saveImportReport(report);
  }
  return result;
}
