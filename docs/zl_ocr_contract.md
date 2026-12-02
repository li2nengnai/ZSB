# ZL 全量资料 OCR 与结构化入库 Stage-0 契约

本契约锁定 `C:\Users\Administrator\Desktop\ZL` 剩余资料（1,008 张政治截图 + 6 份政治答案/目录 PDF + 25 份高数扫描/手写/公式 PDF）的断点续跑 OCR 缓存格式、文件归属与 `.zsb.json` v1.0 输出规范。

## 1. 文件分工（零重叠）

| Agent | 独占文件 | 职责 |
| :--- | :--- | :--- |
| Antigravity（主控） | `docs/zl_ocr_contract.md` | 锁定 Stage-0 契约；合流验收、实跑批处理并幂等导入 `zsb.db` |
| Codex（核心引擎与单测） | `scripts/ocr_zl_engine.py`、`scripts/test_ocr_zl_pipeline.py` | 递归拆包遍历 ZL 剩余资料，多引擎断点续跑 OCR（`pymupdf` / `rapidocr` / `pix2text` / `vision_api`）写入 JSONL 缓存与单测 |
| DSH（结构化打包与校验） | `scripts/build_zl_ocr_bundle.py`、`scripts/validate_zl_ocr_bundle.py` | 读取 JSONL 缓存，去水印/相邻页去重/章节聚合生成 `.zsb.json`（含合并现有 `ZSB-ZL-微信资料合集.zsb.json`）与全量校验脚本 |

## 2. 资料分类（`category` 枚举）

| `category` | `subject_code` | 范围 | 默认引擎 |
| :--- | :--- | :--- | :--- |
| `politics_pdf_text` | `politics` | 嵌套 ZIP 内 6 份政治 PDF（`主观题汇总.pdf`、中特 2 份答案、马哲 3 份答案） | `pymupdf` |
| `politics_png` | `politics` | 嵌套 ZIP 内 1,008 张政治 PPT 截图（中特第 1–4 天、马哲导论及第 1–3 章） | `rapidocr` |
| `math_printed_pdf` | `math1` | 6 份印刷体公式字形丢失 PDF（`27届精讲-数学考点一本通-答案`、`必刷好题-答案 1-3/4-6/7-9章`、`数学期末测试.pdf`、`7月13日笔记.pdf`） | `pix2text` 或 `vision_api` |
| `math_handwritten_pdf` | `math1` | 19 份纯图扫描/手写高数课堂笔记 PDF（`图像+区域类型.pdf`、`1班提高*`、`7月12/14/15/19日*`、`曲面*`、`提高阶段微分中值定理.pdf`、`期末测试解析.pdf`、`求值域.pdf`、`空间曲线*`、`作业（14号答疑课讲）.pdf`） | `vision_api`（无 API 时降级 `pix2text` / `rapidocr` 并标 `needs_review=true`） |

> 嵌套 ZIP 文件名解码必须兼容 CP437 / GB18030 / UTF-8（与现有 `scripts/build_zl_bundle.mjs` 一致），绝不出现乱码路径。

## 3. 断点续跑缓存格式（`dist/zl_ocr_cache/pages.jsonl`）

UTF-8 JSONL，每行 1 页或 1 张图片；断点续跑以 `page_id` 为唯一键（`status == "ok"` 跳过，`status == "error"` 在 `--retry-errors` 时重跑）。

```json
{
  "page_id": "24位hex(sha256(f'{source_path}#{page_index}'))",
  "category": "politics_pdf_text | politics_png | math_printed_pdf | math_handwritten_pdf",
  "subject_code": "politics | math1",
  "source_path": "相对 ZL 的正斜杠路径（嵌套 ZIP 以 / 展开）",
  "group_name": "章节或文件名（如 中特精讲（第一天） / 1班提高（二）.pdf）",
  "page_index": 1,
  "page_total": 132,
  "engine": "pymupdf | rapidocr | pix2text | vision_api",
  "status": "ok | empty | error",
  "text_md": "已去水印、去 PUA/U+FFFD 字符的 Markdown/LaTeX 文本",
  "raw_chars": 248,
  "needs_review": false,
  "error": "",
  "ts": "2026-12-02T12:00:00Z"
}
```

## 4. 水印与噪声清洗红线

- 必须剔除已知水印/扫描页脚：`帮助所有学子实现升本梦想`、`用心服务超越期待`、`CS 扫描全能王`、`扫描全能王`、`3亿人都在用的扫描App`、`含梦所有`。
- 必须剔除全部 PUA 字符与替换符：`[\uE000-\uF8FF\uFFFD]`。
- `math_*` 文本保留合法 LaTeX（`$...$` / `$$...$$`），禁止用普通符号清洗破坏反斜杠命令（如 `\frac`、`\int`、`\lim`）。

