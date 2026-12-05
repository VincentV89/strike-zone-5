// Public types of the bot-ai unit and the closed state vocabulary (rules BR-BA-19, BR-BA-73;
// decisions D-BA-5, D-BA-30, D-BA-31; domain-entities-bot-ai section 8).
//
// Type-only imports of the lower units, except Object.freeze. The structural ports BotTarget and
// BotSpawn let the unit stay free of player and maps: a PlayerView and a maps SpawnPoint must be
// assignable to them, and the consumer that sees both sides owns that compile-time test.

import type { EventLog, Rng, SimEvent, Vec3 } from '../sim-core/index';
import type { CollisionWorld } from '../world-collision/index';
import type { NavGraph } from '../navigation/index';
import type { DamageTarget, HitVolumes } from '../combat/index';
import type { Difficulty } from '../match-setup/index';

/** One source: the union of match-setup (D-BA-30). */
export type DifficultyId = Difficulty;

export const BOT_STATES = Object.freeze([
  'Patrol',
  'Investigate',
  'Engage',
  'TakeCover',
  'Flank',
  'Retreat',
  'Dead',
] as const);
export type BotState = (typeof BOT_STATES)[number];

export type BotPhase =
  | 'walking'
  | 'dwelling'
  | 'searching'
  | 'moving'
  | 'arrived'
  | 'standing'
  | 'repositioning';

export interface DifficultyParams {
  readonly reactionSec: number;
  readonly aimErrorDeg: number;
  readonly trackingLagSec: number;
  readonly burstShots: number;
  readonly burstPauseSec: number;
  readonly repositionSec: number;
  readonly coverProbability: number;
  readonly flankProbability: number;
  readonly retreatBelow: number;
}

export interface DifficultyTicks {
  readonly reactionTicks: number;
  readonly trackingLagTicks: number;
  readonly burstPauseTicks: number;
  readonly repositionTicks: number;
}

/** Structural port of the player. The player's PlayerView must be assignable to it. */
export interface BotTarget {
  readonly id: string;
  readonly alive: boolean;
  /** Feet centre. */
  readonly pos: Vec3;
  readonly height: number;
  readonly radius: number;
}

/** Structural port of a map spawn point. maps SpawnPoint must be assignable to it. */
export interface BotSpawn {
  readonly pos: Vec3;
  /** Horizontal unit vector. */
  readonly facing: Vec3;
}

export interface BotInit {
  readonly id: string;
  readonly spawn: BotSpawn;
  readonly difficulty: DifficultyId;
  readonly rng: Rng;
}

export type NoiseEvent = Extract<SimEvent, { readonly type: 'NoiseEmitted' }>;

/**
 * The pacing flags of one stepBot call, set by the caller (bot-director).
 *
 * perceive: the bot may look for the player on this call (see()). Hearing runs on every call.
 *
 * replan: this call may do the work that costs a search. It paces routine route replans and, since
 * AM-DSN-BA-2, it GATES the Engage tactic choice (flank, local reposition): that choice runs only
 * on a call with replan true. Consequences for the caller:
 *  - a bot that never receives replan never flanks and never repositions in Engage, and nothing
 *    signals it (it still fires, takes cover and retreats);
 *  - each bot must receive replan at least once every 60 ticks, or a Normal bot can miss the
 *    5 s first-move rule of req-ai-engage AC3 (240 ticks to the first choice plus the wait);
 *  - at most one bot per tick should receive replan for a roster of up to 20, which keeps the
 *    flank searches of one tick at 2 or fewer; give every bot the same tick and 20 bots can run
 *    their searches together.
 * The per-bot phase (tick + roster index) mod period does this; see bot-director's schedule.
 */
export interface BotMode {
  readonly perceive: boolean;
  readonly replan: boolean;
}

/** Public snapshot. No test counters (D-BA-31). */
export interface BotView {
  readonly id: string;
  readonly state: BotState;
  readonly pos: Vec3;
  readonly facing: Vec3;
  readonly health: number;
  readonly alive: boolean;
}

export interface BotContext {
  readonly world: CollisionWorld;
  readonly nav: NavGraph;
  readonly player: BotTarget;
  /** NoiseEmitted events of this tick. */
  readonly noises: readonly NoiseEvent[];
  readonly tick: number;
  readonly log: EventLog;
  readonly nextShotId: () => number;
  /** Optional, ignored (AM-BA-2). */
  readonly rng?: Rng;
  /** Optional views of the other bots, for the crowd rule only. */
  readonly others?: readonly BotView[];
}

export type PerceptionReason =
  | 'seen'
  | 'no-target'
  | 'target-dead'
  | 'out-of-range'
  | 'out-of-fov'
  | 'no-line-of-sight';

export interface HeardNoise {
  readonly pos: Vec3;
  readonly distance: number;
}

export interface Perception {
  readonly sees: boolean;
  readonly reason: PerceptionReason;
  readonly distance: number;
  readonly targetPos: Vec3 | null;
  readonly heard: HeardNoise | null;
}

/** Read-only view for callers. Own data properties at run time (IV-BA-19). */
export interface BotInstance extends DamageTarget {
  readonly kind: 'bot';
  readonly difficulty: DifficultyId;
  volumes(): HitVolumes;
}

/** Unit-internal. A validated copy of the player view (GT-BA-3). */
export interface TargetReading {
  readonly ok: boolean;
  readonly reason: 'ok' | 'no-target' | 'target-dead';
  readonly id: string;
  readonly pos: Vec3;
  readonly height: number;
  readonly radius: number;
}

/** Unit-internal. What the search-class states receive instead of a target (SDD-BA-4). */
export interface Senses {
  readonly seen: boolean;
  readonly heard: HeardNoise | null;
}

/** Unit-internal. The values of one stepBot call, read once from the context (GT-BA-2). */
export interface TickCtx {
  readonly tick: number;
  readonly log: EventLog;
  readonly world: CollisionWorld;
  readonly nav: NavGraph;
  readonly nextShotId: () => number;
  readonly noises: unknown;
  readonly others: unknown;
  readonly perceive: boolean;
  readonly replan: boolean;
  /** rayCount of the bot at the start of the call, for the per-tick ray budget. */
  readonly rayStart: number;
}

/** Unit-internal. A state change of one call (at most one per call, D-BA-9). */
export interface StateChange {
  readonly from: BotState;
  readonly to: BotState;
}
