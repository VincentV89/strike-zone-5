import type { Vec3 } from '../core/math';
import type { WeaponId } from '../weapons/weaponDefs';

export type SoundName =
  | 'fire-rifle'
  | 'fire-pistol'
  | 'fire-sniper'
  | 'bot-fire'
  | 'dry-fire'
  | 'reload'
  | 'switch'
  | 'footstep'
  | 'bot-footstep'
  | 'hit'
  | 'headshot'
  | 'kill'
  | 'hurt'
  | 'enemy-death'
  | 'click'
  | 'countdown'
  | 'victory'
  | 'defeat'
  | 'jump'
  | 'land';

interface PlayOptions {
  pos?: Vec3;
  volume?: number;
  duration?: number;
  sprint?: boolean;
}

/**
 * Procedural Web Audio sound engine — every sound is synthesised at runtime (original, no
 * samples). The AudioContext is only created after the first user gesture (autoplay policy).
 * Bot sounds are routed through positional PannerNodes.
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  sfx: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private masterVolume = 0.8;
  private sfxVolume = 0.8;
  /** Diagnostics for tests: per-sound play counts and panner usage. */
  readonly played: Partial<Record<SoundName, number>> = {};
  pannerCount = 0;
  lastPanner: { x: number; y: number; z: number; model: string } | null = null;
  skippedBeforeGesture = 0;

  get started(): boolean {
    return this.ctx !== null;
  }

  /** Creates/resumes the context. Must be called from a user-gesture handler. */
  unlock(): void {
    try {
      if (!this.ctx) {
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.sfx = this.ctx.createGain();
        this.sfx.connect(this.master);
        this.master.connect(this.ctx.destination);
        this.noise = this.makeNoise(this.ctx);
        this.applyVolumes();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx
          .resume()
          .catch((err: unknown) => console.warn('[StrikeZone] audio resume failed', err));
      }
    } catch (err) {
      console.warn('[StrikeZone] Web Audio unavailable; continuing without sound', err);
      this.ctx = null;
    }
  }

  setVolumes(masterPercent: number, sfxPercent: number): void {
    this.masterVolume = Math.max(0, Math.min(1, masterPercent / 100));
    this.sfxVolume = Math.max(0, Math.min(1, sfxPercent / 100));
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.master || !this.sfx) return;
    this.master.gain.setValueAtTime(this.masterVolume, this.ctx.currentTime);
    this.master.gain.value = this.masterVolume;
    this.sfx.gain.setValueAtTime(this.sfxVolume, this.ctx.currentTime);
    this.sfx.gain.value = this.sfxVolume;
  }

  updateListener(pos: Vec3, yaw: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const l = ctx.listener;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    if (l.positionX) {
      const t = ctx.currentTime;
      l.positionX.setValueAtTime(pos.x, t);
      l.positionY.setValueAtTime(pos.y, t);
      l.positionZ.setValueAtTime(pos.z, t);
      l.forwardX.setValueAtTime(fx, t);
      l.forwardY.setValueAtTime(0, t);
      l.forwardZ.setValueAtTime(fz, t);
      l.upX.setValueAtTime(0, t);
      l.upY.setValueAtTime(1, t);
      l.upZ.setValueAtTime(0, t);
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(fx, 0, fz, 0, 1, 0);
    }
  }

  private makeNoise(ctx: AudioContext): AudioBuffer {
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  /** Output node for a sound: either the SFX bus directly or a positional panner into it. */
  private output(opts: PlayOptions): AudioNode | null {
    const ctx = this.ctx;
    if (!ctx || !this.sfx) return null;
    if (!opts.pos) return this.sfx;
    const panner = ctx.createPanner();
    panner.panningModel = 'equalpower';
    panner.distanceModel = 'inverse';
    panner.refDistance = 4;
    panner.maxDistance = 120;
    panner.rolloffFactor = 1.1;
    if (panner.positionX) {
      panner.positionX.value = opts.pos.x;
      panner.positionY.value = opts.pos.y;
      panner.positionZ.value = opts.pos.z;
    } else {
      panner.setPosition(opts.pos.x, opts.pos.y, opts.pos.z);
    }
    panner.connect(this.sfx);
    this.pannerCount++;
    this.lastPanner = { ...opts.pos, model: panner.panningModel };
    return panner;
  }

  private noiseBurst(
    out: AudioNode,
    t: number,
    dur: number,
    filter: BiquadFilterType,
    freq: number,
    gain: number,
    q = 0.7,
  ): void {
    const ctx = this.ctx as AudioContext;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 0.5, dur + 0.05);
  }

  private tone(
    out: AudioNode,
    t: number,
    dur: number,
    type: OscillatorType,
    f0: number,
    f1: number,
    gain: number,
  ): void {
    const ctx = this.ctx as AudioContext;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  play(name: SoundName, opts: PlayOptions = {}): void {
    if (!this.ctx) {
      this.skippedBeforeGesture++;
      return;
    }
    const out = this.output(opts);
    if (!out) return;
    this.played[name] = (this.played[name] ?? 0) + 1;
    const t = this.ctx.currentTime + 0.005;
    const v = opts.volume ?? 1;
    try {
      switch (name) {
        case 'fire-rifle':
          this.noiseBurst(out, t, 0.14, 'lowpass', 3200, 0.9 * v);
          this.tone(out, t, 0.12, 'sine', 140, 50, 0.7 * v);
          break;
        case 'fire-pistol':
          this.noiseBurst(out, t, 0.1, 'highpass', 900, 0.7 * v);
          this.tone(out, t, 0.08, 'square', 320, 90, 0.25 * v);
          break;
        case 'fire-sniper':
          this.noiseBurst(out, t, 0.55, 'lowpass', 1600, 1.0 * v);
          this.tone(out, t, 0.4, 'sine', 90, 30, 0.9 * v);
          this.noiseBurst(out, t + 0.08, 0.6, 'bandpass', 500, 0.25 * v, 0.5);
          break;
        case 'bot-fire':
          this.noiseBurst(out, t, 0.13, 'lowpass', 2600, 0.8 * v);
          this.tone(out, t, 0.1, 'sine', 120, 45, 0.5 * v);
          break;
        case 'dry-fire':
          this.tone(out, t, 0.03, 'square', 1800, 1500, 0.15 * v);
          break;
        case 'reload': {
          const d = opts.duration ?? 2;
          this.noiseBurst(out, t + 0.05, 0.05, 'bandpass', 2500, 0.4 * v, 3);
          this.tone(out, t + 0.05, 0.05, 'triangle', 900, 700, 0.2 * v);
          this.noiseBurst(out, t + d * 0.45, 0.06, 'bandpass', 1800, 0.45 * v, 3);
          this.noiseBurst(out, t + d * 0.85, 0.07, 'bandpass', 3000, 0.5 * v, 4);
          this.tone(out, t + d * 0.85, 0.05, 'triangle', 1200, 900, 0.25 * v);
          break;
        }
        case 'switch':
          this.noiseBurst(out, t, 0.06, 'bandpass', 2200, 0.3 * v, 2);
          break;
        case 'footstep':
          this.noiseBurst(
            out,
            t,
            opts.sprint ? 0.09 : 0.07,
            'lowpass',
            opts.sprint ? 650 : 450,
            (opts.sprint ? 0.45 : 0.3) * v,
          );
          break;
        case 'bot-footstep':
          this.noiseBurst(out, t, 0.07, 'lowpass', 500, 0.35 * v);
          break;
        case 'hit':
          this.tone(out, t, 0.06, 'sine', 1500, 1900, 0.25 * v);
          break;
        case 'headshot':
          this.tone(out, t, 0.06, 'sine', 2100, 2600, 0.3 * v);
          this.tone(out, t + 0.06, 0.08, 'sine', 2600, 3100, 0.25 * v);
          break;
        case 'kill':
          this.tone(out, t, 0.12, 'triangle', 700, 1400, 0.3 * v);
          break;
        case 'hurt':
          this.noiseBurst(out, t, 0.18, 'lowpass', 300, 0.8 * v);
          this.tone(out, t, 0.15, 'sine', 110, 55, 0.5 * v);
          break;
        case 'enemy-death':
          this.tone(out, t, 0.45, 'sawtooth', 380, 70, 0.18 * v);
          break;
        case 'click':
          this.tone(out, t, 0.035, 'square', 650, 600, 0.12 * v);
          break;
        case 'countdown':
          this.tone(out, t, 0.15, 'triangle', 880, 880, 0.25 * v);
          break;
        case 'victory':
          [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
            this.tone(out, t + i * 0.14, 0.35, 'triangle', f, f, 0.3 * v),
          );
          break;
        case 'defeat':
          [440, 349.23, 293.66, 220].forEach((f, i) =>
            this.tone(out, t + i * 0.2, 0.45, 'sawtooth', f, f * 0.98, 0.15 * v),
          );
          break;
        case 'jump':
          this.noiseBurst(out, t, 0.05, 'lowpass', 600, 0.15 * v);
          break;
        case 'land':
          this.noiseBurst(out, t, 0.1, 'lowpass', 350, 0.4 * v);
          break;
      }
    } catch (err) {
      console.warn(`[StrikeZone] failed to play sound ${name}`, err);
    }
  }

  playWeaponFire(id: WeaponId): void {
    this.play(id === 'rifle' ? 'fire-rifle' : id === 'pistol' ? 'fire-pistol' : 'fire-sniper');
  }

  gainValues(): { master: number | null; sfx: number | null } {
    return {
      master: this.master ? this.master.gain.value : null,
      sfx: this.sfx ? this.sfx.gain.value : null,
    };
  }
}
