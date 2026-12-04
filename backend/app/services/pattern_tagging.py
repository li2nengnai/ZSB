from functools import cache
import json
from pathlib import Path
import re


_TAXONOMY_PATH = Path(__file__).resolve().parents[3] / "frontend/src/data/patternTaxonomy.json"
_PAPER_PREFIX = re.compile(r"^(?:真题[:：]\s*)+")
_PATTERN_PREFIX = "题型:"
_WORD_RUN = re.compile(r"[一-鿿]+|[a-z][a-z0-9]*")


@cache
def _chapters_by_subject() -> dict[str, list[dict]]:
    try:
        taxonomy = json.loads(_TAXONOMY_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    return {subject["subject_code"]: subject["chapters"] for subject in taxonomy["subjects"]}


@cache
def _patterns_by_subject() -> dict[str, list[str]]:
    return {
        code: list(dict.fromkeys(
            pattern for chapter in chapters for pattern in chapter["patterns"]
        ))
        for code, chapters in _chapters_by_subject().items()
    }


def load_subject_patterns(subject_code: str) -> list[str]:
    return list(_patterns_by_subject().get(subject_code, ()))


def normalize_paper_tag(paper_key: str | None) -> str | None:
    clean = _PAPER_PREFIX.sub("", (paper_key or "").strip())
    return f"真题:{clean[:64]}" if clean else None


def _tokens(text: str) -> set[str]:
    tokens = set()
    for run in _WORD_RUN.findall(text.lower()):
        if run[0].isascii():
            tokens.add(run)
        else:
            tokens.update(run[index:index + 2] for index in range(len(run) - 1))
    return tokens


def _best_pattern(patterns: list[str], context: str, *, node_title: str | None = None) -> str | None:
    tokens = _tokens(context)
    context_tokens = tokens | _tokens(node_title or "")
    best, best_score = None, 1
    for pattern in patterns:
        pattern_tokens = _tokens(pattern)
        # A chapter title can rank candidates that already have evidence from the question.
        if node_title is not None and len(tokens & pattern_tokens) <= 1:
            continue
        score = len(context_tokens & pattern_tokens)
        if score > best_score:
            best, best_score = pattern, score
        elif node_title is not None and score == best_score:
            best = None
    return best


def enrich_question_tags(
    tags: list[str], *, subject_code: str, stem_md: str = "", analysis_md: str = "",
    paper_key: str | None = None, auto_tag_patterns: bool = True, node_title: str | None = None,
) -> list[str]:
    cleaned = [tag.strip() for tag in tags if tag.strip()]
    patterns = load_subject_patterns(subject_code) if auto_tag_patterns else []
    result = cleaned
    if patterns:
        legal_tags = {_PATTERN_PREFIX + pattern for pattern in patterns}
        normalized = [
            _PATTERN_PREFIX + tag[3:].strip() if tag.startswith(("题型:", "题型：")) else tag
            for tag in cleaned
        ]
        result = [tag for tag in normalized if not tag.startswith(_PATTERN_PREFIX) or tag in legal_tags]
        if legal_tags.isdisjoint(result):
            matched = _best_pattern(
                patterns, "\n".join([*cleaned, stem_md, analysis_md]), node_title=node_title,
            )
            if matched:
                result.append(_PATTERN_PREFIX + matched)
    if paper_tag := normalize_paper_tag(paper_key):
        result.append(paper_tag)
    return list(dict.fromkeys(result))


def backfill_question_tags(
    tags: list[str], *, subject_code: str, stem_md: str, analysis_md: str, node_uid: str, node_title: str,
) -> list[str]:
    enriched = enrich_question_tags(
        tags, subject_code=subject_code, stem_md=stem_md, analysis_md=analysis_md, node_title=node_title,
    )
    legal_tags = {_PATTERN_PREFIX + pattern for pattern in load_subject_patterns(subject_code)}
    if not legal_tags.isdisjoint(enriched):
        return enriched

    chapters = _chapters_by_subject().get(subject_code, [])
    matching = [chapter for chapter in chapters if chapter["node_uid"] == node_uid] or [
        chapter for chapter in chapters if chapter["node_title"] in node_title
    ]
    if len(matching) != 1:
        return tags
    patterns = matching[0]["patterns"]
    match = patterns[0] if len(patterns) == 1 else _best_pattern(
        patterns, "\n".join([*tags, stem_md, analysis_md]), node_title=node_title,
    )
    return [*enriched, _PATTERN_PREFIX + match] if match else tags
