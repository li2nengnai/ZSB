#!/usr/bin/env python3
"""Static verifier for the iOS "WeChat -> ZSB Studio" file-open configuration.

The unsigned-IPA workflow patches the generated ``Info.plist`` with an inline
Python heredoc.  This script extracts that heredoc and parses it with
:mod:`ast` -- the CI snippet is never executed -- then asserts the contract
that makes WeChat / Files "open in other app" hand-off actually work:

* ``LSSupportsOpeningDocumentsInPlace`` is ``False``: iOS must copy the file
  into ``Documents/Inbox/`` inside the ZSB sandbox.  With ``True`` iOS hands
  over a security-scoped URL that lives in WeChat's container and ZSB gets
  permission-denied on read.
* ``UIFileSharingEnabled`` is ``True`` so the Files app can see the sandbox.
* ``CFBundleDocumentTypes`` declares every core textbook / document UTI, plus
  ``public.data`` as the last-resort fallback.
* the build job still runs on ``macos-15-intel``;
* the Rust ZIP unpacking path decodes entry names with ``entry.name_raw()`` so
  Chinese file names inside a WeChat ``.zip`` archive are not mangled into CP437.

Usage:
    python scripts/verify_ios_open_in_config.py
    python scripts/verify_ios_open_in_config.py path/to/build-ios-ipa.yml

Exit status is 0 only when every check passes.
"""

from __future__ import annotations

import ast
import re
import sys
import textwrap
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_WORKFLOW = ROOT / ".github/workflows/build-ios-ipa.yml"

PY_HEREDOC_RE = re.compile(r"<<-?\s*'([A-Za-z_][A-Za-z0-9_]*)'")
RUNS_ON_RE = re.compile(r"^\s*runs-on:\s*(\S+)\s*$", re.MULTILINE)

EXPECTED_RUNNER = "macos-15-intel"

LIB_RS_REL = "frontend/src-tauri/src/lib.rs"
ZIP_UNPACK_MARKER = "zip::ZipArchive::new"
RAW_ENTRY_NAME = "name_raw()"
LEGACY_NAME_BINDING_RE = re.compile(r"let\s+name\s*=\s*entry\.name\(\)")
FN_DEF_RE = re.compile(
    r"(?m)^[ \t]*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?fn\s+(\w+)"
)

# UTIs that must resolve to ZSB Studio from WeChat's "open in other app" sheet.
CORE_UTIS = (
    "com.adobe.pdf",
    "org.openxmlformats.wordprocessingml.document",
    "public.plain-text",
    "net.daringfireball.markdown",
    "public.json",
    "org.openxmlformats.spreadsheetml.sheet",
    "public.comma-separated-values-text",
    "public.html",
    "public.image",
    # 微信聊天记录导出包是 .zip，XML 导出也走同一套「用其他应用打开」入口。
    "public.zip-archive",
    "public.xml",
)

FALLBACK_UTI = "public.data"
QUERY_SCHEMES = ("weixin", "wechat")

# The Web Bundle OTA is published exclusively by publish-web-ota.yml. If the iOS
# workflow also uploads (or --clobber replaces) those Release assets, their
# SHA-256 diverges from ota-dist and the app hides the one-click hot-update
# button. This is the regression guard for that drift.
RELEASE_STEP_NAME = "Publish GitHub Release for version tags"
OTA_OWNER_WORKFLOW = "publish-web-ota.yml"
OTA_RELEASE_ASSETS = ("ZSB-Studio-web-ota.zip", "ota-manifest.json")
EXPECTED_RELEASE_ASSETS = '"$IPA" "$CHECKSUM" "$MANIFEST"'
ASSETS_LINE_RE = re.compile(r"(?m)^\s*ASSETS=\((.*)\)\s*$")
STEP_BOUNDARY_RE = re.compile(r"(?m)^ {6}- (?:name|uses):")


class ConfigError(RuntimeError):
    """Raised when the workflow cannot be parsed far enough to verify it."""


def read_workflow(path: Path) -> str:
    if not path.is_file():
        raise ConfigError(f"workflow file is missing: {path}")
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        raise ConfigError(f"cannot read workflow as UTF-8: {path} ({exc})") from exc


