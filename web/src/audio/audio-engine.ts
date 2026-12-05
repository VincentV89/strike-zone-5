// The audio engine core (domain-entities-audio section 3, security-design-audio sections 5.2 to
// 5.6; decisions SDD-AU-2 to SDD-AU-12).
//
// The engine talks to an AudioPort it is given, so a recording fake port tests all of it in Node.
// It is TOTAL: no public method throws, no returned promise rejects, nothing is logged. Every
// port call and every rng draw goes through portCall, which judges the result by an accept form
// and counts failures PER SLOT (five in a row on one slot make the engine unavailable). After
// every port-calling step the engine checks live() before it makes another call, so a dead engine
// never calls the port again except for the one close() of its last transition.
//
// State lives in the factory closure. The module has no mutable state. The only try site of this
// file is awaitStart; the other three are in audio-config.ts.

import { DT, createRng } from '../sim-core/index';
import {
  AUDIO_CONFIG,
  callPort,
  isUnit,
  readIndex,
  readList,
  readProp,
  saturatingAdd,
  soundSlotOf,
} from './audio-config';
import type {
  AudioEngine,
  AudioEngineOptions,
  AudioPort,
  AudioStatus,
  Cue,
  CueDraft,
  DroppedCounts,
  EngineState,
  EventSnap,
  PortResult,
  PortStart,
  RecipeBook,
  RngLike,
  UnavailableReason,
  ViewMemo,
  Volumes,
} from './audio-types';
import { createViewMemo, mapEvent, snapshotEvent } from './cue-map';
import { normalizeRecipes, recipeAt } from './recipe-book';
import { placeCue } from './spatial';
import { planVoice } from './voice-plan';
import { VoicePool } from './voice-pool';
import { initialVolumes, normalizeVolume } from './volume';

const SLOT_ARM = 0;
const SLOT_START = 1;
const SLOT_RUNNING = 2;
const SLOT_NOW = 3;
const SLOT_GAINS = 4;
const SLOT_PLAY = 5;
const SLOT_STOP = 6;
const SLOT_CLOSE = 7;
const SLOT_RNG = 8;
const SLOT_COUNT = 9;

/** The two streams the browser shim hands to the port and to the core. */
export interface ResolvedOptions {
  readonly recipes: unknown;
  readonly noise: RngLike;
  readonly variation: RngLike;
}

function isRngLike(value: unknown): value is RngLike {
  const canNext = typeof readProp(value, 'next') === 'function';
  return canNext && typeof readProp(value, 'fork') === 'function';
}

/**
 * Judges the options of the browser factory (gate GT-AU-10). Total. A usable `rng` is the parent
 * of the two forks; anything else gives the default seed. A fork that fails or is not rng-like
 * falls back to the default stream of the same label.
 */
export function resolveOptions(options: unknown): ResolvedOptions {
  const given = readProp(options, 'rng');
  const base: RngLike = isRngLike(given) ? given : createRng(AUDIO_CONFIG.RNG_SEED);
  const noise = callPort(() => base.fork('noise'));
  const variation = callPort(() => base.fork('variation'));
  const fallback = createRng(AUDIO_CONFIG.RNG_SEED);
  return Object.freeze({
    recipes: readProp(options, 'recipes'),
    noise: noise.ok && isRngLike(noise.value) ? noise.value : fallback.fork('noise'),
    variation:
      variation.ok && isRngLike(variation.value) ? variation.value : fallback.fork('variation'),
  });
}

/** Result of an awaited call. A throwing then, a rejection and a throw all land here. */
async function awaitStart(fn: () => unknown): Promise<PortResult<unknown>> {
  try {
    return { ok: true, value: await fn() };
  } catch {
    return { ok: false, value: undefined };
  }
}

