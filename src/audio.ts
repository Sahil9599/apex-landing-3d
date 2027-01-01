export class FlightAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private initialized = false;
  private muted = false;
  private lastCalloutAlt = 9999;
  private lastWarningTime = 0;

  public init(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.38;
    this.masterGain.connect(this.ctx.destination);

    // Dual-oscillator jet turbine hum + whine
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.08;

    const engineFilter = this.ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;

    this.engineOsc1 = this.ctx.createOscillator();
    this.engineOsc1.type = 'sawtooth';
    this.engineOsc1.frequency.value = 65;

    this.engineOsc2 = this.ctx.createOscillator();
    this.engineOsc2.type = 'triangle';
    this.engineOsc2.frequency.value = 180;

    this.engineOsc1.connect(engineFilter);
    this.engineOsc2.connect(engineFilter);
    engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);

    this.engineOsc1.start();
    this.engineOsc2.start();

    // Procedural wind noise
    const bufferSize = this.ctx.sampleRate * 2;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;
    noiseSrc.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 350;
    this.windFilter.Q.value = 0.7;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.03;

    noiseSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    noiseSrc.start();

    this.initialized = true;
  }

  public resetCallouts(): void {
    this.lastCalloutAlt = 9999;
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.38, this.ctx.currentTime, 0.05);
    }
  }

  public update(
    engineRpm: number,
    airspeedKts: number,
    altitudeAglFt: number,
    reverseThrust: boolean,
    stallWarning: boolean,
    pullUpWarning: boolean,
    active: boolean
  ): void {
    if (!this.initialized || !this.ctx || !this.engineOsc1 || !this.engineOsc2 || !this.engineGain || !this.windGain || !this.windFilter) {
      return;
    }

    const now = this.ctx.currentTime;
    if (!active || this.muted) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      this.windGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const effectiveRpm = reverseThrust ? Math.max(engineRpm, 0.85) : engineRpm;
    this.engineOsc1.frequency.setTargetAtTime(52 + effectiveRpm * 95, now, 0.08);
    this.engineOsc2.frequency.setTargetAtTime(140 + effectiveRpm * 420, now, 0.08);
    this.engineGain.gain.setTargetAtTime(0.05 + effectiveRpm * 0.16, now, 0.08);

    const airRatio = Math.min(1.5, airspeedKts / 160);
    this.windFilter.frequency.setTargetAtTime(220 + airRatio * 550, now, 0.1);
    this.windGain.gain.setTargetAtTime(0.02 + airRatio * 0.11, now, 0.1);

    // Warning tone
    if ((stallWarning || pullUpWarning) && now - this.lastWarningTime > 0.75) {
      this.lastWarningTime = now;
      this.playBeep(pullUpWarning ? 880 : 620, 0.18, 'square', 0.12);
    }

    // Altitude callouts (synthesized cockpit chimes)
    const thresholds = [500, 200, 100, 50, 30, 20, 10];
    for (const t of thresholds) {
      if (this.lastCalloutAlt > t && altitudeAglFt <= t && altitudeAglFt > 2) {
        this.lastCalloutAlt = t;
        this.playBeep(t <= 50 ? 1040 : 780, 0.09, 'sine', 0.14);
        break;
      }
    }
  }

  public playTouchdown(hard: boolean): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Tire chirp
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(hard ? 950 : 1250, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.22);

    g.gain.setValueAtTime(hard ? 0.35 : 0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public playMechanicalClick(): void {
    this.playBeep(320, 0.06, 'triangle', 0.09);
  }

  public playCrash(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    this.playBeep(110, 0.55, 'sawtooth', 0.32);
  }

  private playBeep(freq: number, duration: number, type: OscillatorType, volume: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(volume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }
}
