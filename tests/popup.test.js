const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'extension/popup.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'extension/styles.css'), 'utf8');

test('popup keeps a fixed preferred width instead of collapsing to the initial viewport', () => {
  assert.match(html, /html, body\s*{\s*width:\s*380px;\s*min-width:\s*380px;\s*max-width:\s*none;/);
  assert.match(css, /\.popup-body\s*{[^}]*width:\s*380px;[^}]*min-width:\s*380px;[^}]*max-width:\s*none;/s);
  assert.doesNotMatch(css, /\.popup-body\s*{[^}]*max-width:\s*100vw/s);
});
