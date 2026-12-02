#!/usr/bin/env python3
"""Inventory and OCR the ZL materials specified by docs/zl_ocr_contract.md."""

import argparse
import base64
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from contextlib import nullcontext
from dataclasses import dataclass
from datetime import datetime, timezone
from functools import cached_property, partial
from hashlib import sha256
from importlib import import_module
from io import BytesIO
import json
import os
from pathlib import Path, PurePosixPath
import re
import sys
from threading import Lock, local as thread_local
from time import sleep
from typing import Callable
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from zipfile import BadZipFile, ZipFile, ZipInfo


CATEGORIES = (
    "politics_pdf_text", "politics_png", "math_printed_pdf", "math_handwritten_pdf",
)
POLITICS_PDFS = {
    "主观题汇总.pdf",
    "27精讲-中特-考点一本通-答案.pdf",
    "27精讲-中特-考点通关必刷好题-答案.pdf",
    "27精讲-马哲-考点一本通-答案.pdf",
    "27精讲-马哲-考点通关必刷好题-答案 (1).pdf",
    "27马哲期中测结业测答案.pdf",
}
POLITICS_GROUP = re.compile(
    r"(?:中特(?:精讲|笔记)[（(]第[一二三四1-4]天[）)]"
    r"|马哲(?:精讲|笔记)[（(](?:导论|第[一二三1-3]章)[）)])"
)
PRINTED_MATH = re.compile(
    r"(?:27届精讲-数学考点一本通-答案(?:[（(][^）)]*[）)])?"
    r"|27届精讲-数学考点通关必刷好题-答案[（(]?(?:1-3|4-6|7-9)章[）)]?"
    r"|数学期末测试|7月13日笔记)\.pdf", re.IGNORECASE,
)
HANDWRITTEN_MATH = re.compile(
    r"(?:图像\+区域类型|1班提高.*|7月(?:12|14|15|19)日.*|7\.14答疑课笔记"
    r"|曲面.*|提高阶段微分中值定理|期末测试解析|求值域|空间曲线.*"
    r"|作业[（(]14号答疑课讲[）)])\.pdf", re.IGNORECASE,
)
WATERMARK = re.compile("|".join(
    r"\s*".join(map(re.escape, phrase.replace(" ", "")))
    for phrase in (
        "帮助所有学子实现升本梦想", "用心服务超越期待", "CS 扫描全能王",
        "扫描全能王", "3亿人都在用的扫描App", "含梦所有",
        "佳鑫诺成人教育事业部", "佳鑫诺专升本",
        "JIAXINNUO Adult Education Division", "JIAXINNUO UPGRADE EDUCATION",
    )
), re.IGNORECASE)
OCR_NOISE = re.compile(r"[\uE000-\uF8FF\uFFFD\U000F0000-\U000FFFFD\U00100000-\U0010FFFD]")
LATEX_BLOCK = re.compile(r"\\\[(.+?)\\\]", re.DOTALL)
LATEX_INLINE = re.compile(r"\\\((.+?)\\\)", re.DOTALL)
VISION_MATH_PROMPT = (
    r"逐行转录这页高等数学资料，包括手写内容、题号、推导和矩阵。"
    r"按原顺序输出 Markdown。行内公式必须用 $...$（不要用 \(...\)），独立公式用 $$...$$，"
    r"保留 \frac、\int、\lim 等 LaTeX 命令。看不清处标记 [无法辨认]。"
    r"忽略页眉机构名、水印和扫描页脚，只输出转录，不补写、解题或总结。"
)
VISION_POLITICS_PROMPT = (
    "按阅读顺序逐行转录中文思想政治资料，保留标题、编号和段落，"
    "忽略水印和扫描页脚。只输出 Markdown 转录。"
)


class OcrError(RuntimeError):
    """An error whose message is safe to print and cache."""


class DependencyMissing(OcrError):
    pass


@dataclass(frozen=True)
class SourceFile:
    source_path: str
    category: str
    group_name: str
    read: Callable[[], bytes]


