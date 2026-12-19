// audio-engine.js — every sound in AURORA POST, synthesised live.
//
// No audio files: the engine is two detuned oscillators through a low-pass
// whose pitch and bite follow the throttle, the wind is filtered noise that
// rises with airspeed, and the chimes, stall horn and touchdown thump are
// short envelopes. The context only starts on a user gesture, as browsers
// insist, and the whole engine is a no-op until then.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.stallBeepAt = 0;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(ctx.destination);

    // Engine: fundamental + fifth, low-passed, gain follows throttle.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 420;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOscA = ctx.createOscillator();
    this.engineOscA.type = 'sawtooth';
    this.engineOscB = ctx.createOscillator();
    this.engineOscB.type = 'square';
    const oscBGain = ctx.createGain();
    oscBGain.gain.value = 0.35;
    this.engineOscA.connect(this.engineFilter);
    this.engineOscB.connect(oscBGain).connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);
    this.engineOscA.start();
    this.engineOscB.start();

    // Wind: looping noise through a band-pass that opens with speed.
    const noiseLength = ctx.sampleRate * 2;
    const noiseBuffer = ctx.createBuffer(1, noiseLength, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < noiseLength; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.72 + white * 0.28; // pinkish
      data[i] = last * 1.6;
    }
    this.windSource = ctx.createBufferSource();
    this.windSource.buffer = noiseBuffer;
    this.windSource.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 600;
    this.windFilter.Q.value = 0.55;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSource.connect(this.windFilter).connect(this.windGain).connect(this.master);
    this.windSource.start();
    return true;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.85;
  }

  /** Per-frame: engine note from throttle+rpm, wind from airspeed. */
  update({ throttle, speed, stalled, running }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = running ? 26 + throttle * 58 : 0; // Hz fundamental
    this.engineOscA.frequency.setTargetAtTime(Math.max(rpm, 1), t, 0.08);
    this.engineOscB.frequency.setTargetAtTime(Math.max(rpm * 1.5, 1), t, 0.08);
    this.engineFilter.frequency.setTargetAtTime(320 + throttle * 1250, t, 0.1);
    this.engineGain.gain.setTargetAtTime(running ? 0.028 + throttle * 0.085 : 0, t, 0.12);
    const windAmt = Math.min(0.16, Math.max(0, (speed - 18) / 420));
    this.windGain.gain.setTargetAtTime(windAmt, t, 0.25);
    this.windFilter.frequency.setTargetAtTime(420 + speed * 9, t, 0.3);

    if (stalled && t > this.stallBeepAt) {
      this.stallBeepAt = t + 0.62;
      this.tone(1180, 0.14, 'square', 0.045);
    }
  }

  tone(freq, seconds, type = 'sine', gain = 0.08, when = 0, glideTo = null) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, start + seconds);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(gain, start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    osc.connect(g).connect(this.master);
    osc.start(start);
    osc.stop(start + seconds + 0.05);
  }

  click() { this.tone(660, 0.07, 'triangle', 0.05); }
  gateChime(centrality = 0.5) {
    const base = 740 + centrality * 320;
    this.tone(base, 0.32, 'sine', 0.09);
    this.tone(base * 1.5, 0.42, 'sine', 0.07, 0.09);
  }
  dropWhistle() { this.tone(1500, 0.7, 'sine', 0.035, 0, 520); }
  success() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.08, i * 0.13)); }
  warning() { this.tone(392, 0.22, 'square', 0.05); this.tone(392, 0.22, 'square', 0.05, 0.3); }
  thump(hardness = 0.5) {
    if (!this.ctx) return;
    this.tone(72, 0.35, 'sine', 0.10 + hardness * 0.16, 0, 38);
    this.tone(180, 0.12, 'triangle', 0.05 + hardness * 0.08);
  }
  crash() {
    this.thump(1);
    this.tone(240, 0.9, 'sawtooth', 0.10, 0, 40);
    this.tone(90, 1.2, 'sine', 0.18, 0.05, 30);
  }
}
