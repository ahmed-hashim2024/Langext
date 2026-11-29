/* LangExt — background service worker
 * - Seeds default settings on install
 * - Performs translations (avoids page CORS/CSP) with a persistent LRU cache
 */
'use strict';

const DEFAULT_SETTINGS = {
  enabled: true,
  sourceLang: 'en',
  targetLang: 'ar',
  showTranslation: true,
  blurTranslation: false,
  autoPauseHover: false,
  autoStopSentence: true,
  hideNative: true,
  fontScale: 1,
  sidebarOpen: false,
  officialSubs: true,
  clipLead: 1.5,
  seekStep: 5,
  arrowSeek: true
};

chrome.runtime.onInstalled.addListener(async () => {
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, ...(settings || {}) } });
});

/* ------------------------------------------------------------------ */
/* Translation cache (persistent LRU)                                  */
/* ------------------------------------------------------------------ */
const CACHE_KEY = 'tcache';
const CACHE_MAX = 4000;
let cache = null;          // Map<key, result>
let saveTimer = null;
const inflight = new Map(); // key -> Promise

async function getCache() {
  if (cache) return cache;
  const r = await chrome.storage.local.get(CACHE_KEY);
  cache = new Map(Object.entries(r[CACHE_KEY] || {}));
  return cache;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    chrome.storage.local.set({ [CACHE_KEY]: Object.fromEntries(cache) }).catch(() => {});
  }, 1200);
}

async function fetchWithTimeout(url, ms = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { signal: ctrl.signal, credentials: 'omit' });
  } finally {
    clearTimeout(t);
  }
}

async function translateGoogle(text, sl, tl, kind) {
  const p = new URLSearchParams({ client: 'gtx', sl, tl, hl: tl, dj: '1', q: text });
  p.append('dt', 't');
  if (kind === 'word') p.append('dt', 'bd');
  const r = await fetchWithTimeout('https://translate.googleapis.com/translate_a/single?' + p.toString());
  if (!r.ok) throw new Error('Google HTTP ' + r.status);
  const j = await r.json();
  const out = (j.sentences || []).map(s => s.trans || '').join('').trim();
  if (!out) throw new Error('Empty translation');
  const alts = [];
  for (const d of j.dict || []) {
    for (const term of (d.terms || []).slice(0, 4)) {
      if (term && term !== out && !alts.some(a => a.t === term)) alts.push({ pos: d.pos || '', t: term });
    }
  }
  return { text: out, alts: alts.slice(0, 6), src: j.src || sl, provider: 'google' };
}

async function translateMyMemory(text, sl, tl) {
  const src = sl === 'auto' ? 'en' : sl;
  const url = 'https://api.mymemory.translated.net/get?' +
    new URLSearchParams({ q: text.slice(0, 480), langpair: `${src}|${tl}` }).toString();
  const r = await fetchWithTimeout(url);
  if (!r.ok) throw new Error('MyMemory HTTP ' + r.status);
  const j = await r.json();
  const out = (j?.responseData?.translatedText || '').trim();
  if (!out) throw new Error('Empty translation');
  return { text: out, alts: [], src, provider: 'mymemory' };
}

async function translate({ text, sl = 'auto', tl = 'ar', kind = 'sentence' }) {
  text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  if (!text) return { text: '', alts: [] };
  const key = `${kind}|${sl}|${tl}|${text}`;
  const c = await getCache();
  if (c.has(key)) {
    const v = c.get(key);
    c.delete(key); c.set(key, v); // refresh LRU position
    return { ...v, cached: true };
  }
  if (inflight.has(key)) return inflight.get(key);

  const p = (async () => {
    let res;
    try {
      res = await translateGoogle(text, sl, tl, kind);
    } catch (e) {
      res = await translateMyMemory(text, sl, tl);
    }
    c.set(key, res);
    scheduleSave();
    return res;
  })().finally(() => inflight.delete(key));

  inflight.set(key, p);
  return p;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'translate') {
    translate(msg).then(sendResponse, e => sendResponse({ error: String(e?.message || e) }));
    return true;
  }
  if (msg.type === 'clearCache') {
    cache = new Map();
    chrome.storage.local.remove(CACHE_KEY).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'cacheStats') {
    getCache().then(c => sendResponse({ size: c.size }));
    return true;
  }
});
