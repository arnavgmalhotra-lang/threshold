const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function harness() {
  const listeners = {};
  const updates = [];
  const messages = [];
  const stored = {};
  const tabs = new Map([[1, { id: 1, windowId: 1, active: true, url: 'about:blank' }]]);
  const chrome = {
    storage: { local: {
      async get(key) { return { [key]: stored[key] }; },
      async set(values) { Object.assign(stored, JSON.parse(JSON.stringify(values))); }
    } },
    tabs: {
      async get(id) { const tab = tabs.get(Number(id)); if (!tab) throw new Error('Missing tab'); return { ...tab }; },
      async update(id, properties) {
        const tab = tabs.get(Number(id));
        if (!tab) throw new Error('Missing tab');
        Object.assign(tab, properties);
        updates.push({ id: Number(id), ...properties });
        return { ...tab };
      },
      async remove(id) { tabs.delete(Number(id)); },
      async query() { return [...tabs.values()].filter((tab) => tab.active).map((tab) => ({ ...tab })); },
      async sendMessage(id, message) { messages.push({ id: Number(id), message }); return { ok: true }; },
      async create() { return { id: 2 }; },
      onRemoved: { addListener(fn) { listeners.removed = fn; } },
      onUpdated: { addListener(fn) { listeners.updated = fn; } },
      onActivated: { addListener(fn) { listeners.activated = fn; } }
    },
    windows: {
      async get() { return { id: 1, focused: true }; },
      async getLastFocused() { return { id: 1, focused: true }; },
      onFocusChanged: { addListener(fn) { listeners.focus = fn; } }
    },
    action: {
      async setBadgeText() {}, async setBadgeBackgroundColor() {}
    },
    alarms: {
      create() {}, onAlarm: { addListener(fn) { listeners.alarm = fn; } }
    },
    webNavigation: { onBeforeNavigate: { addListener(fn) { listeners.navigation = fn; } } },
    runtime: {
      id: 'test-extension',
      getURL(file) { return `chrome-extension://test-extension/${file}`; },
      onMessage: { addListener(fn) { listeners.message = fn; } },
      onInstalled: { addListener(fn) { listeners.installed = fn; } }
    }
  };
  const context = vm.createContext({
    console, URL, Date, Math, JSON, Number, String, Boolean, Array, Object, Map, Set,
    setTimeout, clearTimeout, setInterval, clearInterval, chrome
  });
  context.self = context;
  context.globalThis = context;
  context.importScripts = (...files) => files.forEach((file) => {
    vm.runInContext(fs.readFileSync(path.join(root, 'extension', file), 'utf8'), context, { filename: file });
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'extension/background.js'), 'utf8'), context, { filename: 'background.js' });

  function send(message, sender = { tab: { id: 1 } }) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Message response timed out')), 1000);
      listeners.message(message, sender, (response) => { clearTimeout(timer); resolve(response); });
    });
  }
  return { context, listeners, updates, messages, stored, tabs, send };
}

const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

test('background gates a site, starts a visit, expires it, and saves a check-in', async () => {
  const h = harness();
  await wait();
  assert.ok(h.listeners.navigation);
  h.listeners.navigation({ frameId: 0, tabId: 1, url: 'https://www.instagram.com/' });
  await wait();
  assert.ok(h.updates.some((update) => String(update.url).includes('pause.html')), 'navigation should open the pause page');

  const continued = await h.send({
    type: 'PAUSE_CONTINUE', tabId: 1, targetUrl: 'https://www.instagram.com/',
    intention: 'Reply to Sam', durationMinutes: 5
  }, { tab: { id: 1 }, url: 'chrome-extension://test-extension/pause.html?tab=1' });
  assert.equal(continued.ok, true);
  let state = await h.send({ type: 'GET_STATE' });
  assert.equal(state.active[1].intention, 'Reply to Sam');

  // Shorten the active visit in the isolated service-worker context, then tick it.
  vm.runInContext('state.active[1].durationMs = 1000; state.active[1].elapsedMs = 0; state.active[1].lastActiveAt = Date.now() - 1500;', h.context);
  const expired = await h.send({ type: 'GET_SESSION' });
  assert.equal(expired.session.reviewPending, true);
  assert.ok(h.messages.some((entry) => entry.message.type === 'SESSION_REVIEW'));

  const reviewed = await h.send({ type: 'SESSION_REVIEW', sessionId: expired.session.id, outcome: 'completed' });
  assert.equal(reviewed.ok, true);
  state = await h.send({ type: 'GET_STATE' });
  assert.equal(Object.keys(state.active).length, 0);
  assert.equal(state.sessions.length, 1);
  assert.equal(state.sessions[0].outcome, 'completed');
});

test('background leaves untracked sites alone', async () => {
  const h = harness();
  await wait();
  h.listeners.navigation({ frameId: 0, tabId: 1, url: 'https://example.com/' });
  await wait();
  assert.equal(h.updates.length, 0);
});
