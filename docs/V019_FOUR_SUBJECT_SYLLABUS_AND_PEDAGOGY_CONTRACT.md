# ZSB Studio v0.19.0 Stage-0 契约：四科官方考纲阶梯主干 + 闭卷笔试专属学考工作台 + 全库孤儿归位与导入自动归章

> **状态**：Stage-0 已锁定（Antigravity + Codex + DSH 三方并行开发唯一事实源）
> **基线**：`v0.18.3` (`055d4ca`)
> **硬红线**：
> 1. **零新增数据库表、零新增顶层路由（保持 12 路由）**；`frontend/src/data/patternTaxonomy.json` 保持向后兼容不改，不破坏 `v0.16 / v0.17 / v0.18` 校验门禁。
> 2. **3D 星图核心文件不动**（`SpatialUniverse3D.tsx`、`KnowledgeGraph3D.tsx`、`crystalThree.ts` 视觉质感保持原样）。
> 3. **100% 面向河北专升本闭卷笔试**：剔除语音听背等非笔试噱头；四科拥有各自独立的知识表达结构、笔试自测交互与靶向 FSRS 卡片模式。
> 4. **双端同源**：Windows FastAPI 后端与 iOS/Web 纯本地 `offlineEngine` 在自动归章与整句语境转卡逻辑上完全一致。

---

## 1. 单一考纲真源：`frontend/src/data/syllabusSpine.json`（已锁定）

由主控在 Stage-0 写入，作为前后端、离线引擎、本机库归位脚本与种子包的唯一章节与先修顺序真源：
- 严格对齐河北省教育考试院最新《考试说明》四科闭卷笔试结构：
  - `english`（100分 / 60分钟，41题）：6 章 12 节（阶段一：核心3000词法 → 核心语法句法；阶段二：阅读理解+15选10选词[50分] → 完形填空[20分]；阶段三：语音5分+情景7选5[10分] → 120词书面表达[15分]）。
  - `math1`（150分 / 90分钟，高数84%+线代16%）：8 章 20 节（补齐单调极值凹凸渐近线、平面上对坐标的曲线积分与格林公式、无穷级数、线性代数[行列式/矩阵秩/线性方程组通解]）。
  - `it_intro`（150分 / 90分钟）：7 章 18 节（补齐 Office 2016 Word/Excel函数引用/PPT 笔试专攻、信息安全加密、信息素养与新一代信息技术）。
  - `politics`（100分 / 60分钟，单选30+多选10+论述18+材料分析42，不考史纲思修）：4 章 11 节（补齐生态安全大国外交自我革命、60分主观大题信号词锁原理与三段采分法）。
- `legacy_node_aliases`：定义全部 24 个历史冗余 `node-m2-*` 节点向唯一标准 `level=2` 叶子节点的合并映射。

---

## 2. 三方文件所有权（严格零重叠）

| 轨道 | 负责 Agent | 独占写入文件清单 |
| :--- | :--- | :--- |
| **Track A** | **Codex (`gpt-6.2-sol`, `xhigh`)** | `backend/app/services/syllabus_classifier.py`（新建）、`backend/app/services/packages.py`、`backend/app/routers/knowledge.py`、`frontend/src/lib/syllabusClassifier.ts`（新建）、`frontend/src/lib/offlineEngine/index.ts`、`scripts/reorganize_syllabus_and_orphans.py`（新建）、`backend/tests/test_v019_syllabus_and_pedagogy.py`（新建） |
| **Track B** | **DSH (`headless`)** | `backend/seed_data/v019_syllabus_complete_pack.zsb.json`（新建）、`scripts/validate_v019_contract.py`（新建） |
| **Track C** | **Antigravity（主控）** | `frontend/src/data/syllabusSpine.json`（已锁）、`frontend/src/lib/subjectPedagogy.ts`（新建）、`frontend/src/components/SyllabusRoadmapView.tsx`（新建）、`frontend/src/components/SubjectStudyWorkbench.tsx`（新建）、`frontend/src/pages/KnowledgeStudioPage.tsx`、`frontend/src/pages/FlashcardsPage.tsx`、`frontend/src/lib/wechatImport/commit.ts`、`scripts/build_offline_seed_bundle.py`、`frontend/src/data/offlineSeedBundle.json`、版本与热推集成 |

