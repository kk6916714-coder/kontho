// Text preparation for speech: numbers to words (Bengali, Malay), clean-up,
// sentence splitting and chunking. No DOM access, so it also runs in Node tests.
// Avoids regex lookbehind, which Safari only supports from 16.4.

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

export const BN_0_99 = [
  'শূন্য', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'সাত', 'আট', 'নয়',
  'দশ', 'এগারো', 'বারো', 'তেরো', 'চৌদ্দ', 'পনেরো', 'ষোলো', 'সতেরো', 'আঠারো', 'উনিশ',
  'বিশ', 'একুশ', 'বাইশ', 'তেইশ', 'চব্বিশ', 'পঁচিশ', 'ছাব্বিশ', 'সাতাশ', 'আঠাশ', 'ঊনত্রিশ',
  'ত্রিশ', 'একত্রিশ', 'বত্রিশ', 'তেত্রিশ', 'চৌত্রিশ', 'পঁয়ত্রিশ', 'ছত্রিশ', 'সাঁইত্রিশ', 'আটত্রিশ', 'ঊনচল্লিশ',
  'চল্লিশ', 'একচল্লিশ', 'বিয়াল্লিশ', 'তেতাল্লিশ', 'চুয়াল্লিশ', 'পঁয়তাল্লিশ', 'ছেচল্লিশ', 'সাতচল্লিশ', 'আটচল্লিশ', 'ঊনপঞ্চাশ',
  'পঞ্চাশ', 'একান্ন', 'বাহান্ন', 'তিপ্পান্ন', 'চুয়ান্ন', 'পঞ্চান্ন', 'ছাপ্পান্ন', 'সাতান্ন', 'আটান্ন', 'ঊনষাট',
  'ষাট', 'একষট্টি', 'বাষট্টি', 'তেষট্টি', 'চৌষট্টি', 'পঁয়ষট্টি', 'ছেষট্টি', 'সাতষট্টি', 'আটষট্টি', 'ঊনসত্তর',
  'সত্তর', 'একাত্তর', 'বাহাত্তর', 'তিয়াত্তর', 'চুয়াত্তর', 'পঁচাত্তর', 'ছিয়াত্তর', 'সাতাত্তর', 'আটাত্তর', 'ঊনআশি',
  'আশি', 'একাশি', 'বিরাশি', 'তিরাশি', 'চুরাশি', 'পঁচাশি', 'ছিয়াশি', 'সাতাশি', 'আটাশি', 'ঊননব্বই',
  'নব্বই', 'একানব্বই', 'বিরানব্বই', 'তিরানব্বই', 'চুরানব্বই', 'পঁচানব্বই', 'ছিয়ানব্বই', 'সাতানব্বই', 'আটানব্বই', 'নিরানব্বই'
];

const BN_ORDINALS = {
  1: 'প্রথম', 2: 'দ্বিতীয়', 3: 'তৃতীয়', 4: 'চতুর্থ', 5: 'পঞ্চম',
  6: 'ষষ্ঠ', 7: 'সপ্তম', 8: 'অষ্টম', 9: 'নবম', 10: 'দশম'
};

const MS_0_9 = ['kosong', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'lapan', 'sembilan'];

// Bengali digits -> ASCII digits.
export function toAsciiDigits(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const k = BN_DIGITS.indexOf(s[i]);
    out += k >= 0 ? String(k) : s[i];
  }
  return out;
}

// ASCII digits -> Bengali digits (for showing numbers in the UI).
export function toBnDigits(value) {
  return String(value).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]);
}

export function bnInt(n) {
  if (n < 100) return BN_0_99[n];
  const parts = [];
  const crore = Math.floor(n / 1e7);
  let rest = n % 1e7;
  const lakh = Math.floor(rest / 1e5);
  rest %= 1e5;
  const thousand = Math.floor(rest / 1000);
  rest %= 1000;
  const hundred = Math.floor(rest / 100);
  rest %= 100;
  if (crore) parts.push(bnInt(crore) + ' কোটি');
  if (lakh) parts.push(BN_0_99[lakh] + ' লাখ');
  if (thousand) parts.push(BN_0_99[thousand] + ' হাজার');
  if (hundred) parts.push(BN_0_99[hundred] + 'শো');
  if (rest) parts.push(BN_0_99[rest]);
  return parts.join(' ');
}

