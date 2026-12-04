# ZSB Studio v0.15.0 Stage-0 契约：薄弱题型诊断、专项攻克、FSRS 错题闭环与历年真题模考

> 状态：**Stage-0 锁定**（2026-12-04）  
> 目标：在不新增数据库表、不新增一级导航菜单、完全兼容 `v0.14.0` 跨网络云同步与 iOS IndexedDB 离线引擎的前提下，打通「历年真题模考 → 专门题型薄弱诊断 → 专项刷题达标 → 错题 FSRS-5 遗忘曲线自动复测」完整闭环。

---

## 1. 零迁移数据约定（核心不变式）

### 1.1 题目标签命名空间（复用 `questions.tags_json`）
- **专门题型标签**：`"题型:<pattern_name>"`，例如 `"题型:洛必达法则求极限"`、`"题型:分部积分法"`。
  - 一道题必须至少有 1 个 `题型:` 标签（若历史旧题暂无，诊断引擎自动回退到所属章节标题 `node.title`）。
- **历年真题套卷标签**：`"真题:<paper_key>"`，例如 `"真题:2024河北高数一"`、`"真题:2023河北高数一"`、`"真题:2022河北高数一"`。
  - 同套卷题目按 `uid` 升序排列保证固定题序。

### 1.2 错题 FSRS-5 调度卡约定（复用 `flashcards` + `fsrs_states` + `fsrs_review_logs`）
- 零新增表，天然纳入 `v0.14.0` 7 张进度表双端云同步。
- 当题目被 `mark_wrong()` 判错时（无论来自普通练习、专项练习还是真题模考），幂等 upsert 一条专属错题调度卡：
  - `uid`: `f"wrong-fsrs-{question.uid}"`
  - `user_id`: `settings.default_user_id`
  - `subject_id`: `question.subject_id`
  - `node_id`: `question.node_id`
  - `source_question_id`: `question.id`
  - `card_type`: `"qa"`
  - `front_md`: `question.stem_md[:500]`
  - `back_md`: `question.analysis_md[:1000] or "请前往错题重做验真"`
  - `tags_json`: `["系统:错题FSRS", ...question 中所有以 "题型:" 开头的标签]`
- 关联 `FsrsState`：
  - 首次创建时 `state = "learning"`, `due_at = at + timedelta(hours=24)`（符合遗忘曲线首次复习间隔）。
  - 若已存在且再次做错：重置 `due_at = at + timedelta(hours=12)`，`lapses += 1`（防止错题长期沉睡）。
- **与普通闪卡隔离**：普通 `FlashcardsPage` 列表/复习默认过滤掉带 `"系统:错题FSRS"` 标签的卡片（`GET /api/v1/flashcards` 和 `GET /api/v1/flashcards/due` 默认排除，除非显式传 `include_wrong_fsrs=true`），避免错题重做卡混入背诵闪卡。

---

## 2. 后端与离线引擎同构 API 契约（Track A — Codex）

以下所有端点必须在 **FastAPI 后端** 与 **前端离线引擎 (`frontend/src/lib/offlineEngine/`)** 同构实现，返回字段结构完全一致。

### 2.1 薄弱题型聚合诊断
`GET /api/v1/wrong-book/weak-patterns?subject_id={int?}&limit={int=30}`