---

## 3. Track A（Codex）技术契约

### 3.1 确定性考纲归章器（Python + TypeScript 双实现同口径）
1. **Python 端 `backend/app/services/syllabus_classifier.py`**：
   - 加载仓库 `frontend/src/data/syllabusSpine.json`（兼容从仓库根或 `backend/` 启动）。
   - `resolve_canonical_node_uid(subject_code: str, node_uid: str | None) -> str | None`：
     - 若 `node_uid` 命中 `legacy_node_aliases`，返回映射后的标准 `level=2` `uid`；
     - 若 `node_uid` 已是该科目下的标准 `level=1` 父节点，返回其下 `step_order` 最小的 `level=2` 子节点 `uid`；
     - 若已是标准 `level=2` 子节点，原样返回；否则返回 `None`。
   - `classify_node_uid(subject_code: str, *, title: str = "", body: str = "", tags: list[str] | None = None, node_uid: str | None = None) -> str | None`：
     - 先调 `resolve_canonical_node_uid(subject_code, node_uid)`，非空直接返回。
     - 再检查 `tags` 中是否有 `"题型:<pattern>"` 命中 `frontend/src/data/patternTaxonomy.json` 中某章节的 `patterns`，若有则走 `resolve_canonical_node_uid` 返回对应叶子 `node_uid`。
     - 再按 `syllabusSpine.json` 该科目所有 `sections` 的 `keywords` + `title` 做加权关键词匹配（`title` 命中权重 `×3`、`tags` 命中权重 `×2`、`body` 命中权重 `×1`，大小写不敏感），取最高得分 section 的 `uid`。
     - 若得分为 0（极端兜底），返回该科目 `step_order == 1` 的默认先修叶子节点 `uid`（确保已知 `subject_code` 下永不产生 `None` 悬空孤儿！）。
   - `build_subject_note_flashcards(subject_code: str, note_title: str, raw_text_md: str, annotations: list[dict], confusable_pairs: list[dict]) -> list[tuple[str, str, str, list[str]]]`：
     - 返回 `(card_type, front_md, back_md, tags)` 列表，解决原先孤立 `{{c1::词}}` 丢失上下文的问题：
       1. 对 `kind == "box"` 勾画：定位 `[start, end]` 所在的完整自然句或段落行（以 `\n`、`。`、`；`、`！`、`？` 或英文句末 `. ` 分界，前后保留完整语境，若整句过短则拼上小标题 `【{note_title}】`），将该区间替换为 `{{c1::text}}` 作为 `front_md`，`back_md` 为 `f"**答案**：{text}\n\n**完整语境**：{full_sentence}"`。
       2. 对 `kind == "underline"` 勾画：
          - `math1`：`front_md = f"【公式/定理条件默推 · {note_title}】\n{annotation.get('label') or '写出该考点核心公式/判据与易错前提：'}"`，`back_md = text`
          - `english`：`front_md = f"【笔试句法/语境辨析 · {note_title}】\n{annotation.get('label') or '分析句子结构或写出核心表达：'}"`，`back_md = text`
          - `it_intro`：`front_md = f"【笔试要点/排雷 · {note_title}】\n{annotation.get('label') or '判断或默写核心规则：'}"`，`back_md = text`
          - `politics`：`front_md = f"【主观采分骨架 · {note_title}】\n{annotation.get('label') or '默写本条原理与方法论要点：'}"`，`back_md = text`
       3. 对 `confusable_pairs`：
          - `card_type = "pair"`，带科目抬头：`politics` 为 `【唯一帽词锁分】{attr}`，`english` 为 `【笔试词形/句式对比】{attr}`，`math1` 为 `【题眼判型/公式条件】{attr}`，`it_intro` 为 `【参数/正误排雷】{attr}`；`back_md` 合并 `concept` 与 `note`。
       4. 若某篇历史笔记既无 `annotations` 也无 `confusable_pairs`：自动从 `raw_text_md` 按 `## ` 小节提取最多 3 张高价值问答/填空卡（兜底保证历史无勾画笔记点击「一键转 FSRS 卡片」也能产出有效靶向卡！）。
       5. 每张卡 `tags` 固定附带对应科目标签：
          - `english` -> `["学科卡型:english_spell"]`
          - `math1` -> `["学科卡型:math_derive"]`
          - `it_intro` -> `["学科卡型:it_check"]`
          - `politics` -> `["学科卡型:politics_rubric"]`

