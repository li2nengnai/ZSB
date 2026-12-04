import type { Flashcard, ImportReport, KnowledgeNote, Provenance, QuestionFull } from "../../api/types";

export type WechatSubjectCode = "politics" | "english" | "math1" | "it_intro";

export type WechatSourceKind =
  | "clipboard"
  | "chat_text"
  | "merged_chat"
  | "favorites"
  | "file"
  | "image"
  | "wechat_pc_dir"
  | "ios_open_in";

export interface WechatDraftNote {
  temp_id: string;
  selected: boolean;
  subject_code: WechatSubjectCode;
  title: string;
  raw_text_md: string;
  annotations_json: KnowledgeNote["annotations_json"];
  confusable_pairs_json: KnowledgeNote["confusable_pairs_json"];
  source_ref: string;
}

export interface WechatDraftFlashcard {
  temp_id: string;
  selected: boolean;
  subject_code: WechatSubjectCode;
  card_type: Flashcard["card_type"];
  front_md: string;
  back_md: string;
  mnemonic_hint: string;
  tags: string[];
  source_ref: string;
}

export interface WechatDraftQuestion extends Partial<Provenance> {
  temp_id: string;
  selected: boolean;
  subject_code: WechatSubjectCode;
  q_type: QuestionFull["q_type"];
  stem_md: string;
  options_json: Record<string, string> | null;
  answer_json: Record<string, unknown>;
  analysis_md: string;
  difficulty: number;
  source_ref: string;
  tags?: string[];
}

export interface WechatImportDraft {
  source_kind: WechatSourceKind;
  source_name: string;
  detected_subject_code: WechatSubjectCode;
  raw_preview_text: string;
  extracted_char_count: number;
  used_ai: boolean;
  warnings: string[];
  mentioned_files?: string[];
  chat_message_count?: number;
  filtered_noise_count?: number;
  notes: WechatDraftNote[];
  flashcards: WechatDraftFlashcard[];
  questions: WechatDraftQuestion[];
  /** 若原始输入是图片且未开启 AI OCR，保留压缩后 dataUrl 供预览或后续 AI 解析 */
  image_data_url?: string;
  ocr_page_images?: string[];
  needs_ocr?: boolean;
}

export interface WechatCommitResult {
  inserted_notes: number;
  inserted_flashcards: number;
  inserted_questions: number;
  skipped_duplicates: number;
  warnings: string[];
  mode: "offline" | "backend";
  report?: ImportReport;
}

export type MobileAiProvider = "openai_compatible" | "gemini";

export interface MobileAiConfig {
  enabled: boolean;
  provider: MobileAiProvider;
  base_url: string;
  api_key: string;
  model: string;
}

export interface LocalWechatFileEntry {
  name: string;
  path: string;
  ext: string;
  size_bytes: number;
  modified_ms: number;
  source_hint: string;
}

export interface PendingOpenFilePayload {
  name: string;
  mime: string;
  base64: string;
  size_bytes: number;
  source_path?: string;
}

export interface ExtractedBinaryDocument {
  kind: "text" | "zsb_json" | "image";
  file_name: string;
  ext: string;
  text: string;
  image_data_url?: string;
  needs_ocr?: boolean;
  ocr_page_images?: string[];
  pdf_page_count?: number;
  warnings: string[];
}