def iter_heredocs(text: str) -> list[tuple[str, str]]:
    """Return ``(command line, dedented body)`` for every python heredoc."""
    lines = text.splitlines()
    blocks: list[tuple[str, str]] = []
    for index, line in enumerate(lines):
        if "python3" not in line:
            continue
        match = PY_HEREDOC_RE.search(line)
        if match is None:
            continue
        marker = match.group(1)
        body: list[str] = []
        for candidate in lines[index + 1 :]:
            if candidate.strip() == marker:
                blocks.append((line.strip(), textwrap.dedent("\n".join(body))))
                break
            body.append(candidate)
        else:
            raise ConfigError(f"unterminated heredoc <<'{marker}' in the workflow")
    return blocks


def extract_plist_heredoc(text: str) -> str:
    """Return the body of the ``python3 - <Info.plist> <<'PY'`` heredoc."""
    blocks = iter_heredocs(text)
    for command, body in blocks:
        if "Info.plist" in command:
            return body
    for _command, body in blocks:
        if "CFBundleDocumentTypes" in body:
            return body
    raise ConfigError(
        "no Info.plist patch heredoc found in the workflow "
        f"(saw {len(blocks)} python heredoc(s), none touching Info.plist)"
    )


def plist_assignments(source: str) -> dict[str, Any]:
    """Collect literal ``data["Key"] = <literal>`` assignments from the snippet."""
    try:
        tree = ast.parse(source, filename="<Info.plist patch>")
    except SyntaxError:
        # The snippet is a flat run of imports/assignments, so continuation lines
        # inside "(" / "[" do not depend on indentation: retry with every line
        # left-stripped to survive YAML indentation drift.
        flat = "\n".join(line.lstrip() for line in source.splitlines())
        try:
            tree = ast.parse(flat, filename="<Info.plist patch>")
        except SyntaxError as exc:
            raise ConfigError(f"the Info.plist patch is not valid Python: {exc}") from exc

    assignments: dict[str, Any] = {}
    for node in ast.walk(tree):
        if not isinstance(node, ast.Assign) or len(node.targets) != 1:
            continue
        target = node.targets[0]
        if not (
            isinstance(target, ast.Subscript)
            and isinstance(target.value, ast.Name)
            and target.value.id == "data"
        ):
            continue
        try:
            key = ast.literal_eval(target.slice)
            value = ast.literal_eval(node.value)
        except (ValueError, TypeError, SyntaxError):
            continue  # computed values (e.g. the ATS dict) are not literal
        if isinstance(key, str):
            assignments[key] = value
    return assignments


def declared_utis(entries: Any) -> list[str]:
    utis: list[str] = []
    if not isinstance(entries, list):
        return utis
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        declared = entry.get("LSItemContentTypes")
        if isinstance(declared, (list, tuple)):
            utis.extend(str(item) for item in declared)
    return utis


def step_block(text: str, name: str) -> str | None:
    """Return one workflow step, from its ``- name:`` line to the next step."""
    marker = f"- name: {name}"
    start = text.find(marker)
    if start < 0:
        return None
    tail = text[start + len(marker) :]
    match = STEP_BOUNDARY_RE.search(tail)
    end = start + len(marker) + (match.start() if match else len(tail))
    return text[start:end]


class Report:
    def __init__(self) -> None:
        self.results: list[tuple[bool, str, str]] = []

    def check(self, ok: bool, label: str, detail: str = "") -> None:
        self.results.append((ok, label, detail))

    def render(self) -> int:
        print("=== iOS Info.plist / WeChat open-in-other-app verification ===")
        width = max(len(label) for _, label, _ in self.results)
        failed = 0
        for ok, label, detail in self.results:
            status = "PASS" if ok else "FAIL"
            if not ok:
                failed += 1
            dots = "." * (width - len(label) + 3)
            print(f"[{status}] {label} {dots} {'ok' if ok else detail}")
        total = len(self.results)
        print("-" * 68)
        if failed:
            print(f"RESULT: FAIL - {failed}/{total} check(s) failed")
            return 1
        print(f"RESULT: PASS - {total}/{total} checks passed")
        return 0


