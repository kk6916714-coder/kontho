// Microphone recorder built on Web Audio (AudioWorklet, with ScriptProcessor fallback).
// Produces raw PCM, so the result is identical in Safari and Chrome (no codec differences).
import { getAudioContextClass } from './audio.js';

// iOS routes sound to the quiet earpiece while the mic is open; tell it when we are done.
function setAudioSession(type) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = type;
  } catch (e) { /* ignore */ }
}

export class RecorderError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

export class Recorder {
  constructor(options) {
    const opts = options || {};
    this.onLevel = opts.onLevel || function () {};
    this.onAutoStop = opts.onAutoStop || function () {};
    this.maxSeconds = opts.maxSeconds || 180;
    this.blocks = [];
    this.length = 0;
    this.recording = false;
  }

  get seconds() {
    return this.sampleRate ? this.length / this.sampleRate : 0;
  }

  // Call directly from a click/tap handler: Safari only lets an AudioContext start on a user gesture.
  async start() {
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new RecorderError('insecure');
    }
    const AC = getAudioContextClass();
    if (!AC) throw new RecorderError('failed', 'Web Audio is not supported');
    setAudioSession('play-and-record');
    this.ctx = new AC();
    const resumed = this.ctx.state === 'suspended' && this.ctx.resume ? this.ctx.resume() : Promise.resolve();

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }
      });
    } catch (e) {
      const name = e && e.name;
      if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
        try {
          this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (e2) {
          this.cleanup();
          throw this.mapError(e2);
        }
      } else {
        this.cleanup();
        throw this.mapError(e);
      }
    }
    try { await resumed; } catch (e) { /* ignore */ }
    if (this.ctx.state === 'suspended' && this.ctx.resume) {
      try { await this.ctx.resume(); } catch (e) { /* ignore */ }
    }

    this.sampleRate = this.ctx.sampleRate;
    this.source = this.ctx.createMediaStreamSource(this.stream);
    const push = (block) => this.push(block);

    if (this.ctx.audioWorklet && typeof window.AudioWorkletNode === 'function') {
      try {
        await this.ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url).href);
        this.node = new window.AudioWorkletNode(this.ctx, 'kontho-recorder', {
          numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
          channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers'
        });
        this.node.port.onmessage = (e) => push(e.data);
      } catch (e) {
        this.node = null;
      }
    }
    if (!this.node) {
      const processor = this.ctx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (e) => push(new Float32Array(e.inputBuffer.getChannelData(0)));
      this.node = processor;
    }
    // Route through a muted gain so the graph is pulled without echoing the mic to the speakers.
    this.mute = this.ctx.createGain();
    this.mute.gain.value = 0;
    this.source.connect(this.node);
    this.node.connect(this.mute);
    this.mute.connect(this.ctx.destination);

    this.ctx.onstatechange = () => {
      // iOS interrupts audio for phone calls, Siri, etc. Keep what we have.
      if (this.recording && this.ctx && (this.ctx.state === 'interrupted' || this.ctx.state === 'closed')) {
        this.onAutoStop('interrupted');
      }
    };
    this.recording = true;
  }

  mapError(e) {
    const name = e && e.name;
    if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
      return new RecorderError('denied');
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return new RecorderError('nomic');
    return new RecorderError('failed', (e && (e.message || e.name)) || 'unknown error');
  }

  push(block) {
    if (!this.recording || !block || !block.length) return;
    this.blocks.push(block);
    this.length += block.length;
    let sum = 0;
    for (let i = 0; i < block.length; i += 2) sum += block[i] * block[i];
    this.onLevel(Math.sqrt(sum / (block.length / 2)));
    if (this.seconds >= this.maxSeconds) {
      this.onAutoStop('max');
    }
  }

  // Returns { samples: Float32Array, sampleRate } (or null if nothing was recorded).
  stop() {
    if (!this.recording) return null;
    this.recording = false;
    this.cleanup();
    if (!this.length) return null;
    const samples = new Float32Array(this.length);
    let offset = 0;
    for (const block of this.blocks) {
      samples.set(block, offset);
      offset += block.length;
    }
    this.blocks = [];
    return { samples: samples, sampleRate: this.sampleRate };
  }

  cancel() {
    this.recording = false;
    this.blocks = [];
    this.length = 0;
    this.cleanup();
  }

  cleanup() {
    setAudioSession('playback');
    try { if (this.source) this.source.disconnect(); } catch (e) { /* ignore */ }
    try {
      if (this.node) {
        if (this.node.port) this.node.port.onmessage = null;
        if ('onaudioprocess' in this.node) this.node.onaudioprocess = null;
        this.node.disconnect();
      }
    } catch (e) { /* ignore */ }
    try { if (this.mute) this.mute.disconnect(); } catch (e) { /* ignore */ }
    if (this.stream) this.stream.getTracks().forEach((track) => track.stop());
    if (this.ctx) {
      this.ctx.onstatechange = null;
      if (this.ctx.state !== 'closed' && this.ctx.close) this.ctx.close().catch(() => {});
    }
    this.source = this.node = this.mute = this.stream = this.ctx = null;
  }
}
