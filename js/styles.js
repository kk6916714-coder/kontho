// Emotion tags, like ElevenLabs audio tags: [খুশি] আজ খুব ভালো লাগছে! [দুঃখ] কিন্তু...
// The free voice models copy the feeling of the voice sample they get, so each emotion can
// have its own short recording of the user's voice. Without one, the app falls back to
// model settings (Malay) and speed/volume changes (both languages).

export const EMOTIONS = [
  {
    id: 'normal', bn: 'স্বাভাবিক', names: ['স্বাভাবিক', 'সাধারণ', 'normal', 'neutral', 'biasa'],
    ms: { ex: 0.5, cfg: 0.5, temp: 0.8 }, fallback: {}
  },
  {
    id: 'happy', bn: 'খুশি', names: ['খুশি', 'আনন্দ', 'আনন্দে', 'happy', 'cheerful', 'joyful', 'gembira'],
    direction: 'হাসিমুখে, খুশি আর প্রাণবন্ত গলায় পড়ুন।',
    script: {
      bn: 'কী দারুণ খবর! আমি তো বিশ্বাসই করতে পারছি না, আজ সত্যিই আমার জীবনের সবচেয়ে আনন্দের দিন!',
      ms: 'Wah, berita yang sangat baik! Saya tak sangka langsung, hari ini memang hari paling gembira dalam hidup saya!'
    },
    ms: { ex: 0.75, cfg: 0.4, temp: 0.8 }, fallback: { speed: 1.04 }
  },
  {
    id: 'sad', bn: 'দুঃখ', names: ['দুঃখ', 'দুঃখী', 'দুঃখে', 'কষ্ট', 'মন খারাপ', 'sad', 'sadly', 'sedih'],
    direction: 'ধীরে, ভারী মন নিয়ে, দুঃখের গলায় পড়ুন।',
    script: {
      bn: 'ও চলে যাওয়ার পর থেকে বাড়িটা কেমন যেন ফাঁকা লাগে। প্রতিদিন সন্ধ্যায় ওর কথা খুব মনে পড়ে।',
      ms: 'Sejak dia pergi, rumah ini terasa sangat sunyi. Setiap petang saya teringat akan dia.'
    },
    ms: { ex: 0.35, cfg: 0.5, temp: 0.7 }, fallback: { speed: 0.92, gain: 0.9 }
  },
  {
    id: 'angry', bn: 'রাগ', names: ['রাগ', 'রাগী', 'রেগে', 'রাগে', 'angry', 'angrily', 'marah'],
    direction: 'রেগে গিয়ে, জোর দিয়ে পড়ুন (চিৎকার না করে)।',
    script: {
      bn: 'আমি কতবার বলেছি এই কাজটা এভাবে করবে না! তুমি কি আমার কথা একবারও শোনো না?',
      ms: 'Berapa kali saya sudah cakap, jangan buat kerja macam ini! Awak tak pernah dengar cakap saya ke?'
    },
    ms: { ex: 1.0, cfg: 0.35, temp: 0.85 }, fallback: { speed: 1.05, gain: 1.1 }
  },
  {
    id: 'excited', bn: 'উত্তেজিত', names: ['উত্তেজিত', 'উত্তেজনা', 'excited', 'excitedly', 'teruja'],
    direction: 'খুব উত্তেজিত হয়ে, একটু দ্রুত পড়ুন।',
    script: {
      bn: 'তাড়াতাড়ি এসো, দেখো দেখো! আমরা জিতে গেছি! এটা একদম অবিশ্বাস্য!',
      ms: 'Cepat datang sini, tengok ni! Kita menang! Ini memang luar biasa!'
    },
    ms: { ex: 0.95, cfg: 0.3, temp: 0.85 }, fallback: { speed: 1.08, gain: 1.05 }
  },
  {
    id: 'calm', bn: 'শান্ত', names: ['শান্ত', 'নরম', 'শান্তভাবে', 'calm', 'calmly', 'soft', 'softly', 'gentle', 'tenang', 'lembut'],
    direction: 'খুব শান্ত, নরম আর ধীর গলায় পড়ুন।',
    script: {
      bn: 'চোখ বন্ধ করো, ধীরে ধীরে শ্বাস নাও। সব কিছু ঠিক হয়ে যাবে, কোনো চিন্তা কোরো না।',
      ms: 'Tutup mata awak, tarik nafas perlahan-lahan. Semuanya akan baik-baik saja, jangan risau.'
    },
    ms: { ex: 0.3, cfg: 0.5, temp: 0.6 }, fallback: { speed: 0.94, gain: 0.85 }
  },
  {
    id: 'whisper', bn: 'ফিসফিস', names: ['ফিসফিস', 'ফিসফিসিয়ে', 'ফিসফিস করে', 'whisper', 'whispers', 'whispering', 'berbisik', 'bisik'],
    direction: 'সত্যি সত্যি ফিসফিস করে পড়ুন।',
    script: {
      bn: 'আস্তে কথা বলো, বাচ্চাটা ঘুমাচ্ছে। কাউকে বোলো না, এটা শুধু তোমার আর আমার গোপন কথা।',
      ms: 'Cakap perlahan sikit, budak itu sedang tidur. Jangan beritahu sesiapa, ini rahsia kita berdua.'
    },
    ms: { ex: 0.3, cfg: 0.5, temp: 0.6 }, fallback: { speed: 0.96, gain: 0.5 }
  },
  {
    id: 'scared', bn: 'ভয়', names: ['ভয়', 'ভীত', 'ভয়ে', 'scared', 'afraid', 'fearful', 'nervous', 'takut'],
    direction: 'ভয় পাওয়া, কাঁপা কাঁপা গলায় পড়ুন।',
    script: {
      bn: 'কে ওখানে? দরজার বাইরে কিসের শব্দ হলো? আমার খুব ভয় করছে।',
      ms: 'Siapa di sana? Bunyi apa di luar pintu tadi? Saya sangat takut.'
    },
    ms: { ex: 0.8, cfg: 0.4, temp: 0.85 }, fallback: { speed: 1.05, gain: 0.95 }
  },
  {
    id: 'surprised', bn: 'অবাক', names: ['অবাক', 'বিস্মিত', 'বিস্ময়', 'surprised', 'shocked', 'amazed', 'terkejut'],
    direction: 'খুব অবাক হয়ে পড়ুন।',
    script: {
      bn: 'সত্যি বলছ? এত বছর পরে তুমি এখানে! আমি তো ভাবতেই পারিনি!',
      ms: 'Betul ke? Selepas bertahun-tahun, awak ada di sini! Saya langsung tak sangka!'
    },
    ms: { ex: 0.85, cfg: 0.4, temp: 0.8 }, fallback: { speed: 1.03 }
  }
];

