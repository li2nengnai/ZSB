# M4 契约：纯本地独立 App（iOS / 离线独立模式）+ 一键检查更新

> **Stage-0 锁定契约（Antigravity 主控）**。本文件定义 DSH、Codex、Antigravity 三方协作的唯一文件边界、数据结构与验收门禁，严禁越界修改。

---

## 1. 目标与运行时模式

1. **纯本地独立运行（Standalone Offline Mode）**：
   - iOS Tauri App（`tauri-ios`）启动后**零依赖电脑后端**，不向 `127.0.0.1:8000` 发死请求；所有 `api.*` 自动透明切换至前端本地离线引擎 `offlineApi`。
   - 桌面端（Windows Tauri + 本地 FastAPI）默认仍走 `http://127.0.0.1:8000`；同时支持通过 `localStorage["zsb.runtime.force_offline"] = "1"` 在浏览器/桌面预览纯本地模式，便于测试验收。
   - 首次启动从内置静态种子包 `frontend/src/data/offlineSeedBundle.json` 初始化本地状态并持久化到 `localStorage`（key: `zsb.standalone.db.v1`），保留用户刷题记录、错题本、FSRS-5 复习状态、500 分模考记录、笔记、每日计划、番茄专注、志愿目标与工作区断点。
   - 原有「局域网同步」继续保留为可选功能；纯本地模式同时支持 `.zsb.json` 题库包本地导入与导出。
2. **一键检查更新（GitHub Releases）**：
   - GitHub Actions 在推送 `v*.*.*` Tag 构建成功时，自动发布/更新同名 GitHub Release，挂载 `ZSB-Studio-ios-unsigned.ipa`、`ZSB-Studio-ios-unsigned.ipa.sha256` 与 `update-manifest.json`。
   - App 内置一键「检查更新」能力，拉取 `https://api.github.com/repos/li2nengnai/ZSB/releases/latest` 对比 `APP_VERSION`（当前 `0.3.0`），给出更新说明、SHA-256、一键打开 `.ipa` 直链下载或 Releases 页面。

---

## 2. 离线种子包契约（DSH 负责产出）

### 文件路径
- 生成脚本：`scripts/build_offline_seed_bundle.py`（仅用 Python 标准库）
- 校验脚本：`scripts/validate_offline_bundle.py`（仅用 Python 标准库）
- 产物文件：`frontend/src/data/offlineSeedBundle.json`

### 输入来源
- `backend/seed_data/*.zsb.json`（按文件名排序读取全部 5 个包）
- `backend/seed_data/policy_hebei_reference.json`

