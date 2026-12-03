# ZSB Studio Stage B（v0.11.0）四科题库与闪卡批量扩充契约（Stage-0）

> 锁定日期：2026-12-03 | 阶段顺序：A（已完成）→ **B（当前）** → C

## 1. 基线盘点（`C:\Users\Administrator\AppData\Roaming\Zsb\zsb.db`）
| subject_id | subject_code | 科目 | 现有笔记 | 现有题目 | 现有闪卡 | Stage B 目标增量 |
| :---: | :--- | :--- | :---: | :---: | :---: | :--- |
| 1 | `english` | 英语 | 63 | 81 | 131 | 题 +30 / 卡 +40 |
| 2 | `it_intro` | 信息技术概论 | **9** | 67 | **40** | **笔记 +30 / 题 +60 / 卡 +80**（DSH 专项补齐） |
| 3 | `politics` | 政治 | 388 | **63** | 531 | **题 +120 / 卡 +60**（从现有 388 篇笔记批量生成） |
| 4 | `math1` | 高等数学（一） | 109 | **65** | **40** | **题 +80 / 卡 +100**（从现有 109 篇笔记批量生成） |

---

## 2. 三方文件所有权（严格不交叉）

| 轨道 | 负责 Agent | 独占文件清单 |
| :--- | :--- | :--- |
| **Track A** | **Codex（高推理）** | `scripts/generate_study_pack_from_notes.py`（新建）、`scripts/test_stage_b_pack.py`（新建） |
| **Track B** | **DSH** | `data/seeds/it_intro_stage_b_boost.zsb.json`（新建）、`scripts/validate_stage_b_bundle.py`（新建） |
| **Track C** | **Antigravity（主控）** | 运行生成器、合并并校验全量扩充包、执行 `import_zsb_json_to_sqlite.py` 幂等入库 `zsb.db`、同步桌面共享包 |

---

## 3. `.zsb.json` 共享包统一 Schema（必须与 `scripts/import_zsb_json_to_sqlite.py` 100% 兼容）

```json
{
  "schema_version": "1.0",
  "package_name": "ZSB Stage B 扩充包",
  "generated_at": "2026-12-03T00:00:00Z",
  "source_origin": "user_import",
  "license": "CC-BY-4.0",
  "notes": [
    {
      "uid": "stageb_note_<subject_code>_<slug_or_hash>",
      "subject_code": "it_intro",
      "title": "标题",
      "content_md": "Markdown 正文（公式统一 $...$ / $$...$$）",
      "tags": ["考点标签"]
    }
  ],
  "questions": [
    {
      "uid": "stageb_q_<subject_code>_<hash>",
      "subject_code": "politics",
      "q_type": "single | multiple | judge | fill | calc | essay",
      "stem_md": "题干 Markdown",
      "options_json": { "A": "选项A", "B": "选项B", "C": "选项C", "D": "选项D" },
      "answer_json": { "correct": "A" },
      "analysis_md": "解析 Markdown",
      "difficulty": 3,
      "source_ref": "StageB-笔记精炼"
    }
  ],
  "flashcards": [
    {
      "uid": "stageb_card_<subject_code>_<hash>",
      "subject_code": "math1",
      "card_type": "qa | cloze",
      "front_md": "正面提问/挖空",
      "back_md": "背面答案与公式",
      "mnemonic_hint": "记忆口诀或要点"
    }
  ]
}
```

### 题型 `answer_json` 强约束
- `single`：`options_json` 含 `A/B/C/D`，`answer_json` 为 `{"correct": "A"}`（必须存在于 `options_json` 键中）。
- `multiple`：`options_json` 含 `A/B/C/D`，`answer_json` 为 `{"correct": ["A", "C"]}`（至少 2 个，均存在于 `options_json` 键中）。
- `judge`：`options_json` 为 `{"A": "正确", "B": "错误"}` 或 `{}`，`answer_json` 为 `{"correct": "A"}` 或 `{"correct": true}`。
- `fill` / `calc` / `essay`：`options_json` 为 `{}`，`answer_json` 为 `{"correct": "标准答案文本"}`（`fill` 也允许字符串数组）。

---

## 4. 各轨道技术要求

### 4.1 Track A（Codex）：`scripts/generate_study_pack_from_notes.py`
- 仅使用 Python 标准库（`sqlite3`、`urllib.request`、`json`、`hashlib`、`re`、`concurrent.futures`）。
- 命令行参数：
  - `--db`（默认 `C:\Users\Administrator\AppData\Roaming\Zsb\zsb.db`）
  - `--subjects`（逗号分隔，默认 `politics,math1,english`）
  - `--per-subject-questions`（JSON 或 `politics:120,math1:80,english:30`）
  - `--per-subject-cards`（默认 `politics:60,math1:100,english:40`）
  - `--cache-dir`（默认 `dist/stage_b_cache`，按 `note_id` JSONL 断点续跑）
  - `--output`（默认 `dist/stage_b_generated.zsb.json`）
  - `--concurrency`（默认 `4`）
  - `--dry-run`（仅打印抽样计划与配额，不调 API）
- BuddyPool 接入规则：
  - 优先读环境变量 `BUDDY_POOL_BASE_URL` / `BUDDY_POOL_API_KEY`，未设时自动读取 `E:\AI\AI_Storage\01_Projects\跨Agent\WBhaochi\workbuddy2api-panel\config.json`（绝不打印、记录或提交 `api_key`）。
  - 模型默认 `cn:deepseek-v4.1-flash`，请求体必须携带 `"enable_thinking": false` 与 `"thinking": {"type": "disabled"}`。
- 质量与幂等：
  - 严格与 `zsb.db` 现有题干/闪卡正面做归一化去重（NFKC + 去标点空白）。
  - 公式统一转 `$...$` / `$$...$$`（替换 `\(...\)` / `\[...\]`），清除私用区乱码字符 `[\ue000-\uf8ff\ufffd]`。
- `scripts/test_stage_b_pack.py`：用 `unittest` 覆盖 Schema 构建、LaTeX 规范化、选择题答案校验、相对 SQLite 现有数据的去重、断点缓存恢复与 `--dry-run`。

### 4.2 Track B（DSH）：`data/seeds/it_intro_stage_b_boost.zsb.json` & `scripts/validate_stage_b_bundle.py`
- `data/seeds/it_intro_stage_b_boost.zsb.json`：
  - 面向河北专升本《信息技术概论》考纲，包含 **>= 30 篇精炼考点笔记**、**>= 60 道高质量题**（覆盖进制转换、原反补码、字符编码、CPU/存储层次、操作系统、Office/Excel 函数、TCP/IP 与子网掩码、数据库 SQL、信息安全与新技术）、**>= 80 张 FSRS 闪卡**。
  - 所有内容准确无错、解析清晰、数学/二进制公式使用 `$...$`。
- `scripts/validate_stage_b_bundle.py`（仅用 Python 标准库）：
  - 支持传入一个或多个 `.zsb.json` 路径（及可选 `--db` 检测与现有库重复率）。
  - 校验：JSON Schema 完整性、0 乱码（`[\ue000-\uf8ff\ufffd]`）、选择题答案合法性、LaTeX `$` 成对闭合且不含 `\(` / `\[`、包内 0 重复 `uid` 与 0 重复题干/卡面、并打印按科目汇总的统计表。

---

## 5. 验收门禁
- `python -m unittest scripts/test_stage_b_pack.py`
- `python scripts/validate_stage_b_bundle.py data/seeds/it_intro_stage_b_boost.zsb.json`
- `python scripts/import_zsb_json_to_sqlite.py <bundle.zsb.json> --dry-run`
