importScripts('shared.js');

const S = self.ThresholdShared;
const STORAGE_KEY = 'thresholdState';
const TICK_ALARM = 'threshold-tick';

let state = S.defaultState();
let loaded = false;
let focusedTabId = null;
const pendingPauses = new Map();
const redirecting = new Set();

async function loadState() {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    state = S.sanitizeState(stored[STORAGE_KEY] || { settings: S.DEFAULT_SETTINGS });
  } catch (_) {
    state = S.defaultState();
  }
  loaded = true;
  await syncFocus();
}

async function saveState() {
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: state });
  } catch (error) {
    console.warn('Threshold could not save local data', error);
  }
  updateBadge();
}

function remainingMs(session, now = Date.now()) {
  if (!session) return 0;
  let elapsed = Number(session.elapsedMs) || 0;
  if (session.lastActiveAt && !session.reviewPending) {
    elapsed += Math.max(0, now - Number(session.lastActiveAt));
  }
  return Math.max(0, (Number(session.durationMs) || 0) - elapsed);
}

function serializeSession(session, tabId) {
  if (!session) return null;
  return {
    ...S.clone(session),
    tabId: Number(tabId),
    remainingMs: remainingMs(session),
    isRunning: Boolean(session.lastActiveAt && !session.reviewPending)
  };
}

async function isTabFocused(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.active) return false;
    const window = await chrome.windows.get(tab.windowId);
    return Boolean(window.focused);
  } catch (_) {
    return false;
  }
}

async function getFocusedTabId() {
  try {
    const window = await chrome.windows.getLastFocused();
    if (!window || !window.id) return null;
    const tabs = await chrome.tabs.query({ active: true, windowId: window.id });
    return tabs[0]?.id ?? null;
  } catch (_) {
    return null;
  }
}

async function tickSession(tabId) {
  const session = state.active[tabId];
  if (!session) return null;
  const now = Date.now();
  const wasReviewPending = session.reviewPending;

  if (session.reviewPending) {
    session.lastActiveAt = null;
    return serializeSession(session, tabId);
  }

  const focused = await isTabFocused(tabId);
  if (session.lastActiveAt) {
    const available = Math.max(0, session.durationMs - session.elapsedMs);
    const elapsed = Math.min(available, Math.max(0, now - session.lastActiveAt));
    session.elapsedMs = Math.min(session.durationMs, session.elapsedMs + elapsed);
    session.lastActiveAt = focused && session.elapsedMs < session.durationMs ? now : null;
  } else if (focused) {
    session.lastActiveAt = now;
  }

  if (session.elapsedMs >= session.durationMs) {
    session.elapsedMs = session.durationMs;
    session.lastActiveAt = null;
    session.reviewPending = true;
    session.reviewSent = false;
  }

  if (session.reviewPending && !wasReviewPending) {
    await notifyReview(tabId, session);
  }
  return serializeSession(session, tabId);
}

async function notifyReview(tabId, session) {
  if (!session.reviewPending || session.reviewSent) return;
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: 'SESSION_REVIEW',
      session: serializeSession(session, tabId)
    });
    session.reviewSent = true;
    await saveState();
  } catch (_) {
    // The content script will ask for the session when the page finishes loading.
    session.reviewSent = false;
  }
}

async function tickAll() {
  if (!loaded) return;
  const tabIds = Object.keys(state.active);
  for (const tabId of tabIds) {
    const before = state.active[tabId]?.reviewPending;
    await tickSession(tabId);
    if (!before && state.active[tabId]?.reviewPending) {
      await notifyReview(tabId, state.active[tabId]);
    }
  }
  await saveState();
}

async function syncFocus() {
  if (!loaded) return;
  focusedTabId = await getFocusedTabId();
  for (const tabId of Object.keys(state.active)) {
    const before = state.active[tabId]?.reviewPending;
    await tickSession(tabId);
    if (!before && state.active[tabId]?.reviewPending) {
      await notifyReview(tabId, state.active[tabId]);
    }
    const current = state.active[tabId];
    if (current) {
      try {
        await chrome.tabs.sendMessage(tabId, {
          type: 'SESSION_UPDATED',
          session: serializeSession(current, tabId)
        });
      } catch (_) { /* The tab may be navigating or closed. */ }
    }
  }
  await saveState();
}

async function finalizeSession(tabId, outcome) {
  const session = state.active[tabId];
  if (!session) return null;
  const now = Date.now();
  if (session.lastActiveAt) {
    const available = Math.max(0, session.durationMs - session.elapsedMs);
    session.elapsedMs = Math.min(session.durationMs, session.elapsedMs + Math.max(0, now - session.lastActiveAt));
    session.lastActiveAt = null;
  }
  const finished = S.sanitizeSession({
    ...session,
    endedAt: now,
    durationMs: Math.min(session.elapsedMs, session.durationMs),
    outcome
  });
  state.sessions.unshift(finished);
  state.sessions = state.sessions.slice(0, 1000);
  delete state.active[tabId];
  pendingPauses.delete(tabId);
  await saveState();
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'SESSION_ENDED' });
  } catch (_) { /* The tab may already be navigating or closed. */ }
  return finished;
}

