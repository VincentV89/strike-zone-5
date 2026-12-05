// Types of the audio unit (domain-entities-audio section 7, security-design-audio section 5.1).
//
// Types only: this file has no executable line, so v8 coverage may list it with zero lines. It is
// the one file the browser shim may import (as a type). Names that are not part of the public
// barrel (EventSnap, RosterEntry, ListRead, CueDraft, MapResult, PoolVerdict, PortResult,
// ViewMemo, RngLike) are used by the unit's own files only.

import type { Rng, SimEvent, Vec3 } from '../sim-core/index';
import type { GameView } from '../round-engine/index';

export type SoundId =
  | 'fire-rifle'
  | 'fire-pistol'
  | 'fire-sniper'
  | 'reload'
  | 'footstep'
  | 'hit-confirm'
  | 'player-damage'
  | 'enemy-death'
  | 'menu-click'
  | 'victory'
  | 'defeat';
export type Vec3Like = Vec3;
export type UiSoundId = 'menu-click';
export type Waveform = 'sine' | 'square' | 'saw' | 'triangle' | 'noise';
export type OscillatorKind = 'sine' | 'square' | 'sawtooth' | 'triangle' | 'noise';

export interface RecipeLayer {
  readonly wave: Waveform;
  readonly startHz: number;
  readonly endHz: number;
  readonly delayS: number;
  readonly attackS: number;
  readonly decayS: number;
  readonly gain: number;
}
export interface Recipe {
  readonly id: SoundId;
  readonly durationS: number;
  readonly spatial: boolean;
  readonly layers: readonly RecipeLayer[];
}
export type RecipeProblem =
  | 'id'
  | 'duration'
  | 'spatial'
  | 'layers'
  | 'wave'
  | 'hz'
  | 'timing'
  | 'gain';
export interface RejectedRecipe {
  readonly id: SoundId;
  readonly problem: RecipeProblem;
}
export interface RecipeBook {
  /** 11 slots in closed-list order. null = missing or rejected. */
  readonly recipes: readonly (Recipe | null)[];
  readonly missing: readonly SoundId[];
  readonly rejected: readonly RejectedRecipe[];
}

export interface Volumes {
  readonly master: number;
  readonly sfx: number;
}
export interface ListenerPose {
  readonly pos: Vec3;
  readonly yawDeg: number;
}
export type Priority = 0 | 1 | 2 | 3;
export interface Cue {
  readonly sound: SoundId;
  readonly priority: Priority;
  /** null for an own cue. */
  readonly source: Vec3 | null;
  readonly tick: number;
  /** First draw, in [0, 1). */
  readonly jitter: number;
  /** Second draw, in [0, 1). */
  readonly noiseOffset: number;
}
/** A cue before its two draws. */
export interface CueDraft {
  readonly sound: SoundId;
  readonly priority: Priority;
  readonly source: Vec3 | null;
  readonly tick: number;
}
export type MapResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'unknown-weapon' }
  | { readonly kind: 'cue'; readonly cue: CueDraft };

export interface LayerPlan {
  readonly kind: OscillatorKind;
  readonly startHz: number;
  readonly endHz: number;
  readonly beginS: number;
  readonly peakS: number;
  readonly endS: number;
  readonly peak: number;
  readonly noiseOffset: number;
}
export interface VoicePlan {
  readonly sound: SoundId;
  /** -1 (left) to 1 (right). */
  readonly pan: number;
  readonly layers: readonly LayerPlan[];
  readonly stopS: number;
}
export interface Placement {
  readonly pan: number;
  readonly gain: number;
}

/** One validated event: a frozen literal holding only the fields the mapping uses. */
export type EventSnap =
  | { readonly type: 'ignored' }
  | {
      readonly type: 'ShotFired';
      readonly tick: number;
      readonly shooterId: string;
      readonly weaponId: string;
      readonly origin: Vec3;
    }
  | { readonly type: 'ShotHit'; readonly tick: number; readonly targetId: string }
  | { readonly type: 'EntityKilled'; readonly tick: number; readonly targetId: string }
  | {
      readonly type: 'Footstep';
      readonly tick: number;
      readonly entityId: string;
      readonly pos: Vec3;
    }
  | {
      readonly type: 'WeaponEvent';
      readonly tick: number;
      readonly entityId: string;
      readonly reload: boolean;
    }
  | { readonly type: 'RoundEnded'; readonly tick: number; readonly victory: boolean };

export interface RosterEntry {
  readonly id: string;
  readonly pos: Vec3;
}
export interface ViewMemo {
  roster(): readonly RosterEntry[];
  listener(): ListenerPose | null;
}
export type ListRead =
  | { readonly kind: 'bad' }
  | { readonly kind: 'ok'; readonly count: number; readonly over: number };
export type PoolVerdict =
  | { readonly kind: 'ok' }
  | { readonly kind: 'steal'; readonly id: number }
  | { readonly kind: 'drop' };
export type CommitResult = 'ok' | 'full' | 'duplicate';
export type PortResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly value: undefined };
/** The part of sim-core Rng the unit needs. */
export interface RngLike {
  next(): number;
  fork(label: string): RngLike;
}

export type PortStart = 'running' | 'suspended' | 'unavailable';
export interface AudioPort {
  /** Registers gesture listeners, returns a remover. Calls onGesture at once on sticky activation. */
  arm(onGesture: () => void): () => void;
  /** Creates the context on the first call, resumes it on later calls. Resolves, never rejects. */
  start(): Promise<PortStart>;
  isRunning(): boolean;
  /** Seconds on the audio clock. */
  now(): number;
  setGains(master: number, sfx: number, rampS: number): void;
  /** Returns a voice id of 0 or more, or a negative number on failure. */
  play(plan: VoicePlan): number;
  stop(voiceId: number): void;
  close(): void;
}

export type EngineState = 'idle' | 'armed' | 'starting' | 'running' | 'unavailable' | 'disposed';
export type UnavailableReason = 'unsupported' | 'blocked' | 'failed';
export interface DroppedCounts {
  readonly notRunning: number;
  readonly badBatch: number;
  readonly badEvent: number;
  readonly overBatch: number;
  readonly noRecipe: number;
  readonly muted: number;
  readonly badListener: number;
  readonly inaudible: number;
  readonly voiceCap: number;
}
export interface AudioStatus {
  readonly state: EngineState;
  /** Not null exactly when state is unavailable. */
  readonly reason: UnavailableReason | null;
  readonly volumes: Volumes;
  readonly missing: readonly SoundId[];
  readonly activeVoices: number;
  readonly voicesStarted: number;
  readonly dropped: DroppedCounts;
  readonly unlockAttempts: number;
  readonly portFailures: number;
}

export interface AudioEngine {
  unlockOnGesture(): void;
  onEvents(events: readonly SimEvent[], view: GameView): void;
  playUi(sound: UiSoundId): void;
  setVolumes(master: number, sfx: number): void;
  status(): AudioStatus;
  dispose(): void;
}
export interface AudioEngineOptions {
  /** Treated as untrusted: normalizeRecipes judges it. */
  readonly recipes: unknown;
  /** Source of the two variation draws per cue. Default: createRng(RNG_SEED).fork('variation'). */
  readonly rng?: Rng;
}
