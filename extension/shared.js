'use strict';

// Also used by the popup and the unit tests. All settings stay in this profile.
const CleanView = (() => {
  const defaults = Object.freeze({
    enabled: true, sensitivity: 65, mode: 'blur', pending: true, reveal: true, stopMotion: true
  });

  function settings(raw) {
    const result = { ...defaults };
    if (!raw) return result;
    for (const key of ['enabled', 'pending', 'reveal', 'stopMotion']) {
      if (typeof raw[key] === 'boolean') result[key] = raw[key];
    }
    if (Number.isInteger(raw.sensitivity)) result.sensitivity = Math.max(0, Math.min(100, raw.sensitivity));
    if (['blur', 'replace', 'hide'].includes(raw.mode)) result.mode = raw.mode;
    return result;
  }

  function thumbnail(source) {
    // Only YouTube's public, static video thumbnails. Never follow arbitrary page links.
    if (typeof source !== 'string' || source.length > 2048) return null;
    let url;
    try { url = new URL(source); } catch { return null; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/^i[1-4]?\.ytimg\.com$/.test(url.hostname) ||
        !/^\/vi(?:_webp|_live|_webp_live)?\/[\w-]{11}\/[\w.-]{1,96}\.(?:jpe?g|webp|avif)$/i.test(url.pathname)) return null;
    url.hash = '';
    return url.href;
  }

  // A sensitivity value is a threshold control, not a probability estimate.
  function blocked(score, sensitivity) {
    return Number.isFinite(score) && score >= 7.8 - sensitivity * 0.10;
  }

  return { defaults, settings, thumbnail, blocked };
})();
