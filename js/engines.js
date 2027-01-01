// The two voices: Bengali through AI4Bharat's IndicF5 Space, Malay through Resemble AI's
// Chatterbox Multilingual Space. Both are free Hugging Face ZeroGPU Spaces.
import { callSpace, fetchOutput, SpaceError } from './gradio.js';
import { chunkText, prepareText } from './text.js';
import { parseTags, emotionById } from './styles.js';
import { decodeToMono, timeStretch, wavBlob } from './audio.js';

export const DEFAULT_SERVERS = {
  bn: 'https://ai4bharat-indicf5.hf.space',
  ms: 'https://resembleai-chatterbox-multilingual-tts.hf.space'
};

export const LANGS = {
  bn: {
    id: 'bn',
    name: 'বাংলা',
    native: 'বাংলা',
    apiName: 'synthesize_speech',
    maxRefSeconds: 14.5,
    needsTranscript: true,
    placeholder: 'এখানে বাংলায় লিখুন… যেমন: [খুশি] আসসালামু আলাইকুম! আজ আপনাদের সাথে একটা সুন্দর গল্প শেয়ার করব।',
    sample: '[খুশি] আসসালামু আলাইকুম! আজ আপনাদের সাথে একটা দারুণ খবর শেয়ার করব। [দুঃখ] গত মাসটা আমার জন্য খুব কঠিন ছিল। [বিরতি] [শান্ত] কিন্তু এখন সব ঠিক আছে, আলহামদুলিল্লাহ।',
    script: 'আজকের দিনটা সত্যিই খুব সুন্দর। সকালে এক কাপ গরম চা খেয়ে আমি কাজে বের হলাম, আর পথে পুরনো এক বন্ধুর সাথে দেখা হয়ে গেল।'
  },
  ms: {
    id: 'ms',
    name: 'মালয়',
    native: 'Bahasa Melayu',
    apiName: 'generate_tts_audio',
    maxRefSeconds: 12,
    needsTranscript: false,
    placeholder: 'Tulis dalam Bahasa Melayu… contoh: [খুশি] Selamat datang! Hari ini saya ada berita gembira.',
    sample: '[খুশি] Selamat datang ke saluran saya! Hari ini saya ada berita yang sangat menarik. [দুঃখ] Minggu lepas memang minggu yang sukar. [বিরতি] [শান্ত] Tapi sekarang semuanya sudah baik.',
    script: 'Selamat pagi semua. Hari ini cuaca sangat baik, jadi saya mahu berjalan-jalan di taman bersama keluarga saya.'
  }
};

// Characters per request. Bengali follows F5-TTS's own rule (reference + new speech
// should stay under ~25 s); the Malay Space cuts text at 300 characters.
export function maxChars(lang, voice) {
  if (lang === 'ms') return 280; // the Chatterbox Space cuts text at 300 characters; fewer requests save daily quota
  const refText = voice && voice.refText ? voice.refText.length : 110;
  const dur = voice && voice.duration ? voice.duration : 9;
  const perSecond = refText / Math.max(2, dur);
  return Math.max(80, Math.min(220, Math.floor(perSecond * (22 - Math.min(dur, 14)))));
}

function endsSentence(text) {
  return /[।॥!?.…]["'”’)]*$/.test(text.trim());
}

// Turns the user's text into steps: speech pieces (one server request each), pauses and sounds.
export function planJob(rawText, lang, voices) {
  const parsed = parseTags(String(rawText || ''));
  const base = voices[lang + ':normal'] || null;
  const steps = [];
  parsed.items.forEach((item) => {
    if (item.type !== 'speech') {
      steps.push(item);
      return;
    }
    const text = prepareText(item.text, lang);
    if (!text) return;
    const ref = pickReference(lang, item.emotion, voices);
    const limit = maxChars(lang, (ref && ref.voice) || base);
    chunkText(text, limit).forEach((chunk) => {
      steps.push({
        type: 'speech',
        text: chunk.text,
        emotion: item.emotion,
        speed: item.speed,
        pauseAfter: chunk.paraEnd ? 0.55 : (endsSentence(chunk.text) ? 0.25 : 0.08)
      });
    });
  });
  return {
    steps: steps,
    requests: steps.filter((s) => s.type === 'speech').length,
    unknown: parsed.unknown,
    emotions: parsed.emotions,
    sounds: parsed.sounds
  };
}

// Which recording to clone from for an emotion. Malay can use a Bengali emotion recording
// ("language transfer": cfg 0 keeps the Bengali accent out, as the Chatterbox authors advise).
export function pickReference(lang, emotion, voices) {
  const own = voices[lang + ':' + emotion];
  if (own && !own.borrowed) return { voice: own, emotionRef: emotion !== 'normal', cross: false };
  if (lang === 'ms') {
    const bnEmotion = voices['bn:' + emotion];
    if (emotion !== 'normal' && bnEmotion) return { voice: bnEmotion, emotionRef: true, cross: true };
    const msBase = voices['ms:normal'];
    if (msBase && !msBase.borrowed) return { voice: msBase, emotionRef: false, cross: false };
    if (voices['bn:normal']) return { voice: voices['bn:normal'], emotionRef: false, cross: true };
    return null;
  }
  const bnBase = voices['bn:normal'];
  return bnBase ? { voice: bnBase, emotionRef: false, cross: false } : null;
}

// Runs one speech step and returns { samples, sampleRate }.
export async function synthesize(step, ctx) {
  const lang = ctx.lang;
  const ref = pickReference(lang, step.emotion, ctx.voices);
  if (!ref) throw new SpaceError('novoice');
  const emotion = emotionById(step.emotion);
  const blob = wavBlob(ref.voice.wav);
  const server = (ctx.servers && ctx.servers[lang]) || DEFAULT_SERVERS[lang];
  let buildData;
  if (lang === 'bn') {
    buildData = (files) => [step.text, files[0], ref.voice.refText];
  } else {
    const p = emotion.ms;
    const intensity = ctx.intensity || 1;
    const exaggeration = Math.max(0.25, Math.min(1.5, p.ex * intensity));
    const cfg = ref.cross ? 0 : p.cfg;
    buildData = (files) => [step.text, 'ms', files[0], exaggeration, p.temp, 0, cfg];
  }
  const result = await callSpace({
    base: server,
    apiName: LANGS[lang].apiName,
    files: [{ blob: blob, name: 'voice.wav' }],
    buildData: buildData,
    token: ctx.token,
    signal: ctx.signal,
    onStatus: ctx.onStatus
  });
  const bytes = await fetchOutput(result.data[0], result.base, result.prefix, ctx.signal);
  const audio = await decodeToMono(bytes);
  // Without an emotion recording, a little speed/volume change still carries the mood.
  const fx = ref.emotionRef ? {} : emotion.fallback || {};
  const speed = (fx.speed || 1) * (step.speed || 1) * (ctx.speed || 1);
  let samples = audio.samples;
  if (Math.abs(speed - 1) > 0.01) samples = timeStretch(samples, audio.sampleRate, speed);
  const gain = fx.gain || 1;
  if (gain !== 1) {
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) out[i] = samples[i] * gain;
    samples = out;
  }
  return { samples: samples, sampleRate: audio.sampleRate };
}
