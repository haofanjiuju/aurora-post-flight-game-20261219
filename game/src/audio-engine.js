// audio-engine.js — every sound synthesized with WebAudio: the radial
// engine that follows the throttle, wind rush that follows airspeed, ring
// chimes, the stall warner, crate thumps and the landing rumble. No audio
// files, nothing to download; the context starts on the first user gesture.

export class FlightAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.lastAlarmAt = 0;
  }

  ensureStarted() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    const ctx = new AudioCtor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a lowpass, plus a putter LFO on the
    // gain so low throttle sounds like an idling radial, not a synth pad.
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
    oscBGain.gain.value = 0.45;
    this.engineOscA.connect(this.engineFilter);
    this.engineOscB.connect(oscBGain);
    oscBGain.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOscA.start();
    this.engineOscB.start();
    this.putter = ctx.createOscillator();
    this.putter.type = 'sine';
    this.putterGain = ctx.createGain();
    this.putterGain.gain.value = 0;
    this.putter.connect(this.putterGain);
    this.putterGain.connect(this.engineGain.gain);
    this.putter.start();

    // Wind: looped filtered noise, gain and brightness follow airspeed.
    const noiseLength = ctx.sampleRate * 2;
    const noiseBuffer = ctx.createBuffer(1, noiseLength, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseLength; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = noiseBuffer;
    this.windSource = ctx.createBufferSource();
    this.windSource.buffer = noiseBuffer;
    this.windSource.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 700;
    this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    this.windSource.start();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.8;
  }

  // Called every frame with the plane state; smooths everything so the
  // engine note glides instead of stepping.
  update(plane, flying) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = plane.engineOn ? 0.22 + plane.throttle * 0.78 : 0;
    const baseFreq = 34 + rpm * 88 + plane.speed * 0.12;
    this.engineOscA.frequency.setTargetAtTime(baseFreq, t, 0.08);
    this.engineOscB.frequency.setTargetAtTime(baseFreq * 0.5 + 1.5, t, 0.08);
    this.engineFilter.frequency.setTargetAtTime(320 + rpm * 1500, t, 0.1);
    this.engineGain.gain.setTargetAtTime(flying && plane.engineOn ? 0.055 + rpm * 0.11 : 0, t, 0.12);
    this.putter.frequency.setTargetAtTime(9 + rpm * 26, t, 0.1);
    this.putterGain.gain.setTargetAtTime(plane.engineOn ? 0.028 * (1 - rpm * 0.6) : 0, t, 0.12);
    const windAmount = flying ? Math.min(0.16, Math.max(0, (plane.speed - 18) / 420)) : 0;
    this.windGain.gain.setTargetAtTime(windAmount, t, 0.15);
    this.windFilter.frequency.setTargetAtTime(520 + plane.speed * 13, t, 0.15);
  }

  tone(freq, startIn, duration, gain = 0.16, type = 'sine') {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const start = ctx.currentTime + startIn;
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(gain, start + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(env);
    env.connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  noiseBurst(duration, gain, filterFreq, type = 'lowpass') {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.playbackRate.value = 0.7 + Math.random() * 0.5;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = filterFreq;
    const env = ctx.createGain();
    const start = ctx.currentTime;
    env.gain.setValueAtTime(gain, start);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter);
    filter.connect(env);
    env.connect(this.master);
    source.start(start);
    source.stop(start + duration + 0.05);
  }

  ringChime(centred) {
    this.tone(centred ? 1174 : 880, 0, 0.5, 0.16);
    this.tone(centred ? 1760 : 1318, 0.07, 0.62, 0.13);
    if (centred) this.tone(2349, 0.15, 0.7, 0.09);
  }

  gateShutter() {
    this.noiseBurst(0.09, 0.2, 3200, 'highpass');
    this.tone(1567, 0.05, 0.34, 0.11);
    this.tone(2093, 0.12, 0.4, 0.09);
  }

  crateReleased() {
    this.noiseBurst(0.35, 0.1, 900, 'bandpass');
    this.tone(392, 0, 0.22, 0.07, 'triangle');
  }

  crateLanded(good) {
    this.noiseBurst(0.22, 0.22, 300);
    if (good) {
      this.tone(784, 0.03, 0.4, 0.13);
      this.tone(1046, 0.12, 0.55, 0.12);
    }
  }

  stallAlarm() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - this.lastAlarmAt < 0.62) return;
    this.lastAlarmAt = now;
    this.tone(1244, 0, 0.16, 0.07, 'square');
    this.tone(1244, 0.2, 0.16, 0.07, 'square');
  }

  touchdownRumble(hard) {
    this.noiseBurst(hard ? 0.85 : 0.5, hard ? 0.4 : 0.2, hard ? 220 : 340);
    if (hard) this.tone(64, 0, 0.7, 0.3, 'sine');
  }

  crash() {
    this.noiseBurst(1.5, 0.55, 180);
    this.tone(46, 0, 1.4, 0.4, 'sine');
    this.noiseBurst(0.7, 0.3, 2400, 'highpass');
  }

  splash() {
    this.noiseBurst(1.3, 0.42, 1100, 'bandpass');
    this.tone(58, 0.05, 1.0, 0.26, 'sine');
  }

  missionComplete() {
    const notes = [523, 659, 784, 1046, 1318];
    notes.forEach((freq, i) => this.tone(freq, i * 0.13, 0.85, 0.14, 'triangle'));
  }

  uiClick() {
    this.tone(740, 0, 0.09, 0.08, 'triangle');
  }
}
