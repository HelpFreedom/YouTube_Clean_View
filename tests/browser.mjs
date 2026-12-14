import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { EventEmitter, once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

export async function chrome(test, live = false) {
  const profile = await mkdtemp(join(tmpdir(), 'clean-view-test-'));
  const browser = spawn('google-chrome-stable', [
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-sync', '--disable-component-update',
    '--disable-default-apps', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
    '--user-data-dir=' + profile, '--window-size=1360,940',
    ...live ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server'],
    'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const events = new EventEmitter();
  for (const pipe of browser.stdio.slice(3)) pipe.on("error", () => {});
  let id = 0;
  const pending = new Map();
  const exited = once(browser, 'exit');
  let stderr = '';
  browser.stderr.on('data', data => { stderr = (stderr + data).slice(-2000); });
  browser.on('exit', () => {
    for (const { reject } of pending.values()) reject(new Error(stderr || 'Chrome stopped'));
  });
  function send(method, params = {}, sessionId) {
    if (browser.exitCode !== null) throw new Error(stderr);
    const request = Promise.withResolvers();
    pending.set(++id, request);
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    return request.promise;
  }
  let buffer = '';
  browser.stdio[4].setEncoding('utf8').on('data', chunk => {
    const parts = (buffer + chunk).split('\0');
    buffer = parts.pop();
    for (const part of parts) {
      const msg = JSON.parse(part);
      const request = pending.get(msg.id);
      if (request) {
        pending.delete(msg.id);
        if (msg.error) request.reject(new Error(msg.error.message));
        else request.resolve(msg.result);
      } else events.emit(msg.method, msg.params, msg.sessionId);
    }
  });

  async function attach(targetId) {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    await call('Runtime.enable');
    return {
      call,
      async evaluate(expression) {
        const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      }
    };
  }
  const timer = setTimeout(() => browser.kill(), 120000);
  try {
    const { id } = await send('Extensions.loadUnpacked', { path: resolve('extension') });
    const tab = await attach((await send('Target.createTarget', { url: 'about:blank' })).targetId);
    await test({ tab, id, events, send, attach });
  } finally {
    clearTimeout(timer);
    if (browser.exitCode === null && !browser.signalCode) await send('Browser.close').catch(() => {});
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function waitFor(fn, timeout = 15000) {
  const start = Date.now();
  do {
    const value = await fn();
    if (value) return value;
    await sleep(40);
  } while (Date.now() - start < timeout);
  throw new Error('Timeout: ' + String(fn).slice(0, 240));
}
