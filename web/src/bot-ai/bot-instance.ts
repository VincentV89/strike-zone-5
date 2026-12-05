// The bot instance: one object with its brain (rules BR-BA-05 to BR-BA-10, BR-BA-57, BR-BA-59;
// decisions D-BA-3, D-BA-4, D-BA-31, D-BA-32; SDD-BA-15, SDD-BA-17; GT-BA-1, GT-BA-11, GT-BA-12).
//
// The class has plain own data fields and prototype methods. combat reads id, kind, health, armor
// and alive by plain property access, so these five stay data properties for the whole life of the
// instance (IV-BA-19). The exported type BotInstance hides the brain fields; the unexported-in-barrel
// class type MutableBot exposes them to the unit's own files and tests.
//
// createBot throws exactly five literal messages (GT-BA-1) and reads each field of init once.

import type { Rng, Vec3 } from '../sim-core/index';
import { createWeapon } from '../weapons/index';
import type { ShotRequest, WeaponState } from '../weapons/index';
import type { HitVolumes } from '../combat/index';
import {
  BOT_CONFIG,
  BOT_LIMITS,
  fail,
  isBoundedNumber,
  isId,
  isKnownDifficulty,
  paramsFor,
  readProp,
  ticksOf,
} from './bot-config';
import type {
  BotInit,
  BotInstance,
  BotPhase,
  BotState,
  BotView,
  DifficultyId,
  DifficultyParams,
  DifficultyTicks,
} from './bot-types';

/** The field list pinned by the scan ST-BA-18 (security-design section 9.3). */
export class BotImpl implements BotInstance {
  // Identity and body
  readonly id: string;
  readonly kind = 'bot' as const;
  readonly difficulty: DifficultyId;
  readonly params: DifficultyParams;
  readonly ticks: DifficultyTicks;
  health: number;
  armor: number;
  alive: boolean;
  pos: Vec3;
  grounded: boolean;
  facing: Vec3;
  // Machine
  state: BotState;
  phase: BotPhase;
  stateSinceTick: number;
  // Memory
  lastSeenTick: number | null;
  lastKnownPos: Vec3 | null;
  contactTick: number | null;
  // Movement
  destination: Vec3 | null;
  route: readonly Vec3[];
  routeIndex: number;
  pathFailures: number;
  // Stuck
  tracked: boolean;
  anchorPos: Vec3;
  anchorTick: number;
  stuckLevel: number;
  // Patrol
  dwellUntilTick: number;
  crowdTicks: number;
  ignoredNoisePos: Vec3 | null;
  ignoredNoiseUntil: number;
  // Investigate
  investigateTarget: Vec3 | null;
  searchUntilTick: number | null;
  searchTurn: number;
  // Engage
  nextRepositionTick: number;
  burstCount: number;
  pauseUntilTick: number;
  history: Vec3[];
  // Cover
  coverRollLockoutUntil: number;
  coverNode: number;
  coverArrived: boolean;
  exposureSample: boolean;
  exposureSampled: boolean;
  exposedTicks: number;
  safeTicks: number;
  coverRepositions: number;
  // Flank
  flankGoal: Vec3 | null;
  flankStartTick: number;
  lastFlankNodes: readonly number[] | null;
  // Retreat
  retreatUsed: boolean;
  retreatStartTick: number;
  unseenTicks: number;
  // Damage
  damagedSinceStep: boolean;
  // Weapon and outbox
  weapon: WeaponState;
  shots: ShotRequest[];
  // Random
  rng: Rng;
  // Control
  lastTick: number;
  stepping: boolean;
  probed: boolean;
  // Test counters
  planCount: number;
  pathQueries: number;
  rayCount: number;
  hiddenSearches: number;
  flankSearches: number;
  gateRejects: number;

