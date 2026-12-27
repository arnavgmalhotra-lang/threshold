/* Demo data used only when an extension page is opened as a normal web page. */
(function (root) {
  'use strict';
  const S = root.ThresholdShared;
  const KEY = 'threshold-demo-state-v1';

  function demoState() {
    const now = new Date();
    const intentions = [
      'Reply to Sam about Saturday',
      'One tutorial',
      'Look up the train times',
      'Post something',
      'Read one article',
      'Check a message',
      'Find a recipe',
      'Look one thing up'
    ];
    const outcomes = ['completed', 'some', 'completed', 'not', 'completed', 'some', 'completed', 'left_early'];
    const sessions = [];
    for (let offset = 0; offset < 9; offset += 1) {
      const date = new Date(now);
      date.setDate(date.getDate() - offset);
      date.setHours(18, 20, 0, 0);
      const site = S.SITE_PRESETS[offset % S.SITE_PRESETS.length];
      const minutes = offset === 0 ? 8 : 10 + (offset % 4) * 3;
      sessions.push(S.sanitizeSession({
        id: `demo-${offset}`,
        hostname: site.hostname,
        siteLabel: site.label,
        color: site.color,
        initials: site.initials,
        intention: intentions[offset % intentions.length],
        durationMs: minutes * 60000,
        startedAt: date.getTime() - minutes * 60000,
        endedAt: date.getTime(),
        outcome: offset === 0 ? 'completed' : outcomes[offset % outcomes.length],
        source: 'demo'
      }));
      if (offset === 0) {
        const youtube = S.SITE_PRESETS[1];
        sessions.push(S.sanitizeSession({
          id: 'demo-youtube-today',
          hostname: youtube.hostname,
          siteLabel: youtube.label,
          color: youtube.color,
          initials: youtube.initials,
          intention: 'One tutorial',
          durationMs: 12 * 60000,
          startedAt: date.getTime() - 20 * 60000,
          endedAt: date.getTime() - 8 * 60000,
          outcome: 'some',
          source: 'demo'
        }));
      }
    }
    const activeSession = {
      id: 'demo-active-youtube',
      tabId: 1,
      hostname: 'youtube.com',
      siteLabel: 'YouTube',
      color: '#ff3b30',
      initials: 'yt',
      intention: 'One tutorial',
      durationMs: 15 * 60000,
      elapsedMs: 3 * 60000,
      lastActiveAt: null,
      reviewPending: false,
      reviewSent: false,
      startedAt: now.getTime() - 3 * 60000,
      targetUrl: 'https://www.youtube.com/'
    };
    return S.sanitizeState({
      settings: S.DEFAULT_SETTINGS,
      sessions,
      active: { 1: activeSession },
      events: [{ type: 'changed_mind', at: now.getTime() - 86400000, hostname: 'instagram.com' }]
    });
  }

  function read() {
    try {
      const saved = root.localStorage.getItem(KEY);
      if (saved) return S.sanitizeState(JSON.parse(saved));
    } catch (_) { /* A private browser can disable localStorage. */ }
    return demoState();
  }

  let state = read();

  function write(next) {
    state = S.sanitizeState(next);
    try { root.localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) { /* Keep the in-memory demo. */ }
    return S.clone(state);
  }

  function findActive(message) {
    if (message.sessionId) {
      return Object.entries(state.active).find(([, session]) => session.id === message.sessionId)?.[1] || null;
    }
    return Object.values(state.active)[0] || null;
  }

  function finishActive(message, outcome) {
    const entry = Object.entries(state.active).find(([, session]) => !message.sessionId || session.id === message.sessionId);
    if (!entry) return S.clone(state);
    const [tabId, session] = entry;
    const finished = S.sanitizeSession({
      ...session,
      endedAt: Date.now(),
      durationMs: Math.min(session.elapsedMs || session.durationMs, session.durationMs),
      outcome
    });
    state.sessions.unshift(finished);
    state.sessions = state.sessions.slice(0, 1000);
    delete state.active[tabId];
    return { ok: true, state: write(state) };
  }

  async function request(message) {
    const type = message.type;
    if (type === 'GET_STATE') return S.clone(state);
    if (type === 'SAVE_STATE') return write(message.state || state);
    if (type === 'UPDATE_SETTINGS') {
      state.settings = S.sanitizeSettings({ ...state.settings, ...(message.settings || {}) });
      return write(state);
    }
    if (type === 'CLEAR_HISTORY') {
      state.sessions = [];
      return write(state);
    }
    if (type === 'RESET_ALL') return write(demoState());
    if (type === 'SESSION_REVIEW') return finishActive(message, message.outcome || 'completed');
    if (type === 'END_SESSION') return finishActive(message, 'left_early');
    if (type === 'GET_SESSION') {
      const session = findActive(message);
      if (!session) return { session: null };
      return {
        session: {
          ...S.clone(session),
          remainingMs: Math.max(0, session.durationMs - session.elapsedMs),
          isRunning: false
        }
      };
    }
    if (['PAUSE_CONTINUE', 'PAUSE_CANCEL', 'OPEN_REVIEW', 'VISIBILITY_CHANGED', 'SESSION_TIME_UP'].includes(type)) {
      return { ok: true, demo: true, state: S.clone(state) };
    }
    return { ok: false, error: `Unknown demo action: ${type}` };
  }

  root.ThresholdDemo = {
    request,
    reset() { state = demoState(); write(state); },
    get state() { return S.clone(state); }
  };
})(typeof self !== 'undefined' ? self : globalThis);
