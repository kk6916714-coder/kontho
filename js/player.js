// Audio player with a tappable waveform. A player can be given an <audio> element that
// was already "unlocked" by a tap, so a finished voice can start playing on its own in iOS Safari.
import { icon } from './icons.js';
import { toBnDigits } from './text.js';

let activePlayer = null;

export function fmtTime(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  const m = Math.floor(s / 60);
  return toBnDigits(m + ':' + String(s % 60).padStart(2, '0'));
}

function cssVar(el, name, fallback) {
  const value = getComputedStyle(el).getPropertyValue(name);
  return (value && value.trim()) || fallback;
}

export function pauseAll() {
  if (activePlayer) activePlayer.pause();
}

export function createPlayer(opts) {
  const options = opts || {};
  const root = document.createElement('div');
  root.className = 'player' + (options.large ? ' large' : '');

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'play-btn';
  button.setAttribute('aria-label', 'চালান');
  button.innerHTML = '<span class="ico">' + icon('play') + '</span>';
  root.appendChild(button);

  const canvas = document.createElement('canvas');
  canvas.className = 'wave';
  canvas.setAttribute('role', 'slider');
  canvas.setAttribute('aria-label', 'এগিয়ে-পিছিয়ে শুনুন');
  root.appendChild(canvas);

  const timeEl = document.createElement('span');
  timeEl.className = 'time';
  root.appendChild(timeEl);

  let src = options.src || '';
  let peaks = options.peaks || null;
  let duration = options.duration || 0;
  let audio = options.audio || null;
  let rafId = 0;
  let mine = false;

  function setPlaying(playing) {
    button.innerHTML = '<span class="ico">' + icon(playing ? 'pause' : 'play') + '</span>';
    button.setAttribute('aria-label', playing ? 'থামান' : 'চালান');
    root.classList.toggle('playing', playing);
    if (playing && !rafId) rafId = window.requestAnimationFrame(tick);
    if (!playing && rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    render();
  }

  function tick() {
    render();
    rafId = audio && !audio.paused ? window.requestAnimationFrame(tick) : 0;
  }

  const onMeta = () => {
    if (isFinite(audio.duration) && audio.duration > 0) duration = audio.duration;
    render();
  };
  const onPlay = () => { if (mine) setPlaying(true); };
  const onPause = () => { if (mine) setPlaying(false); };
  const onError = () => { button.classList.remove('loading'); if (mine) setPlaying(false); };
  const onWaiting = () => { if (mine) button.classList.add('loading'); };
  const onPlaying = () => button.classList.remove('loading');

  function attach() {
    if (!audio) audio = new Audio();
    if (!mine) {
      if (activePlayer && activePlayer !== api) activePlayer.release();
      mine = true;
      audio.addEventListener('loadedmetadata', onMeta);
      audio.addEventListener('play', onPlay);
      audio.addEventListener('pause', onPause);
      audio.addEventListener('ended', onPause);
      audio.addEventListener('error', onError);
      audio.addEventListener('waiting', onWaiting);
      audio.addEventListener('playing', onPlaying);
    }
    activePlayer = api;
    if (src && audio.getAttribute('src') !== src) {
      audio.preload = 'auto';
      audio.src = src;
    }
    return audio;
  }

  function play() {
    if (!src) return Promise.resolve(false);
    if (activePlayer && activePlayer !== api) activePlayer.pause();
    const a = attach();
    if (a.ended) a.currentTime = 0;
    const result = a.play();
    if (result && typeof result.then === 'function') {
      return result.then(() => true, () => { setPlaying(false); return false; });
    }
    return Promise.resolve(true);
  }

  function pause() {
    if (audio && mine && !audio.paused) audio.pause();
  }

  // Stop listening to a shared <audio> element that another player now uses.
  function release() {
    if (!audio || !mine) return;
    if (!audio.paused) audio.pause();
    audio.removeEventListener('loadedmetadata', onMeta);
    audio.removeEventListener('play', onPlay);
    audio.removeEventListener('pause', onPause);
    audio.removeEventListener('ended', onPause);
    audio.removeEventListener('error', onError);
    audio.removeEventListener('waiting', onWaiting);
    audio.removeEventListener('playing', onPlaying);
    mine = false;
    if (activePlayer === api) activePlayer = null;
    setPlaying(false);
  }

  function seek(ratio) {
    const a = attach();
    const apply = () => {
      const d = isFinite(a.duration) && a.duration > 0 ? a.duration : duration;
      if (d) a.currentTime = Math.max(0, Math.min(d - 0.01, ratio * d));
      render();
    };
    if (a.readyState >= 1) apply();
    else a.addEventListener('loadedmetadata', apply, { once: true });
  }

  function render() {
    const current = audio && mine ? audio.currentTime : 0;
    timeEl.textContent = fmtTime(current) + ' / ' + fmtTime(duration);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    const pw = Math.round(width * dpr);
    const ph = Math.round(height * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const progress = duration ? Math.min(1, current / duration) : 0;
    const played = cssVar(root, '--primary', '#0b7a5c');
    const rest = cssVar(root, '--wave', '#cfd3cc');
    const bar = 3;
    const gap = 2;
    const count = Math.max(1, Math.floor((width + gap) / (bar + gap)));
    for (let i = 0; i < count; i++) {
      const v = peaks && peaks.length ? peaks[Math.min(peaks.length - 1, Math.floor((i * peaks.length) / count))] : 0.3;
      const h = Math.max(2, v * (height - 4));
      ctx.fillStyle = (i + 0.5) / count <= progress ? played : rest;
      ctx.fillRect(i * (bar + gap), (height - h) / 2, bar, h);
    }
  }

  button.addEventListener('click', () => {
    if (audio && mine && !audio.paused) pause();
    else play();
  });
  canvas.addEventListener('pointerdown', (e) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width) seek((e.clientX - rect.left) / rect.width);
  });
  let resizeObserver = null;
  if (typeof window.ResizeObserver === 'function') {
    resizeObserver = new window.ResizeObserver(() => render());
    resizeObserver.observe(canvas);
  }

  const api = {
    element: root,
    play: play,
    pause: pause,
    release: release,
    render: render,
    setSource(newSrc, newPeaks, newDuration) {
      pause();
      src = newSrc;
      peaks = newPeaks || null;
      duration = newDuration || 0;
      if (audio && mine && audio.getAttribute('src') !== src) {
        audio.src = src;
      }
      render();
    },
    destroy() {
      release();
      if (resizeObserver) resizeObserver.disconnect();
      if (audio && !options.audio) {
        audio.removeAttribute('src');
        try { audio.load(); } catch (e) { /* ignore */ }
      }
    }
  };
  render();
  return api;
}