def decode_zip_name(info: ZipInfo) -> str:
    # zipfile applies a valid Unicode Path extra field to filename when present.
    name = info.filename
    if name != info.orig_filename:
        return name
    if info.flag_bits & 0x800:
        try:
            decoded = name.replace("μ", "µ").encode("cp437").decode("utf-8")
        except UnicodeError:
            return name
        if re.search(r"[\u3400-\u9fff]", decoded) and not re.search(r"[\x00-\x1f\x7f-\x9f]", decoded):
            return decoded
        return name
    raw = info.orig_filename.encode("cp437")
    for encoding in ("utf-8", "gb18030"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return name


def classify(path: PurePosixPath, inside_zip: bool) -> tuple[str, str] | None:
    name = path.name
    suffix = path.suffix.lower()
    if inside_zip and suffix == ".png":
        for group in reversed(path.parts[:-1]):
            if POLITICS_GROUP.fullmatch(group):
                return "politics_png", group
    if suffix == ".pdf":
        if inside_zip and name[:-4] + ".pdf" in POLITICS_PDFS:
            return "politics_pdf_text", name
        if PRINTED_MATH.fullmatch(name):
            return "math_printed_pdf", name
        if HANDWRITTEN_MATH.fullmatch(name):
            return "math_handwritten_pdf", name
    return None


def scan_zip(archive: ZipFile, prefix: PurePosixPath):
    entries = sorted(((decode_zip_name(info), info) for info in archive.infolist()), key=lambda entry: entry[0])
    for name, info in entries:
        name = name.replace("\\", "/")
        part = PurePosixPath(name)
        if name.endswith("/") or part.is_absolute() or ".." in part.parts or re.match(r"^[a-zA-Z]:", name):
            continue
        path = prefix / part
        if part.suffix.lower() == ".zip":
            with ZipFile(BytesIO(archive.read(info))) as child:
                yield from scan_zip(child, path.with_suffix(""))
        elif match := classify(path, inside_zip=True):
            yield SourceFile(path.as_posix(), *match, partial(archive.read, info))


def scan_source(root: Path):
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        relative = PurePosixPath(path.relative_to(root).as_posix())
        if path.suffix.lower() == ".zip":
            with ZipFile(path) as archive:
                yield from scan_zip(archive, relative.with_suffix(""))
        elif match := classify(relative, inside_zip=False):
            yield SourceFile(relative.as_posix(), *match, path.read_bytes)


def clean_text(text: str) -> str:
    cleaned = WATERMARK.sub("", OCR_NOISE.sub("", text))
    cleaned = LATEX_BLOCK.sub(lambda m: f"$${m.group(1).strip()}$$", cleaned)
    cleaned = LATEX_INLINE.sub(lambda m: f"${m.group(1).strip()}$", cleaned)
    return cleaned.strip()


def require_module(module: str, package: str):
    try:
        return import_module(module)
    except ImportError:
        raise DependencyMissing(f"缺少 {package}，请运行 python -m pip install {package}") from None


def open_pdf(source: SourceFile):
    return require_module("pymupdf", "PyMuPDF").open(stream=source.read(), filetype="pdf")


def inventory(root: Path) -> dict:
    counts = {category: {"files": 0, "pages": 0} for category in CATEGORIES}
    for source in scan_source(root):
        pages = 1
        if source.category != "politics_png":
            with open_pdf(source) as document:
                pages = len(document)
        row = counts[source.category]
        row["files"] += 1
        row["pages"] += pages
    return counts


@dataclass(frozen=True, repr=False)
class VisionConfig:
    endpoint: str
    model: str
    key: str


def vision_config(args) -> VisionConfig | None:
    key = os.getenv(args.vision_api_key_env, "").strip()
    if not (args.vision_base_url and args.vision_model and key):
        return None
    base = args.vision_base_url.rstrip("/")
    try:
        url = urlsplit(base)
    except ValueError:
        raise OcrError("视觉接口地址无效") from None
    if url.scheme not in ("https", "http") or not url.hostname or url.username or url.password or url.query or url.fragment:
        raise OcrError("视觉接口地址须为无凭据的 HTTP(S) 基础地址")
    endpoint = base if url.path.endswith("/chat/completions") else base + "/chat/completions"
    return VisionConfig(endpoint, args.vision_model, key)


def _extract_vision_text(response) -> str:
    chunks = []
    seen_event = False
    json_lines = []
    is_json = False
    for raw_line in response:
        line = raw_line.decode("utf-8", "replace").strip()
        if not line:
            continue
        if not seen_event and not is_json and line.startswith("{"):
            is_json = True
        if is_json:
            json_lines.append(line)
            continue
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            break
        seen_event = True
        payload = json.loads(data)
        choice = (payload.get("choices") or [{}])[0]
        delta = choice.get("delta") or choice.get("message") or {}
        piece = delta.get("content")
        if isinstance(piece, str):
            chunks.append(piece)
    if is_json:
        payload = json.loads("\n".join(json_lines))
        text = payload["choices"][0]["message"]["content"]
        if not isinstance(text, str):
            raise ValueError
        return text
    if not seen_event:
        raise ValueError
    return "".join(chunks)


def vision_ocr(image: bytes, category: str, config: VisionConfig) -> str:
    prompt = VISION_MATH_PROMPT if category.startswith("math_") else VISION_POLITICS_PROMPT
    mime = "image/jpeg" if image.startswith(b"\xff\xd8") else "image/png"
    data_url = f"data:{mime};base64," + base64.b64encode(image).decode("ascii")
    body = json.dumps({
        "model": config.model,
        "stream": True,
        "enable_thinking": False,
        "thinking": {"type": "disabled"},
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": prompt},
            {"type": "image_url", "image_url": {"url": data_url}},
        ]}],
    }).encode("utf-8")
    request = Request(config.endpoint, data=body, headers={"Content-Type": "application/json"}, method="POST")
    request.add_unredirected_header("Authorization", f"Bearer {config.key}")
    for attempt in range(4):
        try:
            with urlopen(request, timeout=120) as response:
                text = _extract_vision_text(response)
            return text.replace(config.key, "[REDACTED]")
        except HTTPError as error:
            status = error.code
            error.close()
            message = f"视觉接口 HTTP {status}"
            if status not in (408, 429) and not 500 <= status < 600:
                raise OcrError(message) from None
        except (URLError, TimeoutError, OSError):
            message = "视觉接口连接失败或超时"
        except (ValueError, KeyError, IndexError, TypeError):
            raise OcrError("视觉接口未返回有效的转录文本") from None
        if attempt < 3:
            sleep(2 ** attempt)
    raise OcrError(message)


