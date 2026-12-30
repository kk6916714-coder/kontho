// Audio helpers: decode, WAV read/write, resample, trim, join.
// Plain math on Float32Arrays, so results are the same in Safari and Chrome.

export function getAudioContextClass() {
  return window.AudioContext || window.webkitAudioContext || null;
}

export function readAsArrayBuffer(blob) {
  if (blob.arrayBuffer) return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

let decodeContext = null;
function getDecodeContext() {
  if (decodeContext) return decodeContext;
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (Offline) {
    try {
      decodeContext = new Offline(1, 2, 48000);
      return decodeContext;
    } catch (e) { /* fall through */ }
  }
  const AC = getAudioContextClass();
  decodeContext = AC ? new AC() : null;
  return decodeContext;
}

// decodeAudioData has a callback form (older Safari) and a promise form.
function decodeAudio(ctx, arrayBuffer) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ok = (buf) => { if (!settled) { settled = true; resolve(buf); } };
    const fail = (err) => { if (!settled) { settled = true; reject(err || new Error('decode failed')); } };
    try {
      const p = ctx.decodeAudioData(arrayBuffer, ok, fail);
      if (p && typeof p.then === 'function') p.then(ok, fail);
    } catch (e) {
      fail(e);
    }
  });
}

// Reads PCM / float WAV directly (keeps the file's own sample rate). Returns null for other formats.
export function parseWav(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 12) return null;
  const tag = (o) => String.fromCharCode(view.getUint8(o), view.getUint8(o + 1), view.getUint8(o + 2), view.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let offset = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= view.byteLength) {
    const id = tag(offset);
    let size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      let format = view.getUint16(body, true);
      const bits = view.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 26) format = view.getUint16(body + 24, true);
      fmt = {
        format: format,
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: bits
      };
    } else if (id === 'data') {
      dataOffset = body;
      if (size === 0 || body + size > view.byteLength) size = view.byteLength - body;
      dataSize = size;
      break;
    }
    offset = body + size + (size % 2);
  }
  if (!fmt || dataOffset < 0 || !fmt.channels || !fmt.sampleRate) return null;
  const bytes = fmt.bits / 8;
  const frameBytes = bytes * fmt.channels;
  if (!(fmt.format === 1 && [8, 16, 24, 32].indexOf(fmt.bits) >= 0) && !(fmt.format === 3 && fmt.bits === 32)) return null;
  const frames = Math.floor(dataSize / frameBytes);
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < fmt.channels; c++) {
      const p = dataOffset + i * frameBytes + c * bytes;
      let v;
      if (fmt.format === 3) v = view.getFloat32(p, true);
      else if (fmt.bits === 16) v = view.getInt16(p, true) / 32768;
      else if (fmt.bits === 8) v = (view.getUint8(p) - 128) / 128;
      else if (fmt.bits === 24) {
        const x = view.getUint8(p) | (view.getUint8(p + 1) << 8) | (view.getInt8(p + 2) << 16);
        v = x / 8388608;
      } else v = view.getInt32(p, true) / 2147483648;
      sum += v;
    }
    out[i] = sum / fmt.channels;
  }
  return { samples: out, sampleRate: fmt.sampleRate };
}

// Any audio the browser can play (m4a, mp3, wav...) -> mono samples.
export async function decodeToMono(blobOrBuffer) {
  const buffer = blobOrBuffer instanceof ArrayBuffer ? blobOrBuffer : await readAsArrayBuffer(blobOrBuffer);
  const wav = parseWav(buffer);
  if (wav) return wav;
  const ctx = getDecodeContext();
  if (!ctx) throw new Error('Web Audio is not available');
  const decoded = await decodeAudio(ctx, buffer.slice(0));
  const length = decoded.length;
  const mono = new Float32Array(length);
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    const data = decoded.getChannelData(c);
    for (let i = 0; i < length; i++) mono[i] += data[i];
  }
  if (decoded.numberOfChannels > 1) {
    const k = 1 / decoded.numberOfChannels;
    for (let i = 0; i < length; i++) mono[i] *= k;
  }
  return { samples: mono, sampleRate: decoded.sampleRate };
}

