"""Dependency-free checks for the generated downloadable artifacts."""
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import build  # noqa: E402


class PackageTests(unittest.TestCase):
    def test_standalone_html_is_self_contained(self):
        html = build.build_html()
        build.validate_html(html)
        self.assertIn("<title>Threshold", html)
        self.assertIn("window.ThresholdShared", html)
        self.assertNotRegex(html, r"/\*__[A-Z_]+__\*/")
        self.assertEqual(len(re.findall(r"<script(?:\s|>)", html)), 2)

    def test_zip_has_manifest_at_root_and_all_references(self):
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "threshold.zip"
            original = build.ZIP_OUTPUT
            build.ZIP_OUTPUT = output
            try:
                build.build_zip()
            finally:
                build.ZIP_OUTPUT = original
            with zipfile.ZipFile(output) as archive:
                names = set(archive.namelist())
                self.assertIn("manifest.json", names)
                self.assertFalse(any(name.startswith("extension/") for name in names))
                self.assertIsNone(archive.testzip())
                manifest = json.loads(archive.read("manifest.json"))
                for reference in build.manifest_references(manifest):
                    self.assertIn(reference, names)

    def test_shadow_styles_are_generated_from_content_css(self):
        css = (ROOT / "extension" / "content.css").read_text(encoding="utf-8")
        styles = (ROOT / "extension" / "content-styles.js").read_text(encoding="utf-8")
        self.assertIn(json.dumps(css), styles)

    def test_real_build_outputs_exist_and_match_source(self):
        subprocess.run([sys.executable, str(ROOT / "scripts" / "build.py")], check=True,
                       cwd=ROOT, capture_output=True, text=True)
        self.assertEqual((ROOT / "downloads" / "threshold-web-app.html").read_text(encoding="utf-8"),
                         build.build_html())
        self.assertTrue((ROOT / "downloads" / "threshold-chrome-extension.zip").is_file())


if __name__ == "__main__":
    unittest.main()