class Engines:
    def __init__(self, vision: VisionConfig | None):
        self.vision = vision
        self._rapidocr_local = thread_local()

    def get_rapidocr(self):
        instance = getattr(self._rapidocr_local, "ocr", None)
        if instance is None:
            instance = require_module("rapidocr_onnxruntime", "rapidocr-onnxruntime").RapidOCR(
                intra_op_num_threads=2, inter_op_num_threads=1,
            )
            self._rapidocr_local.ocr = instance
        return instance

    @cached_property
    def pix2text(self):
        pix = require_module("pix2text", "pix2text")
        return pix.Pix2Text.from_config(
            total_configs={"text_formula": {"languages": ("en", "ch_sim")}},
            enable_table=False,
        )

    def recognize(self, engine: str, image: bytes, category: str) -> str:
        if engine == "rapidocr":
            rows, _ = self.get_rapidocr()(image, use_cls=False)
            return "\n".join(row[1] for row in rows or [])
        if engine == "pix2text":
            model = self.pix2text
            pil = require_module("PIL.Image", "Pillow")
            with pil.open(BytesIO(image)) as page:
                return model.recognize_text_formula(page.convert("RGB"), return_text=True)
        if self.vision is None:
            raise OcrError("视觉接口需要 --vision-base-url、--vision-model 和已设置的密钥环境变量")
        return vision_ocr(image, category, self.vision)


class PageCache:
    def __init__(self, file):
        self.file = file
        self.lock = Lock()
        self.statuses = {}
        file.seek(0)
        while line := file.readline():
            offset = file.tell() - len(line)
            try:
                row = json.loads(line)
                self.statuses[row["page_id"]] = row["status"]
            except (ValueError, KeyError, TypeError):
                if line.endswith(b"\n"):
                    raise OcrError(f"缓存 JSONL 在字节 {offset} 处损坏") from None
                file.truncate(offset)
                break
            if not line.endswith(b"\n"):
                file.write(b"\n")
                file.flush()
                break

    def claim(self, page_id: str, retry_errors: bool) -> bool:
        previous = self.statuses.get(page_id)
        if previous is None or (previous == "error" and retry_errors):
            self.statuses[page_id] = "scheduled"
            return True
        return False

    def append(self, row: dict):
        line = json.dumps(row, ensure_ascii=False).encode("utf-8") + b"\n"
        with self.lock:
            self.file.write(line)
            self.file.flush()


def page_row(source: SourceFile, index: int, total: int, engine: str, page_id: str) -> dict:
    math = source.category.startswith("math_")
    return {
        "page_id": page_id,
        "category": source.category,
        "subject_code": "math1" if math else "politics",
        "source_path": source.source_path,
        "group_name": source.group_name,
        "page_index": index,
        "page_total": total,
        "engine": engine,
        "needs_review": source.category == "math_handwritten_pdf" or (math and engine == "rapidocr"),
    }


def finish_page(cache: PageCache, row: dict, raw: str = "", error: str = "") -> str:
    text = clean_text(raw)
    cache.append({
        **row, "status": "error" if error else "ok" if text else "empty",
        "text_md": text, "raw_chars": len(raw), "error": error,
        "ts": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    })
    return error


def error_message(error: Exception) -> str:
    return str(error) if isinstance(error, OcrError) else f"OCR 处理失败（{type(error).__name__}）"