2. **TypeScript 端 `frontend/src/lib/syllabusClassifier.ts`**：
   - 静态导入 `frontend/src/data/syllabusSpine.json` 与 `frontend/src/data/patternTaxonomy.json`。
   - 导出同语义纯函数：
     - `getSubjectSpine(subjectCode: string)`
     - `getOrderedSections(subjectCode: string)`
     - `resolveCanonicalNodeUid(subjectCode: string, nodeUid?: string | null): string | null`
     - `classifyNodeUid(subjectCode: string, input: { title?: string; body?: string; tags?: string[]; nodeUid?: string | null }): string | null`
     - `buildSubjectNoteFlashcards(subjectCode: string, note: { title: string; raw_text_md: string; annotations_json: Array<{ kind: string; start: number; end: number; text: string; label?: string }>; confusable_pairs_json: Array<{ attr: string; concept: string; note?: string }> }): Array<{ card_type: "basic" | "cloze" | "pair"; front_md: string; back_md: string; tags: string[] }>`

3. **接线 `backend/app/services/packages.py` + `backend/app/routers/knowledge.py` + `frontend/src/lib/offlineEngine/index.ts`**：
   - `packages.py` (`apply_package`)：
     - 在处理 `questions`、`knowledge_notes`、`flashcards` 前，若该科目库中或待导入批次中存在标准 `syllabusSpine` 节点，当条目 `node_uid` 为 `None` 或属于 `legacy_node_aliases` 时，自动调用 `classify_node_uid` 解析并绑定到库内已存在的对应 `KnowledgeNode`（若目标 `uid` 在当前库中尚不存在则优雅降级为 `None` 以兼容最小单测夹具！）。
     - 若命中已存在 `duplicate` 记录且 `duplicate.node_id is None` 而本次解析出了非空 `node_id`（`persist=True`），自动回填 `duplicate.node_id`（同时完全保留 v0.18 的 `questions.tags_json` 去重保序并集合并逻辑，绝不破坏 `validate_v018_contract.py` Gate 4！）。
   - `knowledge.py` (`POST /notes/{id}/to-flashcards` 与 `POST /notes` 创建笔记自动归章)：
     - 创建笔记若 `node_id is None`，自动按 `classify_node_uid` 查库内对应 `KnowledgeNode.id` 归章。
     - `note_to_cards` 改用 `build_subject_note_flashcards`，写入 `tags_json=tags`。
   - `offlineEngine/index.ts`：
     - `createKnowledgeNote` / `createFlashcard` / `applyPackage` 在 `node_id == null` 时若该科存在对应标准节点则自动按 `classifyNodeUid` 绑定 `node_id`（同样保留 v0.18 `applyPackage` 标签并集合并逻辑！）。
     - `noteCardCandidates` 改用 `buildSubjectNoteFlashcards` 生成整句语境与 `"学科卡型:*"` `tags_json`。

