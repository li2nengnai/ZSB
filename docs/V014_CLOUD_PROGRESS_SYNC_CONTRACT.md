# ZSB Studio v0.14 Stage-0 契约：跨网络学习进度双向云同步（Cloud Progress Sync）

## 1. 目标与边界

在 `v0.13` 跨网络云同步（题库 / 笔记 / 闪卡）的基础上，**复用现有 `SyncChangesPayload` 幂等合并引擎**，将以下学习进度一并纳入跨网络云同步快照，实现「电脑端 ↔ iOS 端」真正无缝接力学习：

- 做题记录（`attempt_logs`）
- 错题本状态与标注（`wrong_book`）
- FSRS-5 记忆曲线状态（`fsrs_states`）与复习日志（`fsrs_review_logs`）
- 每日学习计划（`daily_plans`）、专注记录（`focus_sessions`）、志愿目标（`admission_targets`）

**硬约束**：
- **100% 向后兼容 `v0.13` 快照**：保持 `cloud_sync_version: 1` 不变，新增**可选字段** `progress?: Record<string, unknown> | null` 与 `counts.attempts? / wrong_book? / fsrs_states?`。旧版快照（无 `progress`）可无报错拉取；新版快照被旧版端拉取时自然忽略 `progress`。
- **安全边界**：新增桌面本地进度端点仅允许环回地址（`127.0.0.1` / `::1` / `testclient`）访问，局域网其他设备仍必须走配对码 + `X-ZSB-Sync-Token` 认证。
- **平台隔离**：`python scripts/validate_platform_isolation.py` 必须保持 0 violation。

---

## 2. 锁定接口契约

### 2.1 后端本地环回端点（`backend/app/routers/sync.py` & `backend/app/services/sync_service.py`）

1. `GET /api/v1/sync/local-progress`
   - 访问限制：仅允许本地环回请求（非环回返回 `HTTP 403` `ERR_SYNC_LOCAL_ONLY`）。
   - 返回模型：`SyncChangesPayload`（复用 `app/schemas/sync.py` 现有结构，导出全量进度数据：`attempt_logs`、`wrong_book`、`fsrs_states`、`fsrs_review_logs`、`daily_plans`、`focus_sessions`、`admission_targets`；**不重复携带 `questions`/`flashcards`/`knowledge_notes` 内容数组，避免与 `payload` 体积翻倍**）。

2. `POST /api/v1/sync/local-progress`
   - 访问限制：仅允许本地环回请求（非环回返回 `HTTP 403` `ERR_SYNC_LOCAL_ONLY`）。
   - 请求体：`SyncChangesPayload`（或仅含上述进度字段的子集，其余默认空数组）。
   - 合并规则：完全复用 `sync_service` 现有幂等与 LWW（Last-Write-Wins by `updated_at`）合并逻辑：
     - `attempt_logs`：按 `client_submission_id` 去重，已存在则跳过。
     - `wrong_book`：按 `question_uid` 匹配，`updated_at` 较新者胜出，`wrong_count` 取较大值。
     - `fsrs_states`：按 `card_uid` 匹配，`updated_at` 较新者胜出。
     - `fsrs_review_logs`：按 `client_review_id` 去重。
     - `daily_plans` / `focus_sessions` / `admission_targets`：复用现有幂等合并。
   - 返回模型：
     ```json
     {
       "applied": 12,
       "skipped": 45,
       "breakdown": {
         "attempt_logs": 5,
         "wrong_book": 2,
         "fsrs_states": 3,
         "fsrs_review_logs": 2,
         "daily_plans": 0,
         "focus_sessions": 0,
         "admission_targets": 0
       }
     }
     ```

### 2.2 前端云快照信封扩展（`frontend/src/lib/cloudSyncEngine.ts`）

```ts
export interface CloudSnapshotEnvelope {
  cloud_sync_version: 1;
  device_name: string;
  platform: string;
  app_version: string;
  pushed_at: string;
  counts: {
    notes: number;
    flashcards: number;
    questions: number;
    attempts?: number;
    wrong_book?: number;
    fsrs_states?: number;
  };
  payload: Record<string, unknown>;
  progress?: Record<string, unknown> | null;
}
```

- `wrapCloudSnapshot(payload, meta, progress?)`：第 3 参数 `progress` 可选；当提供时自动统计 `counts.attempts`、`counts.wrong_book`、`counts.fsrs_states` 并写入 `envelope.progress`。
- `pullCloudSnapshot(config)`：返回结果新增 `progress: Record<string, unknown> | null`（若云端是旧版 `v0.13` 快照则返回 `null`）。

### 2.3 离线引擎进度合并导出（`frontend/src/lib/offlineEngine/index.ts`）

- 现有 `exportOfflineSyncPayload()` 需确保导出纯进度子集辅助方法（或由 `CloudSyncPanel` 剔除内容表，仅保留进度 7 张表），避免 `progress` 与 `payload` 重复打包 3.15 MB 题库内容。
- 新增/暴露 `applyOfflineProgressPayload(progress: Partial<SyncChangesPayload>): Promise<{ applied: number; skipped: number }>`，合并后强制调用 `flushOfflineStorage()` 落盘 IndexedDB。

---

## 3. 三方分工派单（严格文件边界）

| 轨道 | 负责 Agent | 允许修改/新增的文件 | 验收门禁 |
| :--- | :--- | :--- | :--- |
| **Track A（后端 + 引擎 + 硬核测试）** | **Codex（High 推理档）** | `backend/app/routers/sync.py`、`backend/app/services/sync_service.py`、`backend/app/schemas/sync.py`、`backend/tests/test_v014_cloud_progress_sync.py`、`frontend/src/lib/cloudSyncEngine.ts`、`frontend/src/lib/offlineEngine/index.ts`、`scripts/verify_v014_cloud_progress.mjs` | `pytest backend/tests/test_v014_cloud_progress_sync.py -q` 全绿 + `node scripts/verify_v013_cloud_sync.mjs` 全绿 + `node scripts/verify_v014_cloud_progress.mjs` 全绿 |
| **Track B（校验脚本 + 纯函数格式化）** | **DSH（结构化稳定档）** | `frontend/src/lib/cloudProgressSummary.ts`、`scripts/validate_v014_contract.py` | `python scripts/validate_v014_contract.py` 全绿 + `python scripts/validate_platform_isolation.py` 0 violation |
| **Track C（前端 UI 接线 + 全量合流验收）** | **Antigravity（主控）** | `frontend/src/api/endpoints.ts`、`frontend/src/components/CloudSyncPanel.tsx`、版本发布与双端实测 | `npm --prefix frontend run build` + 全量回归 + iOS OTA 热更实测 |