def mask_rust_noise(source: str) -> str:
    """Blank out string literals, char literals and comments, keeping offsets.

    Brace counting has to run on this masked copy: Rust format strings such as
    ``format!("{{error}}")`` would otherwise unbalance the scan.
    """
    out = list(source)
    index = 0
    length = len(source)
    while index < length:
        char = source[index]
        pair = source[index : index + 2]
        if pair == "//":
            while index < length and source[index] != "\n":
                out[index] = " "
                index += 1
        elif pair == "/*":
            depth = 1
            out[index] = out[index + 1] = " "
            index += 2
            while index < length and depth:
                pair = source[index : index + 2]
                if pair == "/*":
                    depth += 1
                    out[index] = out[index + 1] = " "
                    index += 2
                elif pair == "*/":
                    depth -= 1
                    out[index] = out[index + 1] = " "
                    index += 2
                else:
                    if source[index] != "\n":
                        out[index] = " "
                    index += 1
        elif char == '"':
            out[index] = " "
            index += 1
            while index < length:
                if source[index] == "\\":
                    out[index] = " "
                    index += 1
                    if index < length and source[index] != "\n":
                        out[index] = " "
                    index += 1
                    continue
                if source[index] == '"':
                    out[index] = " "
                    index += 1
                    break
                if source[index] != "\n":
                    out[index] = " "
                index += 1
        elif char == "'" and re.match(r"'(?:\\.|[^\\'\n])'", source[index:]):
            literal = re.match(r"'(?:\\.|[^\\'\n])'", source[index:])
            assert literal is not None
            for offset in range(index, index + literal.end()):
                if out[offset] != "\n":
                    out[offset] = " "
            index += literal.end()
        else:
            index += 1
    return "".join(out)


def enclosing_function(source: str, masked: str, position: int) -> tuple[str, int] | None:
    """Return (function body, start offset) for the ``fn`` that owns ``position``."""
    start = None
    for match in FN_DEF_RE.finditer(masked):
        if match.start() > position:
            break
        start = match.start()
    if start is None:
        return None

    open_brace = masked.find("{", start)
    if open_brace < 0:
        return None

    depth = 0
    for index in range(open_brace, len(masked)):
        char = masked[index]
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return source[start : index + 1], start
    return None


def check_zip_entry_names(report: Report) -> None:
    """Guard the CP437 regression: iOS WeChat ``.zip`` names must use name_raw()."""
    path = ROOT / LIB_RS_REL
    if not path.is_file():
        report.check(False, f"{LIB_RS_REL} available for ZIP name check", "file is missing")
        return
    try:
        source = path.read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        report.check(False, f"{LIB_RS_REL} is readable UTF-8", str(exc))
        return

    masked = mask_rust_noise(source)
    position = masked.find(ZIP_UNPACK_MARKER)
    if position < 0:
        report.check(False, "ZIP unpack site found in lib.rs", f"no {ZIP_UNPACK_MARKER} call")
        return
    located = enclosing_function(source, masked, position)
    if located is None:
        report.check(False, "ZIP unpack function located", "cannot resolve the enclosing fn block")
        return
    block, start = located
    # Search the masked copy: a mention of name_raw() inside a comment must not
    # satisfy the guard.
    masked_block = masked[start : start + len(block)]

    has_raw = RAW_ENTRY_NAME in masked_block
    report.check(
        has_raw,
        f"ZIP entry names decoded via {RAW_ENTRY_NAME}",
        f"{LIB_RS_REL}: ZIP unpack never calls {RAW_ENTRY_NAME}; entry.name() decodes "
        "non-UTF-8 ZIP names as CP437 and mangles Chinese file names from WeChat",
    )

    legacy = LEGACY_NAME_BINDING_RE.search(masked_block)
    if legacy is None:
        detail = ""
    else:
        line = source.count("\n", 0, start + legacy.start()) + 1
        detail = f"{LIB_RS_REL}:{line} still binds `{legacy.group(0)}` as the path name"
    report.check(
        legacy is None,
        "ZIP unpack no longer binds entry.name() as the file name",
        detail,
    )


