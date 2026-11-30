/**
 * Procedural Web Audio instrument synthesizer for 《光锥之外》 (AESTHETICS.md §10).
 * - Silence as default (enabled = false until user opts in)
 * - Sound accompanies information arrival at this seat; vacuum itself has no sound
 * - Ambient CMB bed (-30 LUFS pink noise + ultra-low drone) fades out when tab is hidden
 */

const STORAGE_KEY = 'stars.audio';

export class ObservatoryAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientNodes: AudioNode[] = [];
  private enabled = false;
  private visibilityBound = false;

  constructor() {
    try {
      this.enabled = localStorage.getItem(STORAGE_KEY) === 'on';
    } catch {
      this.enabled = false;
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx) return this.ctx;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = 0.85;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.masterGain = master;
      if (!this.visibilityBound) {
        this.visibilityBound = true;
        document.addEventListener('visibilitychange', this.onVisibilityChange);
      }
      return ctx;
    } catch {
      return null;
    }
  }

  private onVisibilityChange = (): void => {
    if (!this.ctx || !this.ambientGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    this.ambientGain.gain.cancelScheduledValues(now);
    this.ambientGain.gain.setValueAtTime(this.ambientGain.gain.value, now);
    this.ambientGain.gain.linearRampToValueAtTime(document.hidden ? 0.0001 : 0.028, now + 0.8);
  };

  private startAmbient(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || this.ambientGain) return;

    const ambGain = ctx.createGain();
    ambGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    ambGain.gain.linearRampToValueAtTime(document.hidden ? 0.0001 : 0.028, ctx.currentTime + 1.4);
    ambGain.connect(this.masterGain);
    this.ambientGain = ambGain;

    // 3-second stereo pink noise loop (Paul Kellet IIR approximation) filtered to CMB-like warmth
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * 3;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.055;
      b6 = white * 0.115926;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 380;
    filter.Q.value = 0.7;

    noise.connect(filter);
    filter.connect(ambGain);
    noise.start();

    // Very soft low fifth drone (A1 55 Hz + E2 82.5 Hz)
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.24;
    droneGain.connect(ambGain);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.value = 55;
    osc1.connect(droneGain);
    osc1.start();

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.value = 82.5;
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.45;
    osc2.connect(osc2Gain);
    osc2Gain.connect(droneGain);
    osc2.start();

    this.ambientNodes = [noise, filter, osc1, osc2, osc2Gain, droneGain, ambGain];
  }

  private stopAmbient(): void {
    if (!this.ctx || !this.ambientGain) return;
    const now = this.ctx.currentTime;
    const gainRef = this.ambientGain;
    const nodesRef = this.ambientNodes;
    this.ambientGain = null;
    this.ambientNodes = [];
    try {
      gainRef.gain.cancelScheduledValues(now);
      gainRef.gain.setValueAtTime(gainRef.gain.value, now);
      gainRef.gain.linearRampToValueAtTime(0.0001, now + 0.35);
      window.setTimeout(() => {
        for (const node of nodesRef) {
          try {
            if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
              (node as AudioScheduledSourceNode).stop();
            }
            node.disconnect();
          } catch { /* ignore already stopped */ }
        }
      }, 420);
    } catch { /* ignore */ }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    try {
      localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
    } catch { /* optional */ }
    if (on) {
      const ctx = this.ensureContext();
      if (ctx) {
        if (ctx.state === 'suspended') void ctx.resume();
        this.startAmbient();
        this.playClick();
      }
    } else {
      this.stopAmbient();
    }
  }

  /** Resume audio bed if user previously saved audio=on and now interacts with page */
  unlockIfEnabled(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    if (!this.ambientGain) this.startAmbient();
  }

  /** Short mechanical/wooden instrument detent click (§10.2) */
  playClick(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(860, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.022);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.026);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.03);
  }

  /** Pure fifth two-tone bell (C5 -> G5) when a receipt arrives (§10.2) */
  playArrival(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const notes = [
      { freq: 523.25, delay: 0, peak: 0.075, dur: 0.95 },
      { freq: 783.99, delay: 0.14, peak: 0.065, dur: 1.15 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.delay);
      gain.gain.setValueAtTime(0.0001, now + n.delay);
      gain.gain.linearRampToValueAtTime(n.peak, now + n.delay + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + n.dur);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + n.delay);
      osc.stop(now + n.delay + n.dur + 0.02);
    }
  }

  /** Single gentle descending tone on timeout, followed by silence (§10.2) */
  playTimeout(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(329.63, now);
    osc.frequency.exponentialRampToValueAtTime(246.94, now + 0.45);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.64);
  }

  /** Slow narrowband upward sine sweep on wavefront / boundary arrival (§10.2) */
  playWavefront(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(310, now);
    osc.frequency.exponentialRampToValueAtTime(495, now + 0.72);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.05, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.9);
  }

  dispose(): void {
    this.stopAmbient();
    if (this.visibilityBound) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.visibilityBound = false;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
