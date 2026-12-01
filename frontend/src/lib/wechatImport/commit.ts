import { isStandaloneOfflineMode } from "../../api/client";
import { api } from "../../api/endpoints";
import { offlineApi } from "../offlineEngine";
import type { WechatCommitResult, WechatImportDraft } from "./types";

type ImportClient = Pick<typeof api, "previewImportFile" | "confirmImport">;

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

export async function commitWechatDraft(
  draft: WechatImportDraft,
  deps: { isOffline?: boolean; apiClient?: ImportClient } = {},
): Promise<WechatCommitResult> {
  const offline = deps.isOffline ?? isStandaloneOfflineMode();
  const client = deps.apiClient ?? (offline ? offlineApi : api);
  const result: WechatCommitResult = {
    inserted_notes: 0, inserted_flashcards: 0, inserted_questions: 0, skipped_duplicates: 0,
    warnings: [...draft.warnings], mode: offline ? "offline" : "backend",
  };
  const knowledge_notes = draft.notes.filter((row) => row.selected === true).map(({ temp_id, selected, ...row }) => ({
    ...row, title: row.title.slice(0, 256), uid: uidFor("note", row.subject_code, row.title, row.raw_text_md), license: "",
  }));
  const flashcards = draft.flashcards.filter((row) => row.selected === true).map(({ temp_id, selected, ...row }) => ({
    ...row, uid: uidFor("flashcard", row.subject_code, row.card_type, row.front_md, row.back_md), license: "",
  }));
  const questions = draft.questions.filter((row) => row.selected === true).map(({ temp_id, selected, ...row }) => ({
    ...row, uid: uidFor("question", row.subject_code, row.q_type, row.stem_md, row.options_json, row.answer_json), license: "",
  }));
  if (!knowledge_notes.length && !flashcards.length && !questions.length) return result;

  // Package import preserves supplied UIDs. Standalone create endpoints assign their own UIDs.
  const payload = {
    schema_version: "1.0", exported_at: new Date().toISOString(),
    meta: { title: draft.source_name.trim().slice(0, 256) || "微信资料", source_ref: draft.source_name, license: "" },
    knowledge_notes, flashcards, questions,
  };
  const file = new File([JSON.stringify(payload)], "wechat-import.zsb.json", { type: "application/json" });
  const preview = await client.previewImportFile(file, true);
  result.warnings.push(...preview.warnings);
  const { inserted, skipped } = await client.confirmImport({ import_batch_id: preview.import_batch_id, duplicate_policy: "skip" }, true);
  result.inserted_notes = inserted.knowledge_notes ?? 0;
  result.inserted_flashcards = inserted.flashcards ?? 0;
  result.inserted_questions = inserted.questions ?? 0;
  result.skipped_duplicates = (skipped.knowledge_notes ?? 0) + (skipped.flashcards ?? 0) + (skipped.questions ?? 0);
  return result;
}
