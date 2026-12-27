/* The pre-visit pause. In the web preview it is fully interactive but does not navigate. */
(function () {
  'use strict';
  const S = window.ThresholdShared;
  const API = window.ThresholdAPI;
  const params = new URLSearchParams(window.location.search);
  const isPreview = params.has('preview') || params.has('demo') || !API.isExtension;
  let state = S.defaultState();
  let site = null;
  let targetUrl = params.get('url') || 'https://www.instagram.com/';
  let tabId = params.has('tab') ? Number(params.get('tab')) : null;
  let pauseSeconds = 10;
  let pauseDone = false;
  let countdown = null;
  let selectedMinutes = 10;
  let toastTimer = null;

  function escape(value) { return S.escapeHTML(value); }
  function toast(message) {
    const element = document.getElementById('toast');
    element.textContent = message;
    element.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('visible'), 3000);
  }
  function error(message) { document.getElementById('pause-error').textContent = message || ''; }

  function remainingLabel(remaining) {
    if (remaining <= 0) return 'Shared limit reached · a short pass is still your choice';
    return `${S.formatDuration(remaining)} left today`;
  }

  function renderSite() {
    document.getElementById('pause-site-name').textContent = site.label;
    document.getElementById('pause-site-icon').textContent = site.initials;
    document.getElementById('pause-scene-icon').textContent = site.initials;
    document.getElementById('pause-site-icon').style.color = site.color;
    document.getElementById('pause-scene-icon').style.color = site.color;
    document.getElementById('continue-button').textContent = isPreview ? `Preview ${site.label}` : `Open ${site.label}`;
    document.getElementById('pause-preview-note').classList.toggle('hidden', !isPreview);
    document.getElementById('remaining-label').textContent = remainingLabel(S.remainingForSite(state, state.settings, site));
  }

  function renderDurations() {
    const remaining = S.remainingForSite(state, state.settings, site);
    const maximum = remaining > 0 ? Math.max(1, Math.floor(remaining)) : 5;
    let choices = [5, 10, 15, 30].filter((minutes) => minutes <= maximum);
    if (!choices.length) choices = [maximum];
    if (remaining <= 0) choices = [5];
    if (!choices.includes(selectedMinutes)) selectedMinutes = choices.includes(10) ? 10 : choices[0];
    document.getElementById('duration-options').innerHTML = choices.map((minutes) => `
      <button class="duration-option ${minutes === selectedMinutes ? 'selected' : ''}" type="button" data-minutes="${minutes}">${minutes} min${remaining <= 0 ? ' pass' : ''}</button>`).join('');
  }

  function updateContinue() {
    const intention = document.getElementById('intention').value.trim();
    const button = document.getElementById('continue-button');
    button.disabled = !pauseDone || !intention || !site;
    if (pauseDone && intention && site) {
      button.textContent = isPreview
        ? `Preview ${selectedMinutes}-minute visit`
        : `Open ${site.label} · ${selectedMinutes} min`;
    }
  }

  function startCountdown() {
    const count = document.getElementById('pause-count');
    const label = document.getElementById('pause-count-label');
    let seconds = pauseSeconds;
    count.textContent = seconds;
    label.textContent = 'seconds to decide';
    countdown = setInterval(() => {
      seconds -= 1;
      if (seconds <= 0) {
        clearInterval(countdown);
        countdown = null;
        pauseDone = true;
        count.textContent = '✓';
        label.textContent = 'ready when you are';
        updateContinue();
      } else {
        count.textContent = seconds;
      }
    }, 1000);
  }

  async function init() {
    state = await API.getState();
    if (isPreview && !params.get('url')) {
      site = (state.settings.sites || []).find((item) => item.enabled !== false) || S.makeSite('instagram.com');
      targetUrl = `https://${site.hostname}/`;
    } else {
      site = S.findSite(state.settings, targetUrl);
    }
    if (!site) {
      document.getElementById('pause-site-name').textContent = 'This site is not gated';
      document.getElementById('pause-question')?.remove();
      document.getElementById('pause-form').classList.add('hidden');
      document.getElementById('pause-count').textContent = '—';
      document.getElementById('pause-count-label').textContent = 'nothing to pause here';
      document.getElementById('cancel-button').textContent = 'Back to dashboard';
      document.getElementById('cancel-button').dataset.back = 'true';
      return;
    }
    pauseSeconds = state.settings.pauseSeconds;
    renderSite();
    renderDurations();
    startCountdown();
    updateContinue();
  }

  document.getElementById('intention').addEventListener('input', () => {
    document.querySelectorAll('[data-reason]').forEach((chip) => chip.classList.remove('selected'));
    error('');
    updateContinue();
  });

  document.querySelectorAll('[data-reason]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const input = document.getElementById('intention');
      input.value = chip.dataset.reason;
      document.querySelectorAll('[data-reason]').forEach((item) => item.classList.toggle('selected', item === chip));
      error('');
      updateContinue();
      input.focus();
    });
  });

  document.getElementById('duration-options').addEventListener('click', (event) => {
    const button = event.target.closest('[data-minutes]');
    if (!button) return;
    selectedMinutes = Number(button.dataset.minutes);
    document.querySelectorAll('[data-minutes]').forEach((item) => item.classList.toggle('selected', item === button));
    updateContinue();
  });

  document.getElementById('pause-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const intention = document.getElementById('intention').value.trim();
    if (!pauseDone) {
      error('Take a breath—the pause is still counting down.');
      return;
    }
    if (!intention) {
      error('Say what you came for, even if it is only a few words.');
      document.getElementById('intention').focus();
      return;
    }
    if (isPreview) {
      toast(`Preview ready: ${site.label} · “${intention}” · ${selectedMinutes} minutes.`);
      return;
    }
    const button = document.getElementById('continue-button');
    button.disabled = true;
    button.textContent = 'Opening your visit…';
    error('');
    try {
      const result = await API.request({
        type: 'PAUSE_CONTINUE', tabId, targetUrl, intention, durationMinutes: selectedMinutes
      });
      if (!result?.ok) {
        error(result?.error || 'Threshold could not open this visit. Please try again.');
        button.disabled = false;
        updateContinue();
      }
    } catch (_) {
      error('Threshold could not open this visit. Please try again.');
      button.disabled = false;
      updateContinue();
    }
  });

  document.getElementById('cancel-button').addEventListener('click', async () => {
    if (document.getElementById('cancel-button').dataset.back) {
      await API.openPage('dashboard.html');
      return;
    }
    if (isPreview) {
      toast('Preview: leaving it closed counts as changing your mind.');
      return;
    }
    const result = await API.request({ type: 'PAUSE_CANCEL', tabId, targetUrl });
    if (!result?.ok) toast(result?.error || 'This tab may already be closed.');
  });

  init().catch((exception) => error(exception.message || 'Threshold could not load this pause.'));
})();