### JSON 结构（严格字段）
```json
{
  "bundle_version": "1.0",
  "generated_from": ["english_sample.zsb.json", "..."],
  "exam_profiles": [
    {
      "id": 1,
      "uid": "exam-2026-ligong3",
      "name": "2026 历史参考",
      "exam_year": 2026,
      "joint_group": "ligong3",
      "syllabus_version": "2026",
      "exam_date": "2026-04-18",
      "policy_status": "historical",
      "subject_configs_json": [
        { "subject_code": "politics", "full_score": 100, "duration_min": 60, "category": "common" },
        { "subject_code": "english", "full_score": 100, "duration_min": 60, "category": "common" },
        { "subject_code": "math1", "full_score": 150, "duration_min": 90, "category": "professional" },
        { "subject_code": "it_intro", "full_score": 150, "duration_min": 90, "category": "professional" }
      ],
      "is_default": false
    },
    {
      "id": 2,
      "uid": "exam-2027-ligong3",
      "name": "2027 默认备考",
      "exam_year": 2027,
      "joint_group": "ligong3",
      "syllabus_version": "2027",
      "exam_date": null,
      "policy_status": "active",
      "subject_configs_json": ["...同上..."],
      "is_default": true
    }
  ],
  "subjects": [
    { "id": 1, "code": "politics", "name": "政治", "category": "common", "sort_order": 1 }
  ],
  "knowledge_nodes": [
    {
      "id": 1,
      "uid": "node-politics-ch1",
      "subject_id": 1,
      "subject_code": "politics",
      "parent_id": null,
      "parent_uid": null,
      "title": "...",
      "level": 1,
      "weight": 5,
      "verification_status": "unverified",
      "summary_md": "...",
      "sort_order": 1
    }
  ],
  "knowledge_edges": [
    {
      "id": 1,
      "subject_id": 1,
      "source_node_id": 1,
      "target_node_id": 2,
      "relation_type": "prerequisite",
      "label": "..."
    }
  ],
  "questions": [
    {
      "id": 1,
      "uid": "q-...",
      "subject_id": 1,
      "subject_code": "politics",
      "node_id": 2,
      "node_uid": "node-politics-ch1-s1",
      "q_type": "single_choice",
      "stem_md": "...",
      "options_json": { "A": "...", "B": "..." },
      "answer_json": { "correct": "A" },
      "analysis_md": "...",
      "difficulty": 3,
      "source_type": "sample",
      "source_year": 2026,
      "tags_json": [],
      "version": 1
    }
  ],
  "flashcards": [
    {
      "id": 1,
      "uid": "fc-...",
      "subject_id": 1,
      "node_id": 2,
      "source_question_id": null,
      "card_type": "concept",
      "front_md": "...",
      "back_md": "...",
      "mnemonic_hint": "",
      "tags_json": []
    }
  ],
  "notes": [
    {
      "id": 1,
      "uid": "note-...",
      "subject_id": 1,
      "node_id": 2,
      "title": "...",
      "raw_text_md": "...",
      "annotations_json": [],
      "mnemonic_text": "",
      "confusable_pairs_json": []
    }
  ],
  "major_mappings": [
    {
      "id": 1,
      "uid": "hb-mm-...",
      "junior_major_code": "510201",
      "junior_major_name": "...",
      "undergrad_major_name": "...",
      "joint_group": "ligong3",
      "exam_subjects_json": ["政治", "英语", "高等数学（一）", "信息技术概论"],
      "policy_year": 2026,
      "source_ref": "...",
      "verification_status": "sample_reference",
      "note": "..."
    }
  ],
  "schools": [
    {
      "id": 1,
      "uid": "hb-sch-...",
      "name": "...",
      "school_type": "public",
      "city": "...",
      "joint_groups_json": ["ligong3"],
      "majors_json": ["..."],
      "official_url": "",
      "tuition_note": "",
      "verification_status": "sample_reference",
      "note": ""
    }
  ],
  "score_lines": [
    {
      "id": 1,
      "uid": "hb-sl-...",
      "year": 2025,
      "joint_group": "ligong3",
      "school_id": 1,
      "school_name": "...",
      "school_type": "public",
      "undergrad_major": "...",
      "candidate_category": "normal",
      "line_type": "control",
      "score": 265,
      "max_score": 500,
      "plan_count": null,
      "source_ref": "...",
      "verification_status": "sample_reference",
      "note": ""
    }
  ],
  "manifest": {
    "subjects": 4,
    "knowledge_nodes": 0,
    "knowledge_edges": 0,
    "questions": 0,
    "flashcards": 0,
    "notes": 0,
    "major_mappings": 21,
    "schools": 18,
    "score_lines": 75
  }
}
```
> 约束：同 `uid` 去重保留首次定义；`subjects` 顺序固定为 `politics(1), english(2), math1(3), it_intro(4)`；所有数字 `id` 从 `1` 开始连续自增，且与父节点/科目/学校外键一致无断链。

---

## 3. GitHub Release 更新清单契约（DSH 负责更新 CI）

### `update-manifest.json` 结构（随 Release 自动上传）
```json
{
  "version": "0.3.0",
  "tag": "v0.3.0",
  "published_at": "2026-12-01T00:00:00Z",
  "ipa_filename": "ZSB-Studio-ios-unsigned.ipa",
  "ipa_sha256": "<64-hex>",
  "ipa_size_bytes": 5074178,
  "download_url": "https://github.com/li2nengnai/ZSB/releases/download/v0.3.0/ZSB-Studio-ios-unsigned.ipa",
  "release_url": "https://github.com/li2nengnai/ZSB/releases/tag/v0.3.0",
  "notes": "纯本地独立运行 + 一键检查更新"
}
```

### CI 变更要求（`.github/workflows/build-ios-ipa.yml`）
- `permissions:` 改为 `contents: write`。
- 保留现有 `actions/upload-artifact@v4` 步骤与所有既有安全校验（`tauri/custom-protocol`、非开发模式 `strings` 校验、`NSAllowsLocalNetworking` 注入）。
- 新增步骤 `Generate update-manifest.json` 与 `Publish GitHub Release for version tags`（仅在 `startsWith(github.ref, 'refs/tags/v')` 时执行，使用 Runner 内置 `gh release view "$TAG" >/dev/null 2>&1 && gh release upload "$TAG" ... --clobber || gh release create "$TAG" ...`，零第三方 Action 依赖）。

---

## 4. 本地离线引擎与更新检查器契约（Codex 负责实现与单测）

### 文件边界（全部位于以下路径，禁止修改页面 TSX/CSS）
1. `frontend/src/lib/offlineEngine/storage.ts`
   - 导出：`loadOfflineDb()`, `saveOfflineDb(db)`, `resetOfflineDb()`, `getOfflineStorageStats()`
   - 支持自定义 `StorageLike` 注入（方便 Node 单测无需 DOM 环境）。
   - 首次加载自动从 `frontend/src/data/offlineSeedBundle.json` 克隆构建完整初始库；支持 `localStorage` 持久化。
