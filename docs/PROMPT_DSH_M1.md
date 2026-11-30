# 派单给 DSH（workbuddy 号池）：M1 种子数据编写

你只负责编写 `backend/seed_data/` 目录下的静态种子数据 JSON 文件，**不要修改任何 Python 或前端代码**。

## 必须严格遵守的契约
请先阅读 `backend/app/schemas/package.py` 中的 `ZsbPackageSchema` 定义，所有文件必须 100% 通过校验脚本：
```powershell
backend\.venv\Scripts\python.exe scripts/validate_seed.py
```

## 任务清单（写入 `backend/seed_data/`）
创建以下 4 个 `.zsb.json` 文件（`schema_version: "1.0"`，全部标注 `source_ref: "自编样例"`、`license: "CC-BY-4.0"`、`verification_status: "unverified"`，其中确知事实如高数公式可标 `"verified"`）：

1. `backend/seed_data/politics_sample.zsb.json`（政治，subject_code=`politics`）
   - 考纲树（至少 4 个一级章 + 8 个二级节：马克思主义哲学、毛中特、习思想、时政热点）。
   - 至少 10 道覆盖 `single`/`multiple`/`judge`/`essay` 的高质量样例题（主观题必须带 `scoring_points_json`）。
   - 至少 8 张 FSRS 记忆卡片（含 `cloze` 挖空、`mnemonic` 口诀、`pair` 易混配对）。
   - 至少 2 篇 `knowledge_notes` 勾画整理稿（其中一篇以“马克思主义哲学的鲜明特征：实践性、科学性、人民性、发展性”为主题，包含准确的 `annotations_json` 字符起止偏移 `start`/`end` 区分 `box`/`underline`/`bracket`，配口诀与 `confusable_pairs_json` 如“最鲜明品格-人民性”、“政治立场-人民至上”、“理论品质-与时俱进”）。
   - 至少 4 条 `knowledge_edges` 知识图谱关联边。

2. `backend/seed_data/english_sample.zsb.json`（英语，subject_code=`english`）
   - 考纲树（核心词汇、语法结构、阅读理解、翻译与写作）。
   - 至少 10 道覆盖 `single`/`fill`/`essay` 的样例题。
   - 至少 8 张高频专升本词汇与长难句 FSRS 卡片（`vocab`/`cloze`）。
   - 至少 1 篇语法/写作模板 `knowledge_notes` + 3 条 `knowledge_edges`。

3. `backend/seed_data/math1_sample.zsb.json`（高等数学（一），subject_code=`math1`）
   - 考纲树（函数与极限、导数与微分、不定积分与定积分、常微分方程、向量代数与空间解析几何、多元函数微积分）。
   - 至少 10 道覆盖 `single`/`fill`/`calc` 的样例题，数学公式使用标准 LaTeX（`$...$` 或 `$$...$$`，注意 JSON 反斜杠双写 `\\`）。
   - 至少 8 张核心公式 FSRS 卡片（重要极限、等价无穷小、基本求导/积分表）。
   - 至少 1 篇“极限与等价无穷小母题套路” `knowledge_notes` + 4 条 `knowledge_edges`。

4. `backend/seed_data/it_intro_sample.zsb.json`（信息技术概论，subject_code=`it_intro`）
   - 考纲树（计算机基础与数制编码、操作系统与硬件、计算机网络与子网划分、数据库与 SQL、算法与数据结构基础）。
   - 至少 10 道覆盖 `single`/`multiple`/`judge`/`fill`/`calc` 的样例题（包含进制转换、原反补码、子网掩码、SQL 基础）。
   - 至少 8 张核心概念 FSRS 卡片。
   - 至少 1 篇“数制与网络易混概念” `knowledge_notes` + 4 条 `knowledge_edges`。

## 严格检查点（出错会导致校验失败）
- 所有 `uid` 全局唯一；`node_uid`/`parent_uid`/`source_question_uid`/`source_note_uid` 必须在同一文件中存在。
- `annotations_json` 中的 `start`、`end` 必须严格对应 `raw_text_md[start:end]` 且 `0 <= start < end <= len(raw_text_md)`。
- `answer_json` 严格按 `docs/API_CONTRACT.md` 2.1 节的题型格式编写。
- 完成后运行 `backend\.venv\Scripts\python.exe scripts/validate_seed.py`，必须全部 `[PASS]`。
