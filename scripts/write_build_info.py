"""Publish non-secret build identity so local and hosted versions can be compared."""
import json
import os
import subprocess
from datetime import datetime, timezone
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sha = os.getenv("GITHUB_SHA") or subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
target = root / "frontend/dist/build-info.json"
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(json.dumps({"commit": sha, "built_at": datetime.now(timezone.utc).isoformat(), "layout": "desktop-full-columns-v1"}), encoding="utf-8")
