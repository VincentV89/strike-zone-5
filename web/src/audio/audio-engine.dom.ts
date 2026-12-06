// Browser shim of the audio unit (security-design-audio 5.8, SDD-AU-13, SD-AU-9, SD-AU-12): the
// only file that names AudioContext, document or navigator. No decision logic, timer or storage.
// Imported by file path from a browser-bound file, never from the barrel. Eight top-level
// functions, two try sites (startContext, closeContext). Every parameter is set BEFORE start().
// Never run in Node: its checks are the scan in unit-boundary.test.ts and MS-AU-1 to MS-AU-6.
import { AUDIO_CONFIG } from './audio-config';
import { createAudioEngineCore, resolveOptions } from './audio-engine';
import type {
  AudioEngine,
  AudioEngineOptions,
  AudioPort,
  PortStart,
  RngLike,
  VoicePlan,
} from './audio-types';
import { fillNoise } from './voice-plan';
interface Voice {
  readonly id: number;
  readonly stopS: number;
  readonly stop: () => void;
}
interface Session {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly sfx: GainNode;
  readonly noise: AudioBuffer;
  voices: Voice[];
  nextId: number;
}
type StartOutcome = { readonly session: Session | null; readonly result: PortStart };

export function createAudioEngine(options: AudioEngineOptions): AudioEngine {
  const parts = resolveOptions(options);
  return createAudioEngineCore(createBrowserPort(parts.noise), {
    recipes: parts.recipes,
    rng: parts.variation,
  });
}

function createBrowserPort(noiseRng: RngLike): AudioPort {
  let session: Session | null = null;
  let closed = false;
  const ramp = (node: GainNode, ctx: AudioContext, value: number, rampS: number): void => {
    const t = ctx.currentTime;
    node.gain.cancelScheduledValues(t);
    node.gain.setValueAtTime(node.gain.value, t);
    node.gain.linearRampToValueAtTime(value, t + rampS);
  };
  return {
    arm: armGestures,
    start: () =>
      startContext(session, noiseRng).then((outcome) => {
        if (closed) closeContext(outcome.session === null ? null : outcome.session.ctx);
        else session = outcome.session;
        return outcome.result;
      }),
    isRunning: () => session !== null && session.ctx.state === 'running',
    now: () => (session === null ? 0 : session.ctx.currentTime),
    setGains: (master, sfx, rampS) => {
      if (session === null) return;
      ramp(session.master, session.ctx, master, rampS);
      ramp(session.sfx, session.ctx, sfx, rampS);
    },
    play: (plan) => (session === null ? -1 : playPlan(session, plan)),
    stop: (id) => {
      if (session !== null) stopVoice(session, id);
    },
    close: () => {
      closed = true;
      closeContext(session === null ? null : session.ctx);
      session = null;
    },
  };
}

// Trusted pointerdown and keydown on the document only; Escape is ignored (SD-AU-9).
function armGestures(onGesture: () => void): () => void {
  const onPointer = (event: PointerEvent): void => {
    if (event.isTrusted === true) onGesture();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.isTrusted === true && event.code !== 'Escape') onGesture();
  };
  document.addEventListener('pointerdown', onPointer, { passive: true });
  document.addEventListener('keydown', onKey, { passive: true });
  if (navigator.userActivation?.hasBeenActive === true) onGesture();
  return () => {
    document.removeEventListener('pointerdown', onPointer);
    document.removeEventListener('keydown', onKey);
  };
}

// First call creates the context (all or nothing), later calls resume it. Never rejects.
async function startContext(current: Session | null, noiseRng: RngLike): Promise<StartOutcome> {
  let built: AudioContext | null = null;
  try {
    if (current !== null) {
      await current.ctx.resume();
      const result = current.ctx.state === 'running' ? 'running' : 'suspended';
      return { session: current, result };
    }
    if (typeof AudioContext !== 'function') return { session: null, result: 'unavailable' };
    built = new AudioContext();
    const made = buildSession(built, noiseRng);
    await built.resume();
    return { session: made, result: built.state === 'running' ? 'running' : 'suspended' };
  } catch {
    closeContext(built);
    return { session: current, result: 'suspended' };
  }
}

