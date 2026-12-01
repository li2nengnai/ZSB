"""Validate the 2026 Hebei core seed package and syllabus."""
import json
from pathlib import Path

SEED_DIR = Path(__file__).resolve().parents[1] / "backend" / "seed_data"
MIN_NOTES = {"politics": 6, "english": 4, "math1": 5, "it_intro": 5}
SOURCE_REF = "2026河北专升本考纲联网补全"


def validate():
    pack = json.loads((SEED_DIR / "hebei_2026_core_pack.zsb.json").read_text(encoding="utf-8"))
    syllabus = json.loads((SEED_DIR / "hebei_syllabus_2026.json").read_text(encoding="utf-8"))
    errors = []
    used = set()
    chapters = syllabus["chapters"]
    if syllabus["year"] != 2026 or set(syllabus["sources"]) != MIN_NOTES.keys():
        errors.append("invalid syllabus year or sources")
    if len({row["chapter_id"] for row in chapters}) != len(chapters):
        errors.append("duplicate syllabus chapter ID")
    for code, note_count in MIN_NOTES.items():
        if not any(row["subject_code"] == code for row in chapters):
            errors.append(f"{code}: syllabus has no chapters")
        for kind, minimum in (("knowledge_notes", note_count), ("questions", 20), ("flashcards", 15)):
            rows = [row for row in pack[kind] if row["subject_code"] == code]
            if len(rows) < minimum:
                errors.append(f"{code}/{kind}: {len(rows)} < {minimum}")
    for chapter in chapters:
        if (chapter["subject_code"] not in MIN_NOTES or not chapter["title"].strip()
                or not chapter["weight_hint"].strip() or not chapter["keywords"]
                or any(not word.strip() for word in chapter["keywords"])):
            errors.append(f"{chapter['chapter_id']}: invalid syllabus chapter")
    for kind in ("knowledge_notes", "questions", "flashcards"):
        for row in pack[kind]:
            uid = row["uid"]
            if (uid in used or not uid.startswith("hb-research-") or row["subject_code"] not in MIN_NOTES
                    or row.get("source_origin") != "official_research" or row.get("source_ref") != SOURCE_REF
                    or row.get("needs_review") is not False):
                errors.append(f"{uid}: invalid UID or provenance")
            used.add(uid)
            if kind == "questions":
                answer = row["answer_json"]
                options = row["options_json"] or {}
                correct = answer.get("correct")
                match row["q_type"]:
                    case "single":
                        valid = isinstance(correct, str) and correct in options and len(options) >= 2
                    case "multiple":
                        valid = (isinstance(correct, list) and len(correct) >= 2 and len(correct) == len(set(correct))
                                 and all(key in options for key in correct))
                    case "judge":
                        valid = type(correct) is bool
                    case "fill":
                        blanks = answer.get("blanks", [])
                        valid = bool(blanks) and all(blank["acceptable"] and all(
                            isinstance(value, str) and value.strip() for value in blank["acceptable"]) for blank in blanks)
                    case "essay" | "calc":
                        valid = bool(answer.get("reference_md", "").strip())
                    case _:
                        valid = False
                if not valid or not row["stem_md"].strip() or not row["analysis_md"].strip():
                    errors.append(f"{uid}: invalid answer, stem or analysis")
            else:
                fields = ("title", "raw_text_md") if kind == "knowledge_notes" else ("front_md", "back_md")
                if any(not row[field].strip() for field in fields):
                    errors.append(f"{uid}: empty content")
    if errors:
        raise SystemExit("\n".join(errors))
    print(f"PASS Hebei 2026: {len(chapters)} chapters, {len(pack['knowledge_notes'])} notes, "
          f"{len(pack['questions'])} questions, {len(pack['flashcards'])} flashcards")


if __name__ == "__main__":
    validate()