def recognize_page(engines: Engines, cache: PageCache, row: dict, image: bytes) -> str:
    engine = row["engine"]
    category = row["category"]
    try:
        try:
            raw = engines.recognize(engine, image, category)
        except DependencyMissing:
            if engine != "pix2text" or category != "math_handwritten_pdf":
                raise
            row = {**row, "engine": "rapidocr", "needs_review": True}
            raw = engines.recognize("rapidocr", image, category)
    except Exception as error:
        return finish_page(cache, row, error=error_message(error))
    return finish_page(cache, row, raw)


def select_engine(category: str, args, vision: VisionConfig | None) -> str:
    if category == "politics_pdf_text":
        return "pymupdf"
    if category == "politics_png":
        return args.politics_engine
    if args.math_engine == "vision_api" and vision is None and category == "math_handwritten_pdf":
        return "pix2text"
    if args.math_engine:
        return args.math_engine
    return "vision_api" if category == "math_handwritten_pdf" and vision else "pix2text"


def process_pages(args, engines: Engines, cache: PageCache) -> tuple[int, set[str]]:
    processed = 0
    errors = set()
    futures = set()
    # PyMuPDF and local models stay on the caller thread. Vision requests alone run concurrently.
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for source in scan_source(args.source):
            if source.category not in args.categories:
                continue
            engine = select_engine(source.category, args, engines.vision)
            with (nullcontext(None) if source.category == "politics_png" else open_pdf(source)) as document:
                total = len(document) if document is not None else 1
                for index in range(1, total + 1):
                    if args.limit and processed >= args.limit:
                        break
                    page_id = sha256(f"{source.source_path}#{index}".encode("utf-8")).hexdigest()[:24]
                    if not cache.claim(page_id, args.retry_errors):
                        continue
                    processed += 1
                    row = page_row(source, index, total, engine, page_id)
                    try:
                        page = document[index - 1] if document is not None else None
                        if engine == "pymupdf":
                            raw = page.get_text(sort=True)
                            if not clean_text(raw):
                                row["engine"] = args.politics_engine
                        if row["engine"] != "pymupdf":
                            fmt = "jpg" if row["engine"] == "vision_api" else "png"
                            image = source.read() if page is None else page.get_pixmap(dpi=args.dpi).tobytes(fmt)
                    except Exception as error:
                        errors.add(finish_page(cache, row, error=error_message(error)))
                        continue
                    if row["engine"] == "pymupdf":
                        finish_page(cache, row, raw)
                    elif row["engine"] == "vision_api" or (args.parallel_local and row["engine"] == "rapidocr"):
                        futures.add(pool.submit(recognize_page, engines, cache, row, image))
                        if len(futures) == args.workers:
                            done, futures = wait(futures, return_when=FIRST_COMPLETED)
                            errors.update(job.result() for job in done)
                    else:
                        errors.add(recognize_page(engines, cache, row, image))
            if args.limit and processed >= args.limit:
                break
        errors.update(job.result() for job in futures)
    errors.discard("")
    return processed, errors


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--cache", type=Path, default=Path("dist/zl_ocr_cache/pages.jsonl"))
    parser.add_argument("--categories", default=",".join(CATEGORIES))
    parser.add_argument("--politics-engine", choices=("rapidocr", "vision_api"), default="rapidocr")
    parser.add_argument("--math-engine", choices=("pix2text", "vision_api", "rapidocr"))
    parser.add_argument("--dpi", type=int, default=180)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--vision-base-url")
    parser.add_argument("--vision-model")
    parser.add_argument("--vision-api-key-env", default="OPENAI_API_KEY")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--retry-errors", action="store_true")
    parser.add_argument("--parallel-local", action="store_true")
    parser.add_argument("--dry-run-inventory", action="store_true")
    args = parser.parse_args(argv)
    args.categories = {category.strip() for category in args.categories.split(",")}
    if not args.categories.issubset(CATEGORIES):
        parser.error("--categories 必须使用契约中的分类")
    if args.limit < 0 or args.dpi < 1 or args.workers < 1:
        parser.error("--limit 须为非负整数，--dpi 和 --workers 须为正整数")
    if not args.source.is_dir():
        parser.error("--source 须为已有的 ZL 目录")
    return args


def main(argv=None) -> int:
    args = parse_args(argv)
    try:
        if args.dry_run_inventory:
            print(json.dumps(inventory(args.source), indent=2))
            return 0
        engines = Engines(vision_config(args))
        args.cache.parent.mkdir(parents=True, exist_ok=True)
        with args.cache.open("a+b") as file:
            processed, errors = process_pages(args, engines, PageCache(file))
        for error in sorted(errors):
            print(error, file=sys.stderr)
        print(f"本次处理 {processed} 页/图")
        return int(bool(errors))
    except KeyboardInterrupt:
        print("已中断，已完成的页可从缓存续跑", file=sys.stderr)
        return 130
    except (OcrError, BadZipFile, OSError, RuntimeError) as error:
        print(error_message(error), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
