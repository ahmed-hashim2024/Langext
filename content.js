/* LangExt — content script
 * Dual subtitles, click-to-save words, Shadow-DOM sidebar, smart resume,
 * deep-link seeking, keyboard shortcuts. Runs at document_start.
 */
(() => {
  'use strict';
  if (window.__langextLoaded) return;
  window.__langextLoaded = true;

  /* ================================================================ */
  /* Settings & utils                                                  */
  /* ================================================================ */
  const DEFAULTS = {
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
  let settings = { ...DEFAULTS };

  const PENDING_TTL = 10 * 60 * 1000;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const round2 = n => Math.round(n * 100) / 100;
  const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const normText = s => String(s || '')
    .replace(/[​‎‏]/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();

  function fmt(t) {
    t = Math.max(0, Math.floor(Number(t) || 0));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
  }

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : String(kid));
    }
    return el;
  }

  const alive = () => { try { return !!chrome.runtime?.id; } catch (_) { return false; } };

  async function sendMsg(msg) {
    if (!alive()) throw new Error('Extension was reloaded — refresh this page.');
    return chrome.runtime.sendMessage(msg);
  }

  /* ================================================================ */
  /* Platform adapters                                                  */
  /* ================================================================ */
  const textOf = sel => (document.querySelector(sel)?.innerText || '').trim();
  const readLines = sel => [...document.querySelectorAll(sel)].map(e => e.innerText).join('\n');

  function largestVideo(list) {
    let best = null, bestA = 0;
    for (const v of list) {
      const r = v.getBoundingClientRect();
      const a = r.width * r.height;
      if (r.width > 80 && r.height > 45 && a > bestA) { best = v; bestA = a; }
    }
    return best;
  }

  const ADAPTERS = [
    {
      id: 'youtube', name: 'YouTube',
      match: () => /(^|\.)youtube\.com$/.test(location.hostname),
      getVideo: () => largestVideo(document.querySelectorAll('#movie_player video, video.html5-main-video')),
      getContainer: v => v.closest('#movie_player') || v.closest('.html5-video-player') || v.parentElement,
      readCaption() {
        const lines = document.querySelectorAll('#movie_player .ytp-caption-window-container .caption-visual-line');
        if (lines.length) return [...lines].map(l => l.innerText).join('\n');
        return readLines('#movie_player .ytp-caption-segment');
      },
      urlId() {
        const u = new URL(location.href);
        return u.searchParams.get('v') ||
          (u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{6,})/) || [])[1] || null;
      },
      getInfo() {
        const id = this.urlId();
        if (!id) return null;
        const title = textOf('ytd-watch-metadata h1, #title h1') || document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/, '');
        return { key: 'yt:' + id, url: `https://www.youtube.com/watch?v=${id}`, title, ep: '' };
      }
    },
    {
      id: 'netflix', name: 'Netflix',
      match: () => /(^|\.)netflix\.com$/.test(location.hostname),
      getVideo: () => largestVideo(document.querySelectorAll('.watch-video video, video')),
      getContainer: v => v.closest('.watch-video--player-view') || v.closest('.watch-video') || v.parentElement,
      readCaption: () => readLines('.player-timedtext .player-timedtext-text-container'),
      urlId: () => (location.pathname.match(/\/watch\/(\d+)/) || [])[1] || null,
      getInfo() {
        const id = this.urlId();
        if (!id) return null;
        const el = document.querySelector('[data-uia="video-title"]');
        let title = '';
        if (el) {
          title = [...el.querySelectorAll('h4, span')].map(e => e.innerText.trim()).filter(Boolean).join(' · ') || el.innerText.trim();
        }
        return { key: 'nf:' + id, url: `https://www.netflix.com/watch/${id}`, title: title || '', ep: '' };
      },
      seek(v, t) {
        if (document.documentElement.dataset.langextBridge === '1') {
          window.dispatchEvent(new CustomEvent('langext-seek', { detail: Math.round(Math.max(0, t) * 1000) }));
        } else {
          v.currentTime = Math.max(0, t);
        }
      }
    },
    {
      id: 'prime', name: 'Prime Video',
      match: () => /(^|\.)primevideo\.com$/.test(location.hostname) || /(^|\.)amazon\./.test(location.hostname),
      offset: 0, samples: [], lastInd: '',
      getVideo: () => largestVideo(document.querySelectorAll('.webPlayerSDKContainer video, #dv-web-player video, video')),
      getContainer: v => v.closest('.webPlayerSDKContainer') || v.closest('#dv-web-player') || v.parentElement,
      readCaption: () => readLines('.atvwebplayersdk-captions-text'),
      // Prime's player re-pauses <video>.play() calls it didn't start itself,
      // so resume through its own keyboard shortcut (Space).
      play(v) {
        if (!v.paused) return;
        const target = v.closest('#dv-web-player') || v.closest('.webPlayerSDKContainer') || document.body;
        for (const type of ['keydown', 'keyup']) {
          target.dispatchEvent(new KeyboardEvent(type, { key: ' ', code: 'Space', keyCode: 32, which: 32, bubbles: true, cancelable: true }));
        }
        setTimeout(() => { if (v.paused) v.play()?.catch(() => {}); }, 450);
      },
      urlId() {
        const m = location.pathname.match(/\/(?:detail|dp)\/([A-Za-z0-9]{6,})/);
        return m ? m[1] : location.pathname;
      },
      getInfo() {
        const ep = textOf('.atvwebplayersdk-subtitle-text');
        // Give the player a moment to render the episode label so a series
        // episode doesn't get stored under the season-level key.
        if (!ep && Date.now() - state.videoSince < 4000) return null;
        const show = textOf('.atvwebplayersdk-title-text') ||
          document.title.replace(/^Prime Video:\s*/i, '').replace(/\s*[-|]\s*Prime Video$/i, '');
        return {
          key: 'pv:' + this.urlId() + (ep ? '|' + ep : ''),
          url: location.origin + location.pathname,
          title: ep ? `${show} — ${ep}` : show,
          ep
        };
      },
      // Prime's <video> timeline can be offset from the displayed time.
      // Calibrate against the on-screen time indicator ("12:03 / 45:00").
      tick(v) {
        if (this.trackLocked) return; // official-track sync is more precise
        const t = textOf('.atvwebplayersdk-timeindicator-text');
        const m = t.match(/^(?:(\d+):)?(\d+):(\d+)/);
        if (!m || v.paused || v.seeking) { this.lastInd = t; return; }
        if (this.lastInd && t !== this.lastInd) {
          const disp = (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]);
          const s = v.currentTime - disp;
          if (Math.abs(s) < 3600) {
            this.samples.push(s);
            if (this.samples.length > 8) this.samples.shift();
            const mn = Math.min(...this.samples), mx = Math.max(...this.samples);
            if (this.samples.length >= 3 && mx - mn < 1.5) this.offset = Math.abs(mn) < 0.75 ? 0 : mn;
          }
        }
        this.lastInd = t;
      }
    }
  ];

  /* ================================================================ */
  /* State                                                              */
  /* ================================================================ */
  const state = {
    adapter: null, video: null, container: null, host: null, shadow: null, ui: {},
    observer: null, info: null, key: null, episode: null,
    current: null, cues: [], lastCaptionRaw: null, lastCaptionSeen: 0, captionsDetected: false,
    lock: null, stored: null, resumeCheckAt: 0, pendingSeek: null, seekBusy: false,
    stopAt: null, ownSeekUntil: 0, hoverPaused: false, tipOpen: false, tipToken: null,
    lastProgressSave: 0, videoSince: 0, writeChain: Promise.resolve(),
    resolved: new Map(), inflight: new Map(), failed: new Map(), trTimer: null, toastT: null,
    listeners: null, playingId: null, lastSeekAt: 0
  };

  const getTime = () => state.video ? state.video.currentTime - (state.adapter.offset || 0) : 0;

  function seekTo(t) {
    const v = state.video;
    if (!v) return;
    state.ownSeekUntil = Date.now() + 1500;
    t = Math.max(0, t);
    if (state.adapter.seek) state.adapter.seek(v, t + (state.adapter.offset || 0));
    else v.currentTime = t + (state.adapter.offset || 0);
  }

  const play = () => {
    const v = state.video;
    if (!v) return;
    if (state.adapter?.play) state.adapter.play(v);
    else v.play()?.catch(() => {});
  };
  const pause = () => { try { state.video?.pause(); } catch (_) {} };

  /* ================================================================ */
  /* Deep links (#langext_time=125)                                     */
  /* ================================================================ */
  function captureHash() {
    const hash = location.hash || '';
    if (!hash.includes('langext_time=')) return;
    const p = new URLSearchParams(hash.slice(1));
    const time = parseFloat(p.get('langext_time'));
    if (!Number.isFinite(time) || time < 0) return;
    const adapter = ADAPTERS.find(a => a.match());
    const pending = {
      time,
      ep: p.get('langext_ep') || '',
      uid: adapter ? adapter.urlId() : null,
      created: Date.now()
    };
    state.pendingSeek = pending;
    try { chrome.storage.local.set({ pendingSeek: pending }); } catch (_) {}
    try { history.replaceState(history.state, '', location.href.split('#')[0]); } catch (_) {}
  }

  function clearPending() {
    state.pendingSeek = null;
    try { chrome.storage.local.remove('pendingSeek'); } catch (_) {}
  }

  async function seekVerified(t, tries = 4) {
    for (let i = 0; i < tries; i++) {
      if (!state.video) return false;
      seekTo(t);
      await sleep(700);
      if (Math.abs(getTime() - t) < 2.5) return true;
    }
    return false;
  }

  function tryPendingSeek() {
    const p = state.pendingSeek;
    if (Date.now() - p.created > PENDING_TTL) return clearPending();
    if (p.uid && p.uid !== state.adapter.urlId()) return;              // wrong page, wait
    if (p.ep && state.info?.ep && norm(p.ep) !== norm(state.info.ep)) return; // wrong episode
    state.seekBusy = true;
    clearPending();
    seekVerified(p.time).then(ok => {
      state.seekBusy = false;
      state.resumeCheckAt = Date.now() + 800;
      toast(ok ? `🔗 Jumped to ${fmt(p.time)}` : 'Could not jump to the linked moment');
    });
  }

  /* ================================================================ */
  /* Storage                                                            */
  /* ================================================================ */
  function persistEpisode() {
    const ep = state.episode;
    if (!ep) return;
    ep.updated = Date.now();
    const k = 'vocab:' + ep.key;
    const snapshot = JSON.parse(JSON.stringify(ep));
    state.writeChain = state.writeChain
      .then(() => snapshot.words.length ? chrome.storage.local.set({ [k]: snapshot }) : chrome.storage.local.remove(k))
      .catch(e => console.warn('[LangExt] save failed', e));
  }

  function saveProgress() {
    if (!state.key || !state.video || !alive()) return;
    const time = state.lock ? state.lock.time : getTime();
    if (!(time > 3)) return;
    const v = state.video;
    state.lastProgressSave = Date.now();
    chrome.storage.local.set({
      ['progress:' + state.key]: {
        time: round2(time),
        duration: Number.isFinite(v.duration) ? round2(v.duration - (state.adapter.offset || 0)) : null,
        updated: Date.now(),
        title: state.info?.title || '',
        url: state.info?.url || '',
        ep: state.info?.ep || ''
      }
    }).catch(() => {});
  }

  async function loadEpisode(info) {
    if (state.key) saveProgress();
    state.key = info.key;
    state.info = { ...info };
    state.current = null;
    state.cues = [];
    state.lock = null;
    state.stopAt = null;
    state.lastCaptionRaw = null;
    state.captionsDetected = false;
    state.episode = { key: info.key, url: info.url, title: info.title, ep: info.ep || '', words: [], created: Date.now(), updated: 0 };
    state.stored = null;
    state.resumeCheckAt = Date.now() + 2500;
    resetOfficial();
    if (state.adapter?.id === 'prime') window.postMessage({ __langext: 'prime-get' }, location.origin);
    renderAll();

    const k = 'vocab:' + info.key, pk = 'progress:' + info.key;
    const r = await chrome.storage.local.get([k, pk]);
    if (state.key !== info.key) return;
    if (r[k]) {
      const stored = r[k];
      const extra = state.episode.words.filter(w => !stored.words.some(x => x.id === w.id));
      stored.words.push(...extra);
      state.episode = stored;
      if (extra.length) persistEpisode();
    }
    state.stored = r[pk] || null;
    renderAll();
  }

  /* ================================================================ */
  /* Translation                                                        */
  /* ================================================================ */
  const trKey = (text, kind) => `${kind}|${settings.sourceLang}|${settings.targetLang}|${text}`;

  function translate(text, kind) {
    const k = trKey(text, kind);
    if (state.resolved.has(k)) return Promise.resolve(state.resolved.get(k));
    if (state.inflight.has(k)) return state.inflight.get(k);
    const p = sendMsg({ type: 'translate', text, kind, sl: settings.sourceLang, tl: settings.targetLang })
      .then(r => {
        if (!r || r.error) throw new Error(r?.error || 'Translation failed');
        state.resolved.set(k, r);
        if (state.resolved.size > 3000) state.resolved.delete(state.resolved.keys().next().value);
        state.failed.delete(k);
        return r;
      })
      .catch(e => { state.failed.set(k, Date.now()); throw e; })
      .finally(() => state.inflight.delete(k));
    state.inflight.set(k, p);
    return p;
  }

  function scheduleTranslate(cue) {
    clearTimeout(state.trTimer);
    const k = trKey(cue.sentence, 'sentence');
    if (state.resolved.has(k)) return renderTrans(cue);
    if (Date.now() - (state.failed.get(k) || 0) < 10000) return;
    state.trTimer = setTimeout(() => {
      translate(cue.sentence, 'sentence')
        .then(() => { if (state.current === cue) renderTrans(cue); })
        .catch(() => {});
    }, 220);
  }

  /* ================================================================ */
  /* Official subtitle tracks (Prime Video)                             */
  /* The page bridge reports every subtitle file the player knows about. */
  /* We find the track matching the on-screen subtitles, take exact cue  */
  /* times from it, and show the official track in the target language. */
  /* ================================================================ */
  const OFF = { sets: [], extra: [], parsed: new Map(), src: null, tgt: null, searching: false, samples: [], status: '', fetchReq: new Map() };

  const mnorm = s => String(s || '').toLowerCase().normalize('NFKD')
    .replace(/[ً-ٰٟـ]/g, '').replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  function langMatch(trackLang, want) {
    const t = String(trackLang || '').toLowerCase().replace('_', '-');
    const w = String(want || '').toLowerCase();
    if (!t || !w || w === 'auto') return false;
    if (w === 'zh-cn') return /^zh/.test(t) && !/hant|tw|hk/.test(t);
    if (w === 'zh-tw') return /^zh-(hant|tw|hk)/.test(t);
    return t.split('-')[0] === w.split('-')[0];
  }

  function detectScript(s) {
    const tests = { ar: /[؀-ۿ]/g, he: /[֐-׿]/g, ru: /[Ѐ-ӿ]/g, el: /[Ͱ-Ͽ]/g,
      ja: /[぀-ヿ]/g, ko: /[가-힯]/g, zh: /[一-鿿]/g, hi: /[ऀ-ॿ]/g, latin: /[A-Za-zÀ-ɏ]/g };
    let best = 'latin', n = 0;
    for (const [k, re] of Object.entries(tests)) {
      const c = (String(s).match(re) || []).length;
      if (c > n) { n = c; best = k; }
    }
    return best;
  }

  function parseClock(v, tick, fr) {
    if (!v) return NaN;
    v = String(v).trim();
    let m;
    if ((m = v.match(/^(\d+(?:\.\d+)?)t$/))) return +m[1] / tick;
    if ((m = v.match(/^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/))) return +m[1] * 3600 + +m[2] * 60 + +m[3];
    if ((m = v.match(/^(\d+):(\d{2}):(\d{2}):(\d+(?:\.\d+)?)$/))) return +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / fr;
    if ((m = v.match(/^(\d+):(\d{2}(?:\.\d+)?)$/))) return +m[1] * 60 + +m[2];
    if ((m = v.match(/^(\d+(?:\.\d+)?)(h|ms|m|s|f)$/))) return +m[1] * ({ h: 3600, m: 60, s: 1, ms: 0.001, f: 1 / fr })[m[2]];
    return NaN;
  }

  function ttmlText(node) {
    let out = '';
    for (const n of node.childNodes) {
      if (n.nodeType === 3) out += n.data.replace(/\s+/g, ' ');
      else if (n.nodeType === 1) out += n.localName === 'br' ? '\n' : ttmlText(n);
    }
    return out;
  }

  function parseSubs(text) {
    const cues = [];
    if (/^﻿?\s*WEBVTT/.test(text)) {
      for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
        const lines = block.split('\n');
        const i = lines.findIndex(l => l.includes('-->'));
        if (i < 0) continue;
        const [a, b] = lines[i].split('-->').map(s => s.trim().split(/\s+/)[0]);
        const x = normText(lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, ''));
        const bt = parseClock(a, 1e7, 30), et = parseClock(b, 1e7, 30);
        if (x && Number.isFinite(bt) && Number.isFinite(et)) cues.push({ b: bt, e: et, x });
      }
    } else {
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      if (doc.getElementsByTagName('parsererror').length) return cues;
      const root = doc.documentElement;
      const P = 'http://www.w3.org/ns/ttml#parameter';
      const tick = parseFloat(root.getAttributeNS(P, 'tickRate') || root.getAttribute('ttp:tickRate')) || 1e7;
      const fr = parseFloat(root.getAttributeNS(P, 'frameRate') || root.getAttribute('ttp:frameRate')) || 30;
      for (const p of doc.getElementsByTagNameNS('*', 'p')) {
        const b = parseClock(p.getAttribute('begin'), tick, fr);
        let e = parseClock(p.getAttribute('end'), tick, fr);
        if (!Number.isFinite(e)) e = b + parseClock(p.getAttribute('dur'), tick, fr);
        const x = normText(ttmlText(p));
        if (x && Number.isFinite(b) && Number.isFinite(e)) cues.push({ b, e, x });
      }
    }
    cues.sort((p, q) => p.b - q.b);
    for (const c of cues) { c.b = Math.round(c.b * 1000) / 1000; c.e = Math.round(c.e * 1000) / 1000; c.n = mnorm(c.x); }
    return cues;
  }

  async function fetchText(url) {
    try {
      const r = await fetch(url, { credentials: 'omit' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (_) {
      // Fall back to fetching from the page world (same CORS context as the player).
      return new Promise((resolve, reject) => {
        const reqId = uid();
        OFF.fetchReq.set(reqId, { resolve, reject });
        window.postMessage({ __langext: 'prime-fetch', reqId, url }, location.origin);
        setTimeout(() => { if (OFF.fetchReq.delete(reqId)) reject(new Error('timeout')); }, 15000);
      });
    }
  }

  function loadTrack(url) {
    if (!OFF.parsed.has(url)) {
      const p = fetchText(url).then(t => {
        const cues = parseSubs(t);
        return { url, cues, script: detectScript(cues.slice(0, 80).map(c => c.x).join(' ')) };
      });
      p.catch(() => {});
      OFF.parsed.set(url, p);
    }
    return OFF.parsed.get(url);
  }

  function allTracks() {
    const out = [];
    // Files the player actually downloaded first: one of them is what's on screen.
    for (const x of [...OFF.extra].reverse()) out.push({ url: x.url, lang: '', type: '', name: '' });
    for (const s of [...OFF.sets].reverse()) for (const t of s.tracks) if (!out.some(o => o.url === t.url)) out.push(t);
    return out;
  }

  function matchCue(cues, text, t, win = 60) {
    const n = mnorm(text);
    if (!n) return null;
    let best = null, bestD = Infinity;
    for (const c of cues) {
      if (c.n !== n) continue;
      const d = Math.abs(c.b - t);
      if (d < bestD) { best = c; bestD = d; }
    }
    if (!best) {
      const A = new Set(n.split(' '));
      for (const c of cues) {
        const d = Math.abs(c.b - t);
        if (d > win || d >= bestD) continue;
        const B = new Set(c.n.split(' '));
        let inter = 0;
        for (const w of B) if (A.has(w)) inter++;
        if (inter / (A.size + B.size - inter) >= 0.7) { best = c; bestD = d; }
      }
    }
    return best && bestD <= win ? best : null;
  }

  function wantedSource(text) {
    if (settings.sourceLang !== 'auto') return settings.sourceLang;
    const s = detectScript(text);
    return s === 'latin' ? 'en' : s;
  }

  function findSource(c) {
    if (OFF.searching || OFF.src) return Promise.resolve();
    OFF.searching = true;
    OFF.status = 'Looking for official subtitles…';
    return (async () => {
      const want = wantedSource(c.text);
      const usable = allTracks().filter(t => !/forced|narrative/i.test(t.type));
      // Preferred language first, then anything else (the player may be showing
      // the other language than the one set as "Original").
      const first = usable.filter(t => !t.lang || langMatch(t.lang, want));
      const cands = [...first, ...usable.filter(t => !first.includes(t))].slice(0, 14);
      for (const t of cands) {
        let tr;
        try { tr = await loadTrack(t.url); } catch (_) { continue; }
        if (state.current && matchCue(tr.cues, state.current.text, getTime(), 120)) {
          OFF.src = { ...tr, meta: t };
          pickTarget();
          return;
        }
      }
      OFF.status = OFF.sets.length ? '' : 'Official tracks not captured — refresh the page';
    })().finally(() => { OFF.searching = false; });
  }

  function pickTarget() {
    OFF.tgt = null;
    const src = OFF.src;
    if (!src) return;
    // If the on-screen track is already in the target language, show the
    // "original" language on the second line instead.
    let want = settings.targetLang;
    if (trackIs(src, want) && settings.sourceLang !== 'auto') want = settings.sourceLang;
    const set = OFF.sets.find(s => s.tracks.some(t => t.url === src.url)) || OFF.sets[OFF.sets.length - 1];
    const ts = (set?.tracks || [])
      .filter(t => langMatch(t.lang, want) && !/forced|narrative/i.test(t.type))
      .sort((a, b) => (/sdh/i.test(a.type) ? 1 : 0) - (/sdh/i.test(b.type) ? 1 : 0));
    if (!ts.length) {
      // Fallback: subtitle files the player itself downloaded, identified by script.
      const others = OFF.extra.map(x => x.url).filter(u => u !== src.url);
      OFF.status = set ? `No official ${want} subtitles for this title — using machine translation`
        : 'Official tracks not captured — refresh the page';
      (async () => {
        for (const u of others) {
          let tr;
          try { tr = await loadTrack(u); } catch (_) { continue; }
          if (OFF.src !== src) return;
          if (!trackIs(tr, want) || trackIs(tr, src.meta?.lang || src.script)) continue;
          OFF.tgt = { ...tr, meta: { url: u, lang: want, name: '' } };
          OFF.status = `Official ${want} subtitles`;
          if (state.current) renderTrans(state.current);
          return;
        }
      })();
      return;
    }
    OFF.status = 'Loading official subtitles…';
    loadTrack(ts[0].url).then(tr => {
      if (OFF.src !== src) return;
      OFF.tgt = { ...tr, meta: ts[0] };
      OFF.status = `Official ${ts[0].name || want} subtitles`;
      if (state.current) renderTrans(state.current);
    }).catch(() => { OFF.status = 'Could not load official subtitles — using machine translation'; });
  }

  const NONLATIN = new Set(['ar', 'fa', 'ur', 'he', 'ru', 'uk', 'bg', 'el', 'ja', 'ko', 'zh', 'hi', 'th']);
  function trackIs(tr, want) {
    if (tr.meta?.lang) return langMatch(tr.meta.lang, want);
    const w = String(want || '').toLowerCase().split('-')[0];
    if (tr.script === 'latin') return !NONLATIN.has(w);
    return tr.script === w || (tr.script === 'ar' && (w === 'fa' || w === 'ur')) || (tr.script === 'ru' && (w === 'uk' || w === 'bg'));
  }

  function addSample(s) {
    if (s < -5 || s > 30) return;
    OFF.samples.push(s);
    if (OFF.samples.length > 9) OFF.samples.shift();
    if (OFF.samples.length >= 3) {
      const so = [...OFF.samples].sort((a, b) => a - b);
      const q = so[Math.floor((so.length - 1) * 0.25)];
      state.adapter.trackLocked = true;
      state.adapter.offset = Math.abs(q) < 0.35 ? 0 : round2(q);
    }
  }

  const officialActive = () => settings.officialSubs && state.adapter?.id === 'prime';

  function officialOnCue(c, rawT) {
    if (!officialActive()) return;
    const fresh = Date.now() - state.lastSeekAt > 1200;
    const apply = () => {
      if (!OFF.src || c.trackMatched) return;
      const m = matchCue(OFF.src.cues, c.text, rawT - (state.adapter.offset || 0), 60);
      if (!m) return;
      c.trackMatched = m;
      c.start = m.b;
      c.end = m.e;
      if (c.pending.length) flushPending(c);
      if (fresh) addSample(rawT - m.b);
      if (state.current === c) renderTrans(c);
    };
    if (OFF.src) apply(); else findSource(c).then(apply);
  }

  /** Official target-language text for a cue: string, or null when unavailable. */
  function officialTarget(c) {
    if (!officialActive() || !OFF.tgt) return null;
    let b, e;
    if (c.trackMatched) { b = c.trackMatched.b; e = c.trackMatched.e; }
    else { b = e = getTime(); }
    const hits = OFF.tgt.cues.filter(x => b === e
      ? (x.b <= b + 0.2 && x.e >= b - 0.2)
      : (Math.min(x.e, e) - Math.max(x.b, b)) >= 0.3 * Math.min(x.e - x.b, e - b));
    return hits.map(x => x.x).join('\n');
  }

  function resetOfficial() {
    OFF.src = null; OFF.tgt = null; OFF.samples = []; OFF.status = ''; OFF.searching = false;
    if (state.adapter) state.adapter.trackLocked = false;
  }

  window.addEventListener('message', e => {
    if (e.source !== window || !e.data || typeof e.data !== 'object') return;
    const d = e.data;
    if (d.__langext === 'prime-tracks' && Array.isArray(d.sets)) {
      OFF.sets = d.sets.slice(-8).map(s => ({
        id: String(s.id), titleId: String(s.titleId || ''),
        tracks: (Array.isArray(s.tracks) ? s.tracks : [])
          .filter(t => t && /^https:\/\//.test(String(t.url)))
          .map(t => ({ url: String(t.url), lang: String(t.lang || ''), name: String(t.name || ''), type: String(t.type || '') }))
      }));
      if (OFF.src && !OFF.tgt) pickTarget();
    } else if (d.__langext === 'prime-sub-url' && /^https:\/\//.test(String(d.url))) {
      if (!OFF.extra.some(x => x.url === d.url)) OFF.extra.push({ url: String(d.url), at: Date.now() });
      if (OFF.extra.length > 20) OFF.extra.shift();
    } else if (d.__langext === 'prime-fetched') {
      const p = OFF.fetchReq.get(d.reqId);
      if (p) {
        OFF.fetchReq.delete(d.reqId);
        if (d.ok) p.resolve(String(d.text)); else p.reject(new Error(d.error || 'fetch failed'));
      }
    }
  });

  /* ================================================================ */
  /* Caption tracking                                                   */
  /* ================================================================ */
  function readCaption() {
    if (!state.adapter || !state.video) return;
    let raw = '';
    try { raw = state.adapter.readCaption() || ''; } catch (_) {}
    if (raw === state.lastCaptionRaw) return;
    state.lastCaptionRaw = raw;
    onCaption(normText(raw));
  }

  function endCue(c, t) {
    if (!c.trackMatched && t > c.start + 0.2) c.end = round2(t);
    flushPending(c);
  }

  function flushPending(c) {
    if (c.pending.length && c.end != null && state.episode) {
      let changed = false;
      for (const id of c.pending) {
        const w = state.episode.words.find(x => x.id === id);
        if (w && w.end == null) { w.end = c.end; changed = true; }
      }
      c.pending = [];
      if (changed) { persistEpisode(); renderList(); }
    }
  }

  function onCaption(text) {
    const t = getTime();
    const cur = state.current;
    if (text) {
      state.lastCaptionSeen = Date.now();
      if (!state.captionsDetected) { state.captionsDetected = true; updateNativeHide(); }
    }
    if (cur && text === cur.text) return;

    // Rolling captions (YouTube auto-generated): text grows within one cue.
    if (cur && text && text.length > cur.text.length && text.startsWith(cur.text)) {
      cur.text = text;
      cur.sentence = text.replace(/\n+/g, ' ');
      renderSubs();
      return;
    }

    if (cur) endCue(cur, t);
    if (!text) { state.current = null; renderSubs(); return; }

    // Reuse a cue we've already seen (rewind / replay) so its timing stays stable.
    let c = state.cues.find(x => x.text === text && Math.abs(x.start - t) < 4);
    if (c) {
      if (!c.trackMatched && t < c.start) c.start = round2(t);
    } else {
      c = { id: uid(), text, sentence: text.replace(/\n+/g, ' '), start: round2(t), end: null, pending: [] };
      state.cues.push(c);
      if (state.cues.length > 400) state.cues.shift();
    }
    state.current = c;
    renderSubs();
    officialOnCue(c, state.video.currentTime);
  }

  /* ================================================================ */
  /* Video lifecycle                                                    */
  /* ================================================================ */
  function attachVideo(v) {
    if (state.video && state.listeners) {
      for (const [ev, fn] of state.listeners) state.video.removeEventListener(ev, fn);
    }
    if (state.video) saveProgress();
    state.video = v;
    state.listeners = null;
    state.videoSince = Date.now();
    if (state.adapter) { state.adapter.samples = []; state.adapter.offset = 0; }
    resetOfficial();
    if (!v) { unmount(); state.key = null; state.info = null; return; }

    const L = [
      ['seeking', () => {
        state.lastSeekAt = Date.now();
        if (Date.now() > state.ownSeekUntil) state.stopAt = null;
        state.current = null;
        state.lastCaptionRaw = null;
      }],
      ['play', () => { if (Date.now() > state.ownSeekUntil) closeTip(); }],
      ['pause', () => saveProgress()],
      ['timeupdate', checkStop]
    ];
    for (const [ev, fn] of L) v.addEventListener(ev, fn);
    state.listeners = L;
    setContainer(state.adapter.getContainer(v));
  }

  function setContainer(c) {
    if (c === state.container) return;
    state.container = c;
    state.observer?.disconnect();
    if (!c) return;
    let scheduled = false;
    state.observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => { scheduled = false; readCaption(); });
    });
    state.observer.observe(c, { childList: true, subtree: true, characterData: true });
  }

  function checkStop() {
    if (state.stopAt == null || !state.video) return;
    if (getTime() >= state.stopAt) {
      state.stopAt = null;
      pause();
    }
  }

  /* ================================================================ */
  /* Overlay (Shadow DOM)                                               */
  /* ================================================================ */
  let cssPromise = null;
  const getCss = () => cssPromise || (cssPromise = fetch(chrome.runtime.getURL('styles.css')).then(r => r.text()).catch(() => ''));

  function buildHost() {
    const host = document.createElement('langext-overlay');
    const shadow = host.attachShadow({ mode: 'closed' });
    state.host = host;
    state.shadow = shadow;

    const ui = state.ui;
    ui.root = h('div', { class: 'lx-root' });
    ui.root.style.visibility = 'hidden';

    // Subtitles
    ui.origBox = h('span', { class: 'lx-box', dir: 'auto' });
    ui.transBox = h('span', { class: 'lx-box', dir: 'auto' });
    ui.orig = h('div', { class: 'lx-line lx-orig' }, ui.origBox);
    ui.trans = h('div', { class: 'lx-line lx-trans', hidden: true }, ui.transBox);
    ui.subs = h('div', { class: 'lx-subs' }, ui.orig, ui.trans);
    ui.origBox.addEventListener('click', e => {
      const w = e.target.closest?.('.w');
      if (w) onWordClick(e, w);
    });
    ui.subs.addEventListener('mouseenter', () => {
      if (settings.autoPauseHover && state.video && !state.video.paused) { state.hoverPaused = true; pause(); }
    });
    ui.subs.addEventListener('mouseleave', () => {
      if (state.hoverPaused && !state.tipOpen) play();
      state.hoverPaused = false;
    });

    ui.tip = h('div', { class: 'lx-tip', role: 'dialog' });

    // Sidebar
    ui.tabCount = h('span', { class: 'lx-tab-count' }, '0');
    ui.tab = h('button', { class: 'lx-tab', title: 'Your saved words (Alt/Option + S)', onclick: () => toggleSidebar(true) },
      h('span', { class: 'lx-tab-ic' }, '📖'), h('span', { class: 'lx-tab-label' }, 'Words'), ui.tabCount);
    ui.float = h('button', { class: 'lx-float', onclick: returnToLock });

    ui.sbTitle = h('div', { class: 'lx-sb-title', dir: 'auto' });
    ui.sbSub = h('div', { class: 'lx-sb-sub' });
    ui.resumeText = h('span', { class: 'lx-resume-text' });
    ui.resume = h('div', { class: 'lx-resume' },
      h('span', { class: 'lx-resume-ic' }, '⏱'),
      ui.resumeText,
      h('button', { class: 'lx-resume-btn', title: 'Jump back to where you left off', onclick: returnToLock }, 'Return ↩'),
      h('button', { class: 'lx-icon sm lx-resume-x', title: 'Dismiss', onclick: () => { state.lock = null; renderResume(); saveProgress(); } }, '✕')
    );
    ui.search = h('input', { class: 'lx-search', type: 'search', placeholder: 'Search saved words…', oninput: () => renderList() });
    ui.chips = {};
    const chip = (key, label, tip) => (ui.chips[key] = h('button', {
      class: 'lx-chip', title: tip, onclick: () => saveSettings({ [key]: !settings[key] })
    }, label));
    ui.list = h('div', { class: 'lx-list' });
    ui.status = h('footer', { class: 'lx-status' });

    ui.sb = h('aside', { class: 'lx-sb' },
      h('header', { class: 'lx-sb-head' },
        h('div', { class: 'lx-sb-titles' }, ui.sbTitle, ui.sbSub),
        h('button', { class: 'lx-icon', title: 'Close (Alt+S)', onclick: () => toggleSidebar(false) }, '✕')
      ),
      ui.resume,
      h('div', { class: 'lx-nudge' },
        ui.nudgeBack = h('button', { class: 'lx-btn ghost', title: 'Rewind (A or ←)', onclick: () => nudge(-1) }),
        h('button', { class: 'lx-btn ghost', title: 'Replay sentence (R)', onclick: () => replay() }, '↺ Sentence'),
        ui.nudgeFwd = h('button', { class: 'lx-btn ghost', title: 'Forward (D or →)', onclick: () => nudge(1) })
      ),
      h('div', { class: 'lx-tools' },
        ui.search,
        h('div', { class: 'lx-export' },
          h('button', { class: 'lx-btn', title: 'Download a styled HTML table with deep links', onclick: () => doExport('html') }, '⬇ Export HTML'),
          h('button', { class: 'lx-btn ghost', title: 'Download a CSV ready for Anki import', onclick: () => doExport('csv') }, 'CSV · Anki')
        )
      ),
      h('div', { class: 'lx-chips' },
        chip('showTranslation', 'Translation', 'Show the translated subtitle line'),
        chip('blurTranslation', 'Blur mode', 'Blur the translation until you hover it'),
        chip('autoPauseHover', 'Hover pause', 'Pause while the mouse is over the subtitles'),
        chip('autoStopSentence', 'Stop at end', 'Pause at the end of a replayed sentence')
      ),
      ui.list,
      ui.status
    );

    ui.toast = h('div', { class: 'lx-toast' });
    ui.root.append(ui.subs, ui.tip, ui.float, ui.tab, ui.sb, ui.toast);
    shadow.append(ui.root);

    // Keep the site's player from reacting to clicks/keys inside our UI.
    for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup',
      'touchstart', 'touchend', 'contextmenu', 'wheel', 'keydown', 'keyup', 'keypress']) {
      shadow.addEventListener(type, e => {
        if (type === 'click') {
          const path = e.composedPath();
          if (state.tipOpen && !path.includes(ui.tip) && !path.some(n => n.classList?.contains('w'))) closeTip();
        }
        e.stopPropagation();
      });
    }

    getCss().then(css => {
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        shadow.adoptedStyleSheets = [sheet];
      } catch (_) {
        shadow.prepend(h('style', { text: css }));
      }
      ui.root.style.visibility = '';
    });

    applySettingsToUI();
  }

  function mount() {
    if (!state.host) buildHost();
    const host = state.host;
    let parent = state.container;
    const fs = document.fullscreenElement;
    // In fullscreen, our host must live inside the fullscreen element to stay visible.
    if (fs && parent && !fs.contains(parent) && fs.tagName !== 'VIDEO') parent = fs;
    if (!parent) return;
    if (host.parentNode !== parent) {
      parent.appendChild(host);
      const fixed = parent === document.body || parent === document.documentElement;
      host.style.setProperty('position', fixed ? 'fixed' : 'absolute', 'important');
      if (!fixed && getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    }
    updateNativeHide();
  }

  function unmount() {
    state.host?.remove();
    state.observer?.disconnect();
    state.container = null;
    closeTip();
    document.documentElement.classList.remove('langext-hide-native');
  }

  function updateNativeHide() {
    document.documentElement.classList.toggle('langext-hide-native',
      !!(settings.enabled && settings.hideNative && state.captionsDetected && state.host?.isConnected));
  }

  /* ================================================================ */
  /* Rendering                                                          */
  /* ================================================================ */
  const WORD_RE = /[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu;

  function savedSet() {
    return new Set((state.episode?.words || []).map(w => w.word.toLowerCase()));
  }

  function renderSubs() {
    const ui = state.ui;
    if (!ui.root) return;
    const c = state.current;
    ui.subs.classList.toggle('show', !!c);
    if (!c) { ui.origBox.replaceChildren(); ui.trans.hidden = true; return; }
    const saved = savedSet();
    const nodes = [];
    // Lines are joined into one flowing line so it uses the full width.
    c.text.split('\n').forEach((line, li) => {
      if (li) nodes.push(' ');
      let last = 0;
      for (const m of line.matchAll(WORD_RE)) {
        if (m.index > last) nodes.push(line.slice(last, m.index));
        nodes.push(h('span', { class: 'w' + (saved.has(m[0].toLowerCase()) ? ' saved' : ''), 'data-w': m[0] }, m[0]));
        last = m.index + m[0].length;
      }
      if (last < line.length) nodes.push(line.slice(last));
    });
    ui.origBox.replaceChildren(...nodes);
    renderTrans(c);
  }

  function renderTrans(c) {
    const ui = state.ui;
    if (!ui.root || state.current !== c) return;
    if (!settings.showTranslation) { ui.trans.hidden = true; return; }
    const off = officialTarget(c);
    ui.trans.classList.toggle('official', off !== null);
    if (off !== null) {
      ui.transBox.textContent = off.replace(/\s*\n\s*/g, ' ');
      ui.trans.hidden = !off;
      return;
    }
    const r = state.resolved.get(trKey(c.sentence, 'sentence'));
    if (r && r.text) {
      ui.transBox.textContent = r.text;
      ui.trans.hidden = false;
    } else {
      ui.trans.hidden = true;
      scheduleTranslate(c);
    }
  }

  function renderAll() {
    renderSubs();
    renderSidebar();
    renderResume();
  }

  function renderSidebar() {
    const ui = state.ui;
    if (!ui.root) return;
    const ep = state.episode;
    const n = ep?.words.length || 0;
    ui.sbTitle.textContent = state.info?.title || ep?.title || 'Vocabulary';
    ui.sbSub.textContent = `${n} saved word${n === 1 ? '' : 's'} · ${state.adapter?.name || ''}`;
    ui.tabCount.textContent = String(n);
    renderList();
  }

  function highlightNodes(sentence, word) {
    const s = String(sentence || '');
    const i = s.toLowerCase().indexOf(String(word || '').toLowerCase());
    if (!word || i < 0) return [s];
    return [s.slice(0, i), h('mark', {}, s.slice(i, i + word.length)), s.slice(i + word.length)];
  }

  function card(w) {
    return h('div', {
      class: 'lx-card' + (state.playingId === w.id ? ' active' : ''),
      tabindex: '0',
      title: 'Play this sentence',
      onclick: () => playEntry(w),
      onkeydown: e => { if (e.key === 'Enter') playEntry(w); }
    },
      h('div', { class: 'lx-card-top' },
        h('span', { class: 'lx-card-word', dir: 'auto' }, w.word),
        h('span', { class: 'lx-card-tr', dir: 'auto' }, w.translation || '—'),
        h('span', { class: 'lx-card-actions' },
          h('button', { class: 'lx-icon sm', title: 'Hear it in the video (rewinds a moment before the word)', onclick: e => { e.stopPropagation(); playClip(w, { review: true }); } }, '🔊'),
          h('button', { class: 'lx-icon sm', title: 'Pronounce (text-to-speech)', onclick: e => { e.stopPropagation(); speak(w.word, w.lang); } }, '🗣'),
          h('button', { class: 'lx-icon sm danger', title: 'Delete', onclick: e => { e.stopPropagation(); deleteEntry(w.id); } }, '🗑')
        )
      ),
      h('div', { class: 'lx-card-sent', dir: 'auto' }, ...highlightNodes(w.sentence, w.word)),
      w.sentenceTranslation ? h('div', { class: 'lx-card-strans', dir: 'auto' }, w.sentenceTranslation) : null,
      h('div', { class: 'lx-card-meta' },
        h('span', { class: 'lx-time' }, '▶ ' + fmt(w.start) + (w.end != null ? ' – ' + fmt(w.end) : '')),
        w.alts?.length ? h('span', { class: 'lx-alts', dir: 'auto' }, w.alts.slice(0, 3).map(a => a.t).join(' · ')) : null
      )
    );
  }

  function renderList() {
    const ui = state.ui;
    if (!ui.root) return;
    const words = [...(state.episode?.words || [])].sort((a, b) => a.start - b.start);
    const q = ui.search.value.trim().toLowerCase();
    const shown = q ? words.filter(w =>
      [w.word, w.translation, w.sentence, w.sentenceTranslation].some(x => String(x || '').toLowerCase().includes(q))) : words;
    if (!shown.length) {
      ui.list.replaceChildren(h('div', { class: 'lx-empty' },
        words.length ? 'No matches.' : 'Click any word in the subtitles to save it here with its sentence and timestamp.'));
      return;
    }
    ui.list.replaceChildren(...shown.map(card));
  }

  function renderResume() {
    const ui = state.ui;
    if (!ui.root) return;
    const L = state.lock;
    const txt = L ? `Last watched: ${fmt(L.time)}` : `Progress: ${fmt(getTime())}`;
    if (ui.resumeText.textContent !== txt) ui.resumeText.textContent = txt;
    ui.resume.classList.toggle('locked', !!L);
    const ftxt = L ? `↩ Return to ${fmt(L.time)}` : '';
    if (ui.float.textContent !== ftxt) ui.float.textContent = ftxt;
    ui.float.classList.toggle('show', !!L && !settings.sidebarOpen);
  }

  function renderStatus() {
    const ui = state.ui;
    if (!ui.root) return;
    const ok = Date.now() - state.lastCaptionSeen < 20000;
    let txt = ok ? '● Subtitles detected' : 'No subtitles detected — turn on subtitles (CC) in the player.';
    if (ok && officialActive()) txt += ' · ' + (OFF.status || (OFF.tgt ? 'Official subtitles' : 'Machine translation'));
    if (state.host) state.host.dataset.status = txt;
    if (ui.status.textContent !== txt) {
      ui.status.textContent = txt;
      ui.status.classList.toggle('ok', ok);
    }
  }

  function applySettingsToUI() {
    const ui = state.ui;
    if (!ui.root) return;
    ui.root.classList.toggle('blur', !!settings.blurTranslation);
    ui.root.classList.toggle('sb-open', !!settings.sidebarOpen);
    ui.root.style.setProperty('--scale', String(Number(settings.fontScale) || 1));
    for (const [k, el] of Object.entries(ui.chips || {})) el.classList.toggle('on', !!settings[k]);
    const step = Number(settings.seekStep) || 5;
    if (ui.nudgeBack) { ui.nudgeBack.textContent = `⟲ ${step}s`; ui.nudgeFwd.textContent = `${step}s ⟳`; }
    updateNativeHide();
  }

  /* ================================================================ */
  /* Tooltip                                                            */
  /* ================================================================ */
  function positionTip(anchor) {
    const ui = state.ui;
    const rr = ui.root.getBoundingClientRect();
    const ar = anchor.getBoundingClientRect();
    ui.tip.style.setProperty('--dx', '0px');
    ui.tip.style.left = (ar.left + ar.width / 2 - rr.left) + 'px';
    ui.tip.style.top = (ar.top - rr.top) + 'px';
    requestAnimationFrame(() => {
      const tr = ui.tip.getBoundingClientRect();
      let dx = 0;
      if (tr.left < rr.left + 8) dx = rr.left + 8 - tr.left;
      else if (tr.right > rr.right - 8) dx = rr.right - 8 - tr.right;
      ui.tip.style.setProperty('--dx', dx + 'px');
    });
  }

  function closeTip() {
    state.tipOpen = false;
    state.tipToken = null;
    state.ui.tip?.classList.remove('show');
  }

  function tipHead(word, lang, clip) {
    return h('div', { class: 'lx-tip-head' },
      h('b', { dir: 'auto' }, word),
      clip ? h('button', { class: 'lx-icon sm', title: 'Hear it in the video (rewinds a moment before the word)', onclick: () => playClip(clip) }, '🔊') : null,
      h('button', { class: 'lx-icon sm', title: 'Pronounce (text-to-speech)', onclick: () => speak(word, lang) }, '🗣'),
      h('button', { class: 'lx-icon sm lx-tip-x', title: 'Close (Esc)', onclick: closeTip }, '✕'));
  }

  async function onWordClick(e, span) {
    e.stopPropagation();
    const cue = state.current;
    const word = span.dataset.w || span.textContent;
    if (!cue || !word || !state.episode) return;

    state.hoverPaused = false;
    pause();
    setTimeout(pause, 60); // in case the site toggles playback on click

    const token = uid();
    state.tipToken = token;
    state.tipOpen = true;
    const ui = state.ui;
    const clip = { word, get sentence() { return cue.sentence; }, get start() { return cue.start; }, get end() { return cue.end; } };
    ui.tip.replaceChildren(tipHead(word, settings.sourceLang, clip), h('div', { class: 'lx-tip-tr lx-dim' }, 'Translating…'));
    ui.tip.classList.add('show');
    positionTip(span);

    try {
      const off = officialTarget(cue);
      const [wr, sr] = await Promise.all([
        translate(word, 'word'),
        off ? Promise.resolve({ text: off }) : translate(cue.sentence, 'sentence').catch(() => null)
      ]);
      const res = saveWord(word, wr, sr, cue);
      if (state.tipToken !== token) return;
      const altGroups = {};
      for (const a of wr.alts || []) (altGroups[a.pos || ''] ||= []).push(a.t);
      ui.tip.replaceChildren(
        tipHead(word, res.entry.lang, clip),
        h('div', { class: 'lx-tip-tr', dir: 'auto' }, wr.text || '—'),
        Object.keys(altGroups).length ? h('div', { class: 'lx-tip-alts' },
          ...Object.entries(altGroups).map(([pos, ts]) => h('div', { dir: 'auto' },
            pos ? h('i', {}, pos + ': ') : null, ts.slice(0, 4).join(', ')))) : null,
        h('div', { class: 'lx-tip-status' + (res.dup ? '' : ' ok') }, res.dup ? '• Already in your list' : '✓ Saved to this episode'),
        h('div', { class: 'lx-tip-hint' }, 'Play to continue · R replays the sentence')
      );
      positionTip(span.isConnected ? span : ui.origBox);
    } catch (err) {
      if (state.tipToken !== token) return;
      ui.tip.replaceChildren(tipHead(word, settings.sourceLang, clip),
        h('div', { class: 'lx-tip-tr lx-err' }, 'Translation failed: ' + (err?.message || err)));
    }
  }

  function saveWord(word, wr, sr, cue) {
    const ep = state.episode;
    const lw = word.toLowerCase();
    const dup = ep.words.find(w => w.word.toLowerCase() === lw && w.sentence === cue.sentence);
    if (dup) return { dup: true, entry: dup };
    const entry = {
      id: uid(),
      word,
      translation: wr?.text || '',
      alts: (wr?.alts || []).slice(0, 6),
      sentence: cue.sentence,
      sentenceTranslation: sr?.text || '',
      start: round2(cue.start),
      end: cue.end != null ? round2(cue.end) : null,
      url: state.info?.url || location.href.split('#')[0],
      ep: state.info?.ep || '',
      lang: wr?.src && wr.src !== 'auto' ? wr.src : (settings.sourceLang !== 'auto' ? settings.sourceLang : 'en'),
      savedAt: Date.now()
    };
    if (entry.end == null) cue.pending.push(entry.id);
    ep.words.push(entry);
    if (state.info?.title) ep.title = state.info.title;
    ep.url = state.info?.url || ep.url;
    ep.ep = state.info?.ep || ep.ep || '';
    persistEpisode();
    renderSidebar();
    renderSubs();
    if (!settings.sidebarOpen && !state.sbHintShown) {
      state.sbHintShown = true;
      toast('Saved ✓ — open your words with the 📖 Words tab on the right (or Alt/Option + S)');
    }
    return { dup: false, entry };
  }

  function deleteEntry(id) {
    const ep = state.episode;
    const i = ep.words.findIndex(w => w.id === id);
    if (i < 0) return;
    const [removed] = ep.words.splice(i, 1);
    persistEpisode();
    renderSidebar();
    renderSubs();
    toast(`Deleted “${removed.word}”`, {
      label: 'Undo',
      fn: () => { ep.words.push(removed); persistEpisode(); renderSidebar(); renderSubs(); }
    });
  }

  /* ================================================================ */
  /* Playback actions                                                   */
  /* ================================================================ */
  const estimateEnd = w => w.start + Math.min(8, Math.max(1.8, String(w.sentence || '').split(/\s+/).length * 0.38));

  /** Jump back/forward by the user's step (default 5 s) instead of the player's 10 s. */
  function nudge(dir) {
    if (!state.video) return;
    const step = Number(settings.seekStep) || 5;
    state.stopAt = null;
    seekTo(Math.max(0, getTime() + dir * step));
    toast(dir < 0 ? `⟲ ${step}s` : `${step}s ⟳`);
  }

  /** Rough moment the word is spoken, from its position in the sentence. */
  function wordTimeOf(w) {
    const end = w.end ?? estimateEnd(w);
    const s = String(w.sentence || '');
    const i = s.toLowerCase().indexOf(String(w.word || '').toLowerCase());
    const frac = i < 0 || !s.length ? 0.5 : (i + String(w.word).length / 2) / s.length;
    return w.start + frac * Math.max(0.3, end - w.start);
  }

  /** Play the original audio: rewind clipLead seconds before the word and keep playing. */
  function playClip(w, { review = false } = {}) {
    if (!state.video || !Number.isFinite(w.start)) return;
    if (review && !state.lock) state.lock = { time: round2(getTime()), kind: 'review' };
    const wt = wordTimeOf(w);
    const lead = Number(settings.clipLead) || 1.5;
    const from = Math.max(0, wt - lead);
    state.stopAt = null;
    seekTo(from);
    setTimeout(play, 120); // keep playing from there
    if (review) { state.playingId = w.id; renderList(); }
    renderResume();
  }

  function playEntry(w) {
    if (!state.video) return;
    if (!state.lock) state.lock = { time: round2(getTime()), kind: 'review' };
    closeTip();
    const start = Math.max(0, w.start - 0.5);
    seekTo(start);
    setTimeout(play, 120);
    state.stopAt = settings.autoStopSentence ? (w.end ?? estimateEnd(w)) + 0.25 : null;
    state.playingId = w.id;
    renderList();
    renderResume();
    saveProgress();
  }

  function returnToLock() {
    const L = state.lock;
    if (!L) return;
    state.lock = null;
    state.stopAt = null;
    state.playingId = null;
    seekTo(L.time);
    setTimeout(play, 120);
    renderResume();
    renderList();
    setTimeout(saveProgress, 1500);
  }

  function replay() {
    const t = getTime();
    const cue = state.current || [...state.cues].reverse().find(c => c.start <= t + 0.1);
    if (!cue) return toast('No subtitle to replay yet');
    seekTo(Math.max(0, cue.start - 0.3));
    setTimeout(play, 120);
    state.stopAt = settings.autoStopSentence && cue.end != null ? cue.end + 0.2 : null;
  }

  function toggleSidebar(force) {
    const open = typeof force === 'boolean' ? force : !settings.sidebarOpen;
    saveSettings({ sidebarOpen: open });
    if (open) setTimeout(() => renderList(), 0);
  }

  function doExport(kind) {
    const ep = state.episode;
    if (!ep?.words.length) return toast('Nothing to export yet — save some words first');
    try {
      LangExtExport.download({ ...ep, title: state.info?.title || ep.title, url: state.info?.url || ep.url }, kind);
      toast(kind === 'csv' ? 'CSV downloaded' : 'HTML vocabulary downloaded');
    } catch (e) {
      toast('Export failed: ' + (e?.message || e));
    }
  }

  /* ================================================================ */
  /* TTS                                                                */
  /* ================================================================ */
  const TTS_MAP = { en: 'en-US', ar: 'ar-SA', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', it: 'it-IT', pt: 'pt-BR',
    ru: 'ru-RU', tr: 'tr-TR', ja: 'ja-JP', ko: 'ko-KR', zh: 'zh-CN', 'zh-CN': 'zh-CN', 'zh-TW': 'zh-TW',
    hi: 'hi-IN', nl: 'nl-NL', sv: 'sv-SE', pl: 'pl-PL', uk: 'uk-UA', fa: 'fa-IR', he: 'he-IL', id: 'id-ID' };

  function speak(text, lang) {
    try {
      const L = TTS_MAP[lang] || (lang && lang !== 'auto' ? lang : 'en-US');
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = L;
      u.rate = 0.9;
      const voices = speechSynthesis.getVoices();
      const v = voices.find(x => x.lang === L) || voices.find(x => x.lang.toLowerCase().startsWith(L.split('-')[0].toLowerCase()));
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch (_) { /* TTS unavailable */ }
  }

  /* ================================================================ */
  /* Toast                                                              */
  /* ================================================================ */
  function toast(msg, action) {
    const ui = state.ui;
    if (!ui.root) return;
    clearTimeout(state.toastT);
    ui.toast.replaceChildren(h('span', {}, msg),
      action ? h('button', { class: 'lx-toast-btn', onclick: () => { action.fn(); ui.toast.classList.remove('show'); } }, action.label) : null);
    ui.toast.classList.add('show');
    state.toastT = setTimeout(() => ui.toast.classList.remove('show'), action ? 5000 : 2400);
  }

  /* ================================================================ */
  /* Settings                                                           */
  /* ================================================================ */
  function applySettings(s) {
    const prev = settings;
    settings = { ...DEFAULTS, ...(s || {}) };
    if (!settings.enabled) { teardown(); return; }
    applySettingsToUI();
    if (prev.sourceLang !== settings.sourceLang || prev.officialSubs !== settings.officialSubs) {
      OFF.src = null; OFF.tgt = null; OFF.status = '';
      if (state.current) officialOnCue(state.current, state.video?.currentTime || 0);
    } else if (prev.targetLang !== settings.targetLang && OFF.src) {
      pickTarget();
    }
    if (prev.sourceLang !== settings.sourceLang || prev.targetLang !== settings.targetLang || prev.showTranslation !== settings.showTranslation || prev.officialSubs !== settings.officialSubs) {
      renderSubs();
    }
    renderResume();
  }

  function saveSettings(patch) {
    settings = { ...settings, ...patch };
    applySettingsToUI();
    renderResume();
    if (alive()) chrome.storage.local.set({ settings }).catch(() => {});
  }

  function teardown() {
    saveProgress();
    unmount();
    state.key = null;
    state.info = null;
    state.current = null;
  }

  /* ================================================================ */
  /* Keyboard                                                           */
  /* ================================================================ */
  function isTyping(e) {
    let el = (e.composedPath && e.composedPath()[0]) || e.target;
    if (el === state.host) el = state.shadow?.activeElement;
    if (!el || !el.tagName) return false;
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
  }

  function onKey(e) {
    if (!settings.enabled || !state.host?.isConnected || !state.key) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyS') {
      e.preventDefault(); e.stopPropagation();
      toggleSidebar();
      return;
    }
    if (isTyping(e)) return;
    const plain = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    const back = plain && (e.code === 'KeyA' || (settings.arrowSeek && e.code === 'ArrowLeft'));
    const fwd = plain && (e.code === 'KeyD' || (settings.arrowSeek && e.code === 'ArrowRight'));
    if (back || fwd) {
      // Stop the player's own 10 s jump from also firing.
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.type === 'keydown') nudge(back ? -1 : 1);
      return;
    }
    if (e.type !== 'keydown') return;
    if (e.code === 'KeyR' && plain && !e.repeat) {
      e.preventDefault(); e.stopPropagation();
      replay();
    } else if (e.key === 'Escape' && state.tipOpen) {
      closeTip();
    }
  }

  /* ================================================================ */
  /* Main loop                                                          */
  /* ================================================================ */
  let tickTimer = null;

  function tick() {
    if (!alive()) { teardown(); clearInterval(tickTimer); return; }
    if (!settings.enabled) return;
    try {
      if (!state.adapter) state.adapter = ADAPTERS.find(a => a.match()) || null;
      const A = state.adapter;
      if (!A) return;

      const v = A.getVideo();
      if (v !== state.video) attachVideo(v);
      if (!state.video) return;
      setContainer(A.getContainer(state.video));

      const info = A.getInfo();
      if (info && info.key !== state.key) loadEpisode(info);
      else if (info && state.info && info.title && info.title !== state.info.title) {
        state.info.title = info.title;
        renderSidebar();
      }
      if (!state.key) return;

      mount();
      A.tick?.(state.video);
      readCaption();

      const vid = state.video;
      const now = getTime();

      // Smart resume: clear the lock once playback naturally catches up.
      if (state.lock && !vid.paused && !vid.seeking && Date.now() > state.ownSeekUntil && now > state.lock.time + 1.5) {
        state.lock = null;
        state.playingId = null;
        renderList();
      }

      if (state.pendingSeek && vid.readyState >= 1 && !state.seekBusy) {
        tryPendingSeek();
      } else if (state.resumeCheckAt && Date.now() > state.resumeCheckAt && vid.readyState >= 1 && !state.pendingSeek && !state.seekBusy) {
        state.resumeCheckAt = 0;
        const st = state.stored;
        if (st && st.time > now + 20 && !state.lock) {
          state.lock = { time: st.time, kind: 'resume' };
          toast(`Last watched at ${fmt(st.time)} — use Return ↩ to jump back`);
        }
      }

      if (!vid.paused && Date.now() - state.lastProgressSave > 5000) saveProgress();

      renderResume();
      renderStatus();
    } catch (e) {
      console.debug('[LangExt]', e);
    }
  }

  /* ================================================================ */
  /* Boot                                                               */
  /* ================================================================ */
  captureHash();
  window.addEventListener('hashchange', captureHash);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', e => { if (state.key && !isTyping(e) && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.code === 'KeyA' || e.code === 'KeyD' || (settings.arrowSeek && /^Arrow(Left|Right)$/.test(e.code)))) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  window.addEventListener('pagehide', saveProgress);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgress(); });
  document.addEventListener('fullscreenchange', () => { if (state.key) mount(); });
  document.addEventListener('click', e => { if (state.tipOpen && e.target !== state.host) closeTip(); }, true);
  setInterval(checkStop, 60);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) applySettings(changes.settings.newValue);
    if (state.key && changes['vocab:' + state.key] && state.episode) {
      const nv = changes['vocab:' + state.key].newValue;
      if (!nv) {
        if (state.episode.words.length) { state.episode.words = []; renderSidebar(); renderSubs(); }
      } else if (nv.updated > (state.episode.updated || 0)) {
        state.episode = nv;
        renderSidebar();
        renderSubs();
      }
    }
  });

  chrome.storage.local.get(['settings', 'pendingSeek']).then(r => {
    settings = { ...DEFAULTS, ...(r.settings || {}) };
    if (!state.pendingSeek && r.pendingSeek && Date.now() - r.pendingSeek.created < PENDING_TTL) {
      state.pendingSeek = r.pendingSeek;
    }
    tickTimer = setInterval(tick, 250);
  }).catch(() => {});
})();