function buildSession(ctx: AudioContext, noiseRng: RngLike): Session {
  const master = ctx.createGain();
  const sfx = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -8;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.1;
  master.gain.value = 0;
  sfx.connect(master);
  master.connect(limiter);
  limiter.connect(ctx.destination);
  const length = Math.max(1, Math.min(ctx.sampleRate, AUDIO_CONFIG.MAX_NOISE_SAMPLES));
  const noise = ctx.createBuffer(1, length, ctx.sampleRate);
  fillNoise(noiseRng, noise.getChannelData(0));
  return { ctx, master, sfx, noise, voices: [], nextId: 0 };
}

function playPlan(session: Session, plan: VoicePlan): number {
  const ctx = session.ctx;
  const voice = ctx.createGain();
  voice.gain.value = 1;
  const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
  if (panner === null) {
    voice.connect(session.sfx);
  } else {
    panner.pan.value = plan.pan;
    voice.connect(panner);
    panner.connect(session.sfx);
  }
  const starters: (() => void)[] = [];
  const sources: AudioScheduledSourceNode[] = [];
  for (let i = 0; i < plan.layers.length; i++) {
    const layer = plan.layers[i];
    if (layer === undefined) continue;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, layer.beginS);
    env.gain.linearRampToValueAtTime(layer.peak, layer.peakS);
    env.gain.exponentialRampToValueAtTime(AUDIO_CONFIG.FLOOR_GAIN, layer.endS);
    env.connect(voice);
    if (layer.kind === 'noise') {
      const source = ctx.createBufferSource();
      source.buffer = session.noise;
      source.loop = true;
      source.connect(env);
      source.addEventListener('ended', () => source.disconnect());
      const offsetS = layer.noiseOffset * session.noise.duration;
      starters.push(() => source.start(layer.beginS, offsetS));
      sources.push(source);
    } else {
      const osc = ctx.createOscillator();
      osc.type = layer.kind;
      osc.frequency.setValueAtTime(layer.startHz, layer.beginS);
      osc.frequency.exponentialRampToValueAtTime(layer.endHz, layer.endS);
      osc.connect(env);
      osc.addEventListener('ended', () => osc.disconnect());
      starters.push(() => osc.start(layer.beginS));
      sources.push(osc);
    }
  }
  for (let i = 0; i < starters.length; i++) {
    starters[i]?.();
    sources[i]?.stop(plan.stopS);
  }
  const id = session.nextId;
  session.nextId = id + 1;
  const alive: Voice[] = [];
  for (let i = 0; i < session.voices.length; i++) {
    const old = session.voices[i];
    if (old !== undefined && old.stopS >= ctx.currentTime) alive.push(old);
  }
  alive.push({
    id,
    stopS: plan.stopS,
    stop: () => {
      const t = ctx.currentTime;
      voice.gain.cancelScheduledValues(t);
      voice.gain.setValueAtTime(voice.gain.value, t);
      voice.gain.linearRampToValueAtTime(AUDIO_CONFIG.FLOOR_GAIN, t + 0.01);
      for (let i = 0; i < sources.length; i++) sources[i]?.stop(t + 0.01);
    },
  });
  session.voices = alive;
  return id;
}

function stopVoice(session: Session, id: number): void {
  for (let i = 0; i < session.voices.length; i++) {
    const voice = session.voices[i];
    if (voice !== undefined && voice.id === id) voice.stop();
  }
}

function closeContext(ctx: AudioContext | null): void {
  if (ctx === null) return;
  try {
    ctx.close().then(
      () => undefined,
      () => undefined,
    );
  } catch {
    return;
  }
}
