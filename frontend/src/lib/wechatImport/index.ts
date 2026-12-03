import { parseWechatTextToDraft as parseText } from "./parser";
import type { WechatImportDraft } from "./types";

export * from "./types";
export { expandZipArchive, extractFromFile } from "./binaryExtract";
export { repairMojibakeFilename } from "./filenameRepair";
export { detectSubjectCode } from "./parser";
export { loadMobileAiConfig, saveMobileAiConfig, clearMobileAiConfig, enhanceDraftWithAi } from "./aiEnhance";
export { commitWechatDraft } from "./commit";
export { generateImportReport, regenerateImportReportWithAi, exportImportReportMarkdown } from "./reportGenerator";

export function parseWechatTextToDraft(
  input: Parameters<typeof parseText>[0] & Pick<WechatImportDraft, "needs_ocr" | "ocr_page_images">,
): WechatImportDraft {
  const { needs_ocr, ocr_page_images, ...textInput } = input;
  return {
    ...parseText(textInput),
    ...(needs_ocr !== undefined && { needs_ocr }),
    ...(ocr_page_images !== undefined && { ocr_page_images }),
  };
}
