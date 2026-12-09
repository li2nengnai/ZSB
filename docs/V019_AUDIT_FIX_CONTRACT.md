# V0.19 审计缺陷全量修复契约（Stage-0 Contract）

> 依据：`ZSB后端功能审计.md` + `ZSB-前端实测报告与截图.zip`（基线 `v0.18.3` / `055d4ca`），全部合入 `v0.19.0`。

## 1. 文件所有权与硬红线

- **Codex（后端核心 + 自动化回归）**：仅修改 `backend/**`。严禁修改 `frontend/**`、`data/seeds/v016_*.zsb.json`、`frontend/src/data/patternTaxonomy.json`。严禁新增数据库表（如需归档标记，可使用已有列或启动期安全 `ALTER TABLE` 幂等补列）。
- **Antigravity（前端 UI/UX + 离线引擎对齐 + 集成验收）**：仅修改 `frontend/**` 与 `docs/**`。严禁修改 `backend/**`（除合流验收外）。严禁改变 3D 星图材质（`SpatialUniverse3D.tsx`、`KnowledgeGraph3D.tsx`、`crystalThree.ts`），严禁新增顶层路由（保持 12 路由），保持 Windows / iOS 更新通道隔离。

## 2. 后端接口契约（向后兼容）

1. **P1-1 删题保护（软归档）**
   - `DELETE /api/v1/questions/{id}`：
     - 未被 `attempt_logs`、`wrong_book` 或任何 `exam_papers` / `exam_sessions` 快照引用的题目：物理删除，返回 `{"deleted": true, "archived": false}`。
     - 已被历史作答、错题本或试卷/模考引用的题目：软归档（退出常规练习/组卷/默认题库列表），保留 `attempt_logs`、`wrong_book`、`question_versions`，确保已开考卷仍能正常交卷且重启后可查成绩单；返回 HTTP 200 `{"deleted": false, "archived": true, "reason": "referenced_by_history"}`。
   - `GET /api/v1/questions`：默认过滤已归档题，支持可选查询参数 `include_archived: bool = False`。

2. **P1-2 志愿目标有效当前分资格**
   - `GET /api/v1/admission/targets`（`AdmissionTargetOverviewOut`）：
     - 仅当模考会话覆盖完整 4 科（`politics`、`english`、`math1`、`it_intro`）且 4 科均已锁定提交、且无待自评主观题（`pending_manual_score == 0`）时，方可用于 `latest_mock_session_id` / `latest_mock_score` / `effective_current_score`（`score_basis = "mock_exam"`）。
     - 若存在更新的未完整或待评会话，不得覆盖完整四科成绩；在响应中补充可选诊断字段：`latest_partial_session_id: int | None = None`、`latest_partial_submitted_sections: list[str] = []`、`latest_partial_full_score: float = 0.0`、`latest_partial_pending_manual_score: float = 0.0`、`score_basis_note: str = ""`。
     - 同步更新既有测试 `test_target_crud_practice_estimate_and_latest_mock_override` 断言以匹配新规则。

3. **P1-3 模考自评后各出口分数一致**
   - `POST /api/v1/practice/attempts/{attempt_id}/self-grade`：同一事务内同步重算关联 `ExamSession` 的 `section_states_json`、会话 `auto_graded_score`（含自评最终得分）与 `pending_manual_score`，确保 `GET /exams/sessions/{id}`、`GET /exams/sessions/{id}/report`、`GET /exams/sessions` 与 `GET /admission/targets` 在自评前后、重复读取及重启后完全一致。

4. **P2-1 工作区游标并发不覆盖**
   - `PUT /api/v1/workspace/state`：对 `practice_cursors_json` 按科目 key 执行浅合并（保留未在本次 payload 中出现的科目游标；若显式将某科目值传为 `null` 则删除该科目游标）。

5. **P2-2 组卷默认考纲配置统一**
   - `POST /api/v1/exams/papers/generate`：当未显式传入 `exam_profile_id` 时，优先读取 `workspace_state.active_profile_id`，不存在时再回退系统默认 `is_default=True` 配置；显式传入仍优先。

6. **P2-3 多选漏选（`partial`）自动收录错题本**
   - 日常练习（`/practice/submit`）与模考交卷（`/exams/sessions/{id}/sections/{code}/submit`）：`grading_status in ("wrong", "partial")` 均触发幂等错题本收录与 FSRS 错题卡排期；同一提交重放不重复累加错题计数。

7. **P2-4 套卷来源分类与核验状态**
   - `GET /api/v1/exams/past-papers`：每项保留原字段，新增 `paper_origin: str`（`"verified_past_paper" | "authored_mock" | "unknown"`）与 `verification_status: str`（`"verified" | "unverified"`），依据套卷关联题目的来源元数据准确判定。

8. **测试时钟假红修复**
   - 统一 `backend/tests/test_v015_weak_pattern_fsrs.py` 中考试服务与 FSRS/错题到期查询时钟，确保全量 `pytest backend/tests` 零失败。

## 3. 前端体验与口径修复契约

1. **P1-1 错题本「专项攻克」不落空题单**：雷达卡片与练习页统一选题/匹配规则；无未做题时自动回退重练本专项错题；确实无题时在原卡片提示原因而不跳转空页。
2. **P1-2 答题卡/草稿按 `Esc` 不跳回首页**：全局星图 `Esc` 快捷键（`Layout.tsx`）让位给当前打开的局部抽屉/浮层；`PracticePage.tsx` 的题卡/草稿/筛选抽屉优先响应 `Esc` 关闭并归还焦点，切回练习时按题目 ID 恢复位置。
3. **P1-3 单科/待评模考成绩单防误导**：单科模考或存在待评主观题时，成绩单首屏突出本科已得分、待评上限与「去自评」，收起「500 分折算 · 未达省控线」误导性结论。
4. **P2-1 窄屏（手机/平板）作答操作收敛**：窄屏保留一套主操作，提交后优先把判分结果与解析标题滚入视野，避免底栏原位变「下一题」导致连点误翻页。
5. **P2-2 首页零记录误标「薄弱攻克」**：无作答证据时显示「今日摸底」与选题依据，有作答证据后再标「薄弱攻克」。
6. **P2-3 刷题转背卡直达 + 本轮已背计数**：转卡成功提示内提供「查看这张卡」直达入口；背卡页顶部计数改为「本轮已背」（当前会话复习张数），单卡历史次数放入卡片详情。
7. **口径统一**：`hebeiExamBlueprint.ts` 省控线对齐 2026 河北理工 3 种子数据（普通 303 / 原建档立卡 300，替换硬编码 240 并标注年份类别），300 分钟文案改为「四科净答题 300 分钟」。
