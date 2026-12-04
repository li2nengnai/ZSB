/**
 * v0.14 跨网络学习进度云同步摘要（Track B 纯函数，零外部依赖）。
 *
 * 把 `sync/local-progress` 与云快照 `progress` 里的 7 张进度表压缩成
 * 「条数统计 + 一行中文摘要」，供 `CloudSyncPanel` 在推送 / 拉取后展示，
 * 也让「电脑端 ↔ iOS 端」的接力合并结果一眼可读。
 *
 * 约束（契约 `docs/V014_CLOUD_PROGRESS_SYNC_CONTRACT.md` §2.2）：
 * - 不导入任何第三方库，也不引用 React / DOM / `window`，可在浏览器、Tauri 与
 *   Node 校验脚本中直接复用；
 * - 全部为确定性纯函数：同一输入永远返回同一结果，不读时间、不读全局状态；
 * - 对脏数据保持容错：`null` / 缺失字段 / 非数组 / 负数一律折算为 `0`，
 *   拉取旧版 `v0.13` 快照（无 `progress`）时不会抛错。
 */

/** 云同步进度七张表的条数统计（键名与后端进度表一一对应）。 */
export type CloudProgressCounts = {
  attempts: number;
  wrong_book: number;
  fsrs_states: number;
  fsrs_review_logs: number;
  daily_plans: number;
  focus_sessions: number;
  admission_targets: number;
};

/** 单张进度表的统计口径：后端表名 / 兼容别名 / 中文量词与名称。 */
interface ProgressField {
  key: keyof CloudProgressCounts;
  /** 按优先级匹配的键名：先契约表名，再驼峰或旧版简称。 */
  aliases: readonly string[];
  /** 中文量词，如「条」「道」「天」。 */
  unit: string;
  /** 中文名词，如「做题」「错题」。 */
  noun: string;
}

/**
 * 字段顺序即摘要拼接顺序：做题 → 错题 → 记忆状态 → 复习日志 → 计划 → 专注 → 志愿，
 * 与契约 §2.1 的 `breakdown` 顺序保持一致，避免两台设备显示顺序漂移。
 */
const PROGRESS_FIELDS: readonly ProgressField[] = [
  { key: "attempts", aliases: ["attempt_logs", "attempts", "attemptLogs"], unit: "条", noun: "做题" },
  { key: "wrong_book", aliases: ["wrong_book", "wrongBook"], unit: "道", noun: "错题" },
  { key: "fsrs_states", aliases: ["fsrs_states", "fsrsStates"], unit: "条", noun: "记忆状态" },
  { key: "fsrs_review_logs", aliases: ["fsrs_review_logs", "fsrsReviewLogs"], unit: "条", noun: "复习日志" },
  { key: "daily_plans", aliases: ["daily_plans", "dailyPlans"], unit: "天", noun: "学习计划" },
  { key: "focus_sessions", aliases: ["focus_sessions", "focusSessions"], unit: "次", noun: "专注记录" },
  { key: "admission_targets", aliases: ["admission_targets", "admissionTargets"], unit: "个", noun: "志愿目标" },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 把任意 JSON 值折算为非负整数条数：
 * 数组取 `length`，数字取整数部分，数字字符串（云端可能以字符串传输）解析后取整，
 * 其余（`null` / 布尔 / 对象 / `NaN` / 负数）一律记 `0`。
 */
function toCount(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (typeof value === "number") {
    return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return 0;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
  }
  return 0;
}

/** 按别名优先级取出第一个「已定义」的值；全部缺失返回 `undefined`。 */
function readAlias(
  source: Record<string, unknown> | undefined,
  aliases: readonly string[],
): unknown {
  if (source === undefined) return undefined;
  for (const alias of aliases) {
    const value = source[alias];
    if (value !== undefined) return value;
  }
  return undefined;
}

/**
 * 从进度数据中提取七张表的条数。
 *
 * 兼容三种来源：
 * 1. 后端 `local-progress` / 快照 `progress` 的进度子集（`attempt_logs` 等数组）；
 * 2. 快照 `counts` 里的简称（`attempts` / `wrong_book` / `fsrs_states`）；
 * 3. 嵌套在 `progress.counts` 下的上述任意一种形态。
 *
 * 旧版 `v0.13` 快照没有 `progress`（`null` / `undefined`），此时返回全 `0` 统计。
 */
export function extractProgressCounts(
  progress: Record<string, unknown> | null | undefined,
): CloudProgressCounts {
  const source = isRecord(progress) ? progress : undefined;
  const nested = source !== undefined && isRecord(source.counts) ? source.counts : undefined;
  const counts = {} as CloudProgressCounts;
  for (const field of PROGRESS_FIELDS) {
    const value = readAlias(source, field.aliases) ?? readAlias(nested, field.aliases);
    counts[field.key] = toCount(value);
  }
  return counts;
}

/**
 * 生成推送后的中文摘要。
 *
 * - 七张表全为 0（云快照不含任何进度）返回空串，调用方可据此隐藏提示行；
 * - 否则按固定顺序拼接非零项，例如
 *   `含 12 条做题 / 3 道错题 / 28 条记忆状态`。
 */
export function formatProgressPushSummary(counts: CloudProgressCounts): string {
  const source: Record<string, unknown> = isRecord(counts) ? counts : {};
  const parts: string[] = [];
  for (const field of PROGRESS_FIELDS) {
    const count = toCount(source[field.key]);
    if (count > 0) parts.push(`${count} ${field.unit}${field.noun}`);
  }
  return parts.length === 0 ? "" : `含 ${parts.join(" / ")}`;
}

/**
 * 生成拉取并合并后的中文摘要，例如 `学习进度：合并 5 条，跳过 18 条`。
 *
 * `applied` 为本次实际写入的条数，`skipped` 为因幂等 / LWW 判负而跳过的条数；
 * 负数、`NaN` 与小数会被折算为非负整数，避免脏值污染文案。
 */
export function formatProgressPullSummary(applied: number, skipped: number): string {
  return `学习进度：合并 ${toCount(applied)} 条，跳过 ${toCount(skipped)} 条`;
}
