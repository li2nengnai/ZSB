/**
 * ZSB Studio v0.18.0 沉浸刷题键盘快捷键 + AI 随题快捷追问预设（Track B）。
 *
 * 纯函数、零依赖、零副作用：不触碰 DOM、不读写 localStorage，可安全用于
 * Windows 桌面宽屏、iOS 窄屏单手操作，以及在 Node / SSR / 单测环境中直接导入。
 * 键盘事件到动作的映射见 `docs/V018_UX_FLOW_AND_AUTO_SYNC_CONTRACT.md` §1.2。
 */

/** 一次性描述一次快捷键解析结果，调用方据此驱动题目状态机。 */
export type PracticeShortcutAction =
  | { type: "select_option"; index: number } // 0..3 对应 1-4 / A-D
  | { type: "submit_or_next" } // Enter
  | { type: "prev" } // ArrowLeft
  | { type: "next" } // ArrowRight
  | { type: "toggle_note_drawer" }; // KeyN（无修饰键）

/** 与 `KeyboardEvent` 结构兼容的最小事件形状，便于纯函数单测。 */
export interface PracticeShortcutEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: EventTarget | null;
}

const EDITABLE_TAG_NAMES: ReadonlySet<string> = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** `1-4` / `A-D`（大小写不敏感）到选项下标的映射。 */
const OPTION_INDEX_BY_KEY: ReadonlyMap<string, number> = new Map<string, number>([
  ["1", 0],
  ["2", 1],
  ["3", 2],
  ["4", 3],
  ["a", 0],
  ["b", 1],
  ["c", 2],
  ["d", 3],
]);

/**
 * 判断事件焦点是否落在可编辑控件内。
 *
 * 采用鸭子类型而不是 `instanceof HTMLElement`：后者在 Node / SSR 等没有 DOM
 * 全局构造器的环境里会直接抛错，而这里只会安全地返回 `false`。
 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (target === null || typeof target !== "object") return false;
  const element = target as EventTarget & {
    tagName?: unknown;
    isContentEditable?: unknown;
  };
  if (typeof element.tagName === "string" && EDITABLE_TAG_NAMES.has(element.tagName.toUpperCase())) {
    return true;
  }
  return element.isContentEditable === true;
}

/**
 * 把一次键盘事件解析为刷题动作；不认识或应被忽略的按键返回 `null`。
 *
 * 忽略规则（先于任何按键映射执行）：
 * 1. 带 `Ctrl` / `Meta` / `Alt` 修饰键的快捷键属于浏览器或系统，永不劫持；
 * 2. 焦点在 `input` / `textarea` / `select` / `contentEditable` 内时不响应。
 */
export function resolvePracticeShortcut(
  event: PracticeShortcutEvent,
): PracticeShortcutAction | null {
  if (event.ctrlKey === true || event.metaKey === true || event.altKey === true) return null;
  if (isEditableEventTarget(event.target ?? null)) return null;

  const key = typeof event.key === "string" ? event.key : "";
  if (key.length === 0) return null;

  const optionIndex = OPTION_INDEX_BY_KEY.get(key.toLowerCase());
  if (optionIndex !== undefined) return { type: "select_option", index: optionIndex };

  switch (key) {
    case "Enter":
      return { type: "submit_or_next" };
    case "ArrowLeft":
      return { type: "prev" };
    case "ArrowRight":
      return { type: "next" };
    case "n":
    case "N":
      return { type: "toggle_note_drawer" };
    default:
      return null;
  }
}

/** AI 随题快捷追问预设的结构；`focusPrompt` 直接作为 `followupFocus` 透传。 */
export interface AiQuickFollowup {
  id: "exclude_wrong" | "step_by_step" | "variant_drill";
  label: string;
  focusPrompt: string;
}

/** 三条中文快捷追问预设，顺序即 UI 按钮顺序。 */
export const AI_QUICK_FOLLOWUPS: AiQuickFollowup[] = [
  { id: "exclude_wrong", label: "为什么不选其他项", focusPrompt: "为什么不选其他项" },
  { id: "step_by_step", label: "零基础分步讲透", focusPrompt: "零基础分步讲透" },
  { id: "variant_drill", label: "同类变式巩固题", focusPrompt: "同类变式巩固题" },
];
