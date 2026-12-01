# M10 Stage-0 契约规范（v0.8.1）：真实备考内容灌入 + 智能清洗去重 + AI 导入知识概括报告

> **目标**：
> 1. **来源可溯（Provenance）**：全站每一条知识点笔记、题目、背卡都明确标注来源（`user_import` 我的导入 / `official_research` 联网考纲补全 / `ai_completed` AI补全·待核验 / `builtin_seed` 内置基础），支持一眼识别与按来源筛选。
> 2. **脏资料智能清洗**：针对微信收藏/本地批量导入的重复、近重复、缺答案/缺解析、乱码残片，实现「精确跳过 + 相似合并取更完整 + AI 补全解析标待核验 + 乱码进收件箱不污染题库」。
> 3. **AI 导入知识概括报告**：每次导入完成后生成持久化报告，包含「清洗账单 + AI 知识概括（按科目/章节提炼考点与易混点）+ 河北考纲盲区体检 + 一键行动入口」，支持离线规则降级与后续一键补跑 AI、转存知识库笔记、导出 Markdown。
> 4. **四科真实备考内容灌入**：基于 2026 河北专升本官方考纲，扩充四科高质量真实考纲知识笔记、高频题库与 FSRS 背卡种子包（全部带 `official_research` 标注）。
> **基线版本**：`v0.8.0`（commit `f9496d5`，已具备 iOS App 内一键热更新，本轮升级发 `v0.8.1` 即可手机免重签直升）。

---

## 1. 来源标注（Provenance）统一契约

### 1.1 来源枚举 `SourceOrigin`
所有 `KnowledgeNote`、`Flashcard`、`QuestionFull` 统一使用以下规范值（向后兼容既有 `source_ref` 字段，不破坏老库）：
- `user_import`：用户从微信收藏或本地文件导入（前端徽章：`我的导入`）
- `official_research`：联网核查 2026 河北专升本考纲/真题整理的官方补全内容（前端徽章：`考纲补全`）
- `ai_completed`：导入时原件缺答案/缺解析，由 AI 自动补齐的内容（前端徽章：`AI补全·待核验`，用户核验后可转为 `user_import`）
- `builtin_seed`：原有内置基础示例（前端徽章：`内置种子`）

### 1.2 持久化方式（前后端 + 离线引擎同口径）
- **后端 SQLite**：在 `knowledge_notes`、`flashcards`、`questions` 三表增加可空列 `source_origin TEXT DEFAULT 'builtin_seed'` 与 `needs_review INTEGER DEFAULT 0`（在 `backend/app/database.py` 启动时安全 `ALTER TABLE` 兼容老库）。
- **离线引擎 `offlineEngine`**：同口径支持 `source_origin` 与 `needs_review` 字段；老数据无该字段时按 `uid` 前缀自动推断（`wechat-*` → `user_import`，`hb-research-*` → `official_research`，其余 → `builtin_seed`）。
- **查询筛选扩展**：
  - `GET /api/v1/questions`、`GET /api/v1/flashcards`、`GET /api/v1/knowledge/notes` 均新增可选查询参数 `source_origin` 与 `needs_review`。
  - 新增确认核验端点：`POST /api/v1/questions/{id}/verify-ai`（将 `needs_review` 置为 `false`，若 `source_origin == 'ai_completed'` 则转为 `user_import`），离线引擎同步实现。

---

## 2. 河北专升本四科官方考纲骨架（盲区体检单一真源）

新增 `backend/seed_data/hebei_syllabus_2026.json`（同步打包进 `frontend/src/data/offlineSeedBundle.json`）：
- `politics`（政治，100 分，不考史纲/思修）：
  1. 马原·导论与世界的物质性（唯物论与辩证法）
  2. 马原·实践与认识及其发展规律（认识论）
  3. 马原·人类社会及其发展规律（唯物史观）
  4. 毛中特·毛泽东思想与新民主主义/社会主义改造
  5. 毛中特·中国特色社会主义理论体系（邓/三/科）
  6. 习思想·十个明确/十四个坚持/五位一体/四个全面
  7. 重大时事政治与论述/材料分析高频专题
- `english`（公共英语，100 分，41 题）：
  1. 语音知识（字母及组合发音辨析）
  2. 情景对话（日常与职场高频交际用语）
  3. 核心词汇与词法（3500 词、构词法、词义辨析）
  4. 核心语法与句法（时态语态、非谓语、三大从句、虚拟/倒装）
  5. 阅读理解与选词填空（50 分核心提分模块）
  6. 完形填空与书面表达（写作模板与高频连接词）