// 16-bit PCM WAV. An ASCII INFO comment can mark the file as AI-generated.
export function encodeWavBuffer(samples, sampleRate, comment) {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  let info = null;
  if (comment) {
    const text = String(comment).replace(/[^\x20-\x7e]/g, '') + '\0';
    const padded = text.length % 2 ? text + '\0' : text;
    info = { text: padded, size: 4 + 8 + padded.length };
  }
  const infoBytes = info ? 8 + info.size : 0;
  const buffer = new ArrayBuffer(44 + infoBytes + dataSize);
  const view = new DataView(buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i) & 0xff); };
  str(0, 'RIFF');
  view.setUint32(4, 36 + infoBytes + dataSize, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  let o = 36;
  if (info) {
    str(o, 'LIST');
    view.setUint32(o + 4, info.size, true);
    str(o + 8, 'INFO');
    str(o + 12, 'ICMT');
    view.setUint32(o + 16, info.text.length, true);
    str(o + 20, info.text);
    o += 8 + info.size;
  }
  str(o, 'data');
  view.setUint32(o + 4, dataSize, true);
  o += 8;
  for (let i = 0; i < samples.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

export function wavBlob(arrayBuffer) {
  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

function gcd(a, b) {
  while (b) { const t = a % b; a = b; b = t; }
  return a;
}

// Windowed-sinc resampler (Blackman window). Uses a polyphase table when the
// rate ratio is a simple fraction (48000 -> 24000, 44100 -> 24000), which is fast on phones.
export function resample(input, fromRate, toRate) {
  if (fromRate === toRate) return new Float32Array(input);
  const ratio = toRate / fromRate;
  const outLength = Math.max(1, Math.round(input.length * ratio));
  const out = new Float32Array(outLength);
  const cutoff = Math.min(1, ratio) * 0.94;
  const width = Math.ceil(12 / cutoff);
  const taps = 2 * width + 1;
  const kernel = (d) => {
    if (Math.abs(d) >= width) return 0;
    const x = d * cutoff;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    return sinc * (0.42 + 0.5 * Math.cos((Math.PI * d) / width) + 0.08 * Math.cos((2 * Math.PI * d) / width));
  };
  const from = Math.round(fromRate);
  const to = Math.round(toRate);
  const g = gcd(from, to);
  const L = to / g;
  const M = from / g;
  if (from === fromRate && to === toRate && L <= 2000) {
    const table = new Float32Array(L * taps);
    for (let p = 0; p < L; p++) {
      let sum = 0;
      for (let t = 0; t < taps; t++) {
        const k = kernel(t - width - p / L);
        table[p * taps + t] = k;
        sum += k;
      }
      for (let t = 0; t < taps; t++) table[p * taps + t] /= sum;
    }
    for (let i = 0; i < outLength; i++) {
      const num = i * M;
      const base = Math.floor(num / L);
      const off = (num - base * L) * taps;
      const first = base - width;
      let acc = 0;
      for (let t = 0; t < taps; t++) {
        const j = first + t;
        if (j >= 0 && j < input.length) acc += input[j] * table[off + t];
      }
      out[i] = acc;
    }
    return out;
  }
  for (let i = 0; i < outLength; i++) {
    const center = i / ratio;
    const first = Math.max(0, Math.ceil(center - width));
    const last = Math.min(input.length - 1, Math.floor(center + width));
    let acc = 0;
    let weight = 0;
    for (let j = first; j <= last; j++) {
      const k = kernel(j - center);
      acc += input[j] * k;
      weight += k;
    }
    out[i] = weight ? acc / weight : 0;
  }
  return out;
}

export function measure(samples) {
  let peak = 0;
  let clipped = 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i]);
    if (v > peak) peak = v;
    if (v >= 0.985) clipped++;
    sumSq += samples[i] * samples[i];
  }
  return {
    peak: peak,
    rms: samples.length ? Math.sqrt(sumSq / samples.length) : 0,
    clippedRatio: samples.length ? clipped / samples.length : 0
  };
}

// Finds where speech starts and ends (20 ms frames against a level relative to the loudest frame).
export function speechBounds(samples, sampleRate) {
  const frame = Math.max(1, Math.round(sampleRate * 0.02));
  const frames = Math.ceil(samples.length / frame);
  const levels = new Float32Array(frames);
  let loudest = 0;
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const start = f * frame;
    const end = Math.min(samples.length, start + frame);
    for (let i = start; i < end; i++) sum += samples[i] * samples[i];
    levels[f] = Math.sqrt(sum / Math.max(1, end - start));
    if (levels[f] > loudest) loudest = levels[f];
  }
  if (loudest <= 0) return { start: 0, end: 0 };
  const threshold = Math.max(0.004, loudest * 0.06);
  let first = 0;
  while (first < frames && levels[first] < threshold) first++;
  let last = frames - 1;
  while (last > first && levels[last] < threshold) last--;
  if (first >= frames) return { start: 0, end: 0 };
  return { start: first * frame, end: Math.min(samples.length, (last + 1) * frame) };
}

// Cuts silence at both ends, keeping a short margin.
export function trimSilence(samples, sampleRate, marginSeconds) {
  const margin = Math.round(sampleRate * (marginSeconds == null ? 0.15 : marginSeconds));
  const b = speechBounds(samples, sampleRate);
  if (b.end <= b.start) return samples.subarray(0, 0);
  return samples.subarray(Math.max(0, b.start - margin), Math.min(samples.length, b.end + margin));
}

