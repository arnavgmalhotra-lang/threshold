const test = require('node:test');
const assert = require('node:assert/strict');

require('../extension/shared.js');
const S = globalThis.ThresholdShared;

test('normalizes site addresses without losing subdomains', () => {
  assert.equal(S.normalizeHostname('https://www.Instagram.com/some/path'), 'instagram.com');
  assert.equal(S.normalizeHostname('m.youtube.com'), 'm.youtube.com');
  assert.equal(S.normalizeHostname('not a site'), '');
});

test('matches a site and its subdomains, but not lookalike domains', () => {
  assert.equal(S.siteMatches('www.youtube.com', 'youtube.com'), true);
  assert.equal(S.siteMatches('m.youtube.com', 'youtube.com'), true);
  assert.equal(S.siteMatches('notyoutube.com', 'youtube.com'), false);
  assert.equal(S.siteMatches('twitter.com', 'x.com'), true);
});

test('sanitizes settings and retains per-site switches and limits', () => {
  const settings = S.sanitizeSettings({
    enabled: true,
    pauseSeconds: 100,
    dailyLimitMinutes: 0,
    sites: [{ hostname: 'www.example.com', label: 'Example', enabled: false, limitMinutes: 12 }]
  });
  assert.equal(settings.pauseSeconds, 30);
  assert.equal(settings.dailyLimitMinutes, 1);
  assert.equal(settings.sites[0].hostname, 'example.com');
  assert.equal(settings.sites[0].enabled, false);
  assert.equal(settings.sites[0].limitMinutes, 12);
  assert.equal(S.findSite(settings, 'https://example.com'), null);
});

test('calculates daily usage, remaining time, and intention score', () => {
  const now = new Date(2026, 11, 27, 12, 0, 0);
  const state = S.sanitizeState({
    settings: { ...S.DEFAULT_SETTINGS, dailyLimitMinutes: 30 },
    sessions: [
      { hostname: 'instagram.com', intention: 'Reply', durationMs: 10 * 60000, startedAt: now.getTime() - 60000, endedAt: now.getTime(), outcome: 'completed' },
      { hostname: 'youtube.com', intention: 'Watch', durationMs: 5 * 60000, startedAt: now.getTime() - 60000, endedAt: now.getTime(), outcome: 'some' },
      { hostname: 'reddit.com', intention: 'Read', durationMs: 60000, startedAt: now.getTime() - 86400000, endedAt: now.getTime() - 86400000, outcome: 'not' }
    ]
  });
  const stats = S.calculateStats(state, state.settings, now);
  assert.equal(stats.usedMinutes, 15);
  assert.equal(stats.remainingMinutes, 15);
  assert.equal(stats.visitsToday, 2);
  assert.equal(stats.intentionScore, 33);
});

test('per-site limits further constrain the shared remaining budget', () => {
  const now = new Date(2026, 11, 27, 12, 0, 0);
  const settings = S.sanitizeSettings({
    dailyLimitMinutes: 30,
    sites: [{ hostname: 'instagram.com', limitMinutes: 8 }]
  });
  const state = S.sanitizeState({
    settings,
    sessions: [{ hostname: 'instagram.com', durationMs: 5 * 60000, startedAt: now.getTime(), endedAt: now.getTime(), outcome: 'completed' }]
  });
  assert.equal(S.remainingForSite(state, settings, settings.sites[0], now), 3);
});

test('state sanitization keeps active visits separate from journal entries', () => {
  const state = S.sanitizeState({
    active: { 7: { hostname: 'x.com', intention: 'Check a message', durationMs: 60000, elapsedMs: 1000 } },
    sessions: [{ hostname: 'x.com', durationMs: 1000, outcome: 'completed' }]
  });
  assert.equal(state.active[7].hostname, 'x.com');
  assert.equal(state.sessions.length, 1);
  assert.equal(state.active[7].reviewPending, false);
});