- `math1`（高等数学一，150 分）：
  1. 函数、极限与连续（两个重要极限、等价无穷小、间断点）
  2. 一元函数微分学（求导法则、中值定理、洛必达、单调/极值/凹凸）
  3. 一元函数积分学（换元/分部、牛顿-莱布尼茨、面积与旋转体体积）
  4. 多元函数微积分学（偏导/全微分、条件极值、二重积分直角/极坐标）
  5. 常微分方程（一阶可分离/齐次/线性、二阶常系数线性）
- `it_intro`（信息技术导论，150 分，2026 理工 3/4 核心专业综合）：
  1. 计算机基础与软硬件系统（冯·诺依曼、性能指标、信息安全与病毒）
  2. 数制转换与信息编码（二/十/十六进制、原/反/补码、ASCII/汉字码）
  3. 操作系统基础（OS 功能、文件/目录管理、系统维护）
  4. 办公软件应用（Word 排版、Excel 函数/引用/图表、PPT）
  5. 计算机网络与 Internet（OSI/TCP-IP、IPv4/子网掩码、DNS/WWW/FTP）

每个章节包含：`chapter_id`, `subject_code`, `title`, `weight_hint`, `keywords: string[]`（用于离线关键词匹配 + AI 覆盖度判定）。

---

## 3. 微信脏资料智能清洗引擎（`frontend/src/lib/wechatImport/cleaner.ts`）

在提交入库前执行 4 步清洗流水线（电脑为主批量跑、手机同样可用）：
1. **精确去重**：保持现有规范化内容哈希去重（直接跳过并计入 `exact_duplicates`）。
2. **近重复智能合并（留更完整）**：
   - 归一化题干/标题（去除题号 `1.`/`(1)`/`【例题】`、空白符、标点符号），计算 Jaccard / 字符 n-gram 相似度（阈值 `>= 0.78`）。
   - 命中已有库中条目或同批次重复条目时，比较完整度得分（有无答案 + 有无解析 + 选项完整度 + 正文字数）：
     - 若新条目更完整：更新/补全已有条目（计入 `merged_enriched`）；
     - 若旧条目更完整：跳过新条目（计入 `near_duplicates_skipped`）。
3. **缺答案/缺解析自动补全**：
   - 识别缺答案或解析长度 `< 12` 字的题目；
   - 若已开启 AI（桌面号池或移动端 AI），批量调用 AI 补全答案/解析，并自动标记 `source_origin = "ai_completed"`、`needs_review = true`（计入 `ai_completed_count`）；
   - 若无 AI，保留入库但标记 `needs_review = true` 并在报告中列出待补清单。
4. **残缺/乱码拦截进收件箱**：
   - 识别乱码比例过高、截断无选项且无答案、或字符数过短的残片，不污染正式题库，写入持久化「待整理收件箱」（`zsb_import_inbox_v1` / 后端 `import_inbox_items`），供用户随时手动修复或丢弃（计入 `inbox_quarantined`）。

---

## 4. AI 导入知识概括报告契约（`ImportReport`）

### 4.1 数据结构
```ts
export interface ImportReport {
  id: string;
  created_at: string;
  source_name: string;
  source_kind: string;
  file_count: number;
  ai_enhanced: boolean; // true = AI 深度概括；false = 本地规则降级报告（可一键补跑 AI）
  stats: {
    inserted_notes: number;
    inserted_flashcards: number;
    inserted_questions: number;
    exact_duplicates: number;
    near_duplicates_merged: number;
    near_duplicates_skipped: number;
    ai_completed_count: number;
    inbox_quarantined: number;
  };
  knowledge_summary_md: string; // AI 整理出的知识概括（按科目/章节提炼核心考点、高频结论、易混辨析）
  subject_breakdown: Array<{
    subject_code: WechatSubjectCode;
    notes: number;
    questions: number;
    flashcards: number;
    covered_chapters: string[];
    missing_chapters: string[]; // 对照 2026 河北考纲标出的盲区章节
  }>;
  highlights: string[];        // 本次导入的 3–5 条关键发现
  action_suggestions: Array<{
    label: string;
    route: string;             // e.g. "/practice?source_origin=user_import"
  }>;
  inserted_note_ids: number[];
  inserted_question_ids: number[];
  inserted_flashcard_ids: number[];
}
```

