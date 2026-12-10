# ZSB Studio 审计修复 Stage-0 契约

> 回滚基线：`baseline-before-audit-fix`（commit `17180c9`）
> 约束：只修以下 5 项误导点，不改视觉系统，不改数据库表结构，不破坏既有后端 pytest 与种子校验基线。

---

## 1. 500 分折算与目标线统一

- **核心规则**：
  - `analyzeExamReport(report, targetScore = 303)` 与 `summarizeExamHistory(sessions, targetScore = 303)`：
    - 仅当 `mode === "full_4_subjects"` 且 **4 个科目（politics / english / math1 / it_intro）全部已交卷**（`submittedSectionCount >= 4 && totalSectionCount >= 4`）时，才计算 `projectedScore500: number`。
    - 单科或未交齐四科的场次：`projectedScore500 = null`，`isFullFourSubjects = false`，**不得**进入 500 分折算走势或 500 分最新折算展示；UI 仅展示本科得分率（`accuracyPct%`）并标注「未完成四科，不折算」。
  - **全站默认目标线统一为 `303`（河北理工三省控线基准）**，若用户已设置自定义目标分则优先采用用户目标分。
- **涉及文件**：
  - Codex：`frontend/src/lib/examRemediation.ts`
  - Antigravity：`frontend/src/pages/MockExamPage.tsx`、`frontend/src/pages/PlanFocusPage.tsx`、`frontend/src/pages/PolicyAdmissionPage.tsx`

## 2. 今日计划考期默认 2027 与倒计时设置入口

- **核心规则**：
  - 种子初始化 `backend/app/services/seed.py` 在创建完 `ExamProfile` 后，立即确保 `UserWorkspaceState(user_id=USER)` 存在且 `active_profile_id` 指向 `is_default=True` 的 `2027 默认备考` 档。
  - `backend/app/services/plan_service.py:_active_exam` 当 `workspace` 缺失或 `active_profile_id is None` 时，fallback 查询顺序为 `order_by(ExamProfile.is_default.desc(), ExamProfile.exam_year.desc(), ExamProfile.id.asc())`，严禁 fallback 到 2026 历史参考档。
  - `frontend/src/lib/offlineEngine/index.ts` 同步采用相同 fallback 顺序。
  - 当 2027 档未设置 `exam_date`（`days_remaining == null`）时，首页 `DashboardPage.tsx` 必须展示显眼的「设置考试日期」入口（支持一键设置或直达日期设置面板）。

## 3. 到期背卡统一口径

- **唯一口径定义**（全站三处：首页、计划页、背卡页严格一致）：
  - **到期背卡数（`due_card_count` / `due_flashcards`）** = **已学过且在当前学习日窗口截止前到期的普通复习卡数量**，即：
    - `Flashcard.user_id == USER`
    - 排除系统错题卡 `~has_tag(Flashcard.tags_json, "系统:错题FSRS")`
    - `FsrsState.state != "new"` 且 `FsrsState.due_at < day_end`
  - **新卡（`state == "new"`）不算到期背卡**。`/flashcards/due` 队列仍按每日 20 张新卡额度返回待学习卡片，但背卡页顶部/角标显示到期复习数时仅统计 `state !== "new"`（可旁注「新卡 N 张」）。
- **涉及文件**：
  - Codex：`backend/app/services/fsrs.py`（提供 `due_review_counts`）、`backend/app/routers/policy.py`、`backend/app/services/plan_service.py`、`frontend/src/lib/offlineEngine/index.ts`
  - Antigravity：`frontend/src/pages/FlashcardsPage.tsx`

## 4. 薄弱推荐防误判与今日闭环可达终态

- **核心规则**：
  - `backend/app/services/wrong_reviews.py:pattern_result` 与 `frontend/src/lib/offlineEngine/index.ts`：
    - 当 `0 < attempted < 3` 时，样本量不足，**禁止**返回 `mastery_level = "improving"` 或 `recommended_action = "maintain"`：
      - 若 `due > 0`，`recommended_action = "review_due"`；否则 `recommended_action = "drill_new"`。
      - `mastery_level = "weak"`（当 `active > 0` 或 `accuracy < 0.6`）或 `"untested"`（样本不足不判定为 improving/solid）。
    - 前端 `WrongBookPage.tsx` 在 `attempted_count < 3` 时展示「样本太少，先多做几道」，不展示「维持」。
  - `frontend/src/components/TodayBoostLoopPanel.tsx`：
    - 第 2 步「薄弱题型专项突破」不再要求 `weakPatterns.length === 0`。
    - 改为可达成条件：仅统计真正需要攻克的薄弱题型（`mastery_level === "weak"` 且 `attempted_count >= 3`，或存在 `active_wrong_count > 0`），并且当**今日已完成专项攻克（今日刷题数 ≥ 1 或已攻克薄弱题型 ≥ 1）且无待清到期错题**，或当前无活跃薄弱题型时，`step2Done = true`，用户可顺畅走到 `3/3` 终态。

## 5. 真题空态诚实提示与 `verified` 严格口径

- **核心规则**：
  - `MockExamPage.tsx`：真题卷列表为空（`pastPapers.length === 0`）时不隐藏该区块，显示诚实提示：「内置没有真题卷，需要导入带 `真题:` 标签的题」，并提供跳转 `/import-export` 导入入口。
  - 种子数据收紧 `verification_status` 口径：
    - 仅 `source_ref` 包含 `"河北省教育考试院专升本考试说明对齐"` 的条目（即 `v019_syllabus_complete_pack.zsb.json` 的 48 道题及对应笔记）保留 `"verified"`。
    - 其余种子包（`it_intro_sample`、`math1_sample`、`m2_mock_pack`、`v019_hebei_highfreq_humanities`、`v019_hebei_highfreq_stem` 等所有含 `"自编"` 或非官方说明对齐的题目/笔记）全部降级为 `"unverified"`。
    - `scripts/validate_seed.py` 增加强校验：任何 `source_ref` 含 `"自编"` 或不含 `"河北省教育考试院专升本考试说明对齐"` 的题目/笔记若标为 `"verified"` 直接报错。
    - `scripts/build_offline_seed_bundle.py` 不再硬编码 `"verified"`，按种子包实际 `verification_status` 透传并重建 `frontend/src/data/offlineSeedBundle.json`。

---

## 三方文件所有权（严禁越界）

| 角色 | 独占修改文件 |
| :--- | :--- |
| **Codex** | `backend/app/services/seed.py`, `backend/app/services/plan_service.py`, `backend/app/services/fsrs.py`, `backend/app/routers/policy.py`, `backend/app/services/wrong_reviews.py`, `backend/tests/test_m3_plan_focus_sprint.py`, `backend/tests/test_v015_weak_pattern_fsrs.py`, `frontend/src/lib/examRemediation.ts`, `frontend/src/lib/offlineEngine/index.ts` |
| **DSH** | `backend/seed_data/*.zsb.json` (不含修改 v019_syllabus_complete_pack 的 48 道), `scripts/validate_seed.py`, `scripts/build_offline_seed_bundle.py`, `frontend/src/data/offlineSeedBundle.json` |
| **Antigravity** | `docs/AUDIT_FIX_CONTRACT.md`, `frontend/src/pages/MockExamPage.tsx`, `frontend/src/pages/PlanFocusPage.tsx`, `frontend/src/pages/PolicyAdmissionPage.tsx`, `frontend/src/pages/DashboardPage.tsx`, `frontend/src/components/TodayBoostLoopPanel.tsx`, `frontend/src/pages/WrongBookPage.tsx`, `frontend/src/pages/FlashcardsPage.tsx` |