2. `frontend/src/lib/offlineEngine/fsrs5.ts`
   - 对齐 `backend/app/services/fsrs.py` 核心公式，导出 `scheduleFsrs5(state, rating, now)`。
3. `frontend/src/lib/offlineEngine/grading.ts`
   - 对齐 `backend/app/services/grading.py` 客观题/主观题判分规则，导出 `gradeQuestion(question, userAnswer)`。
4. `frontend/src/lib/offlineEngine/index.ts`
   - 导出 `offlineApi`：签名与 `frontend/src/api/endpoints.ts` 的 `api` 对象完全兼容，涵盖：
     - `getHealth`（返回 `{ status: "ok", version: APP_VERSION }`）
     - `getExamProfiles`, `updateExamProfile`, `getSubjects`, `getSubjectTree`, `createNode`
     - `createPracticeSession`, `submitPractice`（含幂等去重 + 自动错题入库）, `selfGradeAttempt`
     - `getWrongBook`, `addWrongBook`, `patchWrongBook`, `getHeatmap`
     - `getDueFlashcards`, `createFlashcard`, `reviewFlashcard`（FSRS-5 + `client_review_id` 幂等）
     - `getKnowledgeGraph`, `createKnowledgeEdge`, `deleteKnowledgeEdge`, `getKnowledgeNotes`, `createKnowledgeNote`, `updateKnowledgeNote`, `deleteKnowledgeNote`, `noteToFlashcards`
     - `getWorkspaceState`, `updateWorkspaceState`
     - `previewImportFile`, `confirmImport`, `exportOfflinePackageData`（支持本地解析 `.zsb.json` 并落入本地离线库！）
     - M2 500 分模考：`listExamPapers`, `generateExamPaper`, `listExamSessions`, `createExamSession`, `getExamSession`, `startExamSection`, `saveExamSectionDraft`, `submitExamSection`, `getExamReport`
     - M3-A：`getTodayPlan`, `updateTodayPlan`, `createFocusSession`, `getFocusStats`, `getSprintOverview`
     - M3-B：`getAdmissionMajors`, `getAdmissionSchools`, `getScoreLines`, `createScoreLine`, `getAdmissionTargets`, `createAdmissionTarget`, `updateAdmissionTarget`, `deleteAdmissionTarget`
     - M2 AI / M3-C Host 端点：在纯离线模式下返回清晰可控的降级响应或 `ApiClientError(503, "OFFLINE_MODE_UNSUPPORTED", ...)`；而 `claimLanPairing` / `pingLanSync` / `pullLanSyncChanges` / `pushLanSyncChanges` 保持真实网络请求不变。
   - 额外导出 `resetOfflineDatabase()` 与 `getOfflineDbSummary()`。
5. `frontend/src/lib/appUpdater.ts`
   - 导出：
     - `compareSemver(a: string, b: string): -1 | 0 | 1`（自动忽略前导 `v`）
     - `UpdateCheckResult` 接口（`status: "up_to_date" | "update_available" | "error"`, `currentVersion`, `latestVersion`, `latestTag`, `publishedAt`, `releaseNotes`, `releaseUrl`, `ipaDownloadUrl`, `ipaSha256`, `ipaSizeBytes`, `errorMessage`）
     - `parseGitHubReleasePayload(payload: unknown, currentVersion?: string): UpdateCheckResult`
     - `checkForAppUpdate(options?: { currentVersion?: string; timeoutMs?: number; fetcher?: typeof fetch }): Promise<UpdateCheckResult>`
6. `scripts/verify_offline_engine.mjs`
   - 使用 Node（配合 `tsc` 编译或 `npx tsx` / 临时构建产物）对离线引擎与更新检查器跑通端到端断言（不少于 20 条核心用例，全部 PASS）。

---

## 5. 前端接线与 UI/UX（Antigravity 主控负责）

- `frontend/src/api/client.ts` & `frontend/src/api/endpoints.ts`：运行时模式探测与透明分流（`tauri-ios` 自动进入纯本地独立模式，零 `127.0.0.1:8000` 报错；桌面端保持 FastAPI）。
- `frontend/src/components/UpdateCheckerPanel.tsx`：高颜值「纯本地独立运行 & 一键检查更新」卡片，嵌入 `/import-export` 并提供重置本地出厂数据与导出 `.zsb.json`。
- `frontend/src/components/Layout.tsx`：纯本地模式下显示优雅的「本地独立运行 · v0.3.0」徽标与更新入口，取代「后端离线」报错。
- 升级 `frontend/src-tauri/tauri.conf.json`、`frontend/src-tauri/Cargo.toml`、`frontend/package.json` 版本号至 `0.3.0`，全量验收并推 Tag `v0.3.0` 出新 `.ipa` 放到桌面。
