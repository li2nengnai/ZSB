from app.security import AppError


def validate_annotations(raw_text: str, annotations: list[dict]) -> None:
    # The browser reports text selection offsets in UTF-16 code units.
    length = len(raw_text.encode("utf-16-le")) // 2
    for index, annotation in enumerate(annotations):
        if not 0 <= annotation["start"] < annotation["end"] <= length:
            raise AppError(400, "ERR_INVALID_ANNOTATION", f"annotations_json[{index}] 勾画区间越界")
