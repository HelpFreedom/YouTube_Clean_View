'use strict';

(() => {
  const outer = 'ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ' +
    'ytd-playlist-video-renderer, ytd-grid-video-renderer, ytd-playlist-renderer, ' +
    'ytd-compact-playlist-renderer, ytd-radio-renderer, ytd-grid-playlist-renderer, ' +
    'ytd-reel-item-renderer, ytd-playlist-panel-video-renderer, ytd-compact-radio-renderer';
  const inner = 'yt-lockup-view-model, yt-shorts-lockup-view-model, ytm-shorts-lockup-view-model, ' +
    'ytm-shorts-lockup-view-model-v2, .yt-lockup-view-model, .shortsLockupViewModelHost';
  const boxes = 'yt-thumbnail-view-model, ytd-thumbnail, .ytThumbnailViewModelImage, ' +
    '.shortsLockupViewModelHostThumbnailContainer, a#thumbnail, a[href^="/watch"], ' +
    'a[href^="/shorts/"], a[href^="/playlist"]';
  const tracked = new Map();
  const cache = new Map();
  const waiting = new Set();
  let config = CleanView.defaults;
  let boot;
  let active = 0;
  let initialized = false;

  async function send(message) {
    let timer;
    try {
      return await Promise.race([
        chrome.runtime.sendMessage(message),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Timeout')), 20000); })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  function warmup() {
    boot ??= send({ type: 'start' }).then(async ok => {
      if (!ok || !await send({ type: 'warm' })) throw new Error('Worker unavailable');
    }).catch(error => {
      boot = null;
      throw error;
    });
    return boot;
  }

  // Fetch within the page's normal CORS restrictions, never with account credentials.
  async function readThumbnail(url, signal) {
    const response = await fetch(url, {
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
    });
    const limit = 2 ** 21;
    if (!response.ok || !/^image\/(jpeg|webp|avif)(;|$)/i.test(response.headers.get('content-type')) ||
        Number(response.headers.get('content-length')) > limit) throw new Error('Unsupported thumbnail');
    const reader = response.body.getReader();
    const parts = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new Error('Thumbnail too large');
      }
      parts.push(value);
    }
    return new Blob(parts).arrayBuffer();
  }

  function resetCard(item) {
    item.cover?.remove();
    item.cover = null;
    item.card.removeAttribute('data-ycv-hidden');
    item.card.removeAttribute('data-ycv-still');
    item.card.removeAttribute('data-ycv-covered');
    item.box.removeAttribute('data-ycv-box');
    item.box.removeAttribute('data-ycv-relative');
    item.img.removeAttribute('data-ycv-filter');
  }

  function draw(item) {
    const { img, card, box, score, error } = item;
    const pending = score == null && !error && !item.revealed;
    const blocked = config.enabled && !item.revealed && CleanView.blocked(score, config.sensitivity);
    const mode = blocked ? config.mode : error && config.pending && !item.revealed ? 'error' : 'pass';
    const state = [mode, config.stopMotion, config.reveal, pending, config.pending].join();
    if (item.state === state && (!item.cover || item.cover.isConnected)) return;
    item.state = state;
    resetCard(item);
    img.toggleAttribute('data-ycv-ready', !pending || !config.pending);
    img.toggleAttribute('data-ycv-checking', pending && config.pending);
    const covered = blocked || (pending && config.pending) || mode === 'error';
    card.toggleAttribute('data-ycv-covered', covered);
    card.toggleAttribute('data-ycv-still', config.stopMotion && covered);
    if (mode === 'pass') return;
    if (mode === 'hide') {
      card.setAttribute('data-ycv-hidden', '');
      return;
    }
    img.dataset.ycvFilter = mode === 'blur' ? 'blur' : 'replace';
    if (getComputedStyle(box).position === 'static') box.setAttribute('data-ycv-relative', '');
    box.setAttribute('data-ycv-box', '');
    const cover = document.createElement('div');
    cover.className = 'ycv-cover';
    cover.textContent = error ? 'Не удалось проверить' : 'Превью скрыто';
    if (config.reveal) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Показать';
      button.addEventListener('click', event => {
        event.stopPropagation();
        event.preventDefault();
        if (!event.isTrusted || tracked.get(img) !== item) return;
        item.revealed = true;
        draw(item);
        updateHover();
      });
      cover.append(button);
    }
    box.append(cover);
    item.cover = cover;
  }

  function untrack(item) {
    if (!item) return;
    waiting.delete(item);
    item.controller?.abort();
    observer.unobserve(item.img);
    tracked.delete(item.img);
    resetCard(item);
    item.img.removeAttribute('data-ycv-checking');
    item.img.removeAttribute('data-ycv-ready');
  }

  function sourceOf(img) {
    const responsive = img.srcset || img.parentElement?.localName === 'picture';
    return CleanView.thumbnail(responsive && img.currentSrc ? img.currentSrc : img.src);
  }

  function track(img) {
    const old = tracked.get(img);
    const url = sourceOf(img);
    const box = img.closest(boxes);
    const card = img.closest(outer) || img.closest(inner) || box;
    if (!config.enabled || !url || !box || !card || !img.isConnected ||
        img.closest('#movie_player, ytd-video-preview, ytd-moving-thumbnail-renderer, #avatar')) {
      untrack(old);
      if (img.isConnected && box) img.setAttribute('data-ycv-ready', '');
      return;
    }
    if (old?.url === url && old.box === box && old.card === card) {
      if (old.cover && !old.cover.isConnected) draw(old);
      return;
    }
    untrack(old);
    const entry = cache.get(url);
    const score = entry && entry.until > Date.now() ? entry.score : undefined;
    const item = { img, box, card, url, score };
    tracked.set(img, item);
    draw(item);
    if (score == null) observer.observe(img);
  }

  async function analyze(item) {
    const { img, url } = item;
    const controller = item.controller = new AbortController();
    try {
      const [, bytes] = await Promise.all([warmup(), readThumbnail(url, controller.signal)]);
      if (controller.signal.aborted || !item.near || !img.isConnected) return;
      item.inference = true;
      const result = await send({ type: 'analyze', bytes });
      if (!Number.isFinite(result?.score)) throw new Error('No classification');
      item.score = result.score;
      if (!url.includes('_live')) {
        if (cache.size >= 1500) cache.delete(cache.keys().next().value);
        cache.set(url, { score: item.score, until: Date.now() + 600000 });
      }
    } catch {
      if (controller.signal.aborted) {
        if (item.near && tracked.get(img) === item) waiting.add(item);
        return;
      }
      boot = null;
      item.error = true;
    } finally {
      item.controller = null;
      item.inference = false;
    }
    if (tracked.get(img) !== item || !img.isConnected) return;
    if (sourceOf(img) !== url) return track(img);
    observer.unobserve(img);
    draw(item);
    updateHover();
  }

  function pump() {
    if (document.hidden || !config.enabled) return;
    while (active < 3 && waiting.size) {
      // Prefer the actual viewport to the small look-ahead area.
      let next;
      for (const item of waiting) {
        next ??= item;
        const rect = item.img.getBoundingClientRect();
        if (rect.bottom > 0 && rect.top < innerHeight) { next = item; break; }
      }
      waiting.delete(next);
      if (!next.near || !next.img.isConnected || next.controller) continue;
      active++;
      analyze(next).finally(() => { active--; pump(); });
    }
  }

  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const item = tracked.get(target);
      if (!item || item.score != null || item.error) continue;
      item.near = isIntersecting;
      if (!isIntersecting && !item.inference) item.controller?.abort();
      if (isIntersecting && !item.controller) waiting.add(item);
      else waiting.delete(item);
    }
    pump();
  }, { rootMargin: '240px 0px 650px' });

  function scan(node) {
    if (node instanceof HTMLImageElement) track(node);
    else node.querySelectorAll('img[src*=".ytimg.com/vi"],img[srcset*=".ytimg.com/vi"]').forEach(track);
  }

  const mutations = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') {
        const node = record.target;
        const img = node instanceof HTMLSourceElement ? node.closest('picture')?.querySelector('img') : node;
        if (!(img instanceof HTMLImageElement)) continue;
        // During srcset changes currentSrc can still refer to the previous
        // bitmap. Keep the cover until the new source has actually loaded.
        if (!img.complete && (img.srcset || img.closest('picture')) && img.closest(boxes)) {
          untrack(tracked.get(img));
          img.removeAttribute('data-ycv-ready');
        } else track(img);
        continue;
      }
      for (const node of record.removedNodes) {
        if (node.nodeType !== 1 || node.isConnected) continue;
        if (node instanceof HTMLImageElement) untrack(tracked.get(node));
        else node.querySelectorAll('img').forEach(img => untrack(tracked.get(img)));
      }
      for (const node of record.addedNodes) {
        if (node.nodeType === 1 && node.isConnected) scan(node);
      }
    }
  });

  function updateHover() {
    document.documentElement?.toggleAttribute('data-ycv-hover',
      !!document.querySelector('[data-ycv-still]:hover'));
  }

  function apply(raw) {
    const previous = config;
    config = CleanView.settings(raw);
    document.documentElement?.toggleAttribute('data-ycv-open', !config.enabled || !config.pending);
    if (!config.enabled) {
      mutations.disconnect();
      for (const item of tracked.values()) untrack(item);
    } else if (!initialized || !previous.enabled) {
      mutations.observe(document, {
        subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcset']
      });
      warmup().catch(() => {});
      scan(document);
    } else {
      for (const item of tracked.values()) draw(item);
    }
    initialized = true;
    updateHover();
  }

  document.addEventListener('visibilitychange', pump);
  document.addEventListener('load', event => {
    if (config.enabled && initialized && event.target instanceof HTMLImageElement) track(event.target);
  }, true);
  document.addEventListener('pointerover', event => {
    document.documentElement?.toggleAttribute('data-ycv-hover',
      !!event.target.closest?.('[data-ycv-still]'));
  }, true);
  document.addEventListener('pointerout', event => {
    if (!event.relatedTarget) document.documentElement?.removeAttribute('data-ycv-hover');
  }, true);
  for (const event of ['mouseover', 'mouseenter', 'pointerenter']) {
    document.addEventListener(event, e => {
      if (e.target.closest?.('[data-ycv-still]')) e.stopPropagation();
    }, true);
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== 'stats' || sender.id !== chrome.runtime.id) return;
    let done = 0, hidden = 0, errors = 0;
    for (const item of tracked.values()) {
      if (item.error) errors++;
      if (!Number.isFinite(item.score)) continue;
      done++;
      if (!item.revealed && CleanView.blocked(item.score, config.sensitivity)) hidden++;
    }
    reply({ done, hidden, errors, pending: waiting.size + active });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.options) apply(changes.options.newValue);
  });
  chrome.storage.local.get('options').then(({ options }) => {
    if (!initialized) apply(options);
  }).catch(() => {
    if (!initialized) apply(CleanView.defaults);
  });
  document.addEventListener('DOMContentLoaded', () => {
    document.documentElement.toggleAttribute('data-ycv-open', !config.enabled || !config.pending);
  }, { once: true });
})();
