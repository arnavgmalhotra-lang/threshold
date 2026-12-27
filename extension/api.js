/* A tiny bridge between extension pages and the interactive web preview. */
(function (root) {
  'use strict';
  const isExtension = Boolean(
    root.chrome && root.chrome.runtime && root.chrome.runtime.id &&
    root.chrome.storage && root.chrome.storage.local
  );

  async function request(message) {
    if (isExtension) {
      try {
        return await root.chrome.runtime.sendMessage(message);
      } catch (error) {
        return { ok: false, error: error.message || 'Threshold could not reach its background service.' };
      }
    }
    if (root.ThresholdDemo) return root.ThresholdDemo.request(message);
    return { ok: false, error: 'Preview data is not available.' };
  }

  async function getState() {
    const result = await request({ type: 'GET_STATE' });
    if (result && result.settings) return result;
    if (result && result.state) return result.state;
    return root.ThresholdShared.defaultState();
  }

  async function saveState(state) {
    const result = await request({ type: 'SAVE_STATE', state });
    if (result && result.settings) return result;
    if (result && result.state) return result.state;
    return state;
  }

  async function openPage(path) {
    if (isExtension && root.chrome.tabs) {
      await root.chrome.tabs.create({ url: root.chrome.runtime.getURL(path) });
      return;
    }
    root.open(path, '_blank', 'noopener');
  }

  root.ThresholdAPI = { isExtension, request, getState, saveState, openPage };
})(typeof self !== 'undefined' ? self : globalThis);