返回 `WeakPatternOut[]`（按 `weak_score` 降序、`active_wrong_count` 降序、`pattern` 升序）：
```json
{
  "subject_id": 4,
  "subject_name": "高等数学（一）",
  "node_id": 61,
  "node_title": "数列与函数极限",
  "pattern": "洛必达法则求极限",
  "total_questions": 8,
  "attempted_count": 5,
  "wrong_attempts": 3,
  "correct_attempts": 2,
  "accuracy": 0.4,
  "active_wrong_count": 2,
  "due_fsrs_count": 1,
  "weak_score": 74,
  "mastery_level": "weak",
  "recent_trend": "down",
  "recommended_action": "drill_new"
}
```
- **分组键**：`(subject_id, pattern)`，其中 `pattern` 取题目 `tags_json` 中首个 `题型:` 去掉前缀后的名称；若无 `题型:` 标签则回退到 `node_title`（若 `node_id` 为空则 `"未分类题型"`）。
- **`weak_score`（0..100）确定性公式**：
  - `attempted_count == 0`：`weak_score = 0`，`mastery_level = "untested"`，`recommended_action = "drill_new"`。
  - `attempted_count > 0`：
    - `error_rate = 1 - accuracy`
    - `confidence = min(1.0, attempted_count / 3.0)`（防止只做 1 题就极端虚高）
    - `weak_score = round(min(100, error_rate * 65 * confidence + min(25, active_wrong_count * 8) + min(10, due_fsrs_count * 5)))`
  - `mastery_level`：`weak_score >= 55` -> `"weak"`；`25 <= weak_score < 55` -> `"improving"`；`< 25` -> `"solid"`。
  - `recent_trend`：对比最近 3 次作答与更早作答正确率差值（`>= +0.1` 为 `"up"`，`<= -0.1` 为 `"down"`，否则 `"flat"`；不足 4 次为 `"flat"`）。
  - `recommended_action`：`due_fsrs_count > 0` -> `"review_due"`；否则 `mastery_level == "weak"` 或 `"untested"` -> `"drill_new"`；否则 `"maintain"`。

### 2.2 到期错题 FSRS 复习队列
`GET /api/v1/wrong-book/due-reviews?subject_id={int?}&limit={int=20}&include_upcoming={bool=false}`

返回 `WrongFsrsDueItemOut[]`（按 `due_at` 升序）：
```json
{
  "card_id": 1027,
  "wrong_book_id": 15,
  "subject_id": 4,
  "subject_name": "高等数学（一）",
  "node_id": 61,
  "node_title": "数列与函数极限",
  "pattern": "洛必达法则求极限",
  "wrong_count": 2,
  "mastery_status": "unmastered",
  "error_tag": "calculation",
  "user_note_md": "",
  "is_due": true,
  "fsrs_state": {
    "state": "learning",
    "due_at": "2026-12-04T08:00:00Z",
    "reps": 1,
    "lapses": 0,
    "stability": 1.2,
    "difficulty": 5.4
  },
  "question": { "...QuestionBlindOut..." }
}
```
- `include_upcoming=false`（默认）仅返回 `due_at <= now`；`include_upcoming=true` 额外包含未来 48 小时内到期的错题（`is_due=false`），方便用户提前复习。
- 过滤掉 `WrongBook.mastery_status == "mastered"` 的记录。

### 2.3 到期错题原地重做并回写 FSRS-5
`POST /api/v1/wrong-book/due-reviews/{card_id}/submit`

入参 `WrongFsrsSubmitIn`：
```json
{
  "client_submission_id": "uuid-or-idempotent-key",
  "user_answer": { "selected": "A" },
  "time_spent_sec": 35,
  "self_rating": 3
}
```
- `self_rating` 可选（`1 | 2 | 3 | 4`，对应 FSRS Again / Hard / Good / Easy）。
- 行为：
  1. 校验 `card_id` 为有效错题 FSRS 卡且关联有效 `source_question_id`。
  2. 幂等校验 `client_submission_id`（查 `AttemptLog`）。
  3. 用 `grade()` 判分，写入 `AttemptLog`（`mode="review"`）。
  4. 计算 FSRS `rating`：
     - 客观题：`grading_status == "correct"` -> `self_rating` 若在 `{2,3,4}` 则采用，否则 `3`；`grading_status != "correct"` -> `1`。
     - 主观题（`calc`/`essay`）：以 `self_rating` 为准（默认 `3`；若 `self_rating == 1` 则 `grading_status = "wrong"`，`2` -> `"partial"`，`3|4` -> `"correct"`）。
  5. 调用现有 FSRS-5 调度算法更新 `FsrsState` 并写入 `FsrsReviewLog`（`client_review_id = f"wrong-review-{client_submission_id}"`）。
  6. 若 `rating == 1`：更新 `WrongBook`（`wrong_count += 1`, `mastery_status = "unmastered"`）。若 `rating >= 3`：`mastery_status = "mastered"`（当 `next_state.reps >= 2 and next_state.scheduled_days >= 7`）否则 `"reviewing"`。
  7. 返回 `WrongFsrsSubmitOut`：包含判分结果（`attempt_id`, `grading_status`, `correct_answer`, `analysis_md`, `scoring_points`）、`rating_applied`、`next_due_at`、`scheduled_days`、`mastery_status`。

