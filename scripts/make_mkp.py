#!/usr/bin/env python3
"""Baut das Checkmk-Erweiterungspaket (MKP) des BI Editors.

Aufruf (nach `npm run build` in frontend/):
    python3 scripts/make_mkp.py [--out DIR] [--min-version 2.5.0]

Inhalt:
    web.tar  → local/share/check_mk/web/htdocs/bi-editor/…   (statisches Frontend)
    lib.tar  → local/lib/python3/cmk/gui/plugins/wato/bi_editor.py   (Menüeintrag)

Installation als Site-Benutzer:
    mkp add bi_editor-<version>.mkp && mkp enable bi_editor <version>
    omd reload apache        # damit die GUI das Menü-Plugin lädt
"""

from __future__ import annotations

import argparse
import io
import json
import pprint
import sys
import tarfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NAME = "bi_editor"


def add_tree(tar: tarfile.TarFile, files: dict[str, bytes]) -> None:
    for arcname, data in sorted(files.items()):
        info = tarfile.TarInfo(arcname)
        info.size = len(data)
        info.mtime = int(time.time())
        info.mode = 0o644
        tar.addfile(info, io.BytesIO(data))


def tar_bytes(files: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        add_tree(tar, files)
    return buf.getvalue()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "dist"))
    ap.add_argument("--min-version", default="2.5.0")
    ap.add_argument("--version", default=(ROOT / "VERSION").read_text().strip())
    args = ap.parse_args()

    dist = ROOT / "frontend" / "dist"
    if not (dist / "index.html").is_file():
        print("frontend/dist fehlt – erst `npm run build` in frontend/ ausführen.", file=sys.stderr)
        return 1

    web = {
        f"htdocs/bi-editor/{p.relative_to(dist).as_posix()}": p.read_bytes()
        for p in dist.rglob("*")
        if p.is_file()
    }
    lib = {
        "python3/cmk/gui/plugins/wato/bi_editor.py": (ROOT / "cmk_plugin" / "bi_editor.py").read_bytes()
    }

    info = {
        "name": NAME,
        "title": "BI Editor – visueller Editor für Checkmk-BI",
        "description": (
            "Bearbeitet BI-Pakete, Regeln und Aggregationen als Baum mit Live-Vorschau "
            "der Zustände. Setup > Business Intelligence > BI Editor.\n"
            "Statische Seite, nutzt die REST-API der Site mit den Rechten des angemeldeten "
            "Benutzers. Enthält Komponenten aus OrbVis (GPL-2.0)."
        ),
        "author": "bh2005",
        "download_url": "https://github.com/bh2005/bi-editor",
        "version": args.version,
        "version.min_required": args.min_version,
        "version.packaged": "2.5.0p23",
        "version.usable_until": None,
        "files": {"web": sorted(web), "lib": sorted(lib)},
    }

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    target = out_dir / f"{NAME}-{args.version}.mkp"
    members = {
        "info": pprint.pformat(info).encode() + b"\n",
        "info.json": json.dumps(info).encode(),
        "web.tar": tar_bytes(web),
        "lib.tar": tar_bytes(lib),
    }
    with tarfile.open(target, "w:gz") as tar:
        add_tree(tar, members)
    print(f"{target}  ({len(web)} web-, {len(lib)} lib-Dateien)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