export const SPEEDS = [
  { id: 'slow', bn: 'ধীরে', names: ['ধীরে', 'ধীরে ধীরে', 'slow', 'slowly', 'perlahan'], speed: 0.85 },
  { id: 'fast', bn: 'দ্রুত', names: ['দ্রুত', 'তাড়াতাড়ি', 'fast', 'quickly', 'cepat'], speed: 1.15 }
];

export const PAUSES = [
  { id: 'pause', bn: 'বিরতি', names: ['বিরতি', 'থামো', 'pause', 'short pause', 'jeda'], seconds: 0.7 },
  { id: 'longpause', bn: 'লম্বা বিরতি', names: ['লম্বা বিরতি', 'long pause', 'jeda panjang'], seconds: 1.6 }
];

// Non-speech sounds the user records once in their own voice; inserted as they are.
export const SOUNDS = [
  {
    id: 'laugh', bn: 'হাসি', names: ['হাসি', 'হাসে', 'হাসছে', 'হেসে', 'laugh', 'laughs', 'laughing', 'chuckle', 'chuckles', 'ketawa', 'gelak'],
    direction: 'স্বাভাবিকভাবে ২–৩ সেকেন্ড হাসুন।'
  },
  {
    id: 'sigh', bn: 'দীর্ঘশ্বাস', names: ['দীর্ঘশ্বাস', 'sigh', 'sighs', 'mengeluh'],
    direction: 'একটা লম্বা দীর্ঘশ্বাস ফেলুন।'
  }
];

export function emotionById(id) {
  for (let i = 0; i < EMOTIONS.length; i++) if (EMOTIONS[i].id === id) return EMOTIONS[i];
  return EMOTIONS[0];
}

export function soundById(id) {
  for (let i = 0; i < SOUNDS.length; i++) if (SOUNDS[i].id === id) return SOUNDS[i];
  return null;
}

function key(name) {
  let s = String(name).trim().toLowerCase().replace(/\s+/g, ' ');
  if (s.normalize) s = s.normalize('NFC');
  return s.replace(/[\u200c\u200d]/g, '');
}

const TAGS = {};
EMOTIONS.forEach((e) => e.names.forEach((n) => { TAGS[key(n)] = { kind: 'emotion', id: e.id }; }));
SPEEDS.forEach((s) => s.names.forEach((n) => { TAGS[key(n)] = { kind: 'speed', id: s.id, speed: s.speed }; }));
PAUSES.forEach((p) => p.names.forEach((n) => { TAGS[key(n)] = { kind: 'pause', id: p.id, seconds: p.seconds }; }));
SOUNDS.forEach((s) => s.names.forEach((n) => { TAGS[key(n)] = { kind: 'sound', id: s.id }; }));
['স্বাভাবিক গতি', 'normal speed'].forEach((n) => { TAGS[key(n)] = { kind: 'speed', id: 'normal', speed: 1 }; });

export function lookupTag(name) {
  return TAGS[key(name)] || null;
}

// Splits text with [tags] into speech runs, pauses and sounds.
// An emotion or speed tag lasts until the next one; [স্বাভাবিক] resets both.
export function parseTags(text) {
  const items = [];
  const unknown = [];
  const used = { emotions: {}, sounds: {} };
  let emotion = 'normal';
  let speed = 1;
  const re = /\[([^[\]\n]{1,30})\]/g;
  let last = 0;
  let m;
  const pushText = (t) => {
    if (!t) return;
    const prev = items[items.length - 1];
    if (prev && prev.type === 'speech' && prev.emotion === emotion && prev.speed === speed) prev.text += t;
    else items.push({ type: 'speech', text: t, emotion: emotion, speed: speed });
  };
  while ((m = re.exec(text)) !== null) {
    pushText(text.slice(last, m.index));
    last = re.lastIndex;
    const tag = lookupTag(m[1]);
    if (!tag) {
      if (unknown.indexOf(m[1].trim()) < 0) unknown.push(m[1].trim());
      continue;
    }
    if (tag.kind === 'emotion') {
      emotion = tag.id;
      if (tag.id === 'normal') speed = 1;
      used.emotions[tag.id] = true;
    } else if (tag.kind === 'speed') {
      speed = tag.speed;
    } else if (tag.kind === 'pause') {
      items.push({ type: 'pause', seconds: tag.seconds });
    } else if (tag.kind === 'sound') {
      items.push({ type: 'sound', id: tag.id });
      used.sounds[tag.id] = true;
    }
  }
  pushText(text.slice(last));
  return {
    items: items.filter((it) => it.type !== 'speech' || /[^\s.,;:!?।॥…"'”’()-]/.test(it.text)),
    unknown: unknown,
    emotions: Object.keys(used.emotions),
    sounds: Object.keys(used.sounds)
  };
}