### 4.2 持久化与操作
- 离线模式持久化在 `localStorage`（`zsb_import_reports_v1`，保留最近 50 份，且纳入胶囊/局域网同步与 OTA 快照）；后端模式同步提供 `GET/POST /api/v1/import-reports` 与 `POST /api/v1/import-reports/{id}/save-note`。
- 支持 4 个动作：
  1. **一键补跑 AI 深度概括**（对离线降级生成的规则报告生效）；
  2. **一键转存为知识库笔记**（`source_origin: "user_import"`）；
  3. **导出 Markdown 文件**；
  4. **一键行动跳转**（直达刷本次新题 / 背本次新卡 / 查看待核验 AI 补全题）。

---

## 5. 四科真实备考内容种子包（`official_research` 标注）

新增 `backend/seed_data/hebei_2026_core_pack.zsb.json`（同步合入 `scripts/build_offline_seed_bundle.py` 与 `frontend/src/data/offlineSeedBundle.json`）：
- 所有条目统一 `uid` 前缀 `hb-research-`、`source_origin: "official_research"`、`source_ref: "2026河北专升本考纲联网补全"`。
- 内容规模（扎实真题级质量，拒绝水题）：
  - **政治**：≥ 6 篇考纲核心知识笔记 + ≥ 20 道高频真题/模拟题 + ≥ 15 张必背 FSRS 背卡（覆盖马原/毛中特/习思想/时政，不含史纲思修）。
  - **公共英语**：≥ 4 篇核心语法/阅读/写作模板笔记 + ≥ 20 道高频语法/词汇/语音/对话题 + ≥ 15 张高频词组/易混词背卡。
  - **高等数学（一）**：≥ 5 篇核心公式与题型方法笔记 + ≥ 20 道极限/导数/积分/二重积分/微分方程题 + ≥ 15 张必背公式背卡。
  - **信息技术导论**：≥ 5 篇考纲模块笔记 + ≥ 20 道进制编码/OS/Office函数/IPv4子网/网络协议题 + ≥ 15 张高频考点背卡。
- 合计新增 ≥ 20 篇高密度考纲笔记 + ≥ 80 道高质量高频题 + ≥ 60 张核心背卡，并新增校验脚本 `scripts/validate_hebei_core_pack.py` 强制校验格式、答案有效性、解析非空与 `source_origin` 标注。

---

## 6. 分工与验收门禁

- **Codex（后端 + 离线引擎 + 智能清洗/报告引擎 + 四科真实内容种子包 + 单测）**：
  1. 后端与离线引擎 `source_origin` / `needs_review` 字段、筛选参数、`verify-ai` 端点、收件箱与导入报告持久化 API。
  2. `backend/seed_data/hebei_syllabus_2026.json` + `backend/seed_data/hebei_2026_core_pack.zsb.json` + `scripts/validate_hebei_core_pack.py`，并重建 `frontend/src/data/offlineSeedBundle.json`。
  3. `frontend/src/lib/wechatImport/cleaner.ts` + `frontend/src/lib/wechatImport/reportGenerator.ts`（精确/近重复合并 + AI 补全解析 + 乱码进收件箱 + AI 知识概括报告 + 离线降级规则报告 + 考纲盲区体检），补全 `backend/tests/test_m10_import_report.py` 与 `scripts/verify_m10_import_report.mjs`。
- **Antigravity（主控 / 前端 UI 呈现 + 全站来源徽章与筛选 + 验收发版 `v0.8.1`）**：
  1. 在 `WechatImportWorkbench.tsx` / `ImportExportPage.tsx` 接入「AI 导入知识概括报告面板 + 历史报告抽屉 + 待整理收件箱 + 一键转存笔记/导出 MD/补跑 AI」。
  2. 在 `PracticePage.tsx`、`FlashcardsPage.tsx`、`KnowledgeStudioPage.tsx`、`WrongBookPage.tsx` 加上清晰的来源徽章（`我的导入` / `考纲补全` / `AI补全·待核验`）、按来源筛选与「一键确认核验」按钮。
  3. 全量验收并发布 `v0.8.1`（你手机装好 `v0.8.0` 后，直接 App 内点一键热更新即可秒升 `v0.8.1`，零重签！）。