def verify(workflow_path: Path) -> int:
    report = Report()
    try:
        text = read_workflow(workflow_path)
        snippet = extract_plist_heredoc(text)
        data = plist_assignments(snippet)
    except ConfigError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        print("RESULT: FAIL - configuration could not be verified")
        return 2

    try:
        display = workflow_path.relative_to(ROOT)
    except ValueError:
        display = workflow_path
    print(f"workflow : {display}")
    print(f"heredoc  : {len(snippet.splitlines())} line(s) of Python")
    print()

    report.check(True, "Info.plist patch block found", "")

    in_place = data.get("LSSupportsOpeningDocumentsInPlace", "<missing>")
    report.check(
        in_place is False,
        "LSSupportsOpeningDocumentsInPlace is False (sandbox copy)",
        f"expected False, found {in_place!r}",
    )

    file_sharing = data.get("UIFileSharingEnabled", "<missing>")
    report.check(
        file_sharing is True,
        "UIFileSharingEnabled is True (Files app access)",
        f"expected True, found {file_sharing!r}",
    )

    schemes = data.get("LSApplicationQueriesSchemes")
    have_schemes = set(schemes) if isinstance(schemes, (list, tuple)) else set()
    missing_schemes = [scheme for scheme in QUERY_SCHEMES if scheme not in have_schemes]
    report.check(
        not missing_schemes,
        "LSApplicationQueriesSchemes keeps weixin / wechat",
        f"missing {missing_schemes!r}, found {schemes!r}",
    )

    entries = data.get("CFBundleDocumentTypes")
    is_list = isinstance(entries, list) and bool(entries)
    report.check(
        is_list,
        "CFBundleDocumentTypes is a non-empty list",
        f"found {type(entries).__name__}",
    )
    if not is_list:
        return report.render()

    for entry in entries:
        if not isinstance(entry, dict):
            report.check(False, "CFBundleDocumentTypes entry is a mapping", repr(entry))
            return report.render()

    utis = declared_utis(entries)
    missing_utis = [uti for uti in CORE_UTIS if uti not in utis]
    report.check(
        not missing_utis,
        f"all {len(CORE_UTIS)} core document UTIs declared",
        f"missing {missing_utis!r}",
    )

    ranks = [entry.get("LSHandlerRank") for entry in entries]
    bad_ranks = sorted({str(rank) for rank in ranks if rank != "Alternate"})
    report.check(
        not bad_ranks,
        "every document type uses LSHandlerRank=Alternate",
        f"offending ranks {bad_ranks!r}",
    )

    last = entries[-1] if isinstance(entries[-1], dict) else {}
    report.check(
        FALLBACK_UTI in declared_utis([last]),
        f"{FALLBACK_UTI} fallback declared last",
        f"last entry declares {declared_utis([last])!r}",
    )

    runners = [value.strip() for value in RUNS_ON_RE.findall(text)]
    report.check(
        EXPECTED_RUNNER in runners and all(value == EXPECTED_RUNNER for value in runners),
        f"runs-on kept as {EXPECTED_RUNNER}",
        f"found {runners!r}",
    )

    release_step = step_block(text, RELEASE_STEP_NAME)
    report.check(
        release_step is not None,
        f"release step found ({RELEASE_STEP_NAME})",
        "step is missing from the workflow",
    )
    if release_step is not None:
        leaked = [asset for asset in OTA_RELEASE_ASSETS if asset in release_step]
        report.check(
            not leaked,
            f"release upload leaves Web OTA assets to {OTA_OWNER_WORKFLOW}",
            f"forbidden Release asset(s) {leaked!r} must not be uploaded here",
        )

        assets_match = ASSETS_LINE_RE.search(release_step)
        assets_value = assets_match.group(1).strip() if assets_match else "<missing>"
        report.check(
            assets_value == EXPECTED_RELEASE_ASSETS,
            "release ASSETS are exactly IPA + checksum + update-manifest",
            f"expected {EXPECTED_RELEASE_ASSETS}, found {assets_value}",
        )

    check_zip_entry_names(report)

    return report.render()


def main(argv: list[str]) -> int:
    if len(argv) > 1 and argv[1] in {"-h", "--help"}:
        print("Usage: python scripts/verify_ios_open_in_config.py [workflow.yml]")
        return 0
    workflow_path = Path(argv[1]).expanduser() if len(argv) > 1 else DEFAULT_WORKFLOW
    return verify(workflow_path.resolve())


if __name__ == "__main__":
    sys.exit(main(sys.argv))
