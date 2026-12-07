import type { Vec3 } from '../core/math';
import type { WeaponId } from '../weapons/weaponDefs';

export type SoundId =
  | 'rifle'
  | 'pistol'
  | 'sniper'
  | 'botShot'
  | 'reload'
  | 'dryFire'
  | 'footstep'
  | 'hit'
  | 'headshot'
  | 'kill'
  | 'playerHurt'
  | 'enemyDeath'
  | 'menu'
  | 'victory'
  | 'defeat'
  | 'countdown'
  | 'switch'
  | 'jump';

/**
 * Procedural sound effects synthesised with the Web Audio API (no audio files).
 * The AudioContext is only created/resumed after a user gesture to respect autoplay rules.
 * Bot sounds are positioned with HRTF panners relative to the listener.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfx: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private masterVolume = 0.8;
  private sfxVolume = 0.9;
  private failed = false;

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  /** Call from a user-gesture handler (click / keydown). Safe to call repeatedly. */
  unlock(): void {
    if (this.failed) return;
    try {
      if (!this.ctx) {
        const Ctor =
          window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) {
          this.failed = true;
          console.warn('[audio] Web Audio API unavailable; continuing without sound');
          return;
        }
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.sfx = this.ctx.createGain();
        this.sfx.connect(this.master);
        this.master.connect(this.ctx.destination);
        this.noise = this.createNoiseBuffer(this.ctx);
        this.applyVolumes();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch((err: unknown) => console.warn('[audio] resume failed', err));
      }
    } catch (err) {
      this.failed = true;
      console.warn('[audio] could not initialise audio', err);
    }
  }

  setVolumes(master: number, sfx: number): void {
    this.masterVolume = master;
    this.sfxVolume = sfx;
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.master || !this.sfx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.masterVolume, t, 0.01);
    this.sfx.gain.setTargetAtTime(this.sfxVolume, t, 0.01);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  /** Updates the listener pose (call once per frame while playing). */
  setListener(position: Vec3, yaw: number): void {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setValueAtTime(position.x, t);
      l.positionY.setValueAtTime(position.y, t);
      l.positionZ.setValueAtTime(position.z, t);
      l.forwardX.setValueAtTime(fx, t);
      l.forwardY.setValueAtTime(0, t);
      l.forwardZ.setValueAtTime(fz, t);
      l.upX.setValueAtTime(0, t);
      l.upY.setValueAtTime(1, t);
      l.upZ.setValueAtTime(0, t);
    } else {
      l.setPosition(position.x, position.y, position.z);
      l.setOrientation(fx, 0, fz, 0, 1, 0);
    }
  }

  /** Plays a sound; `position` makes it spatial. */
  play(id: SoundId, position?: Vec3, volume = 1): void {
    if (!this.ready || !this.ctx || !this.sfx) return;
    try {
      let output: AudioNode = this.sfx;
      if (position) {
        const panner = this.ctx.createPanner();
        panner.panningModel = 'HRTF';
        panner.distanceModel = 'inverse';
        panner.refDistance = 3;
        panner.maxDistance = 120;
        panner.rolloffFactor = 1.1;
        panner.positionX.value = position.x;
        panner.positionY.value = position.y;
        panner.positionZ.value = position.z;
        panner.connect(this.sfx);
        output = panner;
      }
      const gain = this.ctx.createGain();
      gain.gain.value = volume;
      gain.connect(output);
      this.synth(id, gain, this.ctx.currentTime);
    } catch (err) {
      console.warn(`[audio] failed to play ${id}`, err);
    }
  }

  playWeapon(weapon: WeaponId): void {
    this.play(weapon);
  }

  private noiseBurst(out: AudioNode, t: number, duration: number, freq: number, q: number, gain: number, type: BiquadFilterType = 'bandpass'): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const env = ctx.createGain();
    env.gain.setValueAtTime(gain, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + duration);
    src.connect(filter).connect(env).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + duration + 0.02);
  }

  private tone(out: AudioNode, t: number, duration: number, f0: number, f1: number, gain: number, type: OscillatorType = 'sine'): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(gain, t + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(env).connect(out);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  private synth(id: SoundId, out: AudioNode, t: number): void {
    switch (id) {
      case 'rifle':
        this.noiseBurst(out, t, 0.16, 1400, 0.7, 0.9);
        this.tone(out, t, 0.12, 160, 60, 0.6, 'triangle');
        break;
      case 'pistol':
        this.noiseBurst(out, t, 0.11, 2200, 0.9, 0.7);
        this.tone(out, t, 0.08, 260, 90, 0.4, 'triangle');
        break;
      case 'sniper':
        this.noiseBurst(out, t, 0.45, 900, 0.5, 1);
        this.tone(out, t, 0.35, 110, 35, 0.9, 'sawtooth');
        this.noiseBurst(out, t + 0.05, 0.6, 400, 0.3, 0.25, 'lowpass');
        break;
      case 'botShot':
        this.noiseBurst(out, t, 0.14, 1200, 0.7, 0.8);
        this.tone(out, t, 0.1, 140, 55, 0.45, 'triangle');
        break;
      case 'reload':
        this.noiseBurst(out, t, 0.04, 3000, 4, 0.5, 'highpass');
        this.noiseBurst(out, t + 0.35, 0.05, 2500, 5, 0.6, 'highpass');
        this.tone(out, t + 0.36, 0.05, 900, 600, 0.15, 'square');
        this.noiseBurst(out, t + 0.75, 0.04, 3500, 5, 0.6, 'highpass');
        break;
      case 'dryFire':
        this.tone(out, t, 0.03, 1800, 1200, 0.2, 'square');
        break;
      case 'switch':
        this.noiseBurst(out, t, 0.05, 2600, 3, 0.35, 'highpass');
        break;
      case 'footstep':
        this.noiseBurst(out, t, 0.09, 260, 1.2, 0.5, 'lowpass');
        break;
      case 'jump':
        this.noiseBurst(out, t, 0.12, 400, 1, 0.3, 'lowpass');
        break;
      case 'hit':
        this.tone(out, t, 0.07, 1300, 1100, 0.25, 'square');
        break;
      case 'headshot':
        this.tone(out, t, 0.18, 2200, 1900, 0.3, 'sine');
        this.tone(out, t, 0.12, 3300, 3000, 0.15, 'sine');
        break;
      case 'kill':
        this.tone(out, t, 0.12, 880, 880, 0.25, 'triangle');
        this.tone(out, t + 0.09, 0.18, 1320, 1320, 0.25, 'triangle');
        break;
      case 'playerHurt':
        this.noiseBurst(out, t, 0.2, 300, 0.8, 0.8, 'lowpass');
        this.tone(out, t, 0.18, 200, 80, 0.4, 'sawtooth');
        break;
      case 'enemyDeath':
        this.tone(out, t, 0.5, 300, 70, 0.35, 'sawtooth');
        this.noiseBurst(out, t + 0.1, 0.25, 200, 0.7, 0.4, 'lowpass');
        break;
      case 'menu':
        this.tone(out, t, 0.06, 700, 900, 0.18, 'triangle');
        break;
      case 'countdown':
        this.tone(out, t, 0.15, 660, 660, 0.25, 'sine');
        break;
      case 'victory':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(out, t + i * 0.13, 0.35, f, f, 0.25, 'triangle'));
        break;
      case 'defeat':
        [392, 330, 262, 196].forEach((f, i) => this.tone(out, t + i * 0.18, 0.45, f, f * 0.98, 0.25, 'sawtooth'));
        break;
    }
  }

  dispose(): void {
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}
