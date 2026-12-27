/* Dashboard rendering and local settings actions. */
(function () {
  'use strict';
  const S = window.ThresholdShared;
  const API = window.ThresholdAPI;
  const views = ['overview', 'sites', 'sessions', 'settings'];
  let state = S.defaultState();
  let currentView = 'overview';
  let journalFilter = 'all';
  let toastTimer = null;

  const outcomeLabels = {
    completed: 'Completed',
    some: 'Some of it',
    not: 'Not this time',
    left_early: 'Left early',
    unanswered: 'No check-in'
  };

  function escape(value) { return S.escapeHTML(value); }
  function minutes(session) { return (Number(session.durationMs) || 0) / 60000; }
  function siteIcon(site, className = 'site-icon') {
    return `<span class="${className}" style="color:${escape(site.color || '#1c2b20')}">${escape(site.initials || 'th')}</span>`;
  }
  function formatDate(timestamp) {
    return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  function sortedSessions() {
    return [...state.sessions].sort((a, b) => (b.endedAt || b.startedAt) - (a.endedAt || a.startedAt));
  }
  function activeSession() { return Object.values(state.active || {})[0] || null; }

  function toast(message) {
    const element = document.getElementById('toast');
    if (!element) return;
    element.textContent = message;
    element.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('visible'), 2800);
  }

  function applyTheme() {
    const preference = state.settings.theme || 'dark';
    const systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.body.dataset.theme = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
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
        <div class="session-meta">
          <span class="outcome-badge ${escape(session.outcome)}">${escape(outcome)}</span>
          <span>${escape(S.formatDuration(minutes(session)))}</span>
        </div>
      </div>`;
  }

  function activeVisitMarkup(session) {
    if (!session) return '';
    const remaining = Math.max(0, (Number(session.durationMs) || 0) - (Number(session.elapsedMs) || 0));
    return `
      <div class="card active-visit-card" style="margin-bottom:18px">
        <div class="active-visit-top">
          ${siteIcon(session)}
          <div class="active-visit-title"><strong>${escape(session.siteLabel || session.hostname)}</strong><span>${session.reviewPending ? 'Time’s up · ready for a check-in' : session.lastActiveAt ? 'Visit in progress' : 'Visit paused'}</span></div>
          <span class="outcome-badge ${session.reviewPending ? 'not' : 'completed'}">${session.reviewPending ? 'Check in' : 'Active'}</span>
        </div>
        <div class="active-visit-timer">${session.reviewPending ? '00:00' : escape(S.formatClock(remaining))}</div>
        <div class="active-visit-intention">“${escape(session.intention || 'A deliberate visit')}”</div>
        <div class="active-visit-actions">
          <button class="primary-button button-small" type="button" data-action="focus-visit" data-tab-id="${escape(session.tabId || '')}">${session.reviewPending ? 'How did it go?' : 'View visit'}</button>
          <button class="secondary-button button-small" type="button" data-action="end-visit" data-tab-id="${escape(session.tabId || '')}">End visit</button>
        </div>
      </div>`;
  }

  function renderOverview() {
    const stats = S.calculateStats(state, state.settings);
    const active = activeSession();
    const recent = sortedSessions().slice(0, 4);
    const percent = Math.min(100, (stats.usedMinutes / stats.dailyLimit) * 100);
    const maxWeek = Math.max(stats.dailyLimit, ...stats.week.map((day) => day.minutes), 1);
    const bars = stats.week.map((day) => `
      <div class="bar-column ${day.isToday ? 'is-today' : ''}" title="${escape(day.key)}: ${escape(S.formatDuration(day.minutes))}">
        <span class="bar-value">${day.minutes ? Math.round(day.minutes) : ''}</span>
        <div class="bar" style="height:${Math.max(4, (day.minutes / maxWeek) * 112)}px"></div>
        <span class="bar-label">${escape(day.label)}</span>
      </div>`).join('');
    const recentMarkup = recent.length
      ? `<div class="session-list">${recent.map(sessionRow).join('')}</div>`
      : `<div class="empty-state"><div class="empty-arch"></div><h3>Your journal is ready.</h3><p>Open a gated site and say what you came for. Your first reflection will appear here.</p></div>`;

    document.getElementById('overview-content').innerHTML = `
      ${activeVisitMarkup(active)}
      <div class="overview-grid" style="grid-template-columns:minmax(0,1fr)">
        <article class="card day-card">
          <div class="arch-scene" aria-hidden="true"><div class="arch-shape"></div><span class="site-badge">th</span></div>
          <div class="day-card-copy">
            <div class="card-label">Today · ${escape(stats.dailyLimit)} min threshold</div>
            <div class="big-number">${Math.round(stats.remainingMinutes)}<small>min left</small></div>
            <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
            <div class="progress-caption"><span>${Math.round(stats.usedMinutes)} of ${stats.dailyLimit} minutes used</span><span>${stats.visitsToday} ${stats.visitsToday === 1 ? 'visit' : 'visits'}</span></div>
            <div class="day-card-actions">
              <button class="primary-button button-small" type="button" data-action="open-pause">Try a pause</button>
              <button class="text-button" type="button" data-view="sites">Tune your sites →</button>
            </div>
          </div>
        </article>
      </div>
      <div class="stats-grid">
        <article class="card stat-card"><div class="stat-icon">↗</div><div class="stat-value">${stats.streak}<small> days</small></div><div class="stat-label">Your under-limit streak</div></article>
        <article class="card stat-card"><div class="stat-icon">✓</div><div class="stat-value">${stats.intentionScore}<small>%</small></div><div class="stat-label">Intention score · last 14 days</div></article>
        <article class="card stat-card"><div class="stat-icon">◌</div><div class="stat-value">${stats.visitsToday}<small> visits</small></div><div class="stat-label">A little more deliberate today</div></article>
      </div>
      <div class="lower-grid">
        <article class="card chart-card">
          <div class="card-title-row"><h3>Your week</h3><span>Minutes across gated sites</span></div>
          <div class="bar-chart">${bars}</div>
        </article>
        <article class="card recent-card">
          <div class="card-title-row"><h3>Recent reflections</h3><button class="text-button" type="button" data-view="sessions">View all</button></div>
          ${recentMarkup}
        </article>
      </div>`;
  }

  function renderSites() {
    const sites = state.settings.sites || [];
    const rows = sites.length ? sites.map((site) => `
      <div class="site-row">
        ${siteIcon(site)}
        <div class="site-row-copy"><div class="site-row-name">${escape(site.label)}</div><div class="site-row-host">${escape(site.hostname)}</div></div>
        <label class="site-limit">Limit <input type="number" min="0" max="1440" step="1" value="${site.limitMinutes || ''}" placeholder="Shared" data-site-limit="${escape(site.hostname)}" aria-label="${escape(site.label)} daily limit in minutes"> min</label>
        <label class="switch" title="${site.enabled === false ? 'Turn on' : 'Turn off'} ${escape(site.label)}">
          <input type="checkbox" data-site-toggle="${escape(site.hostname)}" ${site.enabled !== false ? 'checked' : ''} aria-label="Pause ${escape(site.label)}">
          <span class="switch-slider"></span>
        </label>
        <button class="remove-site" type="button" data-action="remove-site" data-hostname="${escape(site.hostname)}" aria-label="Remove ${escape(site.label)}">×</button>
      </div>`).join('') : `<div class="empty-state"><div class="empty-arch"></div><h3>No sites gated yet.</h3><p>Add a site below and Threshold will pause it before it opens.</p></div>`;

    document.getElementById('sites-content').innerHTML = `
      <div class="settings-layout">
        <article class="card settings-card">
          <h2>Sites that pause</h2>
          <p>Turn a site off without losing its limit or history.</p>
          <div class="toggle-row">
            <div class="toggle-copy"><strong>Threshold is on</strong><span>Pause gated sites when they open</span></div>
            <label class="switch"><input type="checkbox" data-setting="enabled" ${state.settings.enabled ? 'checked' : ''} aria-label="Threshold enabled"><span class="switch-slider"></span></label>
          </div>
          <div class="site-list">${rows}</div>
          <form class="add-site-form" id="add-site-form">
            <input class="input" name="hostname" type="text" placeholder="Add a site, e.g. tiktok.com" autocomplete="off" aria-label="Site address">
            <button class="primary-button" type="submit">Add site</button>
          </form>
        </article>
        <aside>
          <article class="card settings-card">
            <h2>Your daily rhythm</h2>
            <p>Small choices make the limit feel like yours.</p>
            <div class="form-grid">
              <div class="field"><label for="sites-pause">Pause length</label><input id="sites-pause" type="number" min="5" max="30" value="${state.settings.pauseSeconds}" data-setting="pauseSeconds"><span class="field-hint">Seconds · 5 to 30</span></div>
              <div class="field"><label for="sites-limit">Shared daily limit</label><input id="sites-limit" type="number" min="1" max="1440" value="${state.settings.dailyLimitMinutes}" data-setting="dailyLimitMinutes"><span class="field-hint">Minutes across gated sites</span></div>
            </div>
          </article>
          <div class="settings-note" style="margin-top:18px"><strong>A pause, not a wall.</strong><br>Threshold asks for an intention and a time boundary. You can still choose what happens next.</div>
        </aside>
      </div>`;
  }

  function renderSessions() {
    const all = sortedSessions();
    const filtered = journalFilter === 'all' ? all : all.filter((session) => session.outcome === journalFilter);
    const filters = [
      ['all', 'All visits'], ['completed', 'Completed'], ['some', 'Some of it'], ['not', 'Not this time']
    ];
    const entries = filtered.length ? `<div class="journal-list">${filtered.map((session) => `
      <article class="card journal-entry">
        ${siteIcon(session)}
        <div class="journal-copy">
          <div class="journal-topline"><span>${escape(session.siteLabel || session.hostname)} · ${formatDate(session.endedAt || session.startedAt)}</span><span>${escape(S.formatDuration(minutes(session)))}</span></div>
          <div class="journal-intention">“${escape(session.intention || 'A deliberate visit')}”</div>
          <div class="journal-bottom"><span class="outcome-badge ${escape(session.outcome)}">${escape(outcomeLabels[session.outcome] || 'No check-in')}</span><span>${new Date(session.endedAt || session.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span></div>
        </div>
      </article>`).join('')}</div>` : `<div class="card empty-state"><div class="empty-arch"></div><h3>${all.length ? 'No reflections in this filter.' : 'Your journal is ready.'}</h3><p>${all.length ? 'Try another filter to see your visits.' : 'Your intentions and check-ins will collect here, one honest visit at a time.'}</p></div>`;

    document.getElementById('sessions-content').innerHTML = `
      <div class="filter-row">${filters.map(([value, label]) => `<button class="filter-button ${journalFilter === value ? 'active' : ''}" type="button" data-filter="${value}">${label}</button>`).join('')}</div>
      ${entries}
      ${all.length ? `<div class="settings-actions"><button class="danger-button button-small" type="button" data-action="clear-history">Clear session history</button></div>` : ''}`;
  }

  function renderSettings() {
    document.getElementById('settings-content').innerHTML = `
      <div class="settings-layout">
        <article class="card settings-card">
          <h2>Pause &amp; limits</h2>
          <p>These settings apply to every site in your Threshold list.</p>
          <div class="toggle-row">
            <div class="toggle-copy"><strong>Enable Threshold</strong><span>Show the pause before gated sites open</span></div>
            <label class="switch"><input type="checkbox" data-setting="enabled" ${state.settings.enabled ? 'checked' : ''} aria-label="Enable Threshold"><span class="switch-slider"></span></label>
          </div>
          <div class="form-grid" style="margin-top:22px">
            <div class="field"><label for="setting-pause">Pause length</label><input id="setting-pause" type="number" min="5" max="30" step="1" value="${state.settings.pauseSeconds}" data-setting="pauseSeconds"><span class="field-hint">Seconds · choose 5 to 30</span></div>
            <div class="field"><label for="setting-limit">Shared daily limit</label><input id="setting-limit" type="number" min="1" max="1440" step="1" value="${state.settings.dailyLimitMinutes}" data-setting="dailyLimitMinutes"><span class="field-hint">Minutes · resets at local midnight</span></div>
            <div class="field full"><label for="setting-theme">Appearance</label><select id="setting-theme" data-setting="theme"><option value="dark" ${state.settings.theme === 'dark' ? 'selected' : ''}>Dark</option><option value="light" ${state.settings.theme === 'light' ? 'selected' : ''}>Light</option><option value="system" ${state.settings.theme === 'system' ? 'selected' : ''}>Match my browser</option></select></div>
          </div>
        </article>
        <aside>
          <article class="card settings-card">
            <h2>Your data</h2>
            <p>Threshold has no account and makes no network requests.</p>
            <div class="settings-note"><strong>Private by design.</strong><br>Intentions, site limits, active visits, and your journal are stored in this browser’s local extension storage.</div>
            <div class="settings-actions">
              <button class="secondary-button button-small" type="button" data-action="export-data">Export a copy</button>
              <button class="danger-button button-small" type="button" data-action="reset-all">Reset everything</button>
            </div>
          </article>
          <div class="settings-note" style="margin-top:18px"><strong>Chrome note</strong><br>Site pausing works on HTTP and HTTPS pages. Chrome’s browser UI and other browsers are outside the extension’s reach.</div>
        </aside>
      </div>`;
  }

  function render() {
    applyTheme();
    document.querySelectorAll('[data-view]').forEach((button) => {
      if (button.classList.contains('nav-button')) button.classList.toggle('active', button.dataset.view === currentView);
    });
    document.querySelectorAll('[data-view-panel]').forEach((panel) => panel.classList.toggle('active', panel.dataset.viewPanel === currentView));
    if (currentView === 'overview') renderOverview();
    if (currentView === 'sites') renderSites();
    if (currentView === 'sessions') renderSessions();
    if (currentView === 'settings') renderSettings();
  }

  async function commit(message = 'Saved on this device.') {
    const result = await API.request({ type: 'SAVE_STATE', state });
    if (result && result.settings) state = result;
    else state = await API.getState();
    render();
    toast(message);
  }

  function setView(view) {
    if (!views.includes(view)) view = 'overview';
    currentView = view;
    if (window.location.hash !== `#${view}`) window.location.hash = view;
    render();
  }

  async function handleClick(event) {
    const viewButton = event.target.closest('[data-view]');
    if (viewButton && viewButton.classList.contains('nav-button') || viewButton?.dataset.view && viewButton.tagName === 'BUTTON' && !viewButton.classList.contains('nav-button')) {
      event.preventDefault();
      setView(viewButton.dataset.view);
      return;
    }
    const filter = event.target.closest('[data-filter]');
    if (filter) {
      journalFilter = filter.dataset.filter;
      renderSessions();
      return;
    }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'open-pause') {
      event.preventDefault();
      await API.openPage('pause.html?preview=1');
    }
    if (action === 'focus-visit') {
      const result = await API.request({ type: 'OPEN_REVIEW', tabId: Number(button.dataset.tabId) });
      if (result?.ok === false) toast(result.error || 'Open the active tab to check in.');
      else if (!API.isExtension) toast('In Chrome, this brings the active visit forward.');
    }
    if (action === 'end-visit') {
      const result = await API.request({ type: 'END_SESSION', tabId: Number(button.dataset.tabId) });
      if (result?.ok) {
        state = result.state || await API.getState();
        render();
        toast('Visit ended and added to your journal.');
      }
    }
    if (action === 'remove-site') {
      const hostname = button.dataset.hostname;
      state.settings.sites = state.settings.sites.filter((site) => site.hostname !== hostname);
      await commit(`${hostname} removed from your list.`);
    }
    if (action === 'clear-history') {
      if (!window.confirm('Clear all saved session reflections? Your site settings will stay.')) return;
      const result = await API.request({ type: 'CLEAR_HISTORY' });
      state = result?.settings ? result : await API.getState();
      render();
      toast('Session history cleared.');
    }
    if (action === 'reset-all') {
      if (!window.confirm('Reset Threshold settings, active visits, and history? This cannot be undone.')) return;
      const result = await API.request({ type: 'RESET_ALL' });
      state = result?.settings ? result : await API.getState();
      render();
      toast('Threshold has been reset.');
    }
    if (action === 'export-data') {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `threshold-backup-${S.getTodayKey()}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('A local copy has been downloaded.');
    }
  }

  async function handleChange(event) {
    const target = event.target;
    const setting = target.dataset.setting;
    if (setting) {
      let value = target.type === 'checkbox' ? target.checked : target.value;
      if (['pauseSeconds', 'dailyLimitMinutes'].includes(setting)) value = Number(value);
      state.settings = S.sanitizeSettings({ ...state.settings, [setting]: value });
      await commit('Setting saved on this device.');
      return;
    }
    const siteToggle = target.dataset.siteToggle;
    if (siteToggle) {
      const site = state.settings.sites.find((item) => item.hostname === siteToggle);
      if (site) {
        site.enabled = target.checked;
        state.settings = S.sanitizeSettings(state.settings);
        await commit(`${site.label} ${site.enabled ? 'paused' : 'turned off'}.`);
      }
      return;
    }
    const siteLimit = target.dataset.siteLimit;
    if (siteLimit) {
      const site = state.settings.sites.find((item) => item.hostname === siteLimit);
      if (site) {
        site.limitMinutes = Math.round(S.clamp(Number(target.value) || 0, 0, 1440));
        state.settings = S.sanitizeSettings(state.settings);
        await commit(site.limitMinutes ? `${site.label} limit set to ${site.limitMinutes} minutes.` : `${site.label} now uses the shared limit.`);
      }
    }
  }

  async function handleSubmit(event) {
    if (event.target.id !== 'add-site-form') return;
    event.preventDefault();
    const input = event.target.elements.hostname;
    const hostname = S.normalizeHostname(input.value);
    if (!hostname || !hostname.includes('.')) {
      toast('Enter a valid site address, like tiktok.com.');
      input.focus();
      return;
    }
    if (state.settings.sites.some((site) => site.hostname === hostname)) {
      toast('That site is already in your list.');
      return;
    }
    const site = S.makeSite(hostname);
    if (!site) return;
    state.settings.sites.push(site);
    state.settings = S.sanitizeSettings(state.settings);
    await commit(`${site.label} added to your thresholds.`);
  }

  async function init() {
    const requested = window.location.hash.replace('#', '');
    currentView = views.includes(requested) ? requested : 'overview';
    state = await API.getState();
    document.addEventListener('click', handleClick);
    document.addEventListener('change', handleChange);
    document.addEventListener('submit', handleSubmit);
    window.addEventListener('hashchange', () => setView(window.location.hash.replace('#', '')));
    render();
  }

  init().catch((error) => {
    const content = document.getElementById('overview-content');
    if (content) content.innerHTML = `<div class="card empty-state"><h3>Threshold could not open.</h3><p>${escape(error.message || 'Please reload this page.')}</p></div>`;
  });
})();