  constructor(id: string, pos: Vec3, facing: Vec3, difficulty: DifficultyId, rng: Rng) {
    this.id = id;
    this.difficulty = difficulty;
    this.params = paramsFor(difficulty);
    this.ticks = ticksOf(difficulty);
    this.health = BOT_CONFIG.health;
    this.armor = BOT_CONFIG.armor;
    this.alive = true;
    this.pos = pos;
    this.grounded = false;
    this.facing = facing;
    this.state = 'Patrol';
    this.phase = 'walking';
    this.stateSinceTick = 0;
    this.lastSeenTick = null;
    this.lastKnownPos = null;
    this.contactTick = null;
    this.destination = null;
    this.route = Object.freeze([]);
    this.routeIndex = 0;
    this.pathFailures = 0;
    this.tracked = false;
    this.anchorPos = pos;
    this.anchorTick = 0;
    this.stuckLevel = 0;
    this.dwellUntilTick = 0;
    this.crowdTicks = 0;
    this.ignoredNoisePos = null;
    this.ignoredNoiseUntil = 0;
    this.investigateTarget = null;
    this.searchUntilTick = null;
    this.searchTurn = 1;
    this.nextRepositionTick = 0;
    this.burstCount = 0;
    this.pauseUntilTick = 0;
    this.history = [];
    this.coverRollLockoutUntil = 0;
    this.coverNode = -1;
    this.coverArrived = false;
    this.exposureSample = false;
    this.exposureSampled = false;
    this.exposedTicks = 0;
    this.safeTicks = 0;
    this.coverRepositions = 0;
    this.flankGoal = null;
    this.flankStartTick = 0;
    this.lastFlankNodes = null;
    this.retreatUsed = false;
    this.retreatStartTick = 0;
    this.unseenTicks = 0;
    this.damagedSinceStep = false;
    this.weapon = createWeapon('assault-rifle');
    this.shots = [];
    this.rng = rng;
    this.lastTick = -1;
    this.stepping = false;
    this.probed = false;
    this.planCount = 0;
    this.pathQueries = 0;
    this.rayCount = 0;
    this.hiddenSearches = 0;
    this.flankSearches = 0;
    this.gateRejects = 0;
  }

  /** A fresh frozen pair of volumes at the current feet position (BR-BA-10). */
  volumes(): HitVolumes {
    const p = this.pos;
    return Object.freeze({
      body: Object.freeze({
        pos: Object.freeze({ x: p.x, y: p.y, z: p.z }),
        radius: BOT_CONFIG.body.radius,
        height: BOT_CONFIG.body.height,
      }),
      head: Object.freeze({
        center: Object.freeze({ x: p.x, y: p.y + BOT_CONFIG.head.centerY, z: p.z }),
        radius: BOT_CONFIG.head.radius,
      }),
    });
  }

  /** The DamageTarget mutator (BR-BA-09). Never throws. A bad number counts as 0. */
  applyDamage(healthLost: number): void {
    // armorLost, the second argument of the port, is ignored: bots wear no armor (RD-18).
    if (!this.alive) return;
    const lost =
      typeof healthLost === 'number' && Number.isFinite(healthLost) && healthLost > 0
        ? healthLost
        : 0;
    if (lost <= 0) return;
    this.health = Math.max(0, this.health - lost);
    this.alive = this.health > 0;
    this.damagedSinceStep = true;
  }
}

/** The brain view used inside the unit and by its tests. Not in the barrel. */
export type MutableBot = BotImpl;

function horizontalUnit(source: unknown): Vec3 {
  const x = readProp(source, 'x');
  const z = readProp(source, 'z');
  if (typeof x !== 'number' || typeof z !== 'number') return { x: 0, y: 0, z: 1 };
  const lenSq = x * x + z * z;
  if (!(lenSq > BOT_LIMITS.minAimDistanceSq) || !Number.isFinite(lenSq)) {
    return { x: 0, y: 0, z: 1 };
  }
  const len = Math.sqrt(lenSq);
  return { x: x / len, y: 0, z: z / len };
}

function isRng(rng: unknown): rng is Rng {
  return (
    typeof readProp(rng, 'next') === 'function' &&
    typeof readProp(rng, 'nextInt') === 'function' &&
    typeof readProp(rng, 'nextGaussian') === 'function' &&
    typeof readProp(rng, 'fork') === 'function'
  );
}