export function msInt(n) {
  if (n < 10) return MS_0_9[n];
  if (n === 10) return 'sepuluh';
  if (n === 11) return 'sebelas';
  if (n < 20) return MS_0_9[n - 10] + ' belas';
  if (n < 100) {
    const r = n % 10;
    return MS_0_9[Math.floor(n / 10)] + ' puluh' + (r ? ' ' + MS_0_9[r] : '');
  }
  if (n < 1000) {
    const h = Math.floor(n / 100);
    const r = n % 100;
    return (h === 1 ? 'seratus' : MS_0_9[h] + ' ratus') + (r ? ' ' + msInt(r) : '');
  }
  if (n < 1e6) {
    const th = Math.floor(n / 1000);
    const r = n % 1000;
    return (th === 1 ? 'seribu' : msInt(th) + ' ribu') + (r ? ' ' + msInt(r) : '');
  }
  if (n < 1e9) {
    const m = Math.floor(n / 1e6);
    const r = n % 1e6;
    return (m === 1 ? 'sejuta' : msInt(m) + ' juta') + (r ? ' ' + msInt(r) : '');
  }
  const b = Math.floor(n / 1e9);
  const r = n % 1e9;
  return msInt(b) + ' bilion' + (r ? ' ' + msInt(r) : '');
}

function digitsOneByOne(ascii, lang) {
  const words = [];
  for (let i = 0; i < ascii.length; i++) {
    const d = Number(ascii[i]);
    if (ascii[i] >= '0' && ascii[i] <= '9') words.push(lang === 'bn' ? BN_0_99[d] : MS_0_9[d]);
  }
  return words.join(' ');
}

// One number token (digits, maybe with thousands commas and a decimal point) -> words.
export function numberToWords(token, lang) {
  const ascii = toAsciiDigits(token);
  const dot = ascii.indexOf('.');
  const intPart = (dot >= 0 ? ascii.slice(0, dot) : ascii).replace(/,/g, '');
  const fracPart = dot >= 0 ? ascii.slice(dot + 1) : '';
  if (!intPart) return token;
  // Phone numbers, codes and very long numbers are read digit by digit.
  if ((intPart.length > 1 && intPart[0] === '0') || intPart.length > 9) {
    return digitsOneByOne(intPart, lang) + (fracPart ? ' ' + digitsOneByOne(fracPart, lang) : '');
  }
  const n = parseInt(intPart, 10);
  let words = lang === 'bn' ? bnInt(n) : msInt(n);
  if (fracPart) {
    words += (lang === 'bn' ? ' দশমিক ' : ' perpuluhan ') + digitsOneByOne(fracPart, lang);
  }
  return words;
}

const D = '[0-9০-৯]';
const NUM = D + '+(?:,' + D + '{2,3})*(?:\\.' + D + '+)?';

function normalizeBengaliNumbers(text) {
  let s = text;
  // Ordinals: ১ম, ২য়, ৩য়, ৪র্থ, ৬ষ্ঠ ...
  s = s.replace(new RegExp('(' + D + '{1,2})(ম|য়|য়|র্থ|ষ্ঠ)(?![\\u0980-\\u09FF])', 'g'), (m, num) => {
    const n = parseInt(toAsciiDigits(num), 10);
    return BN_ORDINALS[n] || m;
  });
  // Clock times: ১০:৩০ -> দশটা ত্রিশ মিনিট
  s = s.replace(new RegExp('(' + D + '{1,2}):(' + D + '{2})(?!' + D + ')', 'g'), (m, h, mm) => {
    const hour = parseInt(toAsciiDigits(h), 10);
    const minute = parseInt(toAsciiDigits(mm), 10);
    if (hour > 24 || minute > 59) return m;
    return BN_0_99[hour] + 'টা' + (minute ? ' ' + BN_0_99[minute] + ' মিনিট' : '');
  });
  // Years before সাল / খ্রিস্টাব্দ: ১৯৭১ সালে -> উনিশশো একাত্তর সালে
  s = s.replace(new RegExp('(' + D + '{4})(\\s*)(সাল|খ্রি)', 'g'), (m, y, sp, word) => {
    const n = parseInt(toAsciiDigits(y), 10);
    if (n < 1100 || n > 1999) return m;
    const rest = n % 100;
    return BN_0_99[Math.floor(n / 100)] + 'শো' + (rest ? ' ' + BN_0_99[rest] : '') + (sp || ' ') + word;
  });
  // Currency and percent.
  s = s.replace(new RegExp('৳\\s*(' + NUM + ')', 'g'), (m, num) => numberToWords(num, 'bn') + ' টাকা');
  s = s.replace(new RegExp('(' + NUM + ')\\s*৳', 'g'), (m, num) => numberToWords(num, 'bn') + ' টাকা');
  s = s.replace(new RegExp('(' + NUM + ')\\s*%', 'g'), (m, num) => numberToWords(num, 'bn') + ' শতাংশ');
  s = s.replace(new RegExp(NUM, 'g'), (m) => numberToWords(m, 'bn'));
  return s;
}

