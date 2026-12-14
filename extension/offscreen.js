'use strict';

const scores = new Map();
const tasks = new Map();
let worker;
let idleTimer;
let watchdog;

function stop() {
  clearTimeout(watchdog);
  clearTimeout(idleTimer);
  worker?.terminate();
  worker = null;
  for (const { resolve } of tasks.values()) resolve({ error: 'model' });
  tasks.clear();
}

function armWatchdog() {
  clearTimeout(watchdog);
  if (tasks.size) watchdog = setTimeout(stop, 15000);
}

function start() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(stop, 300000);
  if (worker) return;
  worker = new Worker('inference.mjs', { type: 'module' });
  worker.onerror = stop;
  worker.onmessage = ({ data }) => {
    if (data.fatal) return stop();
    const resolve = tasks.get(data.key)?.resolve;
    if (!resolve) return;
    tasks.delete(data.key);
    armWatchdog();
    if (Number.isFinite(data.score)) {
      if (scores.size >= 3000) scores.delete(scores.keys().next().value);
      scores.set(data.key, data.score);
    }
    resolve(data);
  };
}

async function analyze(bytes) {
  // Hash actual compressed pixels. A new thumbnail for the same video is a cache miss.
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const key = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
  if (scores.has(key)) return { score: scores.get(key), cached: true };
  if (tasks.has(key)) return tasks.get(key).promise;
  if (tasks.size >= 24) return { error: 'busy' };
  start();
  const { promise, resolve } = Promise.withResolvers();
  tasks.set(key, { promise, resolve });
  if (tasks.size === 1) armWatchdog();
  worker.postMessage({ key, bytes }, [bytes]);
  return promise;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.origin !== 'https://www.youtube.com' ||
      sender.frameId !== 0) return;
  if (message?.type === 'warm') {
    start();
    reply(true);
    return;
  }
  if (message?.type !== 'analyze') return;
  const bytes = message.bytes;
  if (!(bytes instanceof ArrayBuffer) || !bytes.byteLength || bytes.byteLength > 2 ** 21) {
    reply({ error: 'image' });
    return;
  }
  analyze(bytes).then(reply, () => reply({ error: 'model' }));
  return true;
});
