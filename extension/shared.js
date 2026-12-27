/* Threshold's small, dependency-free shared library. */
(function (root) {
  'use strict';

  const SITE_PRESETS = [
    { hostname: 'instagram.com', label: 'Instagram', color: '#e1306c', initials: 'ig' },
    { hostname: 'youtube.com', label: 'YouTube', color: '#ff3b30', initials: 'yt' },
    { hostname: 'x.com', label: 'X', color: '#e7e7e7', initials: 'x' },
    { hostname: 'reddit.com', label: 'Reddit', color: '#ff4500', initials: 'r/' }
  ];

  const DEFAULT_SETTINGS = {
    enabled: true,
    pauseSeconds: 10,
    dailyLimitMinutes: 30,
    theme: 'dark',
    sites: SITE_PRESETS.map((site) => ({ ...site, enabled: true, limitMinutes: 0 }))
  };

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function clamp(value, min, max) {
    const number = Number(value);
    if (!Number.isFinite(number)) return min;
    return Math.min(max, Math.max(min, number));
  }

  function normalizeHostname(value) {
    let input = String(value || '').trim().toLowerCase();
    if (!input) return '';
    input = input.replace(/^https?:\/\//, '').split('/')[0].split('?')[0];
    input = input.replace(/^www\./, '').replace(/:\d+$/, '');
    if (!input || /\s/.test(input)) return '';
    try {
      const url = new URL(`https://${input}`);
      return (url.hostname || '').replace(/^www\./, '').toLowerCase();
    } catch (_) {
      return '';
    }
  }

  function siteMatches(hostname, siteHostname) {
    const host = normalizeHostname(hostname);
    const site = normalizeHostname(siteHostname);
    if (!host || !site) return false;
    if (host === site || host.endsWith(`.${site}`)) return true;
    // X used to be Twitter; treating the old domain as an alias is useful when
    // someone adds one of them to their Threshold list.
    if (site === 'x.com' && (host === 'twitter.com' || host.endsWith('.twitter.com'))) return true;
    if (site === 'twitter.com' && (host === 'x.com' || host.endsWith('.x.com'))) return true;
    return false;
  }

  function findSite(settings, value) {
    let hostname = '';
    try {
      const url = new URL(value);
      hostname = url.hostname;
    } catch (_) {
      hostname = normalizeHostname(value);
    }
    return (settings.sites || []).find((site) => site.enabled !== false && siteMatches(hostname, site.hostname)) || null;
  }

  function makeSite(value) {
    const hostname = normalizeHostname(value);
    if (!hostname) return null;
    const preset = SITE_PRESETS.find((site) => siteMatches(hostname, site.hostname));
    const label = preset ? preset.label : hostname.replace(/^www\./, '').split('.')[0];
    const colors = ['#b7d7b0', '#d7b98e', '#a9c7d8', '#d2a6c5', '#c4c99a'];
    const colorIndex = Array.from(hostname).reduce((sum, char) => sum + char.charCodeAt(0), 0) % colors.length;
    return {
      hostname,
      label: preset ? preset.label : label.charAt(0).toUpperCase() + label.slice(1),
      color: preset ? preset.color : colors[colorIndex],
      initials: preset ? preset.initials : label.slice(0, 2).toLowerCase(),
      enabled: true,
      limitMinutes: 0
    };
  }

  function sanitizeSettings(input) {
    const source = input && typeof input === 'object' ? input : {};
    const sites = Array.isArray(source.sites) ? source.sites : DEFAULT_SETTINGS.sites;
    const seen = new Set();
    const cleanSites = [];
    sites.forEach((site) => {
      if (!site) return;
      const hostname = normalizeHostname(site.hostname || site);
      if (!hostname || seen.has(hostname)) return;
      seen.add(hostname);
      const made = makeSite(hostname);
      cleanSites.push({
        ...made,
        label: String(site.label || made.label).slice(0, 40),
        color: /^#[0-9a-f]{6}$/i.test(site.color || '') ? site.color : made.color,
        initials: String(site.initials || made.initials).slice(0, 4),
        enabled: site.enabled !== false,
        limitMinutes: Math.round(clamp(site.limitMinutes || 0, 0, 1440))
      });
    });
    return {
      enabled: source.enabled !== false,
      pauseSeconds: Math.round(clamp(source.pauseSeconds ?? DEFAULT_SETTINGS.pauseSeconds, 5, 30)),
      dailyLimitMinutes: Math.round(clamp(source.dailyLimitMinutes ?? DEFAULT_SETTINGS.dailyLimitMinutes, 1, 1440)),
      theme: ['system', 'dark', 'light'].includes(source.theme) ? source.theme : 'dark',
      sites: cleanSites
    };
  }

  function getDayKey(value) {
    const date = value instanceof Date ? value : new Date(value || Date.now());
    if (Number.isNaN(date.getTime())) return getDayKey(new Date());
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function getTodayKey(now) {
    return getDayKey(now || new Date());
  }

  function sessionTime(session) {
    return session.endedAt || session.startedAt || Date.now();
  }

  function sessionMinutes(session) {
    if (Number.isFinite(Number(session.durationMs))) return Number(session.durationMs) / 60000;
    return Number(session.minutes || 0);
  }

  function calculateStats(state, settings, now) {
    const current = now ? new Date(now) : new Date();
    const sessions = Array.isArray(state.sessions) ? state.sessions : [];
    const today = getDayKey(current);
    const todaySessions = sessions.filter((session) => getDayKey(sessionTime(session)) === today);
    const usedMinutes = todaySessions.reduce((sum, session) => sum + sessionMinutes(session), 0);
    const dailyLimit = Number(settings.dailyLimitMinutes) || 30;
    const recent = sessions.filter((session) => {
      const time = new Date(sessionTime(session)).getTime();
      return Number.isFinite(time) && current.getTime() - time <= 14 * 86400000 && current.getTime() >= time;
    });
    const reviewed = recent.filter((session) => ['completed', 'some', 'not'].includes(session.outcome));
    const completed = reviewed.filter((session) => session.outcome === 'completed').length;
    const intentionScore = reviewed.length ? Math.round((completed / reviewed.length) * 100) : 0;

    const byDay = new Map();
    sessions.forEach((session) => {
      const key = getDayKey(sessionTime(session));
      const item = byDay.get(key) || { minutes: 0, visits: 0 };
      item.minutes += sessionMinutes(session);
      item.visits += 1;
      byDay.set(key, item);
    });

    let streak = 0;
    const cursor = new Date(current);
    const todayInfo = byDay.get(today);
    if (!todayInfo || todayInfo.minutes > dailyLimit) cursor.setDate(cursor.getDate() - 1);
    for (let i = 0; i < 365; i += 1) {
      const info = byDay.get(getDayKey(cursor));
      if (!info || info.minutes > dailyLimit) break;
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }

    const week = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const date = new Date(current);
      date.setDate(date.getDate() - offset);
      const key = getDayKey(date);
      week.push({
        key,
        label: date.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2),
        minutes: Math.round((byDay.get(key)?.minutes || 0) * 10) / 10,
        isToday: key === today
      });
    }

    const siteMinutes = (hostname) => sessions
      .filter((session) => getDayKey(sessionTime(session)) === today && siteMatches(session.hostname, hostname))
      .reduce((sum, session) => sum + sessionMinutes(session), 0);

    return {
      today,
      usedMinutes: Math.round(usedMinutes * 10) / 10,
      remainingMinutes: Math.max(0, Math.round((dailyLimit - usedMinutes) * 10) / 10),
      visitsToday: todaySessions.length,
      intentionScore,
      reviewedVisits: reviewed.length,
      streak,
      week,
      siteMinutes,
      dailyLimit
    };
  }

  function remainingForSite(state, settings, site, now) {
    const stats = calculateStats(state, settings, now);
    let remaining = stats.remainingMinutes;
    if (site && Number(site.limitMinutes) > 0) {
      remaining = Math.min(remaining, Math.max(0, site.limitMinutes - stats.siteMinutes(site.hostname)));
    }
    return Math.round(remaining * 10) / 10;
  }

  function formatDuration(minutes) {
    const value = Math.max(0, Number(minutes) || 0);
    if (value < 1) return `${Math.round(value * 60)} sec`;
    if (value < 60) return `${Math.round(value)} min`;
    const hours = Math.floor(value / 60);
    const mins = Math.round(value % 60);
    return mins ? `${hours}h ${mins}m` : `${hours}h`;
  }

  function formatClock(milliseconds) {
    const totalSeconds = Math.max(0, Math.ceil((Number(milliseconds) || 0) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>'"]/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    })[character]);
  }

  function createId() {
    if (root.crypto && typeof root.crypto.randomUUID === 'function') return root.crypto.randomUUID();
    return `threshold-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function sanitizeSession(session) {
    if (!session || typeof session !== 'object') return null;
    const hostname = normalizeHostname(session.hostname);
    if (!hostname) return null;
    const outcome = ['completed', 'some', 'not', 'left_early', 'unanswered'].includes(session.outcome)
      ? session.outcome : 'unanswered';
    return {
      id: String(session.id || createId()),
      hostname,
      siteLabel: String(session.siteLabel || makeSite(hostname)?.label || hostname).slice(0, 40),
      color: /^#[0-9a-f]{6}$/i.test(session.color || '') ? session.color : makeSite(hostname)?.color || '#b7d7b0',
      initials: String(session.initials || makeSite(hostname)?.initials || 'th').slice(0, 4),
      intention: String(session.intention || '').slice(0, 160),
      durationMs: Math.max(0, Number(session.durationMs) || 0),
      startedAt: Number(session.startedAt) || Date.now(),
      endedAt: Number(session.endedAt) || Number(session.startedAt) || Date.now(),
      outcome,
      source: session.source === 'demo' ? 'demo' : 'extension'
    };
  }

  function sanitizeState(input) {
    const source = input && typeof input === 'object' ? input : {};
    const sessions = Array.isArray(source.sessions)
      ? source.sessions.map(sanitizeSession).filter(Boolean).slice(0, 1000)
      : [];
    const active = {};
    if (source.active && typeof source.active === 'object') {
      Object.entries(source.active).forEach(([tabId, session]) => {
        if (!session || !normalizeHostname(session.hostname)) return;
        active[tabId] = {
          ...session,
          id: String(session.id || createId()),
          hostname: normalizeHostname(session.hostname),
          intention: String(session.intention || '').slice(0, 160),
          durationMs: Math.max(1000, Number(session.durationMs) || 60000),
          elapsedMs: Math.max(0, Number(session.elapsedMs) || 0),
          lastActiveAt: Number(session.lastActiveAt) || null,
          reviewPending: Boolean(session.reviewPending),
          reviewSent: Boolean(session.reviewSent),
          startedAt: Number(session.startedAt) || Date.now()
        };
      });
    }
    return {
      settings: sanitizeSettings(source.settings),
      sessions,
      active,
      events: Array.isArray(source.events) ? source.events.slice(-500) : []
    };
  }

  function defaultState() {
    return sanitizeState({ settings: DEFAULT_SETTINGS, sessions: [], active: {}, events: [] });
  }

  root.ThresholdShared = {
    SITE_PRESETS,
    DEFAULT_SETTINGS,
    clone,
    clamp,
    normalizeHostname,
    siteMatches,
    findSite,
    makeSite,
    sanitizeSettings,
    sanitizeState,
    defaultState,
    sanitizeSession,
    getDayKey,
    getTodayKey,
    calculateStats,
    remainingForSite,
    formatDuration,
    formatClock,
    escapeHTML,
    createId
  };
})(typeof self !== 'undefined' ? self : globalThis);
