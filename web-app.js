/* Standalone Threshold web app. No server, account, or external requests. */
(function () {
  'use strict';
  const S = window.ThresholdShared;
  const STORAGE_KEY = 'threshold-web-state-v1';
  const views = ['today', 'pause', 'sessions', 'settings'];
  const outcomeLabels = {
    completed: 'Completed', some: 'Some of it', not: 'Not this time',
    left_early: 'Left early', unanswered: 'No check-in'
  };

  let state = S.defaultState();
  let currentView = 'today';
  let sessionFilter = 'all';
  let toastTimer = null;
  let activeTicker = null;
  let storageWarning = false;
  const pause = {
    seconds: 10, done: false, timer: null, selectedMinutes: 10,
    siteHostname: null, intention: ''
  };

  function byId(id) { return document.getElementById(id); }
  function escape(value) { return S.escapeHTML(value); }
  function activeSession() { return Object.values(state.active || {})[0] || null; }
  function minutes(session) { return (Number(session.durationMs) || 0) / 60000; }
  function sortedSessions() {
    return [...state.sessions].sort((a, b) => (b.endedAt || b.startedAt) - (a.endedAt || a.startedAt));
  }
  function formatDate(timestamp) {
    return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  function siteIcon(site, className = 'site-icon') {
    return `<span class="${className}" style="color:${escape(site.color || '#1c2b20')}">${escape(site.initials || 'th')}</span>`;
  }

  function toast(message) {
    const element = byId('toast');
    if (!element) return;
    element.textContent = message;
    element.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('visible'), 3000);
  }

  function makeDemoState() {
    const now = Date.now();
    const intentions = [
      'Reply to Sam about Saturday', 'One tutorial', 'Look up the train times',
      'Post something', 'Read one article', 'Check a message', 'Find a recipe'
    ];
    const outcomes = ['completed', 'some', 'completed', 'not', 'completed', 'some', 'completed'];
    const sessions = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const site = S.SITE_PRESETS[offset % S.SITE_PRESETS.length];
      const endedAt = now - offset * 86400000 - 3600000;
      const duration = (offset === 0 ? 8 : 10 + (offset % 4) * 3) * 60000;
      sessions.push(S.sanitizeSession({
        id: `web-demo-${offset}`, hostname: site.hostname, siteLabel: site.label,
        color: site.color, initials: site.initials, intention: intentions[offset],
        durationMs: duration, startedAt: endedAt - duration, endedAt,
        outcome: outcomes[offset], source: 'demo'
      }));
    }
    const youtube = S.SITE_PRESETS[1];
    const endedAt = now - 7200000;
    sessions.push(S.sanitizeSession({
      id: 'web-demo-youtube', hostname: youtube.hostname, siteLabel: youtube.label,
      color: youtube.color, initials: youtube.initials, intention: 'One tutorial',
      durationMs: 12 * 60000, startedAt: endedAt - 12 * 60000, endedAt,
      outcome: 'some', source: 'demo'
    }));
    return S.sanitizeState({ settings: S.DEFAULT_SETTINGS, sessions, active: {}, events: [] });
  }

  function loadState() {
    let saved = null;
    try { saved = window.localStorage.getItem(STORAGE_KEY); } catch (_) { /* Use memory below. */ }
    if (saved) {
      try { state = S.sanitizeState(JSON.parse(saved)); } catch (_) { state = S.defaultState(); }
    } else if (new URLSearchParams(window.location.search).has('demo')) {
      state = makeDemoState();
    } else {
      state = S.defaultState();
    }
  }

  function saveState() {
    state = S.sanitizeState(state);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      if (!storageWarning) {
        storageWarning = true;
        toast('Browser storage is unavailable. Changes will last for this tab only.');
      }
    }
  }

  function applyTheme() {
    const preference = state.settings.theme || 'dark';
    const systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.body.dataset.theme = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
  }

  function remainingFor(session) {
    if (!session) return 0;
    let elapsed = Number(session.elapsedMs) || 0;
    if (session.lastActiveAt && !session.reviewPending) {
      elapsed += Math.max(0, Date.now() - Number(session.lastActiveAt));
    }
    return Math.max(0, (Number(session.durationMs) || 0) - elapsed);
  }

  function accumulate(session) {
    if (!session || session.reviewPending) return;
    const now = Date.now();
    if (session.lastActiveAt) {
      const available = Math.max(0, session.durationMs - session.elapsedMs);
      session.elapsedMs = Math.min(
        session.durationMs,
        session.elapsedMs + Math.max(0, now - session.lastActiveAt)
      );
      session.lastActiveAt = now;
    }
    if (session.elapsedMs >= session.durationMs) {
      session.elapsedMs = session.durationMs;
      session.lastActiveAt = null;
      session.reviewPending = true;
    }
  }

  function updateActiveTimer() {
    const session = activeSession();
    if (!session) return;
    document.querySelectorAll('[data-active-timer]').forEach((element) => {
      element.textContent = session.reviewPending ? '00:00' : S.formatClock(remainingFor(session));
    });
  }

  function tickActive() {
    const session = activeSession();
    if (!session) return;
    const wasPending = session.reviewPending;
    accumulate(session);
    if (!wasPending && session.reviewPending) {
      saveState();
      render();
    } else {
      updateActiveTimer();
    }
  }

  function ensureActiveTicker() {
    clearInterval(activeTicker);
    activeTicker = null;
    const session = activeSession();
    if (!session || session.reviewPending) return;
    activeTicker = setInterval(tickActive, 1000);
  }

  function sessionRow(session) {
    const outcome = outcomeLabels[session.outcome] || 'No check-in';
    return `
      <div class="session-row">
        ${siteIcon(session)}
        <div class="session-copy">
          <div class="session-site">${escape(session.siteLabel || session.hostname)} · ${formatDate(session.endedAt || session.startedAt)}</div>
          <div class="session-intention">“${escape(session.intention || 'A deliberate visit')}”</div>
        </div>
        <div class="session-meta"><span class="outcome-badge ${escape(session.outcome)}">${escape(outcome)}</span><span>${escape(S.formatDuration(minutes(session)))}</span></div>
      </div>`;
  }

  function activeMarkup(session) {
    if (!session) return '';
    const review = session.reviewPending;
    return `
      <article class="card active-visit-card web-active-card">
        <div class="active-visit-top">
          ${siteIcon(session)}
          <div class="active-visit-title"><strong>${escape(session.siteLabel || session.hostname)}</strong><span>${review ? 'Time’s up · ready for a check-in' : session.lastActiveAt ? 'Local session in progress' : 'Local session paused'}</span></div>
          <span class="outcome-badge ${review ? 'not' : 'completed'}">${review ? 'Check in' : 'Active'}</span>
        </div>
        <div class="active-visit-timer" data-active-timer>${review ? '00:00' : escape(S.formatClock(remainingFor(session)))}</div>
        <div class="active-visit-intention">“${escape(session.intention || 'A deliberate visit')}”</div>
        <div class="active-visit-actions">
          <button class="primary-button button-small" type="button" data-web-action="${review ? 'review' : 'view-session'}">${review ? 'How did it go?' : 'View session'}</button>
          <button class="secondary-button button-small" type="button" data-web-action="end-session">End visit</button>
        </div>
      </article>`;
  }

  function renderToday() {
    const stats = S.calculateStats(state, state.settings);
    const active = activeSession();
    const recent = sortedSessions().slice(0, 4);
    const percent = Math.min(100, stats.usedMinutes / stats.dailyLimit * 100);
    const maxWeek = Math.max(stats.dailyLimit, ...stats.week.map((day) => day.minutes), 1);
    const bars = stats.week.map((day) => `
      <div class="bar-column ${day.isToday ? 'is-today' : ''}" title="${escape(day.key)}: ${escape(S.formatDuration(day.minutes))}">
        <span class="bar-value">${day.minutes ? Math.round(day.minutes) : ''}</span>
        <div class="bar" style="height:${Math.max(4, day.minutes / maxWeek * 112)}px"></div>
        <span class="bar-label">${escape(day.label)}</span>
      </div>`).join('');
    const recentMarkup = recent.length
      ? `<div class="session-list">${recent.map(sessionRow).join('')}</div>`
      : `<div class="empty-state"><div class="empty-arch"></div><h3>Your journal is ready.</h3><p>Start a pause and say what you came for. Your reflection will appear here.</p></div>`;

    byId('today-content').innerHTML = `
      <div class="web-app-note">Standalone mode · sessions are tracked locally in this browser. For automatic pausing when a website opens, use the Chrome extension.</div>
      ${activeMarkup(active)}
      <div class="overview-grid" style="grid-template-columns:minmax(0,1fr)">
        <article class="card day-card">
          <div class="arch-scene" aria-hidden="true"><div class="arch-shape"></div><span class="site-badge">th</span></div>
          <div class="day-card-copy">
            <div class="card-label">Today · ${escape(stats.dailyLimit)} min threshold</div>
            <div class="big-number">${Math.round(stats.remainingMinutes)}<small>min left</small></div>
            <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
            <div class="progress-caption"><span>${Math.round(stats.usedMinutes)} of ${stats.dailyLimit} minutes used</span><span>${stats.visitsToday} ${stats.visitsToday === 1 ? 'visit' : 'visits'}</span></div>
            <div class="day-card-actions"><button class="primary-button button-small" type="button" data-web-action="start-pause">Try a pause</button><button class="text-button" type="button" data-web-view="settings">Tune your sites →</button></div>
          </div>
        </article>
      </div>
      <div class="stats-grid">
        <article class="card stat-card"><div class="stat-icon">↗</div><div class="stat-value">${stats.streak}<small> days</small></div><div class="stat-label">Your under-limit streak</div></article>
        <article class="card stat-card"><div class="stat-icon">✓</div><div class="stat-value">${stats.intentionScore}<small>%</small></div><div class="stat-label">Intention score · last 14 days</div></article>
        <article class="card stat-card"><div class="stat-icon">◌</div><div class="stat-value">${stats.visitsToday}<small> visits</small></div><div class="stat-label">A little more deliberate today</div></article>
      </div>
      <div class="lower-grid">
        <article class="card chart-card"><div class="card-title-row"><h3>Your week</h3><span>Minutes across tracked sites</span></div><div class="bar-chart">${bars}</div></article>
        <article class="card recent-card"><div class="card-title-row"><h3>Recent reflections</h3><button class="text-button" type="button" data-web-view="sessions">View all</button></div>${recentMarkup}</article>
      </div>`;
  }

  function stopPauseCountdown() {
    if (pause.timer) clearInterval(pause.timer);
    pause.timer = null;
  }

  function resetPause() {
    stopPauseCountdown();
    pause.seconds = state.settings.pauseSeconds;
    pause.done = false;
    pause.selectedMinutes = 10;
    pause.siteHostname = null;
    pause.intention = '';
  }

  function updatePauseCount() {
    const count = byId('web-pause-count');
    const label = byId('web-pause-count-label');
    if (count) count.textContent = pause.done ? '✓' : pause.seconds;
    if (label) label.textContent = pause.done ? 'ready when you are' : 'seconds to decide';
  }

  function updatePauseContinue() {
    const button = byId('web-continue');
    if (!button) return;
    const ready = pause.done && Boolean(pause.intention.trim());
    button.disabled = !ready;
    button.textContent = ready ? `Start ${pause.selectedMinutes}-minute session` : 'Take a breath to continue';
  }

  function startPauseCountdown() {
    if (pause.done || pause.timer) return;
    pause.timer = setInterval(() => {
      pause.seconds -= 1;
      if (pause.seconds <= 0) {
        pause.done = true;
        stopPauseCountdown();
      }
      updatePauseCount();
      updatePauseContinue();
    }, 1000);
  }

  function renderPause() {
    const content = byId('pause-content');
    const active = activeSession();
    if (active) {
      content.innerHTML = `${activeMarkup(active)}<div class="web-app-note">This is a local session. When the timer ends, answer the check-in to save your reflection.</div>`;
      return;
    }
    if (!state.settings.enabled) {
      content.innerHTML = `<div class="card empty-state"><div class="empty-arch"></div><h3>Threshold is off.</h3><p>Turn it back on in Settings when you are ready to pause.</p><button class="primary-button button-small" type="button" data-web-view="settings">Open settings</button></div>`;
      return;
    }
    const enabled = state.settings.sites.filter((site) => site.enabled !== false);
    if (!enabled.length) {
      content.innerHTML = `<div class="card empty-state"><div class="empty-arch"></div><h3>Choose a site first.</h3><p>Add at least one site to start a local pause session.</p><button class="primary-button button-small" type="button" data-web-view="settings">Choose sites</button></div>`;
      return;
    }
    if (!enabled.some((site) => site.hostname === pause.siteHostname)) pause.siteHostname = enabled[0].hostname;
    const site = enabled.find((item) => item.hostname === pause.siteHostname);
    const remaining = S.remainingForSite(state, state.settings, site);
    const maximum = remaining > 0 ? Math.max(1, Math.floor(remaining)) : 5;
    let choices = [5, 10, 15, 30].filter((value) => value <= maximum);
    if (!choices.length) choices = [maximum];
    if (remaining <= 0) choices = [5];
    if (!choices.includes(pause.selectedMinutes)) pause.selectedMinutes = choices.includes(10) ? 10 : choices[0];
    const siteOptions = enabled.map((item) => `<option value="${escape(item.hostname)}" ${item.hostname === site.hostname ? 'selected' : ''}>${escape(item.label)} · ${escape(item.hostname)}</option>`).join('');
    const durations = choices.map((value) => `<button class="duration-option ${value === pause.selectedMinutes ? 'selected' : ''}" type="button" data-web-minutes="${value}">${value} min${remaining <= 0 ? ' pass' : ''}</button>`).join('');
    const reasons = ['Reply to someone', 'Look one thing up', 'Post something', 'Something else'].map((reason) => `<button class="reason-chip ${pause.intention === reason ? 'selected' : ''}" type="button" data-web-reason="${escape(reason)}">${escape(reason)}</button>`).join('');

    content.innerHTML = `
      <div class="card web-pause-card">
        <div class="pause-main">
          <div class="web-site-picker"><label for="web-pause-site">Site</label><select id="web-pause-site">${siteOptions}</select></div>
          <div class="pause-scene" aria-hidden="true"><div class="pause-arch"></div><span class="site-badge" id="web-pause-scene-icon">${escape(site.initials)}</span></div>
          <div class="pause-count" id="web-pause-count" aria-live="polite">${pause.done ? '✓' : pause.seconds}</div>
          <div class="pause-count-label" id="web-pause-count-label">${pause.done ? 'ready when you are' : 'seconds to decide'}</div>
          <h2 class="pause-question">Say what you<br>came for.</h2>
          <p class="pause-subtitle">One small moment before the scroll. You can stop here, or choose what happens next.</p>
          <form class="pause-form" id="web-pause-form" novalidate>
            <div class="field"><label for="web-intention">Your intention</label><input id="web-intention" type="text" maxlength="160" placeholder="Reply to Sam about Saturday" autocomplete="off" value="${escape(pause.intention)}"></div>
            <div class="reason-chips">${reasons}</div>
            <div class="duration-label"><span>How long?</span><span>${remaining > 0 ? escape(S.formatDuration(remaining)) + ' left today' : 'Shared limit reached · short pass'}</span></div>
            <div class="duration-options">${durations}</div>
            <label class="web-open-option"><input id="web-open-site" type="checkbox" checked> Open the site in a new tab after starting</label>
            <div class="pause-error" id="web-pause-error" role="alert"></div>
            <div class="pause-actions"><button class="primary-button" id="web-continue" type="submit" disabled>Take a breath to continue</button><button class="secondary-button" type="button" data-web-action="cancel-pause">Not now · Leave it closed</button></div>
          </form>
          <p class="pause-footnote">Standalone mode starts a local session. Your intention stays on this Mac.</p>
        </div>
      </div>`;
    updatePauseCount();
    updatePauseContinue();
    startPauseCountdown();
  }

  function renderSessions() {
    const all = sortedSessions();
    const filtered = sessionFilter === 'all' ? all : all.filter((session) => session.outcome === sessionFilter);
    const filters = [['all', 'All visits'], ['completed', 'Completed'], ['some', 'Some of it'], ['not', 'Not this time']];
    const entries = filtered.length ? `<div class="journal-list">${filtered.map((session) => `
      <article class="card journal-entry">${siteIcon(session)}<div class="journal-copy"><div class="journal-topline"><span>${escape(session.siteLabel || session.hostname)} · ${formatDate(session.endedAt || session.startedAt)}</span><span>${escape(S.formatDuration(minutes(session)))}</span></div><div class="journal-intention">“${escape(session.intention || 'A deliberate visit')}”</div><div class="journal-bottom"><span class="outcome-badge ${escape(session.outcome)}">${escape(outcomeLabels[session.outcome] || 'No check-in')}</span><span>${new Date(session.endedAt || session.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span></div></div></article>`).join('')}</div>` : `<div class="card empty-state"><div class="empty-arch"></div><h3>${all.length ? 'No reflections in this filter.' : 'Your journal is ready.'}</h3><p>${all.length ? 'Try another filter to see your visits.' : 'Your intentions and check-ins will collect here.'}</p></div>`;
    byId('sessions-content').innerHTML = `
      <div class="filter-row web-journal-filter">${filters.map(([value, label]) => `<button class="filter-button ${sessionFilter === value ? 'active' : ''}" type="button" data-web-filter="${value}">${label}</button>`).join('')}</div>
      ${entries}
      ${all.length ? `<div class="settings-actions"><button class="danger-button button-small" type="button" data-web-action="clear-history">Clear session history</button></div>` : ''}`;
  }

  function renderSettings() {
    const sites = state.settings.sites || [];
    const rows = sites.length ? sites.map((site) => `
      <div class="site-row">${siteIcon(site)}<div class="site-row-copy"><div class="site-row-name">${escape(site.label)}</div><div class="site-row-host">${escape(site.hostname)}</div></div><label class="site-limit">Limit <input type="number" min="0" max="1440" value="${site.limitMinutes || ''}" placeholder="Shared" data-web-site-limit="${escape(site.hostname)}" aria-label="${escape(site.label)} daily limit"> min</label><label class="switch"><input type="checkbox" data-web-site-toggle="${escape(site.hostname)}" ${site.enabled !== false ? 'checked' : ''} aria-label="Pause ${escape(site.label)}"><span class="switch-slider"></span></label><button class="remove-site" type="button" data-web-action="remove-site" data-hostname="${escape(site.hostname)}" aria-label="Remove ${escape(site.label)}">×</button></div>`).join('') : `<div class="empty-state"><h3>No sites yet.</h3><p>Add a site below to start tracking intentions.</p></div>`;
    byId('settings-content').innerHTML = `
      <div class="web-app-note">This web app uses its own local data, separate from the Chrome extension. It does not automatically block websites.</div>
      <div class="settings-layout">
        <article class="card settings-card">
          <h2>Pause &amp; limits</h2><p>These settings apply to your standalone sessions.</p>
          <div class="toggle-row"><div class="toggle-copy"><strong>Enable Threshold</strong><span>Allow local pause sessions</span></div><label class="switch"><input type="checkbox" data-web-setting="enabled" ${state.settings.enabled ? 'checked' : ''} aria-label="Enable Threshold"><span class="switch-slider"></span></label></div>
          <div class="form-grid" style="margin-top:22px">
            <div class="field"><label for="web-setting-pause">Pause length</label><input id="web-setting-pause" type="number" min="5" max="30" value="${state.settings.pauseSeconds}" data-web-setting="pauseSeconds"><span class="field-hint">Seconds · 5 to 30</span></div>
            <div class="field"><label for="web-setting-limit">Shared daily limit</label><input id="web-setting-limit" type="number" min="1" max="1440" value="${state.settings.dailyLimitMinutes}" data-web-setting="dailyLimitMinutes"><span class="field-hint">Minutes · resets at local midnight</span></div>
            <div class="field full"><label for="web-setting-theme">Appearance</label><select id="web-setting-theme" data-web-setting="theme"><option value="dark" ${state.settings.theme === 'dark' ? 'selected' : ''}>Dark</option><option value="light" ${state.settings.theme === 'light' ? 'selected' : ''}>Light</option><option value="system" ${state.settings.theme === 'system' ? 'selected' : ''}>Match my browser</option></select></div>
          </div>
        </article>
        <aside><article class="card settings-card"><h2>Your data</h2><p>No account. No analytics. No network requests.</p><div class="settings-note"><strong>Private by design.</strong><br>Intentions, settings, active sessions, and your journal are stored in this browser’s local storage.</div><div class="web-data-actions"><button class="secondary-button button-small" type="button" data-web-action="export">Export a copy</button><button class="secondary-button button-small" type="button" data-web-action="demo">Load sample data</button><button class="danger-button button-small" type="button" data-web-action="reset">Reset app</button></div></article></aside>
      </div>
      <article class="card settings-card web-settings-section"><h3>Sites that pause</h3><p>Turn a site off without losing its history. A limit of 0 uses the shared daily limit.</p><div class="site-list">${rows}</div><form class="add-site-form" id="web-add-site-form"><input class="input" name="hostname" type="text" placeholder="Add a site, e.g. tiktok.com" autocomplete="off" aria-label="Site address"><button class="primary-button" type="submit">Add site</button></form></article>`;
  }

  function removeReview() {
    const root = byId('threshold-content-root');
    if (root) root.remove();
  }

  function renderReview() {
    const session = activeSession();
    if (!session || !session.reviewPending) { removeReview(); return; }
    let root = byId('threshold-content-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'threshold-content-root';
      document.body.appendChild(root);
    }
    root.innerHTML = `
      <div class="threshold-review-overlay" role="dialog" aria-modal="true" aria-labelledby="threshold-review-title">
        <div class="threshold-review-card">
          <div class="threshold-review-visual" aria-hidden="true"><div class="threshold-review-arch"></div><div class="threshold-review-site-icon" style="color:${escape(session.color || '#1a241d')}">${escape(session.initials || 'th')}</div></div>
          <p class="threshold-review-eyebrow">${escape(session.siteLabel || session.hostname)} · time’s up</p>
          <h2 class="threshold-review-title" id="threshold-review-title">How did it go?</h2>
          <p class="threshold-review-intention">“${escape(session.intention || 'What did you come for?')}”</p>
          <div class="threshold-review-actions"><button type="button" data-web-outcome="completed">Completed</button><button type="button" data-web-outcome="some">Some of it</button><button type="button" data-web-outcome="not">Not this time</button></div>
          <p class="threshold-review-note">An honest answer, not a score to beat. Saved only on this Mac.</p>
        </div>
      </div>`;
  }

  function render() {
    applyTheme();
    document.querySelectorAll('[data-web-view]').forEach((button) => {
      if (button.classList.contains('nav-button')) button.classList.toggle('active', button.dataset.webView === currentView);
    });
    document.querySelectorAll('[data-web-panel]').forEach((panel) => panel.classList.toggle('active', panel.dataset.webPanel === currentView));
    if (currentView === 'today') renderToday();
    if (currentView === 'pause') renderPause();
    if (currentView === 'sessions') renderSessions();
    if (currentView === 'settings') renderSettings();
    ensureActiveTicker();
    renderReview();
  }

  function setView(view) {
    if (!views.includes(view)) view = 'today';
    if (view === currentView) { render(); return; }
    if (view === 'pause') resetPause();
    if (currentView === 'pause') stopPauseCountdown();
    currentView = view;
    render();
  }

  function finishActive(outcome) {
    const session = activeSession();
    if (!session) return;
    accumulate(session);
    const finished = S.sanitizeSession({
      ...session, endedAt: Date.now(),
      durationMs: Math.min(session.elapsedMs, session.durationMs), outcome
    });
    state.sessions.unshift(finished);
    state.sessions = state.sessions.slice(0, 1000);
    state.active = {};
    saveState();
    removeReview();
    render();
    toast('Reflection saved on this Mac.');
  }

  function startPauseSession() {
    const input = byId('web-intention');
    if (input) pause.intention = input.value;
    const error = byId('web-pause-error');
    if (!pause.done) {
      if (error) error.textContent = 'Take a breath—the pause is still counting down.';
      return;
    }
    if (!pause.intention.trim()) {
      if (error) error.textContent = 'Say what you came for, even if it is only a few words.';
      if (input) input.focus();
      return;
    }
    const site = state.settings.sites.find((item) => item.enabled !== false && item.hostname === pause.siteHostname);
    if (!site) {
      if (error) error.textContent = 'Choose a site first.';
      return;
    }
    const remaining = S.remainingForSite(state, state.settings, site);
    const durationMinutes = remaining > 0 ? S.clamp(pause.selectedMinutes, 1, Math.max(1, Math.ceil(remaining))) : 5;
    const now = Date.now();
    const session = {
      id: S.createId(), tabId: 'web', hostname: site.hostname, siteLabel: site.label,
      color: site.color, initials: site.initials, intention: pause.intention.trim(),
      durationMs: durationMinutes * 60000, elapsedMs: 0, lastActiveAt: now,
      reviewPending: false, reviewSent: false, startedAt: now,
      targetUrl: `https://${site.hostname}/`
    };
    state.active = { web: session };
    saveState();
    const openSite = byId('web-open-site');
    if (openSite && openSite.checked) window.open(session.targetUrl, '_blank', 'noopener');
    pause.intention = '';
    setView('today');
    toast(`Local session started for ${durationMinutes} minutes.`);
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `threshold-backup-${S.getTodayKey()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('A local copy has been downloaded.');
  }

  document.addEventListener('click', (event) => {
    const viewButton = event.target.closest('[data-web-view]');
    if (viewButton) { event.preventDefault(); setView(viewButton.dataset.webView); return; }
    const filter = event.target.closest('[data-web-filter]');
    if (filter) { sessionFilter = filter.dataset.webFilter; renderSessions(); return; }
    const reason = event.target.closest('[data-web-reason]');
    if (reason) {
      pause.intention = reason.dataset.webReason;
      const input = byId('web-intention');
      if (input) input.value = pause.intention;
      document.querySelectorAll('[data-web-reason]').forEach((chip) => chip.classList.toggle('selected', chip === reason));
      updatePauseContinue();
      return;
    }
    const duration = event.target.closest('[data-web-minutes]');
    if (duration) {
      pause.selectedMinutes = Number(duration.dataset.webMinutes);
      document.querySelectorAll('[data-web-minutes]').forEach((button) => button.classList.toggle('selected', button === duration));
      updatePauseContinue();
      return;
    }
    const outcome = event.target.closest('[data-web-outcome]');
    if (outcome) { finishActive(outcome.dataset.webOutcome); return; }
    const button = event.target.closest('[data-web-action]');
    if (!button) return;
    const action = button.dataset.webAction;
    if (action === 'start-pause') setView('pause');
    if (action === 'view-session') setView('pause');
    if (action === 'review') { if (activeSession()?.reviewPending) renderReview(); else setView('pause'); }
    if (action === 'end-session') finishActive('left_early');
    if (action === 'cancel-pause') { setView('today'); toast('No session started.'); }
    if (action === 'remove-site') {
      const hostname = button.dataset.hostname;
      state.settings.sites = state.settings.sites.filter((site) => site.hostname !== hostname);
      state.settings = S.sanitizeSettings(state.settings);
      saveState(); render(); toast(`${hostname} removed.`);
    }
    if (action === 'clear-history') {
      if (!window.confirm('Clear all saved session reflections? Your settings will stay.')) return;
      state.sessions = []; saveState(); render(); toast('Session history cleared.');
    }
    if (action === 'reset') {
      if (!window.confirm('Reset Threshold settings, active sessions, and history?')) return;
      state = S.defaultState(); saveState(); render(); toast('Threshold has been reset.');
    }
    if (action === 'demo') { state = makeDemoState(); saveState(); render(); toast('Sample data loaded.'); }
    if (action === 'export') exportData();
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'web-intention') {
      pause.intention = event.target.value;
      updatePauseContinue();
    }
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (target.id === 'web-pause-site') {
      pause.siteHostname = target.value;
      pause.selectedMinutes = 10;
      renderPause();
      return;
    }
    const setting = target.dataset.webSetting;
    if (setting) {
      let value = target.type === 'checkbox' ? target.checked : target.value;
      if (['pauseSeconds', 'dailyLimitMinutes'].includes(setting)) value = Number(value);
      state.settings = S.sanitizeSettings({ ...state.settings, [setting]: value });
      if (setting === 'pauseSeconds') resetPause();
      saveState(); render(); toast('Setting saved on this Mac.');
      return;
    }
    const siteToggle = target.dataset.webSiteToggle;
    if (siteToggle) {
      const site = state.settings.sites.find((item) => item.hostname === siteToggle);
      if (site) {
        site.enabled = target.checked;
        state.settings = S.sanitizeSettings(state.settings);
        saveState(); render(); toast(`${site.label} ${site.enabled ? 'enabled' : 'turned off'}.`);
      }
      return;
    }
    const siteLimit = target.dataset.webSiteLimit;
    if (siteLimit) {
      const site = state.settings.sites.find((item) => item.hostname === siteLimit);
      if (site) {
        site.limitMinutes = Math.round(S.clamp(Number(target.value) || 0, 0, 1440));
        state.settings = S.sanitizeSettings(state.settings);
        saveState(); render(); toast(site.limitMinutes ? `${site.label} limit saved.` : `${site.label} uses the shared limit.`);
      }
    }
  });

  document.addEventListener('submit', (event) => {
    if (event.target.id === 'web-pause-form') {
      event.preventDefault();
      startPauseSession();
      return;
    }
    if (event.target.id === 'web-add-site-form') {
      event.preventDefault();
      const input = event.target.elements.hostname;
      const hostname = S.normalizeHostname(input.value);
      if (!hostname || !hostname.includes('.')) { toast('Enter a valid site address, like tiktok.com.'); input.focus(); return; }
      if (state.settings.sites.some((site) => site.hostname === hostname)) { toast('That site is already in your list.'); return; }
      const site = S.makeSite(hostname);
      if (!site) return;
      state.settings.sites.push(site);
      state.settings = S.sanitizeSettings(state.settings);
      saveState(); render(); toast(`${site.label} added.`);
    }
  });

  document.addEventListener('visibilitychange', () => {
    const session = activeSession();
    if (!session || session.reviewPending) return;
    if (document.hidden) {
      accumulate(session);
      session.lastActiveAt = null;
      saveState();
      render();
    } else {
      session.lastActiveAt = Date.now();
      saveState();
      render();
    }
  });

  function init() {
    loadState();
    const requested = window.location.hash.replace('#', '');
    currentView = views.includes(requested) ? requested : 'today';
    if (currentView === 'pause') resetPause();
    render();
  }

  init();
})();