### 2.4 专项抽题扩展（向后兼容）
`POST /api/v1/practice/session`
- `PracticeSessionIn` 新增 3 个可选字段：
  - `pattern: str | None = None`（匹配 `tags_json` 含 `f"题型:{pattern}"`；若无匹配则回退匹配 `node.title == pattern`）
  - `prefer_unanswered: bool = False`（优先返回从未做过的题，其次做错过的题，最后做对过的题）
  - `source_tag: str | None = None`（精确匹配 `tags_json` 中某标签，如 `"真题:2024河北高数一"`）

### 2.5 历年真题套卷清单与固定组卷（复用 `exams.py`）
1. `GET /api/v1/exams/past-papers?subject_code={str?}`
   - 扫描 `questions.tags_json` 中所有 `"真题:<paper_key>"` 标签，聚合返回 `PastPaperSummaryOut[]`：
     `paper_key`, `source_tag` (`"真题:<paper_key>"`), `title`, `year` (`int | null`, 从 `paper_key` 前 4 位数字解析), `subject_id`, `subject_code`, `subject_name`, `question_count`, `q_type_counts` (`dict[str, int]`).
2. `POST /api/v1/exams/papers/generate`
   - `ExamPaperGenerateIn` 新增可选字段 `source_tag: str | None = None`。
   - 当传入 `source_tag` 时，严格筛选 `tags_json` 包含 `source_tag` 的题目并按 `uid` 升序固定组卷（`mode="single_subject"`，保留现有计分、时长、交卷判分与成绩报告逻辑）。

---

## 3. 题型词典与高数标杆题库契约（Track B — DSH）

### 3.1 四科标准题型词典
路径：`frontend/src/data/patternTaxonomy.json`（单一事实源，前后端与校验脚本共用）
```json
{
  "schema_version": 1,
  "exam_region": "河北专升本",
  "subjects": [
    {
      "subject_code": "math1",
      "subject_name": "高等数学（一）",
      "chapters": [
        {
          "node_uid": "node-math1-ch1-s2",
          "node_title": "数列与函数极限",
          "patterns": ["等价无穷小替换求极限", "洛必达法则求极限", "两个重要极限", "分段函数连续性与间断点"]
        }
      ]
    }
  ]
}
```
- 必须覆盖全部 4 科（`math1`、`english`、`politics`、`it_intro`），其中 `math1` 精确绑定以下现有 `node_uid`：
  - `node-math1-ch1-s1`（函数概念与性质）
  - `node-math1-ch1-s2`（数列与函数极限）
  - `node-math1-ch1-s3`（无穷小与等价无穷小）
  - `node-math1-ch2-s1`（导数定义与计算）
  - `node-math1-ch2-s2`（微分与高阶导数）
  - `node-math1-ch3-s1`（不定积分）
  - `node-math1-ch3-s2`（定积分及其应用）
  - `node-math1-ch4-s1`（一阶微分方程）
  - `node-math1-ch4-s2`（二阶常系数线性微分方程）
  - `node-math1-ch5-s1`（向量代数）
  - `node-math1-ch5-s2`（平面与直线）
  - `node-math1-ch6-s1`（偏导数与全微分）
  - `node-math1-ch6-s2`（二重积分）
  - `node-m2-math1-ch7`（无穷级数）

