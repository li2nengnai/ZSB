"""Exercise the ZL CLI and cache without OCR models or external requests."""

from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import BytesIO, StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from zipfile import ZipFile, ZipInfo

from scripts import ocr_zl_engine as engine


REAL_SOURCE = Path(r"C:\Users\Administrator\Desktop\ZL")


class RawZipName(ZipInfo):
    def __init__(self, name, encoding):
        super().__init__(name)
        self.raw_name = name.encode(encoding)

    def _encodeFilenameFlags(self):
        return self.raw_name, self.flag_bits


def zip_bytes(entries):
    data = BytesIO()
    with ZipFile(data, "w") as archive:
        for name, content in entries:
            archive.writestr(name, content)
    return data.getvalue()


def run_cli(*args):
    output, errors = StringIO(), StringIO()
    with redirect_stdout(output), redirect_stderr(errors):
        status = engine.main(args)
    return status, output.getvalue(), errors.getvalue()


class PipelineTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.source = self.root / "ZL"
        self.source.mkdir()
        self.cache = self.root / "cache/pages.jsonl"

    def cli(self, *args):
        return run_cli("--source", str(self.source), "--cache", str(self.cache), *args)

    def rows(self):
        return [json.loads(line) for line in self.cache.read_text(encoding="utf-8").splitlines()]

    def politics_images(self, images):
        chapter = "中特精讲（第一天）"
        screenshots = zip_bytes((f"{chapter}/{name}.png", name.encode()) for name in images)
        (self.source / "政治.zip").write_bytes(zip_bytes([(f"{chapter}.zip", screenshots)]))

    def test_nested_zip_names_and_contract_categories(self):
        chapter = "中特精讲（第一天）"
        frames = zip_bytes([
            (RawZipName(f"{chapter}/截图.png", "gb18030"), b"gb18030"),
            (RawZipName(f"{chapter}/题目.png", "utf-8"), b"utf-8"),
            (RawZipName("Café.png", "cp437"), b"cp437"),
            ("σ░ÅΦ»¡μ│ò.png", b"double encoded"),
            ("../错位.png", b"skip"),
        ])
        politics = zip_bytes([
            (RawZipName(f"{chapter}.zip", "gb18030"), frames),
            (RawZipName("马哲/主观题汇总.pdf", "gb18030"), b"politics pdf"),
            ("马哲/主观题总结：导论.pdf", b"already imported"),
            ("马哲/马哲讲义.pdf", b"already imported"),
            ("马哲/其它.png", b"not a lesson frame"),
        ])
        (self.source / "资料").mkdir()
        (self.source / "资料/政治.zip").write_bytes(zip_bytes([
            (RawZipName("笔记.zip", "gb18030"), politics),
        ]))
        (self.source / "资料/7月13日笔记.pdf").write_bytes(b"printed")
        (self.source / "1班提高（二）.pdf").write_bytes(b"handwritten")
        (self.source / "英语结业测.pdf").write_bytes(b"already imported")
        found = {
            source.source_path: (source.category, source.group_name, source.read())
            for source in engine.scan_source(self.source)
        }
        prefix = f"资料/政治/笔记/{chapter}/"
        self.assertEqual(found, {
            "资料/政治/笔记/马哲/主观题汇总.pdf": ("politics_pdf_text", "主观题汇总.pdf", b"politics pdf"),
            prefix + f"{chapter}/截图.png": ("politics_png", chapter, b"gb18030"),
            prefix + f"{chapter}/题目.png": ("politics_png", chapter, b"utf-8"),
            prefix + "Café.png": ("politics_png", chapter, b"cp437"),
            prefix + "小语法.png": ("politics_png", chapter, b"double encoded"),
            "资料/7月13日笔记.pdf": ("math_printed_pdf", "7月13日笔记.pdf", b"printed"),
            "1班提高（二）.pdf": ("math_handwritten_pdf", "1班提高（二）.pdf", b"handwritten"),
        })

    def test_cleanup_preserves_latex_verbatim(self):
        latex = r"正文 $\frac{1}{x}$" + "\n" + r"$$\int_0^1 x \, dx=\lim_{n\to\infty}\frac{1}{n}$$"
        raw = (
            "帮助所有学子实现升本梦想\n用心服务超越期待\nCS 扫描全能王\n"
            "\ue000" + latex + "\ufffd\U000f0000\n"
            "扫描全能王\n3 亿人都在用的扫描 App\n含梦所有"
        )
        self.assertEqual(engine.clean_text(raw), latex)

    def test_resume_retry_empty_and_torn_last_line(self):
        self.politics_images(("01-ok", "02-error", "03-empty"))

        def recognize(_engine, image, _category):
            if image == b"02-error":
                raise RuntimeError("untrusted backend detail")
            return "用心服务超越期待" if image == b"03-empty" else "原文\ue001"

        with patch.object(engine.Engines, "recognize", side_effect=recognize) as ocr:
            status, _, error = self.cli("--categories", "politics_png")
            self.assertEqual(status, 1)
            self.assertNotIn("untrusted backend detail", error)
            self.assertEqual(ocr.call_count, 3)
            ocr.reset_mock()
            self.assertEqual(self.cli()[0], 0)
            ocr.assert_not_called()

        first, failed, empty = self.rows()
        self.assertEqual([row["status"] for row in (first, failed, empty)], ["ok", "error", "empty"])
        self.assertEqual(first["page_id"], sha256(f"{first['source_path']}#1".encode()).hexdigest()[:24])
        self.assertEqual(first["page_index"], 1)
        self.assertEqual(first["page_total"], 1)
        self.assertEqual(first["raw_chars"], len("原文\ue001"))
        self.assertEqual(first["text_md"], "原文")
        self.assertEqual(first["subject_code"], "politics")
        self.assertEqual(first["engine"], "rapidocr")
        self.assertFalse(first["needs_review"])
        self.assertRegex(first["ts"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
        self.assertTrue(failed["error"])
        self.assertEqual(empty["text_md"], "")
        with self.cache.open("ab") as file:
            file.write(b'{"page_id":')

        with patch.object(engine.Engines, "recognize", return_value="补识别") as retry:
            self.assertEqual(self.cli("--retry-errors", "--limit", "1")[0], 0)
            retry.assert_called_once_with("rapidocr", b"02-error", "politics_png")
            retry.reset_mock()
            self.assertEqual(self.cli("--retry-errors")[0], 0)
            retry.assert_not_called()
        repaired = self.rows()[-1]
        self.assertEqual(self.rows()[:-1], [first, failed, empty])
        self.assertEqual(repaired["page_id"], failed["page_id"])
        self.assertEqual((repaired["status"], repaired["text_md"], repaired["error"]), ("ok", "补识别", ""))

    def test_pdf_text_fallback_and_math_routing(self):
        (self.source / "政治.zip").write_bytes(zip_bytes([("主观题汇总.pdf", b"politics")]))
        (self.source / "7月13日笔记.pdf").write_bytes(b"printed")
        (self.source / "1班提高（二）.pdf").write_bytes(b"handwritten")
        text_page = Mock()
        text_page.get_text.return_value = "直接提取\ue000"
        image_page = Mock()
        image_page.get_text.return_value = "扫描全能王"
        image_page.get_pixmap.return_value.tobytes.return_value = b"png"

        class FakePdf(list):
            def __enter__(self):
                return self

            def __exit__(self, *_):
                pass

        def open_pdf(source):
            return FakePdf([text_page, image_page] if source.category == "politics_pdf_text" else [image_page])

        def recognize(selected, _image, category):
            if selected == "pix2text" and category == "math_handwritten_pdf":
                raise engine.DependencyMissing("缺少 pix2text")
            return r"结果 $\frac{1}{x}$" if selected == "pix2text" else "回退"

        with patch.object(engine, "open_pdf", side_effect=open_pdf), \
                patch.object(engine.Engines, "recognize", side_effect=recognize):
            self.assertEqual(self.cli("--dpi", "144", "--limit", "1")[0], 0)
            self.assertEqual(len(self.rows()), 1)
            self.assertEqual(self.cli("--dpi", "144")[0], 0)

        by_category = {(row["category"], row["page_index"]): row for row in self.rows()}
        direct = by_category["politics_pdf_text", 1]
        self.assertEqual((direct["engine"], direct["text_md"], direct["page_total"]), ("pymupdf", "直接提取", 2))
        self.assertEqual(by_category["politics_pdf_text", 2]["engine"], "rapidocr")
        printed = by_category["math_printed_pdf", 1]
        self.assertEqual((printed["engine"], printed["text_md"]), ("pix2text", r"结果 $\frac{1}{x}$"))
        handwritten = by_category["math_handwritten_pdf", 1]
        self.assertEqual((handwritten["engine"], handwritten["subject_code"]), ("rapidocr", "math1"))
        self.assertTrue(handwritten["needs_review"])
        self.assertEqual(image_page.get_pixmap.call_count, 3)
        self.assertTrue(all(call.kwargs == {"dpi": 144} for call in image_page.get_pixmap.call_args_list))

    def test_vision_retries_and_does_not_echo_api_key(self):
        key = "test-secret"
        config = engine.VisionConfig("https://example.invalid/v1/chat/completions", "vl", key)
        response = BytesIO(json.dumps({"choices": [{"message": {"content": rf"$\lim$ {key}"}}]}).encode())
        with patch.object(engine, "sleep") as delay, patch.object(engine, "urlopen", side_effect=[
            HTTPError(config.endpoint, 429, key, {}, BytesIO(key.encode())),
            HTTPError(config.endpoint, 503, key, {}, BytesIO(key.encode())),
            response,
        ]) as transport:
            self.assertEqual(engine.vision_ocr(b"png", "math_handwritten_pdf", config), r"$\lim$ [REDACTED]")
        self.assertEqual([call.args for call in delay.call_args_list], [(1,), (2,)])
        request = transport.call_args.args[0]
        self.assertEqual(request.get_header("Authorization"), "Bearer " + key)
        message = json.loads(request.data)["messages"][0]["content"]
        self.assertIn("手写", message[0]["text"])
        self.assertIn(r"\frac", message[0]["text"])
        self.assertEqual(message[1]["image_url"]["url"], "data:image/png;base64,cG5n")
        with patch.object(engine, "urlopen", side_effect=HTTPError(config.endpoint, 401, key, {}, None)):
            with self.assertRaisesRegex(engine.OcrError, "^视觉接口 HTTP 401$"):
                engine.vision_ocr(b"png", "math_handwritten_pdf", config)

    def test_vision_workers_flush_completed_pages(self):
        self.politics_images(("01", "02"))
        overlap = Barrier(2)

        def recognize(_, image, category):
            self.assertEqual(category, "politics_png")
            overlap.wait(timeout=5)
            return image.decode()

        with patch.dict(engine.os.environ, {"ZL_TEST_API_KEY": "test-secret"}), \
                patch.object(engine.Engines, "recognize", side_effect=recognize):
            status, _, errors = self.cli(
                "--politics-engine", "vision_api", "--workers", "2", "--vision-base-url", "https://example.invalid/v1",
                "--vision-model", "vl", "--vision-api-key-env", "ZL_TEST_API_KEY",
            )
        self.assertEqual(status, 0, errors)
        self.assertEqual({(row["status"], row["text_md"]) for row in self.rows()}, {("ok", "01"), ("ok", "02")})
        self.assertNotIn("test-secret", self.cache.read_text(encoding="utf-8"))

    @unittest.skipUnless(REAL_SOURCE.is_dir(), "真实 ZL 目录不存在")
    def test_real_zl_dry_run_inventory(self):
        with patch.object(engine.Engines, "recognize", side_effect=AssertionError("dry-run invoked OCR")), \
                patch.object(engine, "urlopen", side_effect=AssertionError("dry-run used network")):
            status, output, errors = run_cli(
                "--source", str(REAL_SOURCE), "--cache", str(self.cache), "--dry-run-inventory",
            )
        self.assertEqual(status, 0, errors)
        self.assertEqual(json.loads(output), {
            "politics_pdf_text": {"files": 6, "pages": 45},
            "politics_png": {"files": 1008, "pages": 1008},
            "math_printed_pdf": {"files": 6, "pages": 504},
            "math_handwritten_pdf": {"files": 19, "pages": 434},
        })
        self.assertFalse(self.cache.parent.exists())


if __name__ == "__main__":
    unittest.main()