async function updateBadge() {
  try {
    const sessions = Object.entries(state.active || {});
    const review = sessions.find(([, session]) => session.reviewPending);
    if (review) {
      await chrome.action.setBadgeText({ text: '!' });
      await chrome.action.setBadgeBackgroundColor({ color: '#d58b78' });
      return;
    }
    if (sessions.length) {
      const [, session] = sessions[0];
      const minutes = Math.max(1, Math.ceil(remainingMs(session) / 60000));
      await chrome.action.setBadgeText({ text: String(minutes) });
      await chrome.action.setBadgeBackgroundColor({ color: '#7e9f7c' });
      return;
    }
    await chrome.action.setBadgeText({ text: '' });
  } catch (_) { /* The badge is optional. */ }
}

function pausePageUrl(tabId, targetUrl) {
  return chrome.runtime.getURL(`pause.html?tab=${encodeURIComponent(tabId)}&url=${encodeURIComponent(targetUrl)}`);
}

async function handleNavigation(details) {
  if (!loaded || details.frameId !== 0 || !/^https?:\/\//i.test(details.url || '')) return;
  const tabId = details.tabId;
  if (redirecting.has(tabId)) return;
  const site = S.findSite(state.settings, details.url);
  const active = state.active[tabId];

  if (active && (!site || !state.settings.enabled || !S.siteMatches(active.hostname, site.hostname))) {
    await finalizeSession(tabId, 'left_early');
  }

  if (!site || !state.settings.enabled) return;
  const current = state.active[tabId];
  if (current && S.siteMatches(current.hostname, site.hostname)) {
    await tickSession(tabId);
    return;
  }

  const targetUrl = details.url;
  pendingPauses.set(tabId, { targetUrl, hostname: site.hostname, at: Date.now() });
  redirecting.add(tabId);
  setTimeout(() => {
    chrome.tabs.update(tabId, { url: pausePageUrl(tabId, targetUrl) })
      .catch(() => { pendingPauses.delete(tabId); })
      .finally(() => setTimeout(() => redirecting.delete(tabId), 500));
  }, 0);
}

async function continuePause(message, sender) {
  const tabId = Number(message.tabId || sender.tab?.id);
  if (!Number.isInteger(tabId)) return { ok: false, error: 'This pause is no longer attached to a tab.' };
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch (_) {
    return { ok: false, error: 'This tab has already been closed.' };
  }
  const pending = pendingPauses.get(tabId);
  const targetUrl = String(message.targetUrl || pending?.targetUrl || '');
  let parsed;
  try { parsed = new URL(targetUrl); } catch (_) {
    return { ok: false, error: 'The original site address is missing.' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return { ok: false, error: 'That address cannot be opened.' };
  const site = S.findSite(state.settings, targetUrl);
  if (!site) return { ok: false, error: 'This site is no longer in your Threshold list.' };

  const remaining = S.remainingForSite(state, state.settings, site);
  const requested = Math.round(Number(message.durationMinutes) || 10);
  const durationMinutes = remaining > 0
    ? S.clamp(requested, 1, Math.max(1, Math.ceil(remaining)))
    : 5; // A small, deliberate pass is still a choice, not a hard lock.
  const now = Date.now();
  const session = {
    id: S.createId(),
    tabId,
    hostname: site.hostname,
    siteLabel: site.label,
    color: site.color,
    initials: site.initials,
    intention: String(message.intention || '').trim().slice(0, 160),
    durationMs: durationMinutes * 60000,
    elapsedMs: 0,
    lastActiveAt: null,
    reviewPending: false,
    reviewSent: false,
    startedAt: now,
    targetUrl,
    source: 'extension'
  };
  state.active[tabId] = session;
  pendingPauses.delete(tabId);
  await saveState();
  await chrome.tabs.update(tabId, { url: targetUrl });
  await syncFocus();
  return { ok: true, session: serializeSession(session, tabId) };
}

async function cancelPause(message, sender) {
  const tabId = Number(message.tabId || sender.tab?.id);
  const pending = pendingPauses.get(tabId);
  if (pending) {
    state.events.push({ type: 'changed_mind', at: Date.now(), hostname: pending.hostname });
    state.events = state.events.slice(-500);
  }
  pendingPauses.delete(tabId);
  await saveState();
  try {
    await chrome.tabs.remove(tabId);
  } catch (_) {
    try { await chrome.tabs.update(tabId, { url: 'about:blank' }); } catch (_) { /* Already closed. */ }
  }
  return { ok: true };
}

async function reviewSession(message, sender) {
  const tabId = Number(message.tabId || sender.tab?.id);
  let entry = Object.entries(state.active).find(([, session]) => session.id === message.sessionId);
  if (!entry && state.active[tabId]) entry = [String(tabId), state.active[tabId]];
  if (!entry) return { ok: false, error: 'This visit has already been checked in.' };
  const [activeTabId, session] = entry;
  if (sender.tab?.id && Number(sender.tab.id) !== Number(activeTabId)) {
    return { ok: false, error: 'This check-in belongs to another tab.' };
  }
  const outcome = ['completed', 'some', 'not'].includes(message.outcome) ? message.outcome : 'not';
  await finalizeSession(activeTabId, outcome);
  return { ok: true, state: S.clone(state) };
}

async function handleMessage(message, sender) {
  if (!message || typeof message.type !== 'string') return { ok: false, error: 'Invalid message.' };
  if (!loaded) await loadState();

  switch (message.type) {
    case 'GET_STATE':
      await tickAll();
      return S.clone(state);
    case 'GET_SESSION': {
      const tabId = Number(sender.tab?.id || message.tabId);
      const session = await tickSession(tabId);
      if (session?.reviewPending) await notifyReview(tabId, state.active[tabId]);
      await saveState();
      return { session };
    }
    case 'PAUSE_CONTINUE':
      return continuePause(message, sender);
    case 'PAUSE_CANCEL':
      return cancelPause(message, sender);
    case 'SESSION_REVIEW':
      return reviewSession(message, sender);
    case 'END_SESSION': {
      const tabId = Number(message.tabId || sender.tab?.id);
      await finalizeSession(tabId, 'left_early');
      return { ok: true, state: S.clone(state) };
    }
    case 'SESSION_TIME_UP': {
      const tabId = Number(sender.tab?.id || message.tabId);
      const session = await tickSession(tabId);
      if (session?.reviewPending) await notifyReview(tabId, state.active[tabId]);
      await saveState();
      return { session };
    }
    case 'VISIBILITY_CHANGED':
      await syncFocus();
      if (sender.tab?.id) {
        const session = await tickSession(sender.tab.id);
        try {
          await chrome.tabs.sendMessage(sender.tab.id, { type: 'SESSION_UPDATED', session });
        } catch (_) { /* The page may be navigating. */ }
      }
      return { ok: true };
    case 'OPEN_REVIEW': {
      const tabId = Number(message.tabId);
      const session = state.active[tabId];
      if (!session) return { ok: false, error: 'There is no active visit.' };
      await chrome.tabs.update(tabId, { active: true });
      try {
        await chrome.tabs.sendMessage(tabId, {
          type: session.reviewPending ? 'SESSION_REVIEW' : 'SESSION_UPDATED',
          session: serializeSession(session, tabId)
        });
      } catch (_) { /* The page will refresh when it loads. */ }
      return { ok: true };
    }
    case 'SAVE_STATE': {
      const incoming = message.state || {};
      if (incoming.settings) state.settings = S.sanitizeSettings(incoming.settings);
      if (Array.isArray(incoming.sessions)) {
        state.sessions = incoming.sessions.map(S.sanitizeSession).filter(Boolean).slice(0, 1000);
      }
      if (Array.isArray(incoming.events)) state.events = incoming.events.slice(-500);
      await saveState();
      return S.clone(state);
    }
    case 'CLEAR_HISTORY':
      state.sessions = [];
      await saveState();
      return S.clone(state);
    case 'RESET_ALL':
      state = S.defaultState();
      pendingPauses.clear();
      await saveState();
      return S.clone(state);
    case 'OPEN_DASHBOARD':
      await chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
      return { ok: true };
    default:
      return { ok: false, error: `Unknown action: ${message.type}` };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((error) => sendResponse({ ok: false, error: error.message || 'Threshold encountered an error.' }));
  return true;
});

chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  handleNavigation(details).catch((error) => console.warn('Threshold navigation', error));
});

function reportBackgroundError(error) {
  console.warn('Threshold background task', error);
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (state.active[tabId]) finalizeSession(tabId, 'left_early').catch(reportBackgroundError);
  pendingPauses.delete(tabId);
  redirecting.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.url || !state.active[tabId]) return;
  const session = state.active[tabId];
  try {
    const hostname = new URL(changeInfo.url).hostname;
    if (!S.siteMatches(session.hostname, hostname)) finalizeSession(tabId, 'left_early').catch(reportBackgroundError);
  } catch (_) {
    finalizeSession(tabId, 'left_early').catch(reportBackgroundError);
  }
});

chrome.tabs.onActivated.addListener(() => { syncFocus().catch(reportBackgroundError); });
chrome.windows.onFocusChanged.addListener(() => { syncFocus().catch(reportBackgroundError); });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TICK_ALARM) tickAll().catch(reportBackgroundError);
});
chrome.runtime.onInstalled.addListener(() => {
  loadState().then(() => saveState()).catch(reportBackgroundError);
});

chrome.alarms.create(TICK_ALARM, { periodInMinutes: 0.5 });
loadState().catch(reportBackgroundError);
