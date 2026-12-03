# ZSB Studio v0.10.0（Stage A）体验精修与双端隔离契约（Stage-0）

> 锁定日期：2026-12-03 | 阶段顺序：A → B → C（当前为 Stage A）

## 1. 目标范围
1. **双端界面彻底隔离**：电脑端不出现手机端内容（隐藏 iOS 标签页、IPA、SideStore、手机拍照按钮）；手机端不出现电脑端内容（隐藏 Windows 标签页、`.exe`、本地 Python 后端提示与桌面快捷键提示）。
2. **首页 3D 模型自由增删**：用户可在首页随时显隐内置 3D 标本（`core` 核心晶核除外），并随时新增/删除自定义 3D 标本节点（自定义名称、跳转路由、3D 形态、配色），自动分配不重叠 3D 轨道坐标并持久化。
3. **刷题 / 错题本 AI 精讲（直连 BuddyPool）**：支持错题深度精讲与一键生成同源变式题 + 记忆闪卡，公式统一 `$...$` / `$$...$$`。
4. **手机端单手刷题/背卡手势**：左右滑切题/翻卡（严格区分垂直滚动防误触）+ 底部拇指热区操作栏。

---

## 2. 三方文件所有权（严格不交叉）

| 轨道 | 负责 Agent | 独占文件清单 |
| :--- | :--- | :--- |
| **Track A** | **Codex（高推理）** | `frontend/src/lib/aiStudyTutor.ts`（新建）、`frontend/src/lib/spatialModels.ts`（新建）、`scripts/verify_v010_stage_a.mjs`（新建） |
| **Track B** | **DSH** | `frontend/src/lib/touchSwipe.ts`（新建）、`scripts/verify_touch_swipe.mjs`（新建）、`scripts/validate_platform_isolation.py`（新建） |
| **Track C** | **Antigravity（主控）** | `frontend/src/components/UpdateCheckerPanel.tsx`、`frontend/src/components/WechatImportWorkbench.tsx`、`frontend/src/pages/SettingsPage.tsx`、`frontend/src/components/SpatialUniverse3D.tsx`、`frontend/src/pages/DashboardPage.tsx`、`frontend/src/pages/PracticePage.tsx`、`frontend/src/pages/WrongBookPage.tsx`、`frontend/src/pages/FlashcardsPage.tsx` |

---

## 3. 核心接口契约

### 3.1 `frontend/src/lib/spatialModels.ts`（Track A）
```ts
import type { CrystalMorphology } from "./crystalThree";

export type SpatialPaletteKey =
  | "math"
  | "it"
  | "politics"
  | "english"
  | "amethyst"
  | "crimson"
  | "amber"
  | "teal";

export interface CustomSpatialNode {
  id: string; // 前缀 "custom_"
  title: string; // 1-16 字
  shortTitle: string; // 1-6 字
  subtitle: string;
  route: string; // 站内路由如 "/practice" 或 "/knowledge"
  morphology: CrystalMorphology;
  paletteKey: SpatialPaletteKey;
  position: [number, number, number];
  createdAt: number;
}

export interface SpatialUniverseConfig {
  version: 1;
  hiddenNodeIds: string[]; // 永不允许包含 "core"
  customNodes: CustomSpatialNode[];
}

export const SPATIAL_CONFIG_STORAGE_KEY = "zsb.spatial.universe.config.v1";

export function loadSpatialUniverseConfig(storage?: Pick<Storage, "getItem">): SpatialUniverseConfig;
export function saveSpatialUniverseConfig(config: SpatialUniverseConfig, storage?: Pick<Storage, "setItem">): void;
export function toggleBuiltinNodeVisibility(config: SpatialUniverseConfig, nodeId: string): SpatialUniverseConfig;
export function addCustomSpatialNode(
  config: SpatialUniverseConfig,
  input: {
    title: string;
    subtitle?: string;
    route: string;
    morphology: CrystalMorphology;
    paletteKey: SpatialPaletteKey;
  },
  occupiedPositions?: ReadonlyArray<[number, number, number]>,
): SpatialUniverseConfig;
export function removeCustomSpatialNode(config: SpatialUniverseConfig, customId: string): SpatialUniverseConfig;
export function resetSpatialUniverseConfig(): SpatialUniverseConfig;
```
- 规则：
  - `"core"` 节点受保护，`toggleBuiltinNodeVisibility(cfg, "core")` 必须忽略且返回原状态。
  - `addCustomSpatialNode` 使用黄金角螺旋算法分配外环 3D 坐标（半径 `6.6 ~ 7.8`，Y 轴 `-2.2 ~ 2.4`），并与 `occupiedPositions` 及已有自定义节点保持最小欧氏距离 `>= 1.65`。

