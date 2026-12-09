import json
import re
from functools import lru_cache
from pathlib import Path


_DATA = Path(__file__).resolve().parents[3] / "frontend/src/data"
_SENTENCE_END = re.compile(r"\n|[。；！？]|\.(?= )")
_LINE_MARKER = re.compile(r"^\s*(?:[#>]+\s*|[-+]\s+)*")
_SECTION_HEADING = re.compile(r"^##[ \t]+(.+)$", re.MULTILINE)
_PEDAGOGY = {
    "english": ("english_spell", "笔试句法/语境辨析", "分析句子结构或写出核心表达：", "笔试词形/句式对比"),
    "math1": ("math_derive", "公式/定理条件默推", "写出该考点核心公式/判据与易错前提：", "题眼判型/公式条件"),
    "it_intro": ("it_check", "笔试要点/排雷", "判断或默写核心规则：", "参数/正误排雷"),
    "politics": ("politics_rubric", "主观采分骨架", "默写本条原理与方法论要点：", "唯一帽词锁分"),
}


@lru_cache(maxsize=1)
def _spine() -> dict:
    return json.loads((_DATA / "syllabusSpine.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _taxonomy() -> dict:
    data = json.loads((_DATA / "patternTaxonomy.json").read_text(encoding="utf-8"))
    return {subject["subject_code"]: subject["chapters"] for subject in data["subjects"]}


def spine_weight_to_db_weight(raw_weight: int | float) -> int:
    return 1 + sum(raw_weight >= threshold for threshold in (6, 10, 14, 20))


def get_subject_spine(subject_code: str) -> dict | None:
    return _spine()["subjects"].get(subject_code)


def is_legacy_node_uid(node_uid: str | None) -> bool:
    return node_uid in _spine()["legacy_node_aliases"]


def get_ordered_sections(subject_code: str) -> list[dict]:
    subject = get_subject_spine(subject_code)
    if subject is None:
        return []
    sections = [
        dict(section, chapter_uid=chapter["uid"], chapter_title=chapter["title"],
             stage=chapter["stage"], stage_label=chapter["stage_label"])
        for chapter in subject["chapters"] for section in chapter["sections"]
    ]
    return sorted(sections, key=lambda section: section["step_order"])


def resolve_canonical_node_uid(subject_code: str, node_uid: str | None) -> str | None:
    if node_uid is None:
        return None
    sections = get_ordered_sections(subject_code)
    uid = _spine()["legacy_node_aliases"].get(node_uid, node_uid)
    for section in sections:
        if section["uid"] == uid or section["chapter_uid"] == uid:
            return section["uid"]
    return None


def classify_node_uid(subject_code: str, *, title: str = "", body: str = "",
                      tags: list[str] | None = None, node_uid: str | None = None) -> str | None:
    sections = get_ordered_sections(subject_code)
    if not sections:
        return None
    if canonical := resolve_canonical_node_uid(subject_code, node_uid):
        return canonical
    for tag in tags or []:
        if tag.startswith("题型:"):
            for chapter in _taxonomy().get(subject_code, []):
                if tag[3:] in chapter["patterns"]:
                    if canonical := resolve_canonical_node_uid(subject_code, chapter["node_uid"]):
                        return canonical
    contexts = (title.lower(), " ".join(tags or []).lower(), body.lower())

    def score(section: dict) -> int:
        words = {word.lower() for word in [*section["keywords"], section["title"]] if word}
        return sum(max(1, min(3, len(word) // 2)) * weight
                   for word in words for context, weight in zip(contexts, (3, 2, 1)) if word in context)

    return max(sections, key=score)["uid"]


def _annotation_span(raw: str, annotation: dict, utf16: bytes) -> tuple[int, int]:
    start, end, text = annotation["start"], annotation["end"], annotation["text"]
    # Browser selections use UTF-16 offsets. Seed notes also use Python character offsets.
    if utf16[start * 2:end * 2].decode("utf-16-le", errors="replace") == text:
        left = len(utf16[:start * 2].decode("utf-16-le"))
        return left, left + len(text)
    if raw[start:end] == text:
        return start, end
    return (len(utf16[:start * 2].decode("utf-16-le", errors="replace")),
            len(utf16[:end * 2].decode("utf-16-le", errors="replace")))


def _sentence_context(raw: str, start: int, end: int) -> tuple[str, str]:
    left, right = 0, len(raw)
    for boundary in _SENTENCE_END.finditer(raw):
        if boundary.end() <= start:
            left = boundary.end()
        elif boundary.end() >= end:
            right = max(end, boundary.start()) if boundary[0] == "\n" else boundary.end()
            break
    return _LINE_MARKER.sub("", raw[left:start]), raw[end:right]


def _fallback_note_cards(raw: str, header: str) -> list[tuple[str, str]]:
    headings = list(_SECTION_HEADING.finditer(raw))
    cards = []
    for index, heading in enumerate(headings):
        end = headings[index + 1].start() if index + 1 < len(headings) else len(raw)
        lines = [line.strip() for line in raw[heading.end():end].split("\n") if line.strip()]
        if lines:
            cards.append((header + heading[1].strip(), "\n".join(lines[:4])))
        if len(cards) == 3:
            break
    if cards:
        return cards
    points = [_LINE_MARKER.sub("", part).strip()
              for part in re.split(r"\n|(?<=[。；！？])|(?<=\.) +", raw)]
    return [(f"{header}复述第 {index} 条核心要点。", point)
            for index, point in enumerate((point for point in points if point), start=1)][:3]


def build_subject_note_flashcards(subject_code: str, note_title: str, raw_text_md: str,
                                 annotations: list[dict], confusable_pairs: list[dict]) -> list[tuple[str, str, str, list[str]]]:
    mode, heading, prompt, pair_heading = _PEDAGOGY.get(subject_code, ("general", "知识要点", "复述核心要点：", "易混概念"))
    header = f"【{heading} · {note_title}】"
    tag = f"学科卡型:{mode}"
    utf16 = raw_text_md.encode("utf-16-le")
    cards = []
    for index, annotation in enumerate(annotations, start=1):
        kind, text = annotation["kind"], annotation["text"]
        if kind not in ("box", "underline"):
            continue
        start, end = _annotation_span(raw_text_md, annotation, utf16)
        before, after = _sentence_context(raw_text_md, start, end)
        if kind == "box":
            prefix = f"【{note_title}】" if len(re.findall(r"[^\W_]", before + after)) < 6 else ""
            full_sentence = prefix + (before + text + after).strip()
            front = prefix + (before + "{{c1::" + text + "}}" + after).strip()
            cards.append(("cloze", front, f"**答案**：{text}\n\n**完整语境**：{full_sentence}", [tag]))
        else:
            label = annotation.get("label")
            if not label:
                matches = list(_SECTION_HEADING.finditer(raw_text_md, 0, start))
                clue = matches[-1][1].strip() if matches else (before + "…" + after).strip()
                label = f"{prompt}\n线索（勾画 {index}）：{clue}"
            cards.append(("basic", f"{header}\n{label}", text, [tag]))
    for pair in confusable_pairs:
        back = "\n\n".join(filter(None, (pair["concept"], pair.get("note"))))
        cards.append(("pair", f"【{pair_heading}】{pair['attr']}", back, [tag]))
    if not cards:
        cards.extend(("basic", front, back, [tag]) for front, back in _fallback_note_cards(raw_text_md, header))
    return cards
