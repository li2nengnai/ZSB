"""导出 FastAPI OpenAPI 3.1 Schema 到 docs/openapi.json，供前端生成 schema.d.ts。"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.main import app  # noqa: E402


def main() -> None:
    out_path = ROOT / "docs" / "openapi.json"
    schema = app.openapi()
    out_path.write_text(json.dumps(schema, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Exported OpenAPI schema -> {out_path}")


if __name__ == "__main__":
    main()
