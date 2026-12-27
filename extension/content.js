/* In-page session pill and the end-of-visit check-in. */
(function () {
  'use strict';
  if (window.__thresholdContentLoaded) return;
  window.__thresholdContentLoaded = true;

  const S = self.ThresholdShared;
  let session = null;
  let receivedAt = Date.now();
  let ticker = null;
  let root = null;
  let host = null;

  function ensureRoot() {
    if (root && root.isConnected) return root;
    // Keep the UI out of the host page's CSS and DOM. A shadow root also
    // prevents a site's global div/button rules from collapsing the panel.
    host = document.createElement('div');
    host.id = 'threshold-content-host';
    host.style.cssText = [
      'all: initial !important',
      'display: block !important',
      'position: fixed !important',
      'inset: 0 !important',
      'width: 100vw !important',
      'height: 100vh !important',
      'max-width: none !important',
      'max-height: none !important',
      'overflow: visible !important',
      'z-index: 2147483647 !important',
      'pointer-events: none !important',
      'margin: 0 !important',
      'padding: 0 !important',
      'border: 0 !important',
      'background: transparent !important',
      'transform: none !important',
      'filter: none !important',
      'opacity: 1 !important',
      'visibility: visible !important'
    ].join(';');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = self.ThresholdContentStyles || '';
    shadow.appendChild(style);
    root = document.createElement('div');
    root.id = 'threshold-content-root';
    shadow.appendChild(root);
    (document.body || document.documentElement).appendChild(host);
    return root;
  }

  function clearTicker() {
    if (ticker) clearInterval(ticker);
    ticker = null;
  }

  function clearUI() {
    clearTicker();
    session = null;
    if (root) root.innerHTML = '';
  }

  function remaining() {
    if (!session || session.reviewPending) return 0;
    const runningFor = session.isRunning ? Date.now() - receivedAt : 0;
    return Math.max(0, session.remainingMs - runningFor);
  }

  function siteIcon(session) {
    return `<div class="threshold-review-site-icon" style="color:${S.escapeHTML(session.color || '#1a241d')}">${S.escapeHTML(session.initials || 'th')}</div>`;
  }

  function showPill(next) {
    session = next;
    receivedAt = Date.now();
    clearTicker();
    const element = ensureRoot();
    element.innerHTML = `
      <div class="threshold-pill" role="status" aria-label="Threshold visit in progress">
        <div class="threshold-pill-arch" aria-hidden="true"></div>
        <div class="threshold-pill-copy">
          <div class="threshold-pill-site">${S.escapeHTML(next.siteLabel || next.hostname)}</div>
          <div class="threshold-pill-intention">“${S.escapeHTML(next.intention || 'A deliberate visit')}”</div>
        </div>
        <span class="threshold-pill-time">${next.isRunning ? S.formatClock(remaining()) : 'Paused'}</span>
        <button class="threshold-pill-end" type="button" data-threshold-action="end">End visit</button>
      </div>`;
    element.querySelector('[data-threshold-action="end"]').addEventListener('click', endVisit);
    if (next.isRunning) {
      ticker = setInterval(() => {
        if (!session || session.reviewPending) return clearTicker();
        const time = element.querySelector('.threshold-pill-time');
        if (time) time.textContent = S.formatClock(remaining());
        if (remaining() <= 0) {
          clearTicker();
          chrome.runtime.sendMessage({ type: 'SESSION_TIME_UP' }).then(refresh).catch(refresh);
        }
      }, 1000);
    }
  }

  function showReview(next) {
    session = next;
    receivedAt = Date.now();
    clearTicker();
    const element = ensureRoot();
    element.innerHTML = `
      <div class="threshold-review-overlay" role="dialog" aria-modal="true" aria-labelledby="threshold-review-title">
        <div class="threshold-review-card">
          <div class="threshold-review-visual" aria-hidden="true">
            <div class="threshold-review-arch"></div>
            ${siteIcon(next)}
          </div>
          <p class="threshold-review-eyebrow">${S.escapeHTML(next.siteLabel || next.hostname)} · time’s up</p>
          <h2 class="threshold-review-title" id="threshold-review-title">How did it go?</h2>
          <p class="threshold-review-intention">“${S.escapeHTML(next.intention || 'What did you come for?')}”</p>
          <div class="threshold-review-actions">
            <button type="button" data-outcome="completed">Completed</button>
            <button type="button" data-outcome="some">Some of it</button>
            <button type="button" data-outcome="not">Not this time</button>
          </div>
          <p class="threshold-review-note">An honest answer, not a score to beat. Saved only on this device.</p>
        </div>
      </div>`;
    element.querySelectorAll('[data-outcome]').forEach((button) => {
      button.addEventListener('click', () => checkIn(button.dataset.outcome));
    });
  }

  function render(next) {
    if (!next) return clearUI();
    if (next.reviewPending) showReview(next);
    else showPill(next);
  }

  async function refresh() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'GET_SESSION' });
      render(response?.session || null);
    } catch (_) {
      // The extension may have been reloaded; the next navigation will retry.
    }
  }

  async function checkIn(outcome) {
    if (!session) return;
    const buttons = root.querySelectorAll('[data-outcome]');
    buttons.forEach((button) => { button.disabled = true; });
    try {
      const response = await chrome.runtime.sendMessage({ type: 'SESSION_REVIEW', sessionId: session.id, outcome });
      if (response?.ok) clearUI();
      else if (response?.error) {
        buttons.forEach((button) => { button.disabled = false; });
        const note = root.querySelector('.threshold-review-note');
        if (note) note.textContent = response.error;
      }
    } catch (_) {
      buttons.forEach((button) => { button.disabled = false; });
    }
  }

  async function endVisit() {
    if (!session) return;
    try {
      const response = await chrome.runtime.sendMessage({ type: 'END_SESSION' });
      if (response?.ok) clearUI();
    } catch (_) { /* Keep the current pill if the background is unavailable. */ }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'SESSION_REVIEW' || message.type === 'SESSION_UPDATED') render(message.session);
    if (message.type === 'SESSION_ENDED') clearUI();
  });

  document.addEventListener('visibilitychange', () => {
    chrome.runtime.sendMessage({ type: 'VISIBILITY_CHANGED' }).then(refresh).catch(refresh);
  });

  refresh();
})();