## 5. `scripts/ocr_zl_engine.py` CLI 契约

```bash
python scripts/ocr_zl_engine.py \
  --source "C:\Users\Administrator\Desktop\ZL" \
  --cache "dist/zl_ocr_cache/pages.jsonl" \
  --categories politics_pdf_text,politics_png,math_printed_pdf,math_handwritten_pdf \
  --politics-engine rapidocr \
  --math-engine pix2text \
  --dpi 180 \
  --workers 4 \
  [--vision-base-url https://... --vision-model ... --vision-api-key-env OPENAI_API_KEY] \
  [--limit 0] [--retry-errors] [--dry-run-inventory]
```

- `--dry-run-inventory`：仅扫描统计 4 类文件与页/图总数并退出 0，不加载模型、不发起网络请求。
- `--math-engine` 支持 `pix2text`、`vision_api`、`rapidocr`；`--politics-engine` 支持 `rapidocr`、`winrt`、`vision_api`。
- 每完成 1 页立即 `flush` 写入 JSONL（线程锁保护），支持随时 Ctrl+C 中断并无损续跑。
- 绝对不在日志或缓存中打印任何 API Key。

## 6. `.zsb.json` 输出与合并契约（`scripts/build_zl_ocr_bundle.py`）

```bash
python scripts/build_zl_ocr_bundle.py \
  --cache "dist/zl_ocr_cache/pages.jsonl" \
  --base-bundle "C:\Users\Administrator\Desktop\ZSB-ZL-微信资料合集.zsb.json" \
  --out-ocr-bundle "dist/zl_ocr_only.zsb.json" \
  --out-merged-bundle "C:\Users\Administrator\Desktop\ZSB-ZL-全量资料合集.zsb.json" \
  --out-report "C:\Users\Administrator\Desktop\ZL-全量资料整理与OCR报告.md"
```

- 严格遵守 ZSB `schema_version: "1.0"`（可直接喂给 `scripts/import_zsb_json_to_sqlite.py` 及前端「资料共享」拖入导入）：
  - 顶层键：`schema_version` (`"1.0"`), `exported_at`, `meta`, `knowledge_notes`, `flashcards`, `questions`。
  - `knowledge_notes`：`uid` (`note-<16hex>`), `subject_code`, `title`, `raw_text_md`, `annotations_json` (`[]`), `mnemonic_text` (`""`), `confusable_pairs_json` (`[]`), `source_ref`, `license` (`"CC-BY-4.0"`), `verification_status` (`"unverified"`), `source_origin` (`"user_import"`), `needs_review` (`bool`)。
  - `flashcards`：`uid` (`card-<16hex>`), `subject_code`, `card_type` (`"basic"` / `"pair"`), `front_md`, `back_md`, `mnemonic_hint`, `source_ref`, `license`, `tags` (string array), `source_origin`, `needs_review`。
  - `questions`：`uid` (`q-<16hex>`), `subject_code`, `q_type`, `stem_md`, `options_json`, `answer_json`, `analysis_md`, `scoring_points_json`, `difficulty` (1..5), `source_ref`, `license`, `verification_status`, `tags`, `source_origin`, `needs_review`。
- **政治截图聚合与去重**：按 `group_name` 排序；相邻页字符 3-gram Jaccard >= 0.75 时保留信息更全页（防连续录屏重复帧）；按 `考点N` / 章节分段生成结构化笔记，并自动抽提核心考点为 `flashcards`。
- **6 份政治 PDF**：生成 1 份 `【马哲主观题目录】` + 5 份 `【答案速查】` 笔记。
- **高数 25 份 PDF**：按文档/章节分组聚合，保留页码锚点（如 `> 第 3 页`）与 LaTeX 公式；手写 OCR 标注 `needs_review: true` 与标签 `ocr_handwritten`。
- **合并去重**：与 `--base-bundle` 合并时按 `(subject_code, normalized title/front/stem)` 去重，保留更长版本，确保幂等。

## 7. 验收脚本契约（`scripts/validate_zl_ocr_bundle.py`）

```bash
python scripts/validate_zl_ocr_bundle.py "C:\Users\Administrator\Desktop\ZSB-ZL-全量资料合集.zsb.json" --cache "dist/zl_ocr_cache/pages.jsonl"
```

强门禁检查（任一不通过返回非 0）：
1. 合法 JSON 且 `schema_version == "1.0"`；
2. 全量条目 `uid` 全局唯一、`subject_code` 属于 `{"politics","english","math1","it"}`；
3. 零 PUA/替换符（`[\uE000-\uF8FF\uFFFD]`）且零残留水印；
4. 每条笔记 `raw_text_md` 非空、每张闪卡 `front_md`/`back_md` 非空、每道题 `stem_md` 非空；
5. 输出按科目与来源分类的覆盖率统计表。