export function removeDc(samples) {
  let mean = 0;
  for (let i = 0; i < samples.length; i++) mean += samples[i];
  mean /= Math.max(1, samples.length);
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] - mean;
  return out;
}

export function normalizePeak(samples, target) {
  const { peak } = measure(samples);
  if (peak < 1e-4) return samples;
  const gain = Math.min(20, (target || 0.9) / peak);
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] * gain;
  return out;
}

// Short fades stop clicks where pieces are joined.
function fade(samples, sampleRate) {
  const n = Math.min(Math.round(sampleRate * 0.01), Math.floor(samples.length / 2));
  for (let i = 0; i < n; i++) {
    const g = i / n;
    samples[i] *= g;
    samples[samples.length - 1 - i] *= g;
  }
  return samples;
}

// parts: [{ samples, sampleRate, pauseAfter (seconds) }] -> one track at the first part's rate.
export function joinParts(parts) {
  if (!parts.length) return { samples: new Float32Array(0), sampleRate: 24000 };
  const rate = parts[0].sampleRate;
  const pieces = parts.map((p, i) => {
    let s = p.sampleRate === rate ? p.samples : resample(p.samples, p.sampleRate, rate);
    s = new Float32Array(trimSilence(s, rate, 0.08));
    fade(s, rate);
    const pause = i === parts.length - 1 ? 0 : Math.round(rate * (p.pauseAfter || 0));
    return { s: s, pause: pause };
  });
  const total = pieces.reduce((n, p) => n + p.s.length + p.pause, 0);
  const out = new Float32Array(total);
  let o = 0;
  pieces.forEach((p) => {
    out.set(p.s, o);
    o += p.s.length + p.pause;
  });
  return { samples: out, sampleRate: rate };
}

export function computePeaks(samples, bins) {
  const n = bins || 120;
  const out = new Array(n).fill(0);
  if (!samples || !samples.length) return out;
  const step = samples.length / n;
  let max = 0;
  for (let b = 0; b < n; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(samples.length, Math.floor((b + 1) * step));
    let peak = 0;
    for (let i = start; i < end; i += 4) {
      const v = Math.abs(samples[i]);
      if (v > peak) peak = v;
    }
    out[b] = peak;
    if (peak > max) max = peak;
  }
  if (max > 0) for (let b = 0; b < n; b++) out[b] = Math.round((out[b] / max) * 100) / 100;
  return out;
}

// Prepares a voice sample for the cloning servers: mono, trimmed, 24 kHz, normalised.
export function prepareReference(samples, sampleRate, maxSeconds) {
  const clean = removeDc(samples);
  const trimmed = trimSilence(clean, sampleRate, 0.2);
  const stats = measure(trimmed);
  const rate = 24000;
  let out = resample(trimmed, sampleRate, rate);
  let cut = false;
  if (maxSeconds && out.length > maxSeconds * rate) {
    out = out.subarray(0, Math.round(maxSeconds * rate));
    cut = true;
  }
  out = normalizePeak(out, 0.9);
  return {
    samples: out,
    sampleRate: rate,
    duration: out.length / rate,
    rawDuration: trimmed.length / sampleRate,
    peak: stats.peak,
    rms: stats.rms,
    clippedRatio: stats.clippedRatio,
    cut: cut
  };
}

// Changes speed without changing pitch (WSOLA). rate > 1 is faster.
export function timeStretch(input, sampleRate, rate) {
  if (!rate || Math.abs(rate - 1) < 0.01 || input.length < sampleRate * 0.1) return input;
  const N = Math.round(sampleRate * 0.03) & ~1;
  const hop = N / 2;
  const tol = Math.round(sampleRate * 0.008);
  const outLength = Math.floor(input.length / rate);
  const out = new Float32Array(outLength + N);
  const norm = new Float32Array(outLength + N);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  let prev = 0;
  for (let k = 0; k * hop < outLength; k++) {
    let pos = 0;
    if (k > 0) {
      const nominal = Math.round(k * hop * rate);
      const natural = prev + hop;
      const lo = Math.max(0, nominal - tol);
      const hi = Math.min(input.length - N, nominal + tol);
      if (hi < lo) {
        pos = Math.max(0, Math.min(nominal, input.length - 1));
      } else {
        let best = lo;
        let bestScore = -Infinity;
        const span = Math.min(N, input.length - natural);
        for (let p = lo; p <= hi; p++) {
          let score = 0;
          for (let i = 0; i < span; i += 2) score += input[p + i] * input[natural + i];
          if (score > bestScore) { bestScore = score; best = p; }
        }
        pos = best;
      }
    }
    const o = k * hop;
    for (let i = 0; i < N && pos + i < input.length; i++) {
      out[o + i] += input[pos + i] * win[i];
      norm[o + i] += win[i];
    }
    prev = pos;
  }
  const result = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) result[i] = norm[i] > 1e-3 ? out[i] / norm[i] : 0;
  return result;
}