function acceptAny(): boolean {
  return true;
}
function isBoolean(value: unknown): boolean {
  return typeof value === 'boolean';
}
function isRemover(value: unknown): boolean {
  return typeof value === 'function';
}
function isClock(value: unknown): boolean {
  return (
    typeof value === 'number' && value >= 0 && value <= AUDIO_CONFIG.CLOCK_CEILING_S
  );
}
function isVoiceId(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function isPortStart(value: unknown): value is PortStart {
  return value === 'running' || value === 'suspended' || value === 'unavailable';
}
function tickOf(snap: EventSnap): number {
  return snap.type === 'ignored' ? 0 : snap.tick;
}
function unitOrZero(result: PortResult<number>): number {
  return result.ok ? result.value : 0;
}

/** Creates the engine over a port. Total: bad options give an engine with no recipes. */
export function createAudioEngineCore(port: AudioPort, options: AudioEngineOptions): AudioEngine {
  const book: RecipeBook = normalizeRecipes(readProp(options, 'recipes'));
  const given = readProp(options, 'rng');
  const rng: RngLike = isRngLike(given)
    ? given
    : createRng(AUDIO_CONFIG.RNG_SEED).fork('variation');
  const pool = new VoicePool();
  const runs: number[] = [];
  for (let i = 0; i < SLOT_COUNT; i++) runs.push(0);
  const dropped = {
    notRunning: 0,
    badBatch: 0,
    badEvent: 0,
    overBatch: 0,
    noRecipe: 0,
    muted: 0,
    badListener: 0,
    inaudible: 0,
    voiceCap: 0,
  };
  let state: EngineState = 'idle';
  let reason: UnavailableReason | null = null;
  let volumes: Volumes = initialVolumes();
  let remover: (() => void) | null = null;
  let closed = false;
  let attempts = 0;
  let portFailures = 0;
  let voicesStarted = 0;

  function is(expected: EngineState): boolean {
    return state === expected;
  }
  function live(): boolean {
    return state === 'running';
  }

  function dropListeners(): void {
    if (remover === null) return;
    const remove = remover;
    remover = null;
    callPort(() => remove());
  }

  function closeOnce(): void {
    if (closed) return;
    closed = true;
    portCall(SLOT_CLOSE, () => port.close(), acceptAny);
  }

  function becomeUnavailable(why: UnavailableReason): void {
    if (is('unavailable') || is('disposed')) return;
    state = 'unavailable';
    reason = why;
    dropListeners();
    closeOnce();
  }

  function noteOk(slot: number): void {
    runs[slot] = 0;
  }

  function noteFailure(slot: number): void {
    portFailures = saturatingAdd(portFailures, 1);
    const run = (runs[slot] ?? 0) + 1;
    runs[slot] = run;
    if (run >= AUDIO_CONFIG.MAX_PORT_FAILURES) becomeUnavailable('failed');
  }

  /** One call of a fallible neighbour: result judged by `accept`, failures counted on the slot. */
  function portCall<T>(
    slot: number,
    fn: () => T,
    accept: (value: unknown) => boolean,
  ): PortResult<T> {
    const result = callPort(fn);
    if (result.ok && accept(result.value)) {
      noteOk(slot);
      return result;
    }
    noteFailure(slot);
    return { ok: false, value: undefined };
  }

  function sendGains(rampS: number): void {
    const master = volumes.master;
    const sfx = volumes.sfx;
    portCall(SLOT_GAINS, () => port.setGains(master, sfx, rampS), acceptAny);
  }

  function drawUnit(): number {
    return unitOrZero(portCall(SLOT_RNG, () => rng.next(), isUnit));
  }

  /** isRunning, then the audio clock, once per call. null: the call ends. */
  function readClock(): number | null {
    const r = portCall(SLOT_RUNNING, () => port.isRunning(), isBoolean);
    if (!live() || !r.ok) return null;
    if (!r.value) {
      state = 'armed';
      dropped.notRunning = saturatingAdd(dropped.notRunning, 1);
      return null;
    }
    const t = portCall(SLOT_NOW, () => port.now(), isClock);
    if (!live() || !t.ok) return null;
    return t.value;
  }

  /** Steps C2 to C9 of the call pipeline for one mapped cue. Returns live(). */
  function startCue(draft: CueDraft, startS: number, now: number, memo: ViewMemo): boolean {
    const jitter = drawUnit();
    if (!live()) return false;
    const noiseOffset = drawUnit();
    if (!live()) return false;
    if (volumes.master * volumes.sfx === 0) {
      dropped.muted = saturatingAdd(dropped.muted, 1);
      return true;
    }
    const recipe = recipeAt(book, soundSlotOf(draft.sound));
    if (recipe === null) {
      dropped.noRecipe = saturatingAdd(dropped.noRecipe, 1);
      return true;
    }
    let pan = 0;
    let gain = 1;
    if (draft.source !== null && recipe.spatial) {
      const listener = memo.listener();
      if (listener === null) {
        dropped.badListener = saturatingAdd(dropped.badListener, 1);
        return true;
      }
      const placed = placeCue(listener, draft.source);
      if (placed.gain === 0) {
        dropped.inaudible = saturatingAdd(dropped.inaudible, 1);
        return true;
      }
      pan = placed.pan;
      gain = placed.gain;
    }
    const cue: Cue = Object.freeze({
      sound: draft.sound,
      priority: draft.priority,
      source: draft.source,
      tick: draft.tick,
      jitter,
      noiseOffset,
    });
    const plan = planVoice(recipe, cue, { pan, gain }, startS, now);
    if (plan === null) {
      noteFailure(SLOT_PLAY);
      return live();
    }
    const verdict = pool.admit(draft.priority);
    if (verdict.kind === 'drop') {
      dropped.voiceCap = saturatingAdd(dropped.voiceCap, 1);
      return true;
    }
    if (verdict.kind === 'steal') {
      const victimId = verdict.id;
      pool.remove(victimId);
      portCall(SLOT_STOP, () => port.stop(victimId), acceptAny);
      if (!live()) return false;
    }
    const played = portCall(SLOT_PLAY, () => port.play(plan), isVoiceId);
    if (!live()) return false;
    if (!played.ok) return true;
    const committed = pool.commit(played.value, plan.stopS, draft.priority);
    if (committed === 'duplicate') {
      noteFailure(SLOT_PLAY);
      return live();
    }
    if (committed === 'full') {
      const undoId = played.value;
      portCall(SLOT_STOP, () => port.stop(undoId), acceptAny);
      if (!live()) return false;
      dropped.voiceCap = saturatingAdd(dropped.voiceCap, 1);
      return true;
    }
    voicesStarted = saturatingAdd(voicesStarted, 1);
    return true;
  }

  function runCue(snap: EventSnap, now: number, first: number, memo: ViewMemo): boolean {
    const mapped = mapEvent(snap, memo.roster);
    if (mapped.kind === 'none') return true;
    if (mapped.kind === 'unknown-weapon') {
      dropped.noRecipe = saturatingAdd(dropped.noRecipe, 1);
      return true;
    }
    const offset = Math.min((mapped.cue.tick - first) * DT, AUDIO_CONFIG.MAX_OFFSET_S);
    return startCue(mapped.cue, now + AUDIO_CONFIG.LEAD_S + offset, now, memo);
  }

  function collectSnaps(events: unknown, count: number): EventSnap[] {
    const snaps: EventSnap[] = [];
    for (let i = 0; i < count; i++) {
      const snap = snapshotEvent(readIndex(events, i));
      if (snap === null) dropped.badEvent = saturatingAdd(dropped.badEvent, 1);
      else if (snap.type !== 'ignored') snaps.push(snap);
    }
    return snaps;
  }

  function onEvents(events: unknown, view: unknown): void {
    if (!live()) {
      dropped.notRunning = saturatingAdd(dropped.notRunning, 1);
      return;
    }
    const list = readList(events, AUDIO_CONFIG.MAX_EVENTS_PER_CALL);
    if (list.kind === 'bad') {
      dropped.badBatch = saturatingAdd(dropped.badBatch, 1);
      return;
    }
    dropped.overBatch = saturatingAdd(dropped.overBatch, list.over);
    const snaps = collectSnaps(events, list.count);
    if (snaps.length === 0) return;
    const now = readClock();
    if (now === null) return;
    let first = -1;
    for (let i = 0; i < snaps.length; i++) {
      const snap = snaps[i];
      if (snap === undefined) continue;
      const tick = tickOf(snap);
      if (first < 0 || tick < first) first = tick;
    }
    const memo = createViewMemo(view);
    pool.expire(now);
    for (let i = 0; i < snaps.length; i++) {
      const snap = snaps[i];
      if (snap === undefined) continue;
      if (!runCue(snap, now, first, memo)) break;
    }
  }

  function playUi(sound: unknown): void {
    if (!live()) {
      dropped.notRunning = saturatingAdd(dropped.notRunning, 1);
      return;
    }
    if (sound !== 'menu-click') return;
    const now = readClock();
    if (now === null) return;
    pool.expire(now);
    const draft: CueDraft = Object.freeze({
      sound: 'menu-click',
      priority: 3,
      source: null,
      tick: 0,
    } as const);
    startCue(draft, now + AUDIO_CONFIG.LEAD_S, now, createViewMemo(null));
  }

  async function settle(): Promise<void> {
    const r = await awaitStart(() => port.start());
    if (!is('starting')) return;
    let outcome: PortStart = 'suspended';
    if (r.ok && isPortStart(r.value)) {
      noteOk(SLOT_START);
      outcome = r.value;
    } else {
      noteFailure(SLOT_START);
    }
    if (!is('starting')) return;
    if (outcome === 'running') {
      state = 'running';
      attempts = 0;
      sendGains(0);
    } else if (outcome === 'unavailable') {
      becomeUnavailable('unsupported');
    } else {
      attempts = attempts + 1;
      if (attempts >= AUDIO_CONFIG.MAX_UNLOCK_ATTEMPTS) becomeUnavailable('blocked');
      else state = 'armed';
    }
  }

  function onGesture(): void {
    if (!is('armed')) return;
    state = 'starting';
    void settle();
  }

  function unlockOnGesture(): void {
    if (!is('idle')) return;
    state = 'armed';
    const armed = portCall(SLOT_ARM, () => port.arm(onGesture), isRemover);
    if (!armed.ok) {
      if (is('armed')) state = 'idle';
      return;
    }
    if (is('armed') || is('starting') || is('running')) remover = armed.value;
    else callPort(() => armed.value());
  }

  function setVolumes(master: number, sfx: number): void {
    volumes = Object.freeze({
      master: normalizeVolume(volumes.master, master),
      sfx: normalizeVolume(volumes.sfx, sfx),
    });
    if (live()) sendGains(AUDIO_CONFIG.RAMP_S);
  }

  function status(): AudioStatus {
    const counts: DroppedCounts = Object.freeze({
      notRunning: dropped.notRunning,
      badBatch: dropped.badBatch,
      badEvent: dropped.badEvent,
      overBatch: dropped.overBatch,
      noRecipe: dropped.noRecipe,
      muted: dropped.muted,
      badListener: dropped.badListener,
      inaudible: dropped.inaudible,
      voiceCap: dropped.voiceCap,
    });
    return Object.freeze({
      state,
      reason: is('unavailable') ? reason : null,
      volumes: Object.freeze({ master: volumes.master, sfx: volumes.sfx }),
      missing: book.missing,
      activeVoices: pool.size(),
      voicesStarted,
      dropped: counts,
      unlockAttempts: attempts,
      portFailures,
    });
  }

  function dispose(): void {
    if (is('disposed')) return;
    state = 'disposed';
    reason = null;
    dropListeners();
    closeOnce();
  }

  return { unlockOnGesture, onEvents, playUi, setVolumes, status, dispose };
}
