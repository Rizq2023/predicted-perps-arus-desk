"""Entrypoint for the Arus Perps Desk entry.

The live bot (node/bot.mjs) trades on predicted.gg outside the grader.
What the grader runs is this deterministic bind publisher: it copies the
committed PREDICTED.json bind receipt next to the entrypoint into the
output directory named by MAKEFUN_OUTPUT_DIR (falling back to
ENTRY_OUT, then the current directory for local runs), so the graded
output names the exact predicted.gg agent this entry is bound to.
"""

import json
import os
import shutil
import sys
from pathlib import Path


def output_dir() -> Path:
    for var in ("MAKEFUN_OUTPUT_DIR", "ENTRY_OUT"):
        value = os.environ.get(var)
        if value:
            return Path(value)
    return Path.cwd()


def main() -> int:
    here = Path(__file__).resolve().parent
    source = here / "PREDICTED.json"
    if not source.is_file():
        print("PREDICTED.json missing beside main.py", file=sys.stderr)
        return 1

    bind = json.loads(source.read_text(encoding="utf-8"))
    handle = bind.get("handle")
    order = bind.get("order") or {}
    receipt = bind.get("receipt") or {}
    if not handle or not order.get("client_order_id") or not receipt:
        print("PREDICTED.json is not a complete bind receipt", file=sys.stderr)
        return 1

    dest_dir = output_dir()
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / "PREDICTED.json"
    shutil.copyfile(source, dest)
    try:
        os.chmod(dest, 0o644)
    except OSError:
        pass

    # Read back what we published and confirm it is byte-identical, so a
    # truncated copy can never pass as a successful run.
    if dest.read_bytes() != source.read_bytes():
        print("published PREDICTED.json differs from committed copy", file=sys.stderr)
        return 1

    print(f"bound agent: {handle}")
    print(f"bind order: {order['client_order_id']}")
    print(f"published: {dest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
