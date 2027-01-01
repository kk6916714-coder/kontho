// কণ্ঠ — the user's own voice in Bengali and Malay, on iPhone Safari. No server of our own:
// voices and history stay on the phone, speech is made by free Hugging Face Spaces.
import { icon, hydrateIcons } from './icons.js';
import { Recorder } from './recorder.js';
import { createPlayer, pauseAll, fmtTime } from './player.js';
import * as store from './store.js';
import { LANGS, DEFAULT_SERVERS, planJob, synthesize } from './engines.js';
import { EMOTIONS, SOUNDS, SPEEDS, PAUSES, emotionById, soundById } from './styles.js';
import { toBnDigits, prepareText } from './text.js';
import {
  decodeToMono, encodeWavBuffer, wavBlob, joinParts, computePeaks, prepareReference, measure
} from './audio.js';
import { pingSpace, whoami, SpaceError } from './gradio.js';

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));

const MAX_TEXT = 3000;
const LANG_NAME = { bn: 'বাংলা', ms: 'মালয়' };
const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];

const state = {
  tab: 'speak',
  lang: store.settings.get('lang', 'bn') === 'ms' ? 'ms' : 'bn',
  voices: {},
  emoLang: 'bn',
  caretKnown: false,
  job: null,
  running: false,
  controller: null,
  result: null,
  resultPlayer: null,
  resultAudio: null,
  sheet: null,
  voicePlayers: [],
  voiceUrls: [],
  historyPlayers: [],
  historyUrls: [],
  serverStatus: {}
};

// ------------------------------------------------------------------ small helpers
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}

function button(cls, iconName, label) {
  const b = el('button', cls);
  b.type = 'button';
  if (iconName) b.innerHTML = '<span class="ico">' + icon(iconName) + '</span>';
  if (label) b.appendChild(el('span', '', label));
  return b;
}

let toastTimer = 0;
function toast(message, ms) {
  const t = $('#toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms || 3200);
}

function secondsText(s) {
  return toBnDigits((Math.round(s * 10) / 10).toFixed(1)) + ' সেকেন্ড';
}

function fmtDate(ts) {
  const d = new Date(ts);
  const now = new Date();
  const time = toBnDigits(String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'));
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return 'আজ ' + time;
  const y = new Date(now.getTime() - 86400000);
  if (sameDay(d, y)) return 'গতকাল ' + time;
  return toBnDigits(d.getDate()) + ' ' + BN_MONTHS[d.getMonth()] + ' ' + time;
}

function fileName(clip) {
  const d = new Date(clip.createdAt);
  const p = (n) => String(n).padStart(2, '0');
  return 'kontho-' + clip.lang + '-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.wav';
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(new SpaceError('cancelled')); return; }
    const t = setTimeout(resolve, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(new SpaceError('cancelled')); }, { once: true });
  });
}

function token() {
  return store.settings.get('hfToken', '') || '';
}

function servers() {
  const saved = store.settings.get('servers', null) || {};
  return { bn: saved.bn || DEFAULT_SERVERS.bn, ms: saved.ms || DEFAULT_SERVERS.ms };
}

function isStandalone() {
  return window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
}

function hasBase(lang) {
  const v = state.voices[lang + ':normal'];
  if (!v) return false;
  return v.borrowed ? !!state.voices['bn:normal'] : true;
}

function emotionRecorded(lang, id) {
  return !!state.voices[lang + ':' + id] || (lang === 'ms' && !!state.voices['bn:' + id]);
}

// Share sheet on iPhone (Save to Files, WhatsApp...); a normal download elsewhere.
function shareOrSave(blob, name) {
  let file = null;
  try { file = new File([blob], name, { type: 'audio/wav' }); } catch (e) { file = null; }
  if (file && navigator.share && navigator.canShare) {
    let can = false;
    try { can = navigator.canShare({ files: [file] }); } catch (e) { can = false; }
    if (can) {
      navigator.share({ files: [file], title: 'কণ্ঠ' }).catch((e) => {
        if (!e || e.name !== 'AbortError') download(blob, name);
      });
      return;
    }
  }
  download(blob, name);
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && navigator.wakeLock && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      const lock = wakeLock;
      wakeLock = null;
      await lock.release();
    }
  } catch (e) { wakeLock = null; }
}

// iOS only lets audio start by itself if the same <audio> element was first played from a tap.
let silentUrl = null;
function resultAudio() {
  if (!state.resultAudio) {
    state.resultAudio = new Audio();
    state.resultAudio.preload = 'auto';
  }
  return state.resultAudio;
}
function unlockAudio() {
  const a = resultAudio();
  if (state.resultPlayer) state.resultPlayer.release();
  try {
    if (!silentUrl) silentUrl = URL.createObjectURL(wavBlob(encodeWavBuffer(new Float32Array(1200), 24000)));
    a.src = silentUrl;
    const p = a.play();
    if (p && typeof p.then === 'function') p.then(() => a.pause(), () => {});
  } catch (e) { /* ignore */ }
}

