// Everything stays on this phone: voices and history in IndexedDB, small settings in localStorage.
// Audio is stored as ArrayBuffer (more reliable than Blob in older iOS Safari).

const DB_NAME = 'kontho-iphone';
const DB_VERSION = 1;
let dbPromise = null;
const memory = { voices: {}, clips: {} };
let useMemory = false;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let req;
    try {
      req = window.indexedDB.open(DB_NAME, DB_VERSION);
    } catch (e) {
      useMemory = true;
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('voices')) db.createObjectStore('voices', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('clips')) {
        const clips = db.createObjectStore('clips', { keyPath: 'id' });
        clips.createIndex('createdAt', 'createdAt');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { useMemory = true; resolve(null); };
    req.onblocked = () => { useMemory = true; resolve(null); };
  });
  return dbPromise;
}

export function isPersistent() {
  return !useMemory;
}

function run(storeName, mode, action) {
  return openDb().then((db) => {
    if (!db) return action(null);
    return new Promise((resolve, reject) => {
      let result;
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = action(store);
      if (req) req.onsuccess = () => { result = req.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('aborted'));
    });
  });
}

function memoryList(name) {
  return Object.keys(memory[name]).map((k) => memory[name][k]);
}

export async function getVoices() {
  const list = useMemory ? memoryList('voices') : await run('voices', 'readonly', (s) => (s ? s.getAll() : null));
  const map = {};
  (list || memoryList('voices')).forEach((v) => { map[v.key] = v; });
  return map;
}

export async function saveVoice(voice) {
  if (useMemory) { memory.voices[voice.key] = voice; return; }
  await run('voices', 'readwrite', (s) => (s ? s.put(voice) : (memory.voices[voice.key] = voice, null)));
}

export async function deleteVoice(key) {
  delete memory.voices[key];
  if (!useMemory) await run('voices', 'readwrite', (s) => (s ? s.delete(key) : null));
}

// Clip list without the audio (fast to show).
export async function listClips() {
  let list;
  if (useMemory) list = memoryList('clips');
  else list = await run('clips', 'readonly', (s) => (s ? s.getAll() : null)) || memoryList('clips');
  return list
    .map((c) => ({ id: c.id, lang: c.lang, text: c.text, duration: c.duration, createdAt: c.createdAt, peaks: c.peaks, size: c.wav ? c.wav.byteLength : 0 }))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function getClip(id) {
  if (useMemory) return memory.clips[id] || null;
  return (await run('clips', 'readonly', (s) => (s ? s.get(id) : null))) || memory.clips[id] || null;
}

export async function saveClip(clip) {
  if (useMemory) { memory.clips[clip.id] = clip; return; }
  await run('clips', 'readwrite', (s) => (s ? s.put(clip) : (memory.clips[clip.id] = clip, null)));
}

export async function deleteClip(id) {
  delete memory.clips[id];
  if (!useMemory) await run('clips', 'readwrite', (s) => (s ? s.delete(id) : null));
}

export async function clearAll() {
  memory.voices = {};
  memory.clips = {};
  if (useMemory) return;
  await run('voices', 'readwrite', (s) => (s ? s.clear() : null));
  await run('clips', 'readwrite', (s) => (s ? s.clear() : null));
}

// Asks the browser not to evict our data (Safari 17+, Chrome). Harmless elsewhere.
export function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (e) { /* ignore */ }
}

export async function storageUsage() {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      return { used: e.usage || 0, quota: e.quota || 0 };
    }
  } catch (e) { /* ignore */ }
  return null;
}

const PREFIX = 'kontho.';
export const settings = {
  get(name, fallback) {
    try {
      const v = window.localStorage.getItem(PREFIX + name);
      return v === null ? fallback : JSON.parse(v);
    } catch (e) {
      return fallback;
    }
  },
  set(name, value) {
    try {
      if (value === undefined || value === null || value === '') window.localStorage.removeItem(PREFIX + name);
      else window.localStorage.setItem(PREFIX + name, JSON.stringify(value));
    } catch (e) { /* ignore */ }
  }
};
