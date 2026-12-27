/* Compact toolbar popup. */
(function () {
  'use strict';
  const S = window.ThresholdShared;
  const API = window.ThresholdAPI;
  let state = S.defaultState();
  let ticker = null;
  let toastTimer = null;

  function escape(value) { return S.escapeHTML(value); }
  function icon(site) { return `<span class="site-icon" style="color:${escape(site.color || '#1c2b20')}">${escape(site.initials || 'th')}</span>`; }
  function activeSession() { return Object.values(state.active || {})[0] || null; }
  function remaining(session) {
    let elapsed = Number(session.elapsedMs) || 0;
    if (session.lastActiveAt && !session.reviewPending) elapsed += Math.max(0, Date.now() - Number(session.lastActiveAt));
    return Math.max(0, (Number(session.durationMs) || 0) - elapsed);
  }
  function toast(message) {
    const element = document.getElementById('toast');
    element.textContent = message;
    element.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('visible'), 2200);
  }

  function dayCard(stats) {
    const percent = Math.min(100, stats.usedMinutes / stats.dailyLimit * 100);
    return `
      <p class="popup-greeting">A little pause goes a long way.</p>
      <article class="card popup-day">
        <div class="arch-scene" aria-hidden="true"><div class="arch-shape"></div><span class="site-badge">th</span></div>
        <div class="day-card-copy">
          <div class="card-label">Today</div>
          <div class="big-number">${Math.round(stats.remainingMinutes)}<small>min left</small></div>
          <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
          <div class="progress-caption"><span>${Math.round(stats.usedMinutes)} of ${stats.dailyLimit} min</span></div>
          <div class="day-card-actions"><button class="primary-button button-small" type="button" data-action="open-pause">Try a pause</button></div>
        </div>
      </article>`;
  }

  function activeCard(session) {
    const time = session.reviewPending ? '00:00' : S.formatClock(remaining(session));
    return `
      <p class="popup-greeting">Your visit, on your terms.</p>
      <article class="card active-visit-card">
        <div class="active-visit-top">
          ${icon(session)}
          <div class="active-visit-title"><strong>${escape(session.siteLabel || session.hostname)}</strong><span>${session.reviewPending ? 'Time’s up' : session.lastActiveAt ? 'Visit in progress' : 'Visit paused'}</span></div>
          <span class="outcome-badge ${session.reviewPending ? 'not' : 'completed'}">${session.reviewPending ? 'Check in' : 'Active'}</span>
        </div>
        <div class="active-visit-timer">${escape(time)}</div>
        <div class="active-visit-intention">“${escape(session.intention || 'A deliberate visit')}”</div>
        <div class="active-visit-actions">
          <button class="primary-button button-small" type="button" data-action="focus-visit" data-tab-id="${escape(session.tabId || '')}">${session.reviewPending ? 'How did it go?' : 'View visit'}</button>
          <button class="secondary-button button-small" type="button" data-action="end-visit" data-tab-id="${escape(session.tabId || '')}">End visit</button>
        </div>
      </article>`;
  }

  function render() {
    const stats = S.calculateStats(state, state.settings);
    const active = activeSession();
    const sites = state.settings.sites || [];
    const siteRows = sites.slice(0, 3).map((site) => `
      <div class="popup-site">
        ${icon(site)}
        <span class="popup-site-name">${escape(site.label)}</span>
        <label class="switch"><input type="checkbox" data-popup-site="${escape(site.hostname)}" ${site.enabled !== false ? 'checked' : ''} aria-label="Pause ${escape(site.label)}"><span class="switch-slider"></span></label>
      </div>`).join('');
    document.getElementById('popup-content').innerHTML = `
      ${active ? activeCard(active) : dayCard(stats)}
      <div class="popup-stats">
        <div class="popup-stat"><strong>${stats.streak}</strong><span>day streak</span></div>
        <div class="popup-stat"><strong>${stats.intentionScore}%</strong><span>intention</span></div>
        <div class="popup-stat"><strong>${stats.visitsToday}</strong><span>visits today</span></div>
      </div>
      <div class="popup-section-title"><h3>Your thresholds</h3><button class="text-button" type="button" data-action="open-sites">Manage →</button></div>
      <div class="popup-site-list">${siteRows || '<div class="empty-state"><p>No sites yet. Add one from the dashboard.</p></div>'}</div>`;
    clearInterval(ticker);
    if (active && !active.reviewPending) {
      ticker = setInterval(() => {
        const timer = document.querySelector('.active-visit-timer');
        if (timer) timer.textContent = S.formatClock(remaining(active));
      }, 1000);
    }
  }

  async function refresh() {
    state = await API.getState();
    render();
  }

  async function save() {
    const result = await API.request({ type: 'SAVE_STATE', state });
    if (result?.settings) state = result;
    else state = await API.getState();
    render();
  }

  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    event.preventDefault();
    const action = button.dataset.action;
    if (action === 'open-dashboard') await API.openPage('dashboard.html');
    if (action === 'open-settings') await API.openPage('dashboard.html#settings');
    if (action === 'open-sites') await API.openPage('dashboard.html#sites');
    if (action === 'open-pause') await API.openPage('pause.html?preview=1');
    if (action === 'focus-visit') {
      const result = await API.request({ type: 'OPEN_REVIEW', tabId: Number(button.dataset.tabId) });
      if (result?.ok === false) toast(result.error || 'Open the active tab to check in.');
      if (!API.isExtension) toast('In Chrome, this brings the active visit forward.');
      else window.close();
    }
    if (action === 'end-visit') {
      const result = await API.request({ type: 'END_SESSION', tabId: Number(button.dataset.tabId) });
      if (result?.ok) {
        state = result.state || await API.getState();
        render();
        toast('Visit ended and saved to your journal.');
      }
    }
  });

  document.addEventListener('change', async (event) => {
    const hostname = event.target.dataset.popupSite;
    if (!hostname) return;
    const site = state.settings.sites.find((item) => item.hostname === hostname);
    if (!site) return;
    site.enabled = event.target.checked;
    state.settings = S.sanitizeSettings(state.settings);
    await save();
    toast(`${site.label} ${site.enabled ? 'paused' : 'turned off'}.`);
  });

  refresh().catch((error) => {
    document.getElementById('popup-content').innerHTML = `<div class="empty-state"><h3>Threshold could not open.</h3><p>${escape(error.message)}</p></div>`;
  });
})();
