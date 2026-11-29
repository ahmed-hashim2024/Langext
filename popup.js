/* LangExt — popup */
'use strict';

const DEFAULTS = {
  enabled: true, sourceLang: 'en', targetLang: 'ar', showTranslation: true, blurTranslation: false,
  autoPauseHover: false, autoStopSentence: true, hideNative: true, fontScale: 1, sidebarOpen: false,
  officialSubs: true, clipLead: 1.5, seekStep: 5, arrowSeek: true
};

const LANGS = [
  ['auto', 'Auto-detect'], ['en', 'English'], ['ar', 'Arabic'], ['fr', 'French'], ['de', 'German'],
  ['es', 'Spanish'], ['it', 'Italian'], ['pt', 'Portuguese'], ['ru', 'Russian'], ['tr', 'Turkish'],
  ['ja', 'Japanese'], ['ko', 'Korean'], ['zh-CN', 'Chinese (Simplified)'], ['zh-TW', 'Chinese (Traditional)'],
  ['hi', 'Hindi'], ['nl', 'Dutch'], ['sv', 'Swedish'], ['pl', 'Polish'], ['uk', 'Ukrainian'],
  ['fa', 'Persian'], ['he', 'Hebrew'], ['id', 'Indonesian'], ['el', 'Greek'], ['ur', 'Urdu']
];

const $ = id => document.getElementById(id);
const TOGGLES = ['enabled', 'showTranslation', 'officialSubs', 'arrowSeek', 'blurTranslation', 'hideNative', 'autoPauseHover', 'autoStopSentence'];
let settings = { ...DEFAULTS };
let allData = {};

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  e.append(...kids.filter(k => k != null));
  return e;
}

async function save(patch) {
  settings = { ...settings, ...patch };
  const { settings: cur } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...DEFAULTS, ...(cur || {}), ...patch } });
}

function fillSelect(sel, includeAuto, value) {
  sel.replaceChildren(...LANGS.filter(([c]) => includeAuto || c !== 'auto')
    .map(([c, n]) => el('option', { value: c }, n)));
  sel.value = value;
}

function renderLibrary() {
  const q = $('libSearch').value.trim().toLowerCase();
  const eps = Object.entries(allData)
    .filter(([k, v]) => k.startsWith('vocab:') && v?.words?.length)
    .map(([, v]) => v)
    .sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const totalWords = eps.reduce((n, e) => n + e.words.length, 0);
  $('libStats').textContent = `${eps.length} episode${eps.length === 1 ? '' : 's'} · ${totalWords} words`;

  const shown = q ? eps.filter(e => (e.title || '').toLowerCase().includes(q) ||
    e.words.some(w => w.word.toLowerCase().includes(q))) : eps;
  const lib = $('library');
  if (!shown.length) {
    lib.replaceChildren(el('div', { class: 'empty' }, eps.length ? 'No matches.' : 'No saved words yet. Open a video, turn on subtitles and click a word.'));
    return;
  }
  lib.replaceChildren(...shown.map(ep => {
    const prog = allData['progress:' + ep.key];
    const fmt = LangExtExport.fmt;
    const site = ep.key.startsWith('yt:') ? 'YouTube' : ep.key.startsWith('nf:') ? 'Netflix' : 'Prime Video';
    const openUrl = prog?.time
      ? `${String(ep.url).split('#')[0]}#langext_time=${Math.floor(prog.time)}${ep.ep ? '&langext_ep=' + encodeURIComponent(ep.ep) : ''}`
      : ep.url;
    return el('div', { class: 'ep' },
      el('div', { class: 'ep-title', dir: 'auto', title: ep.title || '' }, ep.title || ep.url),
      el('div', { class: 'ep-meta' }, `${site} · ${ep.words.length} word${ep.words.length === 1 ? '' : 's'}${prog?.time ? ' · last watched ' + fmt(prog.time) : ''}`),
      el('div', { class: 'ep-actions' },
        el('button', { class: 'primary', title: 'Open at last watched position', onclick: () => chrome.tabs.create({ url: openUrl }) }, 'Resume'),
        el('button', { onclick: () => LangExtExport.download(ep, 'html') }, 'HTML'),
        el('button', { onclick: () => LangExtExport.download(ep, 'csv') }, 'CSV'),
        el('button', {
          class: 'del', title: 'Delete this episode\'s words',
          onclick: async () => {
            if (!confirm(`Delete all ${ep.words.length} saved words for “${ep.title || ep.url}”? This cannot be undone.`)) return;
            await chrome.storage.local.remove(['vocab:' + ep.key, 'progress:' + ep.key]);
            delete allData['vocab:' + ep.key];
            delete allData['progress:' + ep.key];
            renderLibrary();
          }
        }, 'Delete')
      )
    );
  }));
}

async function refreshCacheStats() {
  try {
    const r = await chrome.runtime.sendMessage({ type: 'cacheStats' });
    $('cacheStats').textContent = `${r?.size ?? 0} cached translations`;
  } catch (_) { $('cacheStats').textContent = ''; }
}

async function init() {
  allData = await chrome.storage.local.get(null);
  settings = { ...DEFAULTS, ...(allData.settings || {}) };

  for (const id of TOGGLES) {
    $(id).checked = !!settings[id];
    $(id).addEventListener('change', e => save({ [id]: e.target.checked }));
  }

  fillSelect($('sourceLang'), true, settings.sourceLang);
  fillSelect($('targetLang'), false, settings.targetLang);
  $('sourceLang').addEventListener('change', e => save({ sourceLang: e.target.value }));
  $('targetLang').addEventListener('change', e => save({ targetLang: e.target.value }));
  $('swap').addEventListener('click', () => {
    const s = $('sourceLang').value, t = $('targetLang').value;
    if (s === 'auto') return;
    $('sourceLang').value = t; $('targetLang').value = s;
    save({ sourceLang: t, targetLang: s });
  });

  const fs = $('fontScale');
  fs.value = settings.fontScale;
  $('fontScaleVal').textContent = Math.round(settings.fontScale * 100) + '%';
  fs.addEventListener('input', () => { $('fontScaleVal').textContent = Math.round(fs.value * 100) + '%'; });
  fs.addEventListener('change', () => save({ fontScale: Number(fs.value) }));

  $('seekStep').value = String(settings.seekStep);
  $('seekStep').addEventListener('change', e => save({ seekStep: Number(e.target.value) }));

  const cl = $('clipLead');
  cl.value = settings.clipLead;
  const clText = () => { $('clipLeadVal').textContent = Number(cl.value).toFixed(1) + ' s'; };
  clText();
  cl.addEventListener('input', clText);
  cl.addEventListener('change', () => save({ clipLead: Number(cl.value) }));

  $('libSearch').addEventListener('input', renderLibrary);
  $('clearCache').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'clearCache' });
    refreshCacheStats();
  });

  renderLibrary();
  refreshCacheStats();
}

init();