4. **本机生产库幂等重整脚本 `scripts/reorganize_syllabus_and_orphans.py`**：
   - CLI：`python scripts/reorganize_syllabus_and_orphans.py [--db <path>] [--dry-run]`（默认检测 `%APPDATA%\Zsb\zsb.db`，仅依赖 `sqlite3` 标准库 + `syllabus_classifier.py`，零异步驱动依赖，确保沙盒与本机均可秒跑！）。
   - 执行步骤（单事务原子提交）：
     1. 按 `syllabusSpine.json` 为四科幂等补齐/更新全部标准 `level=1` 章与 `level=2` 节 `knowledge_nodes`（保留已有同 `uid` 行的主键 `id`，更新 `title`, `parent_id`, `level`, `weight`, `summary_md`）。
     2. 为每个科目按 `step_order` 幂等补齐相邻考点间的先修递进连线（`knowledge_edges`，`relation_type='causes'`，`label='先修递进'`，避免自环与重复边）。
     3. 扫描所有非标准历史节点（如 `node-m2-*` 或不在 `syllabusSpine` 标准树内的孤立节点）：将其名下 `questions`、`knowledge_notes`、`flashcards` 按 `classify_node_uid` 重新挂载到标准 `level=2` 节点；迁移或清理关联 `knowledge_edges`（去自环、去重）；删除已被清空的冗余节点（彻底清除 `·M2 全真模拟考纲` 与超纲 `思修法治` 节点）。
     4. 扫描全部 `node_id IS NULL`（或挂在 `level=1` 父章而非具体 `level=2` 节）的 `knowledge_notes`、`questions`、`flashcards`，调用 `classify_node_uid` 100% 挂载到标准 `level=2` 考点节点。
     5. 输出清晰的四科前后对比统计表，断言最终四科 `unlinked_notes == 0`、`unlinked_questions == 0`、`unlinked_flashcards == 0`、无 `node-m2-*` 残留。

5. **单测 `backend/tests/test_v019_syllabus_and_pedagogy.py`**：
   - 覆盖四科关键词归章、`legacy_node_aliases` 映射、`build_subject_note_flashcards` 整句挖空上下文与无勾画笔记兜底提卡、`reorganize_syllabus_and_orphans.py` 在临时 SQLite 库上的完整合并归位验证。

---

## 4. Track B（DSH）技术契约

### 4.1 全考纲缺章补全种子包 `backend/seed_data/v019_syllabus_complete_pack.zsb.json`
必须通过 `scripts/validate_seed.py` 全部结构校验，严格遵守：
1. `meta`：`{"title": "2026-2027 河北专升本全考纲缺章补齐与四科笔试结构化讲义包（v0.19）", "source_ref": "河北省教育考试院专升本考试说明对齐"}`。
2. `knowledge_nodes`：完整列出 `frontend/src/data/syllabusSpine.json` 中四科全部 **25 个 `level: 1` 父节点**（排在前面，`parent_uid: null`）+ **61 个 `level: 2` 子节点**（排在后面，精确填写 `parent_uid`、`title`、`weight`、`summary_md`）。
3. `knowledge_notes`（至少 **22 篇**，`source_origin: "official_research"`，全部精确挂载到对应 `level: 2` `node_uid`，重点覆盖此前薄弱/缺失章节）：
   - **英语（>= 5 篇）**：`node-english-ch0-s1`（划线字母组合读音5分规则与特例表）、`node-english-ch0-s2`（情景对话7选5高频应答陷阱）、`node-english-ch3-s3`（15选10选词填空词性九宫格预判法）、`node-english-ch5-s1`（完形填空复现与逻辑连词破题）、`node-english-ch4-s2`（120词建议信/通知/议论文笔试满分骨架）。正文中包含清晰的英文真题级例句（用 `box` 勾画句中待选/待变形的**英文目标词**而非整段中文！）与 `confusable_pairs_json`（易混词形/搭配/中英句式对）。
   - **高数一（>= 7 篇）**：`node-math1-ch2-s3`（单调极值凹凸拐点与渐近线三查法）、`node-math1-ch6-s3`（平面上对坐标的曲线积分与格林公式）、`node-math1-ch7-s1`（常数项级数审敛判据流）、`node-math1-ch7-s2`（幂级数收敛半径与端点必检）、`node-math1-ch8-s1`（行列式性质与降阶计算）、`node-math1-ch8-s2`（矩阵乘法求逆与初等行变换定秩）、`node-math1-ch8-s3`（非齐次线性方程组有解判定与通解书写步骤）。公式一律使用闭合 `$...$` / `$$...$$`（严禁 `\(` 或 `\[`），结构按 `## 一、核心公式与适用条件` -> `## 二、标准破题步骤（SOP）` -> `## 三、笔试必防扣分坑` 编写，`confusable_pairs_json` 填「前提条件/题眼 ↔ 公式结论」。
   - **信息技术概论（>= 6 篇）**：`node-it-ch1-s3`（ASCII/汉字机内码与多媒体容量笔算公式）、`node-it-ch6-s1`（Word分节页眉样式与邮件合并笔试考点）、`node-it-ch6-s2`（Excel相对/绝对引用拖拽与VLOOKUP/SUMIF纸面读题）、`node-it-ch6-s3`（PPT母版动画与放映控制）、`node-it-ch3-s3`（对称/非对称加密数字签名与病毒特征）、`node-it-ch7-s1` & `node-it-ch7-s2`（信息检索伦理与云大物智链核心辨析）。包含 Markdown 对比表格与 `confusable_pairs_json`（易错说法/参数对）。
   - **政治（>= 4 篇）**：`node-politics-ch1-s2`（对立统一矛盾分析法42分材料大题万能采分库）、`node-politics-ch3-s2`（高质量发展与新质生产力论述采分骨架）、`node-politics-ch3-s3`（生态文明、总体国家安全观与自我革命核心帽词）、`node-politics-ch4-s2`（60分论述+材料分析：常见材料信号词→对应原理速查与三段书写模板）。
