'use strict';

// The service worker only bootstraps the local document. It never fetches a URL.
let creating;
async function ensureDocument() {
  const url = chrome.runtime.getURL('offscreen.html');
  const existing = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url]
  });
  if (!existing.length) {
    await chrome.offscreen.createDocument({
      url, reasons: ['WORKERS'],
      justification: 'Запуск локальной модели в отдельном потоке для всех вкладок YouTube.'
    });
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== 'start' || sender.id !== chrome.runtime.id ||
      sender.origin !== 'https://www.youtube.com' || sender.frameId !== 0) return;
  creating ??= ensureDocument().finally(() => { creating = null; });
  creating.then(() => reply(true), () => reply(false));
  return true;
});
