#!/usr/bin/env python3
"""Build the standalone web app and a root-manifest Chrome extension ZIP.

Run from any directory with: python3 scripts/build.py
Only Python's standard library is required.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path, PurePosixPath
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
EXTENSION = ROOT / "extension"
DOWNLOADS = ROOT / "downloads"
HTML_OUTPUT = DOWNLOADS / "threshold-web-app.html"
ZIP_OUTPUT = DOWNLOADS / "threshold-chrome-extension.zip"


def read(name: str) -> str:
    return (ROOT / name).read_text(encoding="utf-8")


def sync_content_styles() -> None:
    """Keep the shadow-root stylesheet available to direct extension loads."""
    css = (EXTENSION / "content.css").read_text(encoding="utf-8")
    output = EXTENSION / "content-styles.js"
    output.write_text(
        "/* Generated from content.css by scripts/build.py. */\n"
        "self.ThresholdContentStyles = " + json.dumps(css) + ";\n",
        encoding="utf-8",
    )


def build_html() -> str:
    template = read("web-app.template.html")
    replacements = {
        "/*__STYLES__*/": read("extension/styles.css"),
        "/*__CONTENT_STYLES__*/": read("extension/content.css"),
        "/*__WEB_STYLES__*/": read("web-app.css"),
        "/*__SHARED__*/": read("extension/shared.js"),
        "/*__APP_SCRIPT__*/": read("web-app.js"),
    }
    html = template
    for marker, content in replacements.items():
        if marker not in html:
            raise ValueError(f"Missing template marker: {marker}")
        # Inline scripts must not be able to terminate their script element.
        if marker in {"/*__SHARED__*/", "/*__APP_SCRIPT__*/"}:
            content = re.sub(r"</script", r"<\\/script", content, flags=re.IGNORECASE)
        html = html.replace(marker, content)
    if re.search(r"/\*__[A-Z_]+__\*/", html):
        raise ValueError("An unresolved template marker remains")
    return html


def extension_files() -> list[Path]:
    files = sorted(path for path in EXTENSION.rglob("*") if path.is_file())
    if not files or not (EXTENSION / "manifest.json").is_file():
        raise ValueError("extension/manifest.json is required")
    return files


def manifest_references(manifest: dict) -> list[str]:
    references = [
        manifest["background"]["service_worker"],
        manifest["action"]["default_popup"],
        manifest["options_ui"]["page"],
    ]
    references.extend(manifest.get("icons", {}).values())
    references.extend(manifest.get("action", {}).get("default_icon", {}).values())
    for script in manifest.get("content_scripts", []):
        references.extend(script.get("js", []))
        references.extend(script.get("css", []))
    return references


def validate_html(html: str) -> None:
    if "<title>Threshold" not in html or "ThresholdShared" not in html:
        raise ValueError("Standalone HTML is incomplete")
    external_resources = re.findall(
        r"(?:src|href)=[\"'](?:https?:)?//", html, flags=re.IGNORECASE
    )
    if external_resources:
        raise ValueError("Standalone HTML must not load remote resources")
    for element in ("script", "style"):
        if re.search(rf"<{element}[^>]+(?:src|href)=", html, flags=re.IGNORECASE):
            raise ValueError(f"Standalone HTML contains an external {element} reference")


def build_zip() -> None:
    files = extension_files()
    manifest = json.loads((EXTENSION / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("manifest_version") != 3:
        raise ValueError("Chrome package must use Manifest V3")
    names = {path.relative_to(EXTENSION).as_posix() for path in files}
    missing = [name for name in manifest_references(manifest) if name not in names]
    if missing:
        raise ValueError(f"Manifest references missing files: {missing}")
    DOWNLOADS.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(ZIP_OUTPUT, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in files:
            name = path.relative_to(EXTENSION).as_posix()
            if PurePosixPath(name).is_absolute() or ".." in PurePosixPath(name).parts:
                raise ValueError(f"Unsafe archive path: {name}")
            # Fixed metadata makes repeated builds deterministic.
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, path.read_bytes())
    with zipfile.ZipFile(ZIP_OUTPUT) as archive:
        names_in_zip = set(archive.namelist())
        if "manifest.json" not in names_in_zip:
            raise ValueError("manifest.json must be at the ZIP root")
        if any(name.startswith("extension/") for name in names_in_zip):
            raise ValueError("ZIP must not contain an outer extension/ folder")
        if archive.testzip() is not None:
            raise ValueError("ZIP integrity check failed")
        for reference in manifest_references(manifest):
            if reference not in names_in_zip:
                raise ValueError(f"ZIP is missing manifest reference: {reference}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    sync_content_styles()
    DOWNLOADS.mkdir(parents=True, exist_ok=True)
    html = build_html()
    validate_html(html)
    HTML_OUTPUT.write_text(html, encoding="utf-8")
    build_zip()
    install = """Threshold downloads
===================

threshold-web-app.html
  Double-click this file to open it in your browser. No server, account,
  payment, or internet connection is required. It tracks local sessions in
  the standalone app; it does not automatically block websites.

threshold-chrome-extension.zip
  1. Extract the ZIP.
  2. Open chrome://extensions in Chrome.
  3. Turn on Developer mode.
  4. Click Load unpacked.
  5. Select the extracted folder itself—the folder containing manifest.json.
     Do not select the ZIP or an outer folder.

If you previously installed an older Threshold extension, remove that entry
from chrome://extensions before loading this updated ZIP. This avoids duplicate
extensions and ensures the updated popup and overlay code is used.

The standalone app and extension use separate local browser storage.
Neither version provides system-wide blocking across Mac apps.
"""
    (DOWNLOADS / "INSTALL.txt").write_text(install, encoding="utf-8")
    print(f"Built {HTML_OUTPUT.relative_to(ROOT)} ({HTML_OUTPUT.stat().st_size:,} bytes)")
    print(f"Built {ZIP_OUTPUT.relative_to(ROOT)} ({ZIP_OUTPUT.stat().st_size:,} bytes)")
    print("Verified: no remote HTML resources; manifest.json is at the ZIP root.")


if __name__ == "__main__":
    main()