4. `questions`（至少 **48 题**，每科 >= 12 题）：
   - 紧扣上述补齐章节，全部设置精确 `node_uid`，题型符合各科真实闭卷笔试（英语含语音辨音/情景对话/选词/写作；高数含选择/填空/按步给分 `calc` 大题；信息含单选/多选/判断/Excel与SQL填空；政治含帽词单选/多选与带 `scoring_points` 的材料分析 `essay` 大题）。
   - `answer_json` 100% 符合 `validate_seed.py` 规范，`uid` 格式 `q-v019-<subject>-<nn>` 全局唯一。
5. `flashcards`（至少 **40 张**，每科 >= 10 张）：
   - 全部带精确 `node_uid` 与 `"学科卡型:<mode>"` 标签（`english_spell` / `math_derive` / `it_check` / `politics_rubric`），卡面具备完整语境，`uid` 格式 `fc-v019-<subject>-<nn>`。

### 4.2 静态契约校验器 `scripts/validate_v019_contract.py`
仅用 Python 标准库，校验：
1. `frontend/src/data/syllabusSpine.json` 四科结构完整、`step_order` 从 1 连续递增、无悬空 `prereq_uids`。
2. `backend/seed_data/v019_syllabus_complete_pack.zsb.json` 通过 `validate_seed.py` 等价结构校验、节点与 `syllabusSpine.json` 一致、题量/笔记量/闪卡量达标、0 未闭合 LaTeX `$`、0 `\(` / `\[`、0 `node_uid=null`。
3. 校验所有 `annotations_json` 的 `[start, end]` 与 `raw_text_md[start:end] == text` 100% 精确相等！（建议用 Python 脚本程序化生成 `.zsb.json` 自动计算 `start`/`end` 偏移量，杜绝手算字符偏移报错！）

---

## 5. Track C（Antigravity 主控）技术契约