### 3.2 `frontend/src/lib/aiStudyTutor.ts`（Track A）
```ts
export interface ExplainQuestionInput {
  subjectName: string;
  stem: string;
  options?: Record<string, string> | string[];
  userAnswer?: string;
  correctAnswer: string;
  originalAnalysis?: string;
}

export interface ExplainQuestionResult {
  keyPoint: string;
  mistakeReason: string;
  fastTrick: string;
  pitfall: string;
  markdown: string; // 完整可渲染 Markdown（公式统一 $...$ / $$...$$）
  providerName?: string;
}

export interface VariantDrillResult {
  stem: string;
  options: Record<string, string>;
  answer: string;
  analysis: string;
  flashcardFront: string;
  flashcardBack: string;
  providerName?: string;
}

export function normalizeLatexDelimiters(text: string): string;
export function parseExplainPayload(raw: string): Omit<ExplainQuestionResult, "providerName">;
export function parseVariantPayload(raw: string): Omit<VariantDrillResult, "providerName">;
export async function explainWrongQuestion(input: ExplainQuestionInput): Promise<ExplainQuestionResult>;
export async function generateVariantDrill(input: ExplainQuestionInput): Promise<VariantDrillResult>;
```
- 规则：
  - 复用 `frontend/src/lib/aiPool.ts` 的 `callAiPool`（自动继承 BuddyPool `disable_thinking` 兼容与故障转移）。
  - `normalizeLatexDelimiters` 将 `\(...\)` → `$...$`、`\[...\]` → `$$...$$`。
  - JSON 解析需容错 Markdown 代码围栏与部分缺字段，无法解析时回退为原文 `markdown` 不抛未捕获异常。

### 3.3 `frontend/src/lib/touchSwipe.ts`（Track B）
```ts
export type SwipeDirection = "left" | "right" | "none";

export interface SwipeSample {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  elapsedMs: number;
}

export interface SwipeOptions {
  minDistancePx?: number; // 默认 48
  maxVerticalRatio?: number; // 默认 0.65 (|dy| / |dx|)
  maxElapsedMs?: number; // 默认 650
}

export function detectHorizontalSwipe(sample: SwipeSample, options?: SwipeOptions): SwipeDirection;
```

### 3.4 `scripts/validate_platform_isolation.py`（Track B）
- 静态检查 `frontend/src/components/UpdateCheckerPanel.tsx` 与 `frontend/src/components/WechatImportWorkbench.tsx`：
  1. `UpdateCheckerPanel.tsx` 不再存在跨端手动切换 Tab（不再允许桌面切到 iOS 页或 iOS 切到桌面页），而是按 `iosRuntime` 严格单端渲染。
  2. `WechatImportWorkbench.tsx` 中移动端拍照按钮受 `!isDesktop` / `iosRuntime` 隔离，桌面 `Ctrl+V` 提示受 `!iosRuntime` 隔离。
- 退出码 `0` 表示通过，非 `0` 输出具体违规行号。

---

## 4. 验收门禁
- `npm --prefix frontend run build`
- `node scripts/verify_v010_stage_a.mjs`
- `node scripts/verify_touch_swipe.mjs`
- `python scripts/validate_platform_isolation.py`
- `node scripts/verify_v09_engines.mjs && node scripts/verify_ota_updater.mjs`
- 推送 `main` + 打 `v0.10.0` tag（Web OTA 秒发）+ 本地执行 `python scripts/push_local_windows_ota.py` 立即同步本机电脑端。
