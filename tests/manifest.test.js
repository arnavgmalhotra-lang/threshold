const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const extension = path.join(root, 'extension');
const manifest = JSON.parse(fs.readFileSync(path.join(extension, 'manifest.json'), 'utf8'));

test('Manifest V3 references only files that exist', () => {
  assert.equal(manifest.manifest_version, 3);
  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.options_ui.page,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((script) => [...script.js, ...(script.css || [])])
  ];
  files.forEach((file) => assert.ok(fs.existsSync(path.join(extension, file)), `Missing ${file}`));
  assert.ok(!manifest.permissions.includes('windows'), 'chrome.windows needs no manifest permission');
});

test('extension has no remote script or stylesheet dependencies', () => {
  const htmlFiles = fs.readdirSync(extension).filter((file) => file.endsWith('.html'));
  htmlFiles.forEach((file) => {
    const html = fs.readFileSync(path.join(extension, file), 'utf8');
    const references = [...html.matchAll(/(?:src|href)="(https?:)?\/\//g)];
    assert.equal(references.length, 0, `${file} should be self-contained`);
  });
});

test('in-page UI is isolated from host page CSS', () => {
  const content = fs.readFileSync(path.join(extension, 'content.js'), 'utf8');
  assert.match(content, /attachShadow\(\{ mode: 'open' \}\)/);
  assert.match(content, /ThresholdContentStyles/);
  assert.ok(manifest.content_scripts[0].js.includes('content-styles.js'));
  assert.ok(fs.existsSync(path.join(extension, 'content-styles.js')));
});
