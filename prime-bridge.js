/* LangExt — Prime Video page-world bridge.
 * Captures the official subtitle track list that the Prime player requests
 * (GetVodPlaybackResources) and the subtitle files it downloads, and hands
 * them to the content script so it can show Amazon's own subtitles in a
 * second language instead of machine translation.
 */
(() => {
  'use strict';
  if (window.__langextPrimeBridge) return;
  window.__langextPrimeBridge = true;

  const SETS = [];
  const PLAYBACK_RE = /PlaybackResources|\/playback\/prs\//i;
  const SUBFILE_RE = /\.(ttml2?|dfxp|vtt)(\?|$)/i;
  const post = msg => window.postMessage({ __langext: msg.type, ...msg }, location.origin);

  function collect(obj, out, path) {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) { for (const x of obj) collect(x, out, path); return; }
    const url = typeof obj.url === 'string' ? obj.url : '';
    if (/^https:\/\//.test(url) && (SUBFILE_RE.test(url) || /subtitle|timedtext/i.test(path))) {
      const type = String(obj.type || obj.subtype || '');
      out.push({
        url,
        lang: String(obj.languageCode || obj.language || obj.languageTag || obj.locale || ''),
        name: String(obj.displayName || obj.name || ''),
        type: /forced|narrative/i.test(path) ? 'forced ' + type : type
      });
    }
    for (const [k, v] of Object.entries(obj)) if (v && typeof v === 'object') collect(v, out, path + '.' + k);
  }

  function handlePlayback(url, text) {
    let j;
    try { j = JSON.parse(text); } catch (_) { return; }
    const found = [];
    collect(j, found, '');
    const tracks = found.filter((t, i) => found.findIndex(x => x.url === t.url) === i);
    if (!tracks.length) return;
    let titleId = '';
    try { const u = new URL(url, location.href); titleId = u.searchParams.get('asin') || u.searchParams.get('titleId') || ''; } catch (_) {}
    SETS.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), titleId, tracks });
    if (SETS.length > 8) SETS.shift();
    post({ type: 'prime-tracks', sets: SETS });
  }

  const ofetch = window.fetch;
  window.fetch = function (input) {
    const p = ofetch.apply(window, arguments);
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || String(input || '');
      if (PLAYBACK_RE.test(url)) p.then(r => r.clone().text()).then(t => handlePlayback(url, t)).catch(() => {});
      else if (SUBFILE_RE.test(url)) post({ type: 'prime-sub-url', url });
    } catch (_) {}
    return p;
  };

  const oopen = XMLHttpRequest.prototype.open;
  const osend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, url) {
    this.__lxUrl = String(url || '');
    return oopen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    const url = this.__lxUrl || '';
    if (PLAYBACK_RE.test(url)) {
      this.addEventListener('load', () => {
        try {
          const t = (this.responseType === '' || this.responseType === 'text') ? this.responseText
            : this.responseType === 'json' ? JSON.stringify(this.response) : null;
          if (t) handlePlayback(url, t);
        } catch (_) {}
      });
    } else if (SUBFILE_RE.test(url)) {
      post({ type: 'prime-sub-url', url });
    }
    return osend.apply(this, arguments);
  };

  window.addEventListener('message', async e => {
    if (e.source !== window || !e.data || typeof e.data !== 'object') return;
    const d = e.data;
    if (d.__langext === 'prime-get') {
      post({ type: 'prime-tracks', sets: SETS });
    } else if (d.__langext === 'prime-fetch' && /^https:\/\//.test(String(d.url))) {
      try {
        const r = await ofetch.call(window, d.url, { credentials: 'omit' });
        post({ type: 'prime-fetched', reqId: d.reqId, ok: r.ok, text: await r.text() });
      } catch (err) {
        post({ type: 'prime-fetched', reqId: d.reqId, ok: false, error: String(err) });
      }
    }
  });
})();