function normalizeMalayNumbers(text) {
  let s = text;
  // ke-3 -> ketiga, ke-1 -> pertama
  s = s.replace(/\bke-?([0-9]+)\b/gi, (m, num) => {
    const n = parseInt(num, 10);
    return n === 1 ? 'pertama' : 'ke' + msInt(n);
  });
  // RM5.50 -> lima ringgit lima puluh sen
  s = s.replace(/\bRM\s*([0-9]+(?:,[0-9]{3})*)(?:\.([0-9]{1,2}))?/g, (m, whole, cents) => {
    let words = numberToWords(whole, 'ms') + ' ringgit';
    if (cents) {
      const c = parseInt(cents.length === 1 ? cents + '0' : cents, 10);
      if (c) words += ' ' + msInt(c) + ' sen';
    }
    return words;
  });
  s = s.replace(new RegExp('(' + NUM + ')\\s*%', 'g'), (m, num) => numberToWords(num, 'ms') + ' peratus');
  s = s.replace(new RegExp(NUM, 'g'), (m) => numberToWords(m, 'ms'));
  return s;
}

// Emoji and pictographs the voice models cannot read.
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200B}]/gu;

export function prepareText(text, lang) {
  let s = String(text || '').replace(/\r\n?/g, '\n');
  s = s.replace(EMOJI, ' ');
  s = lang === 'bn' ? normalizeBengaliNumbers(s) : normalizeMalayNumbers(s);
  s = s.replace(/[*_#~`<>[\]{}|\\^]/g, ' ');
  // A slash between words (dates like ৩০/১২) becomes a pause-free space.
  s = s.replace(/\s*\/\s*/g, ' ');
  s = s.replace(/[ \t\u00A0]+/g, ' ');
  s = s.replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

const SENTENCE_END = '।॥!?.…';
const TRAILING = '।॥!?.…"\'”’)]';

// Split into sentences; each one knows whether it ends a paragraph (a line break follows).
export function splitSentences(text) {
  const out = [];
  const lines = String(text || '').split('\n');
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    let cur = '';
    const before = out.length;
    for (let i = 0; i < line.length; i++) {
      cur += line[i];
      if (SENTENCE_END.indexOf(line[i]) >= 0) {
        while (i + 1 < line.length && TRAILING.indexOf(line[i + 1]) >= 0) cur += line[++i];
        if (i + 1 >= line.length || /\s/.test(line[i + 1])) {
          if (cur.trim()) out.push({ text: cur.trim(), paraEnd: false });
          cur = '';
        }
      }
    }
    if (cur.trim()) out.push({ text: cur.trim(), paraEnd: false });
    if (out.length > before) out[out.length - 1].paraEnd = true;
  }
  return out;
}

// Break one long sentence at commas, then spaces, so each piece fits maxChars.
export function splitLong(text, maxChars) {
  const pieces = [];
  let rest = text.trim();
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars + 1);
    let cut = -1;
    const comma = /[,;:،—–]\s/g;
    let m;
    while ((m = comma.exec(window)) !== null) {
      if (m.index + 1 <= maxChars && m.index >= maxChars * 0.3) cut = m.index + 1;
    }
    if (cut < 0) {
      const space = window.lastIndexOf(' ');
      cut = space > maxChars * 0.3 ? space : maxChars;
    }
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

// Group sentences into chunks of at most maxChars. A paragraph end closes a chunk
// so the joined audio can pause a little longer there.
export function chunkText(text, maxChars) {
  const chunks = [];
  let cur = null;
  splitSentences(text).forEach((sentence) => {
    const pieces = sentence.text.length > maxChars ? splitLong(sentence.text, maxChars) : [sentence.text];
    pieces.forEach((piece, k) => {
      if (cur && !cur.paraEnd && cur.text.length + 1 + piece.length <= maxChars) {
        cur.text += ' ' + piece;
      } else {
        if (cur) chunks.push(cur);
        cur = { text: piece, paraEnd: false };
      }
      if (k === pieces.length - 1 && sentence.paraEnd) cur.paraEnd = true;
    });
  });
  if (cur) chunks.push(cur);
  return chunks;
}