/**
 * Creates a bot in Patrol with a full rifle. Throws InvariantError, with one of five literal
 * messages, for an unusable init (BR-BA-07, GT-BA-1). The facing falls back to (0, 0, 1) and
 * never throws.
 */
export function createBot(init: BotInit): BotInstance {
  if (typeof init !== 'object' || init === null) fail('createBot: init is not an object');
  const id = readProp(init, 'id');
  const spawn = readProp(init, 'spawn');
  const difficulty = readProp(init, 'difficulty');
  const rng = readProp(init, 'rng');
  if (typeof id !== 'string' || !isId(id)) fail('createBot: id is not a usable id');
  if (!isKnownDifficulty(difficulty)) fail('createBot: unknown difficulty');
  const spawnPos = readProp(spawn, 'pos');
  const x = readProp(spawnPos, 'x');
  const y = readProp(spawnPos, 'y');
  const z = readProp(spawnPos, 'z');
  const max = BOT_LIMITS.maxActorCoordinate;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof z !== 'number' ||
    !(isBoundedNumber(x, max) && isBoundedNumber(y, max) && isBoundedNumber(z, max))
  ) {
    fail('createBot: spawn position is not a bounded finite point');
  }
  if (!isRng(rng)) fail('createBot: rng is not an Rng');
  return new BotImpl(id, { x, y, z }, horizontalUnit(readProp(spawn, 'facing')), difficulty, rng);
}

/** The brain of a bot made by createBot, or null for any other object (the call is then a no-op). */
export function brain(bot: BotInstance): MutableBot | null {
  return bot instanceof BotImpl ? bot : null;
}

/** The shots queued since the last drain, frozen, in firing order. Empties the outbox (BR-BA-59). */
export function drainShots(bot: BotInstance): readonly ShotRequest[] {
  const b = brain(bot);
  if (b === null) return Object.freeze([]);
  const out: ShotRequest[] = [];
  const n = b.shots.length;
  for (let i = 0; i < n; i++) {
    const shot = b.shots[i];
    if (shot !== undefined) out.push(shot);
  }
  b.shots = [];
  return Object.freeze(out);
}

/** A fresh frozen snapshot with no counters (BR-BA-17, D-BA-31). */
export function botView(bot: BotInstance): BotView {
  const b = brain(bot);
  if (b === null) {
    return Object.freeze({
      id: bot.id,
      state: bot.alive ? 'Patrol' : 'Dead',
      pos: Object.freeze({ x: 0, y: 0, z: 0 }),
      facing: Object.freeze({ x: 0, y: 0, z: 1 }),
      health: bot.health,
      alive: bot.alive,
    });
  }
  return Object.freeze({
    id: b.id,
    state: b.state,
    pos: Object.freeze({ x: b.pos.x, y: b.pos.y, z: b.pos.z }),
    facing: Object.freeze({ x: b.facing.x, y: b.facing.y, z: b.facing.z }),
    health: b.health,
    alive: b.alive,
  });
}

export interface DebugCounters {
  readonly planCount: number;
  readonly pathQueries: number;
  readonly rayCount: number;
  readonly hiddenSearches: number;
  readonly flankSearches: number;
  readonly gateRejects: number;
}

/** Test-only counters. Imported by the unit's tests by file path and not exported from the barrel. */
export function debugCounters(bot: BotInstance): DebugCounters {
  const b = brain(bot);
  if (b === null) {
    return Object.freeze({
      planCount: 0,
      pathQueries: 0,
      rayCount: 0,
      hiddenSearches: 0,
      flankSearches: 0,
      gateRejects: 0,
    });
  }
  return Object.freeze({
    planCount: b.planCount,
    pathQueries: b.pathQueries,
    rayCount: b.rayCount,
    hiddenSearches: b.hiddenSearches,
    flankSearches: b.flankSearches,
    gateRejects: b.gateRejects,
  });
}