1. **考纲阶梯路线图组件 `frontend/src/components/SyllabusRoadmapView.tsx`**：
   - 替代原散乱的「全文通读」列表，顶部展示本科目河北专升本闭卷笔试考情总览条（满分、时长、真实题型分值构成、提分主线策略）。
   - 按「阶段一 · 先修基石 → 阶段二 · 高分核心 → 阶段三 · 技巧抢分」分阶展示章节与 `Step 01..N` 考点卡片，显示前置依赖、分值权重、掌握度及该节下已归位的「讲义数 / 真题数 / 闪卡数」，支持一键进入该节专属研习或专项刷题。
2. **四科闭卷笔试专属工作台 `frontend/src/lib/subjectPedagogy.ts` + `frontend/src/components/SubjectStudyWorkbench.tsx`**：
   - 修复原阅读区 `#` 与 `$$...$$` 裸露问题，全量接入 `SafeMarkdown`（GFM 表格 + KaTeX 公式精排）。
   - 按 `subjectCode` 渲染完全不同的笔试训练台（砍掉语音听背）：
     - **`english`**：①核心规则/音标/词群精排卡片（绝不遮中文解释）；②从例句与勾画自动提炼「笔试语境选词/拼写填空微练」（点击或手输英文词形即时判分）；③写作/翻译节点提供「三段功能句汉译英默写核对 + 一键跳转 AI 作文批改」。
     - **`math1`**：①KaTeX 公式与适用前提卡片（支持「看条件 → 遮公式结论手推核对」+ 醒目扣分死穴警示框）；②母题破题 SOP 按步折叠展开（先看题眼判型，卡壳再逐级点开 Step 1 / Step 2）；③内嵌可展开 `ScratchpadCanvas` 同页演算草稿板 + 一键抽刷本节计算/选填题。
     - **`it_intro`**：①Markdown 对比矩阵支持「遮关键参数格点击自测」；②高频判断/多选文字陷阱速筛 + 纸面推演题核对（数制/补码/子网章节带一键跳转 `/it-lab` 演练器校验）。
     - **`politics`**：①客观 40 分「唯一帽词 ↔ 核心概念」一对一锁分速配；②主观 60 分按小节分块「原理句 / 方法论句 / 扣材料句」分级遮默（KaTeX/Markdown 精排无 `#` 裸露）+ 阅卷采分关键词手打命中计分框；③材料信号词→对应原理审题速查。
   - 底部常驻「← 上一先修考点 / 下一递进考点 →」顺序导航链，让 3D 图谱模式与大纲路线图模式都拥有清晰的先后学习主线。
3. **FSRS 四科靶向笔试复习卡 `frontend/src/pages/FlashcardsPage.tsx`**：
   - 增加「笔试靶向自测 / 极速纯翻牌」模式切换（默认开启笔试靶向自测）：
     - `english`：翻牌前提供英文词形/短语拼写输入框，回车即时比对拼写差异并翻牌；
     - `math1`：翻牌前可一键展开轻量手写演算条默写公式/关键步，翻牌核对 KaTeX 标准式；
     - `it_intro`：判断/参数卡支持翻牌前速选「正确 / 错误」或速填计算结果；
     - `politics`：翻牌后将背面按分号/换行拆为采分点核对项，点击勾选背出的要点自动高亮推荐 FSRS 评级按钮（全中推荐「良好/简单」，漏点推荐「重来/困难」）。
4. **合流、导库与双端种子同步**：
   - 更新 `frontend/src/lib/wechatImport/commit.ts` 接入 `classifyNodeUid`；
   - 更新 `scripts/build_offline_seed_bundle.py` 基于 `syllabusSpine.json` 清洗合并种子节点并自动归位全部离线种子条目，重新生成 `frontend/src/data/offlineSeedBundle.json`；
   - 将 `v019_syllabus_complete_pack.zsb.json` 导入 `%APPDATA%\Zsb\zsb.db` 并执行 `reorganize_syllabus_and_orphans.py`，确认本机库 0 悬空孤儿、0 冗余 M2 节点；
   - 跑通全部构建、单测与历史契约门禁（`v0.16 / v0.17 / v0.18 / v0.19` + 平台隔离）。
