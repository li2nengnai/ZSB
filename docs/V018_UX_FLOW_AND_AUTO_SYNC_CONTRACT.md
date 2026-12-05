# ZSB Studio v0.18.0 Stage-0 Contract — 体验质变版（沉浸刷题 · 学练直连 · 无感云同步）

## 0. 目标与边界
- **零新数据库表**，**零新顶层路由**（保持现有 12 个页面路由不变）。
- **视觉基调**：沿用 `--zsb-*` 宣纸/墨韵/晶体双主题变量与 `AGENTS.md` §3 规范，兼顾 Windows 桌面宽屏与 iOS 窄屏单手操作。

## 1. 五大核心能力契约

### 1.1 3D 星图 + 默认展开今日任务浮卡（Track C）
- `DashboardPage.tsx` 保留满屏 `SpatialUniverse3D` 主屏。
- 在视口左下方/左侧提供默认展开的紧凑玻璃浮卡「今日提分主卡」（复用 `TodayBoostLoopPanel` 核心数据：到期闪卡、到期错题、推荐真题、一键继续学习），支持一键折叠为极简小胶囊并记忆折叠态（`localStorage` key: `zsb.dashboard.today_dock.v1`）。

### 1.2 沉浸极简刷题 + 手机单手操作 + 考点速查抽屉（Track C + Track B）
- `PracticePage.tsx`：
  - 顶部冗长筛选栏默认收起为 1 行精简状态条（科目 / 题量进度 / 极速模式开关 / 筛选抽屉按钮 / 考点速查按钮）。
  - **极速模式（Speed Mode）**：`localStorage` key `zsb.practice.speed_mode.v1`；开启后单选/判断题点击选项即自动判分，答对 800ms 后自动切下一题，答错停留在当前题展开解析。
  - **快捷键**：调用 `frontend/src/lib/practiceShortcuts.ts` 纯函数（`1-4` / `A-D` 选选项，`Enter` 提交/下一题，`ArrowLeft` / `ArrowRight` 上下题，自动忽略 `input/textarea/select/contentEditable` 焦点）。
  - **手机单手操作条**：移动端底部固定大拇指操作栏（上一题 / 考点速查 / 提交或下一题）。
  - **考点速查抽屉**：点击「考点速查」在同页弹出右侧/底部抽屉，按当前题 `node_id` 展示所属知识点的笔记正文与口诀，无需跳离刷题页。

### 1.3 打通「学 → 练 → 背」直连（Track C）
- `KnowledgeStudioPage.tsx` 选中知识点后点击「去刷题 / 专项刷题」，跳转携带 `/practice?subject=${subjectId}&node=${selectedNodeId}`。
- `PracticePage.tsx` 解析 URL `node` 查询参数，自动锁定对应 `node_id` 题池（无 `node` 参数时保持原行为）。

### 1.4 AI 随题快捷追问（Track C）
- `frontend/src/lib/aiStudyTutor.ts`：`ExplainQuestionInput` 新增可选字段 `followupFocus?: string`。
- `frontend/src/components/AiTutorBox.tsx`：提供 3 个一键快捷追问按钮（**为什么不选其他项**、**零基础分步讲透**、**生成同类变式题**），直接触发随题讲解/变式生成，无需跳转 AI 工坊页。

### 1.5 无感双向云同步 + 旧题标签并集合并（Track A + Track C）
- **标签并集合并（后端 + 离线引擎）**：
  - `backend/app/services/packages.py` (`apply_package`) 与 `frontend/src/lib/offlineEngine/index.ts` (`applyPackage`)：当导入/拉取已存在 `uid` 的 `questions` 时，仍计入 `skipped.questions`，但若入参 `tags` / `tags_json` 包含本地缺失的标签，则**原地做去重保序并集合并**（`merged = existing + [t for t in incoming if t not in existing]`），持久化更新 `tags_json` 与 `updated_at`，不覆写题干/答案/解析。
- **无感自动云同步调度器（`frontend/src/lib/autoCloudSync.ts`）**：
  - 导出类型与接口：
    ```ts
    export type AutoSyncStatus = "unconfigured" | "idle" | "syncing" | "synced" | "dirty" | "error";
    export interface AutoSyncSnapshot {
      status: AutoSyncStatus;
      pendingChanges: number;
      lastSyncedAt: string | null;
      lastDirection: "push" | "pull" | "both" | null;
      lastMessage: string | null;
      lastError: string | null;
    }
    export function getAutoSyncSnapshot(): AutoSyncSnapshot;
    export function subscribeAutoSync(listener: (snap: AutoSyncSnapshot) => void): () => void;
    export function startAutoCloudSync(): () => void;
    export function markCloudSyncDirty(delta?: number): void;
    export function syncCloudNow(options?: { silent?: boolean }): Promise<{ ok: boolean; message: string }>;
    ```
  - **调度规则**：
    - `startAutoCloudSync()` 挂载全局生命周期：若已配置有效云同步凭据（`hasValidCloudSyncConfig`），启动后延迟 1.5s 自动静默拉取（距上次拉取 >= 60s 时触发）；同时监听 `visibilitychange`（`hidden` 时若有 `pendingChanges > 0` 触发防抖上传）与 `online` 事件。
    - `markCloudSyncDirty(delta = 1)` 累加 `pendingChanges`；当达到阈值（默认 `5` 次作答/复习）且距上次上传 >= 20s，自动后台静默上传。
    - `syncCloudNow()` 执行**先拉取合并、再上传最新快照**（双向同步），内置单飞互斥锁（in-flight promise）避免并发冲突，完成后刷新 React Query 缓存（通过可注入 callback 或自定义 window 事件 `zsb:cloud-sync-completed`）。

## 2. 严格文件归属（禁止跨区修改）
- **Track A (Codex)**：
  - `backend/app/services/packages.py`
  - `frontend/src/lib/offlineEngine/index.ts`
  - `frontend/src/lib/autoCloudSync.ts`（新建）
  - `backend/tests/test_v018_tag_union_merge.py`（新建）
  - `scripts/verify_v018_auto_sync_and_tags.mjs`（新建）
- **Track B (DSH)**：
  - `frontend/src/lib/practiceShortcuts.ts`（新建）
  - `scripts/validate_v018_contract.py`（新建）
- **Track C (Antigravity)**：
  - `docs/V018_UX_FLOW_AND_AUTO_SYNC_CONTRACT.md`
  - `frontend/src/pages/DashboardPage.tsx`
  - `frontend/src/pages/KnowledgeStudioPage.tsx`
  - `frontend/src/pages/PracticePage.tsx`
  - `frontend/src/pages/FlashcardsPage.tsx`
  - `frontend/src/lib/aiStudyTutor.ts`
  - `frontend/src/components/AiTutorBox.tsx`
  - `frontend/src/components/Layout.tsx`
  - 版本号文件（`0.18.0`）
