import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { scoreImage } from '../extension/score.mjs';

const read = file => readFileSync(new URL('../extension/' + file, import.meta.url), 'utf8');
const filter = runInNewContext(read('shared.js') + '\nCleanView;', { URL });
const prompts = JSON.parse(read('model/prompts.json'));
const sample = '/vi/aqz-KE-bpKQ/hq720_custom_1.jpg';

test('Manifest restricts injection, storage and remote code', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.permissions.sort(), ['offscreen', 'storage']);
  assert.equal(m.host_permissions, undefined);
  assert.equal(m.externally_connectable, undefined);
  assert.equal(m.web_accessible_resources, undefined);
  assert.equal(m.message_serialization, 'structured_clone');
  assert.deepEqual(m.content_scripts.map(s => s.matches), [['https://www.youtube.com/*']]);
  assert.equal(m.content_scripts[0].run_at, 'document_start');
  assert.match(m.content_security_policy.extension_pages, /connect-src 'self';/);
  assert.doesNotMatch(m.content_security_policy.extension_pages, /'unsafe-eval'|'unsafe-inline'|https?:/);
});

test('Supports JPEG, Shorts, custom versions, WebP and numbered hosts', () => {
  for (const path of [sample, '/vi_webp/aqz-KE-bpKQ/oar2.webp', '/vi/aqz-KE-bpKQ/hqdefault_live.jpg']) {
    const url = 'https://i2.ytimg.com' + path + '?sqp=a-b&rs=test';
    assert.equal(filter.thumbnail(url + '#x'), url);
  }
});

test('Refuses non-thumbnail hosts, schemes, paths, ambiguous or oversized URLs', () => {
  for (const origin of ['http://i.ytimg.com', 'https://i.ytimg.com.evil.invalid', 'https://i.ytimg.com:8081',
    'https://user@i.ytimg.com', 'https://i.ytimg.com@invalid.invalid', 'https://ytimg.com', 'data:', 'file://']) {
    assert.equal(filter.thumbnail(origin + sample), null);
  }
  for (const path of ['/vi/bad/1.jpg', '/vi/aqz-KE-bpKQ/..%2Fabc.jpg', '/vi/aqz-KE-bpKQ/file.svg',
    '/avatar/aqz-KE-bpKQ/image.jpg', sample + '?' + 'x'.repeat(2050)]) {
    assert.equal(filter.thumbnail('https://i.ytimg.com' + path), null);
  }
});

test('Configuration validates types and restores reversible defaults', () => {
  assert.equal(filter.settings({ sensitivity: -1 }).sensitivity, 0);
  assert.equal(filter.settings({ sensitivity: 110 }).sensitivity, 100);
  const raw = filter.settings({ mode: 'html', pending: 'false', enabled: 0, sensitivity: NaN });
  assert.deepEqual({ ...raw }, { ...filter.defaults });
  for (const mode of ['blur', 'hide', 'replace']) assert.equal(filter.settings({ mode }).mode, mode);
});

test('Sensitivity is monotonic, live and independent of embeddings', () => {
  for (let i = -30; i <= 80; i++) {
    let hit = false;
    for (let s = 0; s <= 100; s++) {
      const next = filter.blocked(i / 10, s);
      if (hit) assert.ok(next);
      hit = next;
    }
  }
  assert.equal(filter.blocked(1.6, 65), true);
  assert.equal(filter.blocked(1.6, 55), false);
  for (const x of [undefined, null, NaN, Infinity]) assert.equal(filter.blocked(x, 100), false);
});

test('Finite normalized text embeddings, positive and negative signals', () => {
  for (const rows of Object.values(prompts)) {
    assert.ok(rows.length >= 3);
    for (const row of rows) {
      assert.equal(row.length, 512);
      assert.ok(Math.abs(Math.hypot(...row) - 1) < 1e-5);
    }
  }
  for (const [group, rows] of Object.entries(prompts)) {
    for (const row of rows) {
      assert.equal(filter.blocked(scoreImage(row, prompts), 65), group !== 'ordinary');
    }
  }
  assert.throws(() => scoreImage(Array(512).fill(0), prompts));
  assert.throws(() => scoreImage([Infinity], prompts));
});