### 3.2 高数（一）细分子题型 + 3 套历年真题模拟套卷种子包
路径：`data/seeds/v015_math1_patterns_and_past_papers.zsb.json`
- 格式：标准 `.zsb.json`（`schema_version: 1`，必须通过 `python scripts/validate_seed.py`）。
- 规模与结构：
  1. **3 套河北专升本高数（一）历年真题同源全真模拟套卷**：
     - `真题:2024河北高数一`（15 题：8 单选 + 4 填空 + 3 计算）
     - `真题:2023河北高数一`（15 题：8 单选 + 4 填空 + 3 计算）
     - `真题:2022河北高数一`（15 题：8 单选 + 4 填空 + 3 计算）
  2. **高数（一）高频专门题型母题与变式库**：≥ 45 题（总计 ≥ 90 道高质量高数新题），覆盖 18+ 个细分子题型，确保每个高频题型在库中都有 ≥ 3 道题可供专项练习。
  3. **质量硬约束**：
     - 所有题目 `uid` 以 `v015-math1-` 开头，全局唯一，不与现有 `questions` 冲突。
     - 每题 `tags_json` 必须包含至少 1 个 `"题型:<name>"`（且 `<name>` 必须存在于 `patternTaxonomy.json` 中）；套卷题额外包含 `"真题:<paper_key>"`。
     - 答案格式严格匹配 `q_type`：`single` -> `{"correct": "A"}`；`fill` -> `{"blanks": [{"acceptable": ["..."], "case_sensitive": false}]}`；`calc` -> `{"reference_md": "...", "scoring_points": [{"keyword": "...", "score": 5, "description": "..."}]}` 且同步填 `scoring_points_json`。
     - `analysis_md` 必须写清解题步骤、所用定理/公式与易错点；数学公式使用标准 LaTeX（`$...$` / `$$...$$`）。

### 3.3 契约校验脚本
路径：`scripts/validate_v015_contract.py`
- 校验 `frontend/src/data/patternTaxonomy.json` 结构与 4 科完整性。
- 校验 `data/seeds/v015_math1_patterns_and_past_papers.zsb.json` 全部题目格式、答案结构、UID 唯一性、每题都有合法 `题型:` 标签、3 套真题卷各含 15 题且题型配比正确。

---

## 4. 前端 UI 集成契约（Track C — Antigravity）

1. **`frontend/src/api/endpoints.ts`**：新增 `getWeakPatterns`、`getDueWrongReviews`、`submitWrongFsrsReview`、`getPastPapers`；扩展 `startPracticeSession` 与 `generateExamPaper` 参数类型。
2. **`MockExamPage.tsx`**：顶部模式切换「历年真题套卷」/「自由随机模考」，列出 `getPastPapers()` 套卷卡片（年份、科目、题型构成、一键开考），交卷后报告页展示「本卷错题所属薄弱题型」一键跳专项。
3. **`WrongBookPage.tsx`**：升级为「薄弱诊断与错题中心」，顶部 3 Tab：
   - `薄弱题型雷达`：按科目展示 `WeakPatternOut` 卡片（薄弱度进度条、正确率、错题数、到期数、「一键专项攻克」按钮直跳 `/practice?subject=...&pattern=...&prefer_unanswered=1`）。
   - `今日到期错题 (FSRS)`：展示 `WrongFsrsDueItemOut`，支持原地作答/自评并直接提交 `submitWrongFsrsReview`，即时显示判分解析与下次 FSRS-5 复习日期；支持切换「含 48h 内即将到期」。
   - `全部错题本`：保留现有错题本列表、热力图与打印重测卷。
4. **`PracticePage.tsx`**：解析 URL 参数 `pattern`、`prefer_unanswered`，专项模式下顶部展示「专项攻克条（当前题型、本轮正确率、连续答对进度）」。
5. **`DashboardPage.tsx`**：增加精简「今日薄弱攻克 + 到期错题」卡片，点击直达薄弱题型专项或到期错题复习。

---

## 5. 验收门禁
- `pytest backend/tests/test_v015_weak_pattern_fsrs.py -q` 全绿
- `node scripts/verify_v015_offline_weak_pattern.mjs` 全绿
- `python scripts/validate_v015_contract.py` PASS
- `python scripts/validate_seed.py data/seeds/v015_math1_patterns_and_past_papers.zsb.json` PASS
- `npm --prefix frontend run build` PASS
- `python scripts/validate_platform_isolation.py` 0 violation