// ------------------------------------------------------------------ tabs
function showTab(tab) {
  state.tab = tab;
  ['speak', 'voices', 'history', 'settings'].forEach((t) => { $('#view-' + t).hidden = t !== tab; });
  $$('.tabbar button').forEach((b) => {
    const on = b.getAttribute('data-tab') === tab;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (tab !== 'history') clearHistoryPlayers();
  if (tab === 'speak') renderSpeak();
  if (tab === 'voices') renderVoices();
  if (tab === 'history') renderHistory();
  if (tab === 'settings') renderSettings();
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ speak view
function setLang(lang) {
  state.lang = lang;
  state.caretKnown = false;
  store.settings.set('lang', lang);
  $$('[data-lang]').forEach((b) => b.setAttribute('aria-selected', String(b.getAttribute('data-lang') === lang)));
  const ta = $('#text');
  ta.setAttribute('lang', lang);
  ta.placeholder = LANGS[lang].placeholder;
  ta.value = store.settings.get('draft.' + lang, '') || '';
  $('#intensity-row').hidden = lang !== 'ms';
  renderSpeak();
}

function renderSpeak() {
  ['bn', 'ms'].forEach((l) => {
    const small = $('#state-' + l);
    const ready = hasBase(l);
    small.textContent = ready ? 'কণ্ঠ তৈরি ✓' : 'কণ্ঠ রেকর্ড বাকি';
    small.className = ready ? 'ok' : '';
  });
  const ready = hasBase(state.lang);
  $('#setup-card').hidden = ready;
  if (!ready) {
    $('#setup-title').textContent = state.lang === 'bn'
      ? 'প্রথমে আপনার বাংলা কণ্ঠ রেকর্ড করুন'
      : 'এবার আপনার মালয় কণ্ঠ রেকর্ড করুন';
    $('#setup-borrow').hidden = !(state.lang === 'ms' && state.voices['bn:normal']);
  }
  renderTagbar();
  updateCount();
}

function renderTagbar() {
  const lang = state.lang;
  const chips = [];
  EMOTIONS.forEach((e) => {
    const has = e.id !== 'normal' && emotionRecorded(lang, e.id);
    chips.push('<button type="button" class="chip emo" data-tag="' + e.bn + '"' +
      (has ? ' title="আপনার রেকর্ডিং আছে"' : '') + '>' + (has ? '<i class="dot"></i>' : '') + '[' + e.bn + ']</button>');
  });
  chips.push('<span class="chip sep" aria-hidden="true"></span>');
  PAUSES.concat(SPEEDS).forEach((p) => {
    chips.push('<button type="button" class="chip" data-tag="' + p.bn + '">[' + p.bn + ']</button>');
  });
  SOUNDS.forEach((s) => {
    const has = !!state.voices['sfx:' + s.id];
    chips.push('<button type="button" class="chip" data-tag="' + s.bn + '">' + (has ? '<i class="dot"></i>' : '') + '[' + s.bn + ']</button>');
  });
  $('#tagbar').innerHTML = chips.join('');
}

function insertTag(label) {
  const ta = $('#text');
  const value = ta.value;
  let start = value.length;
  let end = value.length;
  if (state.caretKnown && typeof ta.selectionStart === 'number') {
    start = ta.selectionStart;
    end = ta.selectionEnd;
  }
  const before = value.slice(0, start);
  const lead = before && !/\s$/.test(before) ? ' ' : '';
  const insert = lead + '[' + label + '] ';
  ta.value = before + insert + value.slice(end).replace(/^[ \t]+/, '');
  const pos = (before + insert).length;
  try {
    ta.focus();
    ta.setSelectionRange(pos, pos);
    state.caretKnown = true;
  } catch (e) { /* ignore */ }
  saveDraft();
  updateCount();
}

let draftTimer = 0;
function saveDraft() {
  clearTimeout(draftTimer);
  const lang = state.lang;
  const value = $('#text').value;
  draftTimer = setTimeout(() => store.settings.set('draft.' + lang, value), 300);
}

function addNote(box, text, cls, action) {
  const p = el('p', cls || '', text);
  if (action) {
    const b = el('button', 'link-btn', action.label);
    b.type = 'button';
    b.addEventListener('click', action.run);
    p.appendChild(b);
  }
  box.appendChild(p);
}

function updateCount() {
  const text = $('#text').value;
  const count = $('#count');
  const plan = text.trim() ? planJob(text, state.lang, state.voices) : null;
  let s = toBnDigits(text.length) + ' অক্ষর';
  if (plan && plan.requests) s += ' · ' + toBnDigits(plan.requests) + ' ধাপে তৈরি হবে';
  if (text.length > MAX_TEXT) s += ' · সর্বোচ্চ ' + toBnDigits(MAX_TEXT);
  count.textContent = s;
  count.classList.toggle('danger-text', text.length > MAX_TEXT);

  const box = $('#tag-notes');
  box.textContent = '';
  if (plan) {
    const lang = state.lang;
    const emo = plan.emotions.filter((id) => id !== 'normal');
    const have = emo.filter((id) => emotionRecorded(lang, id)).map((id) => emotionById(id).bn);
    const missing = emo.filter((id) => !emotionRecorded(lang, id)).map((id) => emotionById(id).bn);
    if (have.length) addNote(box, 'আপনার নিজের আবেগের রেকর্ডিং ব্যবহার হবে: ' + have.join(', ') + '।', 'muted');
    if (missing.length) {
      addNote(box, missing.join(', ') + ' — এর রেকর্ডিং নেই, তাই শুধু ' +
        (lang === 'ms' ? 'বলার ভঙ্গি, গতি আর আওয়াজ' : 'গতি আর আওয়াজ') +
        ' একটু বদলাবে। আবেগ পুরোপুরি আনতে একবার রেকর্ড করে নিন।', 'warn',
      { label: 'রেকর্ড করুন', run: () => { state.emoLang = 'bn'; showTab('voices'); } });
    }
    const noSound = plan.sounds.filter((id) => !state.voices['sfx:' + id]).map((id) => soundById(id).bn);
    if (noSound.length) {
      addNote(box, noSound.join(', ') + ' — আপনার রেকর্ড করা নেই, তাই বাদ যাবে।', 'warn',
        { label: 'রেকর্ড করুন', run: () => showTab('voices') });
    }
    if (plan.unknown.length) {
      addNote(box, 'এই ট্যাগ চেনা যায়নি, বাদ যাবে: ' + plan.unknown.map((t) => '[' + t + ']').join(' '), 'warn');
    }
  }
  box.hidden = !box.childNodes.length;
}

function renderOptions() {
  const speed = Number(store.settings.get('speed', 1)) || 1;
  const intensity = Number(store.settings.get('intensity', 1)) || 1;
  $('#speed').value = String(speed);
  $('#intensity').value = String(intensity);
  $('#speed-out').textContent = toBnDigits(speed.toFixed(2).replace(/0$/, '')) + '×';
  $('#intensity-out').textContent = toBnDigits(intensity.toFixed(1)) + '×';
}

// ------------------------------------------------------------------ generation
function onGenerate() {
  if (state.running) return;
  const lang = state.lang;
  const text = $('#text').value.trim();
  if (!hasBase(lang)) {
    openSheet({ kind: 'base', lang: lang });
    return;
  }
  if (!text) {
    toast('আগে কিছু লিখুন।');
    $('#text').focus();
    return;
  }
  if (text.length > MAX_TEXT) {
    toast('লেখাটা অনেক বড়। ' + toBnDigits(MAX_TEXT) + ' অক্ষরের মধ্যে রাখুন।');
    return;
  }
  const plan = planJob(text, lang, state.voices);
  if (!plan.requests) {
    toast('বলার মতো কোনো লেখা পাওয়া যায়নি।');
    return;
  }
  unlockAudio();
  state.job = {
    lang: lang,
    text: text,
    steps: plan.steps,
    results: new Array(plan.steps.length),
    next: 0,
    speed: Number(store.settings.get('speed', 1)) || 1,
    intensity: Number(store.settings.get('intensity', 1)) || 1
  };
  runJob();
}

let etaTimer = 0;
function setBar(fraction) {
  $('#progress-bar').style.width = Math.max(2, Math.min(100, fraction * 100)).toFixed(1) + '%';
}

function setProgress(info, st, step) {
  const emo = step.emotion && step.emotion !== 'normal' ? ' · ' + emotionById(step.emotion).bn : '';
  $('#progress-title').textContent = (info.total > 1
    ? 'ধাপ ' + toBnDigits(info.index) + '/' + toBnDigits(info.total)
    : 'তৈরি হচ্ছে') + emo;
  const texts = {
    connect: 'ফ্রি সার্ভারের সাথে যোগাযোগ হচ্ছে…',
    upload: 'আপনার কণ্ঠের নমুনা পাঠানো হচ্ছে…',
    queue: st.rank > 0 ? 'লাইনে আপনার আগে ' + toBnDigits(st.rank) + ' জন আছে…' : 'আপনার পালা আসছে…',
    running: 'আপনার কণ্ঠে বানানো হচ্ছে…',
    waking: 'সার্ভার চালু হচ্ছে, একটু অপেক্ষা করুন (১–২ মিনিট লাগতে পারে)…',
    retry: 'একটু সমস্যা হয়েছে, আবার চেষ্টা করা হচ্ছে…'
  };
  $('#progress-sub').textContent = texts[st.phase] || '';
  const base = (info.index - 1) / info.total;
  const share = 1 / info.total;
  clearInterval(etaTimer);
  if (st.phase === 'running') {
    const started = Date.now();
    const eta = Math.max(4, Math.min(120, Number(st.eta) || 15));
    const tick = () => setBar(base + share * (0.3 + 0.65 * Math.min(1, (Date.now() - started) / 1000 / eta)));
    tick();
    etaTimer = setInterval(tick, 500);
  } else {
    const within = { connect: 0.03, upload: 0.1, queue: 0.2, waking: 0.05, retry: 0.05 }[st.phase] || 0.05;
    setBar(base + share * within);
  }
}

function showProgress(on) {
  $('#progress').hidden = !on;
  if (on) {
    $('#progress-title').textContent = 'শুরু হচ্ছে…';
    $('#progress-sub').textContent = '';
    setBar(0.02);
  } else {
    clearInterval(etaTimer);
  }
}

async function runStep(step, info) {
  const job = state.job;
  const ctx = {
    lang: job.lang,
    voices: state.voices,
    servers: servers(),
    token: token(),
    speed: job.speed,
    intensity: job.intensity,
    signal: info.signal,
    onStatus: (st) => setProgress(info, st, step)
  };
  for (let attempt = 0; ; attempt++) {
    try {
      return await synthesize(step, ctx);
    } catch (e) {
      const code = e && e.code;
      if (code === 'sleeping' && attempt < 8) {
        setProgress(info, { phase: 'waking' }, step);
        await sleep(15000, info.signal);
        continue;
      }
      // A failed GPU run still uses daily quota, so those are retried once; waiting in a busy queue costs nothing.
      const transient = code === 'busy' || code === 'network' || code === 'timeout';
      if ((transient && attempt < 2) || ((code === 'gpu' || code === 'server') && attempt < 1)) {
        setProgress(info, { phase: 'retry' }, step);
        await sleep(4000 * (attempt + 1), info.signal);
        continue;
      }
      throw e;
    }
  }
}

async function runJob() {
  const job = state.job;
  if (!job || state.running) return;
  state.running = true;
  const controller = new AbortController();
  state.controller = controller;
  $('#error').hidden = true;
  $('#result').hidden = true;
  $('#generate').disabled = true;
  showProgress(true);
  $('#progress').scrollIntoView({ block: 'nearest' });
  keepAwake(true);
  const speechSteps = job.steps.filter((s) => s.type === 'speech');
  try {
    for (let i = job.next; i < job.steps.length; i++) {
      const step = job.steps[i];
      if (step.type === 'speech' && !job.results[i]) {
        const index = speechSteps.indexOf(step) + 1;
        job.results[i] = await runStep(step, { index: index, total: speechSteps.length, signal: controller.signal });
      }
      job.next = i + 1;
    }
    $('#progress-sub').textContent = 'সব অংশ জোড়া লাগানো হচ্ছে…';
    setBar(1);
    await finishJob(job);
  } catch (e) {
    showError(e, job);
  } finally {
    state.running = false;
    state.controller = null;
    $('#generate').disabled = false;
    showProgress(false);
    keepAwake(false);
  }
}

async function finishJob(job) {
  const parts = [];
  const notes = [];
  let lead = 0;
  for (let i = 0; i < job.steps.length; i++) {
    const step = job.steps[i];
    if (step.type === 'speech') {
      const r = job.results[i];
      parts.push({ samples: r.samples, sampleRate: r.sampleRate, pauseAfter: step.pauseAfter });
    } else if (step.type === 'pause') {
      if (parts.length) parts[parts.length - 1].pauseAfter += step.seconds;
      else lead += step.seconds;
    } else if (step.type === 'sound') {
      const v = state.voices['sfx:' + step.id];
      if (!v) {
        const label = soundById(step.id).bn;
        if (notes.indexOf(label) < 0) notes.push(label);
        continue;
      }
      const audio = await decodeToMono(v.wav.slice(0));
      if (parts.length) parts[parts.length - 1].pauseAfter = Math.max(parts[parts.length - 1].pauseAfter, 0.12);
      parts.push({ samples: audio.samples, sampleRate: audio.sampleRate, pauseAfter: 0.15 });
    }
  }
  const joined = joinParts(parts);
  let samples = joined.samples;
  if (lead > 0) {
    const pad = Math.round(lead * joined.sampleRate);
    const padded = new Float32Array(samples.length + pad);
    padded.set(samples, pad);
    samples = padded;
  }
  const level = measure(samples);
  if (level.peak > 0.98) {
    const g = 0.98 / level.peak;
    for (let i = 0; i < samples.length; i++) samples[i] *= g;
  }
  const clip = {
    id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    lang: job.lang,
    text: job.text,
    wav: encodeWavBuffer(samples, joined.sampleRate, 'AI-generated speech (Kontho, ' + job.lang + ')'),
    duration: samples.length / joined.sampleRate,
    createdAt: Date.now(),
    peaks: computePeaks(samples, 160)
  };
  let saved = true;
  try {
    await store.saveClip(clip);
    store.requestPersistence();
  } catch (e) {
    saved = false;
  }
  state.job = null;
  showResult(clip, notes, saved);
}

function showResult(clip, missingSounds, saved) {
  if (state.result && state.result.url) URL.revokeObjectURL(state.result.url);
  const blob = wavBlob(clip.wav);
  const url = URL.createObjectURL(blob);
  state.result = { clip: clip, blob: blob, url: url };
  $('#result-meta').textContent = LANG_NAME[clip.lang] + ' · ' + fmtTime(clip.duration);
  if (!state.resultPlayer) {
    state.resultPlayer = createPlayer({ audio: resultAudio(), large: true });
    $('#result-player').appendChild(state.resultPlayer.element);
  }
  state.resultPlayer.setSource(url, clip.peaks, clip.duration);
  const notes = [];
  if (missingSounds.length) notes.push(missingSounds.join(', ') + ' রেকর্ড করা ছিল না, তাই বাদ গেছে।');
  notes.push(saved ? 'ইতিহাসে সেভ হয়েছে।' : 'ফোনে জায়গা কম, তাই ইতিহাসে সেভ হয়নি — এখনই সেভ/শেয়ার করে নিন।');
  $('#result-note').textContent = notes.join(' ');
  $('#result-note').hidden = false;
  $('#result').hidden = false;
  $('#result').scrollIntoView({ block: 'nearest' });
  state.resultPlayer.play();
}

const ERRORS = {
  quota: ['আজকের ফ্রি সীমা শেষ', 'আপনার Hugging Face অ্যাকাউন্টের আজকের ফ্রি GPU সময় (দিনে প্রায় ৫ মিনিট) শেষ। প্রথম ব্যবহারের ২৪ ঘণ্টা পরে সীমা আবার পুরো ভরে যায় — তখন “আবার চেষ্টা করুন” চাপুন।'],
  sleeping: ['সার্ভার চালু হচ্ছে', 'ফ্রি সার্ভারটা এখন চালু হচ্ছে বা বন্ধ আছে। ২–৩ মিনিট পরে আবার চেষ্টা করুন।'],
  network: ['ইন্টারনেট সংযোগে সমস্যা', 'নেট চালু আছে কিনা দেখে আবার চেষ্টা করুন।'],
  timeout: ['অনেকক্ষণ উত্তর আসেনি', 'সার্ভার খুব ধীরে চলছে। একটু পরে আবার চেষ্টা করুন।'],
  busy: ['সার্ভার এখন খুব ব্যস্ত', 'অনেকে একসাথে ব্যবহার করছে। একটু পরে আবার চেষ্টা করুন।'],
  gpu: ['সার্ভার কাজটা শেষ করতে পারেনি', 'লেখাটা একটু ছোট করে বা একটু পরে আবার চেষ্টা করুন।'],
  token: ['টোকেন কাজ করছে না', 'সেটিংসে দেওয়া Hugging Face টোকেনটা ঠিক নেই। ঠিক করুন বা মুছে দিন।'],
  api: ['ফ্রি সার্ভার বদলে গেছে', 'যে ফ্রি সার্ভারে ভয়েস বানানো হয়, সেটা বদলে গেছে বা বন্ধ। পরে আবার চেষ্টা করুন।'],
  novoice: ['কণ্ঠ রেকর্ড করা নেই', 'আগে “আমার ভয়েস” থেকে কণ্ঠ রেকর্ড করুন।'],
  cancelled: ['বাতিল করা হয়েছে', ''],
  server: ['সার্ভারে সমস্যা হয়েছে', 'একটু পরে আবার চেষ্টা করুন।']
};

const QUOTA_NO_TOKEN = 'টোকেন ছাড়া চালালে Hugging Face আপনার ইন্টারনেট সংযোগ ধরে দিনে মাত্র প্রায় ২ মিনিট ফ্রি GPU দেয়। ' +
  'মোবাইল ডেটায় একই সংযোগ অনেক মানুষ ভাগ করে ব্যবহার করে, তাই আপনি না চালালেও অন্যরা এই সীমা শেষ করে ফেলতে পারে। ' +
  'সমাধান (দুটোই ফ্রি): সেটিংসে একটা ফ্রি Hugging Face টোকেন দিন — তখন সীমা শুধু আপনার, দিনে প্রায় ৫ মিনিট। ' +
  'অথবা Wi-Fi চালু করে আবার চেষ্টা করুন।';

function showError(e, job) {
  const code = (e && e.code && ERRORS[e.code]) ? e.code : 'server';
  const entry = ERRORS[code];
  let text = entry[1];
  if (code === 'quota') {
    // Without a token Hugging Face counts the free quota per internet address, and on mobile data many
    // people share one address: the limit can be used up before the owner made a single voice.
    if (!token()) text = QUOTA_NO_TOKEN;
    if (e.extra && e.extra.retryIn) text += ' (প্রায় ' + toBnDigits(e.extra.retryIn) + ' পরে আবার চেষ্টা করা যাবে।)';
  }
  if (code === 'server' && e && e.message && e.message !== 'server') text += ' (' + String(e.message).slice(0, 160) + ')';
  if (job) {
    const speech = job.steps.filter((s) => s.type === 'speech');
    const done = job.steps.filter((s, i) => s.type === 'speech' && job.results[i]).length;
    if (done > 0 && done < speech.length) {
      text += ' ' + toBnDigits(done) + '/' + toBnDigits(speech.length) + ' ধাপ তৈরি হয়ে আছে — “আবার চেষ্টা করুন” চাপলে বাকিটুকু থেকে শুরু হবে।';
    } else if (code === 'cancelled') {
      text = 'চাইলে আবার চেষ্টা করুন।';
    }
  }
  $('#error-title').textContent = entry[0];
  $('#error-text').textContent = text;
  $('#error-text').hidden = !text;
  $('#error-token').hidden = !(code === 'quota' || code === 'token');
  $('#error').hidden = false;
  $('#error').scrollIntoView({ block: 'nearest' });
}

// ------------------------------------------------------------------ recording sheet
function sheetTexts(s) {
  if (s.kind === 'sound') {
    const snd = soundById(s.sound);
    return { title: snd.bn + ' রেকর্ড', direction: snd.direction, script: '' };
  }
  if (s.kind === 'emotion') {
    const e = emotionById(s.emotion);
    return { title: e.bn + ' — ' + LANG_NAME[s.lang], direction: e.direction + ' নিচের লেখাটা পড়ুন:', script: e.script[s.lang] };
  }
  return {
    title: LANG_NAME[s.lang] + ' কণ্ঠ রেকর্ড',
    direction: s.lang === 'bn' ? 'নিচের লেখাটা স্বাভাবিক গলায় পড়ুন:' : 'নিচের মালয় লেখাটা স্বাভাবিক গলায় পড়ুন:',
    script: LANGS[s.lang].script
  };
}

function openSheet(opts) {
  if (state.sheet) closeSheet();
  pauseAll();
  const s = {
    kind: opts.kind,
    lang: opts.lang || null,
    emotion: opts.emotion || 'normal',
    sound: opts.sound || null,
    recorder: null,
    timer: 0,
    prepared: null,
    players: [],
    urls: []
  };
  s.key = s.kind === 'sound' ? 'sfx:' + s.sound : s.lang + ':' + (s.kind === 'base' ? 'normal' : s.emotion);
  state.sheet = s;
  const texts = sheetTexts(s);
  s.script = texts.script;
  $('#sheet-title').textContent = texts.title;
  $('#rec-direction').textContent = texts.direction;
  $('#rec-script').textContent = texts.script;
  $('#rec-script').setAttribute('lang', s.lang === 'ms' ? 'ms' : 'bn');
  $('#rec-script').hidden = !texts.script;
  $('#rec-tips').hidden = s.kind === 'sound';

  const existing = state.voices[s.key];
  $('#rec-current').hidden = !existing;
  $('#rec-current-player').textContent = '';
  if (existing) {
    if (existing.borrowed) {
      $('#rec-current-player').appendChild(el('p', 'small muted', 'এখন বাংলা রেকর্ডিংটা ব্যবহার হচ্ছে। মালয় উচ্চারণ আরও ভালো করতে নিচের মালয় লেখাটা পড়ে রেকর্ড করুন।'));
    } else {
      const url = URL.createObjectURL(wavBlob(existing.wav));
      s.urls.push(url);
      const p = createPlayer({ src: url, peaks: existing.peaks, duration: existing.duration });
      s.players.push(p);
      $('#rec-current-player').appendChild(p.element);
    }
  }
  $('#rec-borrow').hidden = !(s.kind === 'base' && s.lang === 'ms' && state.voices['bn:normal'] && !(existing && existing.borrowed));
  showReadStep();
  $('#sheet').hidden = false;
  document.documentElement.classList.add('sheet-open');
  $('#sheet .sheet').scrollTop = 0;
}

function showReadStep() {
  const s = state.sheet;
  $('#rec-step-read').hidden = false;
  $('#rec-step-review').hidden = true;
  $('#rec-start').hidden = false;
  $('#rec-live').hidden = true;
  $('#rec-error').hidden = true;
  $('#rec-time').textContent = fmtTime(0);
  $('#rec-meter').style.width = '0%';
  $('#rec-hint').textContent = s && s.kind === 'sound'
    ? 'লাল বোতাম চেপে শুরু করুন, শেষ হলে থামান।'
    : 'লাল বোতাম চেপে পড়া শুরু করুন, শেষ হলে থামান।';
  if (s && s.review) {
    s.review.destroy();
    s.review = null;
  }
  $('#rec-player').textContent = '';
}

function closeSheet() {
  const s = state.sheet;
  if (!s) return;
  if (s.recorder) s.recorder.cancel();
  clearInterval(s.timer);
  s.players.forEach((p) => p.destroy());
  if (s.review) s.review.destroy();
  s.urls.forEach((u) => URL.revokeObjectURL(u));
  state.sheet = null;
  $('#sheet').hidden = true;
  document.documentElement.classList.remove('sheet-open');
}

function recError(text) {
  const box = $('#rec-error');
  box.textContent = text;
  box.hidden = false;
}

function micErrorText(e) {
  const code = e && e.code;
  if (code === 'insecure') return 'মাইক্রোফোন চালাতে https লিংক লাগে। ঠিক লিংকটা থেকে খুলুন।';
  if (code === 'denied') return 'মাইক্রোফোনের অনুমতি পাওয়া যায়নি। iPhone-এর Settings › Safari › Microphone-এ গিয়ে “Allow” করুন, তারপর পেজটা আবার খুলুন। অথবা নিচে থেকে অডিও ফাইল বেছে নিন।';
  if (code === 'nomic') return 'কোনো মাইক্রোফোন পাওয়া যায়নি।';
  return 'রেকর্ডিং শুরু করা যায়নি। পেজটা আবার খুলে চেষ্টা করুন।' + (e && e.message ? ' (' + e.message + ')' : '');
}

async function startRecording() {
  const s = state.sheet;
  if (!s || s.recorder) return;
  pauseAll();
  $('#rec-error').hidden = true;
  const rec = new Recorder({
    maxSeconds: s.kind === 'sound' ? 8 : 18,
    onLevel: (level) => {
      const db = 20 * Math.log10(Math.max(level, 1e-5));
      $('#rec-meter').style.width = Math.max(0, Math.min(100, ((db + 60) / 60) * 100)).toFixed(0) + '%';
    },
    onAutoStop: () => stopRecording()
  });
  s.recorder = rec;
  $('#rec-start').hidden = true;
  $('#rec-live').hidden = false;
  $('#rec-hint').textContent = s.kind === 'sound' ? 'শেষ হলে “থামান” চাপুন।' : 'পড়া শেষ হলে “থামান” চাপুন।';
  try {
    await rec.start();
  } catch (e) {
    if (state.sheet === s) {
      s.recorder = null;
      showReadStep();
      recError(micErrorText(e));
    }
    return;
  }
  if (state.sheet !== s) { rec.cancel(); return; }
  s.timer = setInterval(() => { $('#rec-time').textContent = fmtTime(rec.seconds); }, 250);
}

function stopRecording() {
  const s = state.sheet;
  if (!s || !s.recorder) return;
  clearInterval(s.timer);
  const rec = s.recorder;
  s.recorder = null;
  const data = rec.stop();
  if (!data) {
    showReadStep();
    recError('কিছু রেকর্ড হয়নি। আবার চেষ্টা করুন।');
    return;
  }
  review(data.samples, data.sampleRate, 'mic');
}

function review(samples, sampleRate, source) {
  const s = state.sheet;
  if (!s) return;
  const speech = s.kind !== 'sound';
  const needsText = speech && s.lang === 'bn';
  const cutAt = s.kind === 'sound' ? 6 : (s.lang === 'ms' ? LANGS.ms.maxRefSeconds : 0);
  const prep = prepareReference(samples, sampleRate, cutAt);
  const min = s.kind === 'sound' ? 0.4 : 3;
  const checks = [];
  let blocking = false;
  if (prep.duration < 0.2 || prep.peak < 0.003) {
    checks.push(['bad', 'কোনো আওয়াজ পাওয়া যায়নি। মাইক্রোফোন ঠিক আছে কিনা দেখুন।']);
    blocking = true;
  } else if (prep.duration < min) {
    checks.push(['bad', 'রেকর্ডিং খুব ছোট (' + secondsText(prep.duration) + ')। অন্তত ' + toBnDigits(min) + ' সেকেন্ড লাগবে।']);
    blocking = true;
  } else if (needsText && prep.duration > LANGS.bn.maxRefSeconds) {
    checks.push(['bad', 'রেকর্ডিং ' + secondsText(prep.duration) + ' — ১৪ সেকেন্ডের বেশি হয়ে গেছে। একটু ঝরঝরে করে আবার পড়ুন।']);
    blocking = true;
  } else {
    checks.push(['ok', 'দৈর্ঘ্য ঠিক আছে: ' + secondsText(prep.duration)]);
    if (prep.peak < 0.06) checks.push(['warn', 'আওয়াজ একটু কম। ভালো ফলের জন্য ফোনটা মুখের একটু কাছে ধরে আবার রেকর্ড করতে পারেন।']);
    else if (prep.clippedRatio > 0.002) checks.push(['warn', 'আওয়াজ ফেটে গেছে। ফোনটা একটু দূরে ধরে আবার রেকর্ড করতে পারেন।']);
    else checks.push(['ok', 'আওয়াজ পরিষ্কার']);
    if (prep.cut) checks.push(['ok', 'প্রথম ' + toBnDigits(cutAt) + ' সেকেন্ড রাখা হয়েছে (এটুকুই যথেষ্ট)']);
  }
  const list = $('#rec-checks');
  list.textContent = '';
  checks.forEach((c) => {
    const li = el('li', c[0]);
    li.innerHTML = '<span class="ico">' + icon(c[0] === 'ok' ? 'check' : 'alert') + '</span>';
    li.appendChild(el('span', '', c[1]));
    list.appendChild(li);
  });

  const wav = encodeWavBuffer(prep.samples, prep.sampleRate);
  const url = URL.createObjectURL(wavBlob(wav));
  s.urls.push(url);
  const peaks = computePeaks(prep.samples, 120);
  if (s.review) s.review.destroy();
  s.review = createPlayer({ src: url, peaks: peaks, duration: prep.duration });
  $('#rec-player').textContent = '';
  $('#rec-player').appendChild(s.review.element);
  s.prepared = blocking ? null : { wav: wav, duration: prep.duration, peaks: peaks, source: source };

  $('#rec-transcript-field').hidden = !needsText || blocking;
  if (needsText) $('#rec-transcript').value = source === 'mic' ? s.script : '';
  $('#rec-consent').checked = false;
  $('#rec-consent').closest('label').hidden = blocking;
  $('#rec-save').disabled = true;
  $('#rec-save').hidden = blocking;
  $('#rec-step-read').hidden = true;
  $('#rec-step-review').hidden = false;
  if (source === 'file' && needsText && !blocking) {
    $('#rec-transcript').placeholder = 'ফাইলে যা বলা আছে, হুবহু সেটা এখানে লিখুন';
  }
  requestAnimationFrame(() => s.review && s.review.render());
}

async function saveRecording() {
  const s = state.sheet;
  if (!s || !s.prepared || !$('#rec-consent').checked) return;
  const needsText = s.kind !== 'sound' && s.lang === 'bn';
  let refText = '';
  if (needsText) {
    refText = prepareText($('#rec-transcript').value, 'bn');
    if (refText.length < 5) {
      toast('আপনি যা পড়েছেন সেটা লিখুন।');
      $('#rec-transcript').focus();
      return;
    }
  }
  const voice = {
    key: s.key,
    kind: s.kind,
    lang: s.lang,
    emotion: s.kind === 'sound' ? null : (s.kind === 'base' ? 'normal' : s.emotion),
    sound: s.sound,
    wav: s.prepared.wav,
    refText: refText,
    duration: s.prepared.duration,
    peaks: s.prepared.peaks,
    source: s.prepared.source,
    createdAt: Date.now()
  };
  try {
    await store.saveVoice(voice);
  } catch (e) {
    toast('সেভ করা যায়নি। ফোনে জায়গা আছে কিনা দেখুন।', 5000);
    return;
  }
  state.voices[voice.key] = voice;
  store.requestPersistence();
  const label = sheetTexts(s).title.replace(' রেকর্ড', '');
  closeSheet();
  toast(label + ' সেভ হয়েছে ✓');
  if (s.kind === 'base' && s.lang === 'bn' && !hasBase('ms')) {
    setTimeout(() => toast('এবার চাইলে “মালয়” বেছে নিয়ে মালয় কণ্ঠও রেকর্ড করুন।', 4500), 3300);
  }
  refreshViews();
}

async function borrowBengali() {
  const voice = { key: 'ms:normal', kind: 'base', lang: 'ms', emotion: 'normal', borrowed: true, createdAt: Date.now() };
  try {
    await store.saveVoice(voice);
  } catch (e) {
    toast('সেভ করা যায়নি।');
    return;
  }
  state.voices['ms:normal'] = voice;
  closeSheet();
  toast('মালয়ের জন্য আপনার বাংলা রেকর্ডিং ব্যবহার হবে ✓');
  refreshViews();
}

async function deleteVoiceKey(key) {
  if (!window.confirm('এই রেকর্ডিংটা মুছে ফেলবেন?')) return;
  await store.deleteVoice(key);
  delete state.voices[key];
  if (key === 'bn:normal' && state.voices['ms:normal'] && state.voices['ms:normal'].borrowed) {
    await store.deleteVoice('ms:normal');
    delete state.voices['ms:normal'];
  }
  if (state.sheet && state.sheet.key === key) closeSheet();
  toast('মুছে ফেলা হয়েছে');
  refreshViews();
}

function refreshViews() {
  if (state.tab === 'speak') renderSpeak();
  if (state.tab === 'voices') renderVoices();
  if (state.tab === 'settings') renderSettings();
}

// ------------------------------------------------------------------ voices view
function clearVoicePlayers() {
  state.voicePlayers.forEach((p) => p.destroy());
  state.voiceUrls.forEach((u) => URL.revokeObjectURL(u));
  state.voicePlayers = [];
  state.voiceUrls = [];
}

function voicePlayer(voice) {
  const url = URL.createObjectURL(wavBlob(voice.wav));
  state.voiceUrls.push(url);
  const p = createPlayer({ src: url, peaks: voice.peaks, duration: voice.duration });
  state.voicePlayers.push(p);
  return p.element;
}

function renderVoices() {
  clearVoicePlayers();
  const cards = $('#voice-cards');
  cards.textContent = '';
  ['bn', 'ms'].forEach((lang) => {
    const v = state.voices[lang + ':normal'];
    const card = el('div', 'card voice-card');
    const head = el('div', 'row');
    head.appendChild(el('h2', 'grow', LANG_NAME[lang] + ' কণ্ঠ'));
    const ready = hasBase(lang);
    head.appendChild(el('span', 'status' + (ready ? ' ok' : ''), ready ? 'তৈরি ✓' : 'রেকর্ড বাকি'));
    card.appendChild(head);
    if (v && v.borrowed) {
      card.appendChild(el('p', 'small muted', 'বাংলা রেকর্ডিংটা দিয়ে মালয় বলা হচ্ছে। মালয় উচ্চারণ আরও ভালো করতে একটা মালয় লেখা পড়ে রেকর্ড করুন।'));
    } else if (v) {
      card.appendChild(voicePlayer(v));
      card.appendChild(el('p', 'small muted', 'রেকর্ড করা হয়েছে ' + fmtDate(v.createdAt)));
    } else {
      card.appendChild(el('p', 'small muted', lang === 'bn'
        ? 'একটা ছোট বাংলা লেখা পড়ে (প্রায় ১০ সেকেন্ড) আপনার কণ্ঠ রেকর্ড করুন।'
        : 'একটা ছোট মালয় লেখা পড়ে রেকর্ড করুন, অথবা বাংলা রেকর্ডিংটাই ব্যবহার করুন।'));
    }
    const actions = el('div', 'actions');
    const rec = button('btn sm' + (v && !v.borrowed ? '' : ' primary'), 'mic', v && !v.borrowed ? 'আবার রেকর্ড' : 'রেকর্ড করুন');
    rec.addEventListener('click', () => openSheet({ kind: 'base', lang: lang }));
    actions.appendChild(rec);
    if (lang === 'ms' && !v && state.voices['bn:normal']) {
      const borrow = button('btn sm', null, 'বাংলা রেকর্ডিংটাই নিন');
      borrow.addEventListener('click', borrowBengali);
      actions.appendChild(borrow);
    }
    if (v) {
      const del = button('btn sm ghost danger-text', 'trash', 'মুছুন');
      del.addEventListener('click', () => deleteVoiceKey(lang + ':normal'));
      actions.appendChild(del);
    }
    card.appendChild(actions);
    cards.appendChild(card);
  });

  $$('[data-emo-lang]').forEach((b) => b.setAttribute('aria-selected', String(b.getAttribute('data-emo-lang') === state.emoLang)));
  const grid = $('#emo-grid');
  grid.textContent = '';
  EMOTIONS.filter((e) => e.id !== 'normal').forEach((e) => {
    const own = state.voices[state.emoLang + ':' + e.id];
    const fromBn = state.emoLang === 'ms' && !own && state.voices['bn:' + e.id];
    const tile = el('button', 'tile' + (own ? ' done' : (fromBn ? ' borrowed' : '')));
    tile.type = 'button';
    tile.appendChild(el('b', '', e.bn));
    tile.appendChild(el('small', '', own ? 'রেকর্ড করা আছে ✓' : (fromBn ? 'বাংলারটা কাজে লাগবে ✓' : 'রেকর্ড করুন +')));
    tile.addEventListener('click', () => openSheet({ kind: 'emotion', lang: state.emoLang, emotion: e.id }));
    grid.appendChild(tile);
  });

  const sounds = $('#sound-grid');
  sounds.textContent = '';
  SOUNDS.forEach((snd) => {
    const own = state.voices['sfx:' + snd.id];
    const tile = el('button', 'tile' + (own ? ' done' : ''));
    tile.type = 'button';
    tile.appendChild(el('b', '', snd.bn));
    tile.appendChild(el('small', '', own ? 'রেকর্ড করা আছে ✓' : 'রেকর্ড করুন +'));
    tile.addEventListener('click', () => openSheet({ kind: 'sound', sound: snd.id }));
    sounds.appendChild(tile);
  });
}

// ------------------------------------------------------------------ history view
function clearHistoryPlayers() {
  state.historyPlayers.forEach((p) => p.destroy());
  state.historyUrls.forEach((u) => URL.revokeObjectURL(u));
  state.historyPlayers = [];
  state.historyUrls = [];
}

async function renderHistory() {
  clearHistoryPlayers();
  const list = await store.listClips();
  const box = $('#history-list');
  box.textContent = '';
  $('#history-empty').hidden = list.length > 0;
  list.slice(0, 150).forEach((c) => {
    const card = el('article', 'card clip');
    const head = el('button', 'clip-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    const meta = el('div', 'meta');
    meta.appendChild(el('span', 'lang', LANG_NAME[c.lang] || c.lang));
    meta.appendChild(el('span', '', fmtTime(c.duration)));
    meta.appendChild(el('span', '', fmtDate(c.createdAt)));
    head.appendChild(meta);
    head.appendChild(el('div', 'txt', c.text));
    card.appendChild(head);
    const body = el('div', 'clip-body');
    body.hidden = true;
    card.appendChild(body);
    let loaded = false;
    head.addEventListener('click', async () => {
      const open = body.hidden;
      body.hidden = !open;
      head.setAttribute('aria-expanded', String(open));
      if (!open || loaded) return;
      loaded = true;
      const full = await store.getClip(c.id);
      if (!full) { body.appendChild(el('p', 'small muted', 'অডিওটা পাওয়া যায়নি।')); return; }
      const blob = wavBlob(full.wav);
      const url = URL.createObjectURL(blob);
      state.historyUrls.push(url);
      const player = createPlayer({ src: url, peaks: full.peaks, duration: full.duration });
      state.historyPlayers.push(player);
      body.appendChild(player.element);
      const row = el('div', 'row');
      const share = button('btn sm primary', 'share', 'সেভ / শেয়ার');
      share.addEventListener('click', () => shareOrSave(blob, fileName(full)));
      const reuse = button('btn sm', 'edit', 'লেখাটা আবার নিন');
      reuse.addEventListener('click', () => {
        showTab('speak');
        setLang(full.lang);
        $('#text').value = full.text;
        saveDraft();
        updateCount();
      });
      const del = button('btn sm ghost danger-text', 'trash', 'মুছুন');
      del.addEventListener('click', async () => {
        if (!window.confirm('এই অডিওটা মুছে ফেলবেন?')) return;
        player.destroy();
        await store.deleteClip(c.id);
        card.remove();
        if (!$('#history-list').children.length) $('#history-empty').hidden = false;
      });
      row.appendChild(share);
      row.appendChild(reuse);
      row.appendChild(del);
      body.appendChild(row);
      requestAnimationFrame(() => player.render());
    });
    box.appendChild(card);
  });
}

// ------------------------------------------------------------------ settings view
function tokenStatus(text, cls) {
  const s = $('#token-status');
  s.textContent = text;
  s.className = 'small token-status' + (cls ? ' ' + cls : '');
}

function renderSettings() {
  const t = token();
  $('#token').value = t;
  if (t) {
    const name = store.settings.get('hfName', '');
    tokenStatus('টোকেন সেভ করা আছে' + (name ? ' (' + name + ')' : '') + ' ✓', 'ok');
  } else {
    tokenStatus('এখন টোকেন ছাড়া ফ্রি সীমায় চলছে।', '');
  }
  const sv = servers();
  $('#server-bn').value = sv.bn;
  $('#server-ms').value = sv.ms;
  renderServerList();
  $('#home-card').hidden = isStandalone();
  renderStorage();
}

function renderServerList() {
  const list = $('#server-list');
  list.textContent = '';
  [['bn', 'বাংলা (IndicF5)'], ['ms', 'মালয় (Chatterbox)']].forEach((pair) => {
    const li = el('li');
    li.appendChild(el('span', '', pair[1]));
    const st = state.serverStatus[pair[0]];
    let text = 'পরীক্ষা করা হয়নি';
    let cls = 'muted';
    if (st === 'checking') text = 'পরীক্ষা হচ্ছে…';
    else if (st && st.ok) { text = 'চালু আছে ✓'; cls = 'ok'; }
    else if (st && st.code === 'sleeping') { text = 'চালু হচ্ছে / বন্ধ'; cls = 'bad'; }
    else if (st) { text = 'পাওয়া যাচ্ছে না'; cls = 'bad'; }
    li.appendChild(el('span', cls, text));
    list.appendChild(li);
  });
}

async function checkServers() {
  const sv = servers();
  state.serverStatus = { bn: 'checking', ms: 'checking' };
  renderServerList();
  await Promise.all(['bn', 'ms'].map(async (lang) => {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 20000);
    state.serverStatus[lang] = await pingSpace(sv[lang], controller.signal);
    clearTimeout(t);
    renderServerList();
  }));
}

async function renderStorage() {
  const clips = await store.listClips();
  const voices = Object.keys(state.voices).filter((k) => !state.voices[k].borrowed).length;
  let text = toBnDigits(voices) + 'টা রেকর্ডিং · ' + toBnDigits(clips.length) + 'টা বানানো অডিও';
  const usage = await store.storageUsage();
  if (usage && usage.used) text += ' · ' + toBnDigits((usage.used / 1048576).toFixed(1)) + ' MB ব্যবহার হচ্ছে';
  if (!store.isPersistent()) text += ' · এই ব্রাউজারে স্থায়ীভাবে সেভ হচ্ছে না (Private Browsing বন্ধ করুন)';
  $('#storage-info').textContent = text;
}

async function saveToken() {
  const value = $('#token').value.trim();
  if (!value) {
    removeToken();
    return;
  }
  if (!/^hf_[A-Za-z0-9]{10,}$/.test(value)) {
    tokenStatus('টোকেনটা ঠিক মনে হচ্ছে না — এটা hf_ দিয়ে শুরু হয়।', 'bad');
    return;
  }
  tokenStatus('যাচাই হচ্ছে…', '');
  try {
    const name = await whoami(value);
    store.settings.set('hfToken', value);
    store.settings.set('hfName', name);
    tokenStatus('টোকেন ঠিক আছে' + (name ? ' (' + name + ')' : '') + ' ✓', 'ok');
  } catch (e) {
    if (e && e.code === 'token') {
      tokenStatus('টোকেনটা কাজ করছে না। আবার কপি করে বসান।', 'bad');
    } else {
      store.settings.set('hfToken', value);
      store.settings.set('hfName', '');
      tokenStatus('সেভ হয়েছে (এখন যাচাই করা গেল না, নেট দেখুন)।', 'ok');
    }
  }
}

function removeToken() {
  store.settings.set('hfToken', '');
  store.settings.set('hfName', '');
  $('#token').value = '';
  tokenStatus('টোকেন মুছে দেওয়া হয়েছে। এখন টোকেন ছাড়া ফ্রি সীমায় চলবে।', '');
}

const SERVER_RE = /^(https:\/\/[a-z0-9][a-z0-9-]*\.hf\.space|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/i;
function saveServers() {
  const bn = $('#server-bn').value.trim().replace(/\/+$/, '');
  const ms = $('#server-ms').value.trim().replace(/\/+$/, '');
  if (!SERVER_RE.test(bn) || !SERVER_RE.test(ms)) {
    toast('ঠিকানা https://…hf.space ধরনের হতে হবে।', 4000);
    return;
  }
  store.settings.set('servers', { bn: bn === DEFAULT_SERVERS.bn ? '' : bn, ms: ms === DEFAULT_SERVERS.ms ? '' : ms });
  state.serverStatus = {};
  renderSettings();
  toast('সার্ভারের ঠিকানা সেভ হয়েছে');
}

// ------------------------------------------------------------------ wiring
function bind() {
  $$('.tabbar button').forEach((b) => b.addEventListener('click', () => showTab(b.getAttribute('data-tab'))));

  $$('[data-lang]').forEach((b) => b.addEventListener('click', () => {
    if (state.lang !== b.getAttribute('data-lang')) setLang(b.getAttribute('data-lang'));
  }));
  const ta = $('#text');
  ta.addEventListener('input', () => { saveDraft(); updateCount(); });
  ['focus', 'click', 'keyup', 'select'].forEach((ev) => ta.addEventListener(ev, () => { state.caretKnown = true; }));
  const tagbar = $('#tagbar');
  const keepFocus = (e) => { if (e.target.closest && e.target.closest('.chip')) e.preventDefault(); };
  tagbar.addEventListener('mousedown', keepFocus);
  tagbar.addEventListener('click', (e) => {
    const chip = e.target.closest && e.target.closest('[data-tag]');
    if (chip) insertTag(chip.getAttribute('data-tag'));
  });
  $('#sample-btn').addEventListener('click', () => {
    ta.value = LANGS[state.lang].sample;
    state.caretKnown = false;
    saveDraft();
    updateCount();
  });
  $('#clear-btn').addEventListener('click', () => {
    if (ta.value && !window.confirm('লেখাটা মুছে ফেলবেন?')) return;
    ta.value = '';
    saveDraft();
    updateCount();
    ta.focus();
  });
  $('#setup-btn').addEventListener('click', () => openSheet({ kind: 'base', lang: state.lang }));
  $('#setup-borrow').addEventListener('click', borrowBengali);
  $('#generate').addEventListener('click', onGenerate);
  $('#cancel-btn').addEventListener('click', () => { if (state.controller) state.controller.abort(); });
  $('#error-retry').addEventListener('click', () => {
    if (state.job) {
      unlockAudio();
      runJob();
    } else {
      onGenerate();
    }
  });
  $('#error-token').addEventListener('click', () => showTab('settings'));
  $('#share-btn').addEventListener('click', () => {
    if (state.result) shareOrSave(state.result.blob, fileName(state.result.clip));
  });
  $('#again-btn').addEventListener('click', onGenerate);

  $('#speed').addEventListener('input', () => { store.settings.set('speed', Number($('#speed').value)); renderOptions(); });
  $('#intensity').addEventListener('input', () => { store.settings.set('intensity', Number($('#intensity').value)); renderOptions(); });
  $('#options-reset').addEventListener('click', () => {
    store.settings.set('speed', '');
    store.settings.set('intensity', '');
    renderOptions();
  });

  $$('[data-emo-lang]').forEach((b) => b.addEventListener('click', () => {
    state.emoLang = b.getAttribute('data-emo-lang');
    renderVoices();
  }));

  $('#sheet-close').addEventListener('click', closeSheet);
  $('#sheet').addEventListener('click', (e) => { if (e.target === $('#sheet') && !(state.sheet && state.sheet.recorder)) closeSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.sheet && !state.sheet.recorder) closeSheet(); });
  $('#rec-start').addEventListener('click', startRecording);
  $('#rec-stop').addEventListener('click', stopRecording);
  $('#rec-redo').addEventListener('click', showReadStep);
  $('#rec-save').addEventListener('click', saveRecording);
  $('#rec-borrow').addEventListener('click', borrowBengali);
  $('#rec-delete').addEventListener('click', () => { if (state.sheet) deleteVoiceKey(state.sheet.key); });
  $('#rec-consent').addEventListener('change', () => {
    $('#rec-save').disabled = !($('#rec-consent').checked && state.sheet && state.sheet.prepared);
  });
  $('#rec-file').addEventListener('change', async (e) => {
    const input = e.target;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file || !state.sheet) return;
    if (file.size > 30 * 1024 * 1024) {
      recError('ফাইলটা অনেক বড়। ছোট একটা অডিও (এক মিনিটের কম) দিন।');
      return;
    }
    try {
      const audio = await decodeToMono(file);
      review(audio.samples, audio.sampleRate, 'file');
    } catch (err) {
      recError('এই ফাইলটা পড়া যায়নি। m4a, mp3 বা wav অডিও দিন।');
    }
  });

  $('#token-show').addEventListener('click', () => {
    const input = $('#token');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('#token-show').textContent = show ? 'লুকান' : 'দেখান';
  });
  $('#token-save').addEventListener('click', saveToken);
  $('#token-remove').addEventListener('click', removeToken);
  $('#server-check').addEventListener('click', checkServers);
  $('#server-save').addEventListener('click', saveServers);
  $('#server-reset').addEventListener('click', () => {
    store.settings.set('servers', '');
    state.serverStatus = {};
    renderSettings();
    toast('আগের ঠিকানায় ফেরানো হয়েছে');
  });
  $('#clear-history').addEventListener('click', async () => {
    if (!window.confirm('সব বানানো অডিও মুছে ফেলবেন? (আপনার কণ্ঠের রেকর্ডিং থাকবে)')) return;
    const clips = await store.listClips();
    for (const c of clips) await store.deleteClip(c.id);
    toast('ইতিহাস মুছে ফেলা হয়েছে');
    renderStorage();
  });
  $('#clear-all').addEventListener('click', async () => {
    if (!window.confirm('সব রেকর্ডিং, ইতিহাস আর সেটিংস মুছে ফেলবেন? এটা ফেরানো যাবে না।')) return;
    await store.clearAll();
    ['hfToken', 'hfName', 'servers', 'speed', 'intensity', 'draft.bn', 'draft.ms'].forEach((k) => store.settings.set(k, ''));
    state.voices = {};
    state.job = null;
    toast('সব মুছে ফেলা হয়েছে');
    setLang(state.lang);
    renderSettings();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.running) keepAwake(true);
  });
}

async function boot() {
  hydrateIcons();
  try {
    state.voices = await store.getVoices();
  } catch (e) {
    state.voices = {};
  }
  bind();
  renderOptions();
  setLang(state.lang);
  if (!store.isPersistent()) {
    toast('এই ব্রাউজারে রেকর্ডিং স্থায়ীভাবে সেভ হবে না (Private Browsing?)।', 6000);
  }
}

boot().catch((e) => {
  const main = $('#main');
  if (main) {
    main.textContent = '';
    main.appendChild(el('p', 'card', 'অ্যাপটা চালু করা যায়নি। পেজটা আবার খুলুন। (' + (e && e.message ? e.message : e) + ')'));
  }
});
