// The per-round objects, the gates of create and the engine-built events (rules BR-RE-01 to
// BR-RE-09, BR-RE-29, BR-RE-32, BR-RE-51, BR-RE-53, BR-RE-56; decisions D-RE-5 to D-RE-10,
// D-RE-18, D-RE-19; SDD-RE-1 to SDD-RE-5, SDD-RE-8, SDD-RE-10, SDD-RE-11, SDD-RE-17; gates
// GT-RE-1 to GT-RE-7; amendments AM-SDD-RE-3, AM-SDD-RE-4, AM-SDD-RE-6; security design sections
// 5.1, 6, 7.4).
//
// buildRound is the one builder of a round, shared by create and reset, so a reset cannot differ
// from a fresh create (BR-RE-12). It takes the tracker as an argument and builds everything else
// on locals; the caller commits after the last call that can throw (D-RE-18). A new tick log is
// part of every round (F-RE-N1), so a fault in the round before leaves nothing behind.
//
// Unknown values become typed values only through shallow predicates (typeof, null tests,
// Number.isInteger, Number.isSafeInteger, readProp) and the owners' predicates isBotCount and
// isDifficulty. There is no cast, no non-null assertion and no any (SDD-RE-1, ST-RE-15).
//
// The four event builders are the only code here with a `type:` literal. Each returns a frozen
// literal whose vectors are fresh frozen copies, so no engine-built event aliases a live position
// (SDD-RE-10). emitAll holds the only emit on the public log; emitPlayerShot holds the two emits on
// the private tick log for a player shot (ST-RE-7).

import { BotDirector, spawnBots } from '../bot-director/index';
import type { BotContext, ShotRequest } from '../bot-director/index';
import { DamageLedger } from '../combat/index';
import type { StatsTracker } from '../match-stats/index';
import { isBotCount, isDifficulty } from '../match-setup/index';
import type { SessionConfig } from '../match-setup/index';
import type { MapDefinition, MapRuntime, SpawnPoint } from '../maps/index';
import { PLAYER_CONFIG, createPlayer } from '../player/index';
import type { PlayerState } from '../player/index';
import { getQualityProfile } from '../quality-profile/index';
import type { QualityProfile } from '../quality-profile/index';
import { EventLog, createRng } from '../sim-core/index';
import type { Rng, SimEvent, Vec3 } from '../sim-core/index';
import type { Settings } from '../settings/index';
import type { EndCondition } from './end-condition';
import { ROUND_CONFIG, at, fail, readIndexed, readProp } from './round-config';
import type { Phase } from './round-config';

/** A noise event as bot-ai wants it. */
export type NoiseEvent = Extract<SimEvent, { readonly type: 'NoiseEmitted' }>;

export interface RoundParts {
  readonly player: PlayerState;
  readonly director: BotDirector;
  readonly ledger: DamageLedger;
  /** The player's spread stream, forked from the root Rng (BR-RE-07). */
  readonly playerRng: Rng;
  /** Private to the engine: emptied twice in every Combat step (SDD-RE-17). */
  readonly tickLog: EventLog;
  readonly stats: StatsTracker;
  /** One counter per round from 0, shared by the player and the bots (BR-RE-36). */
  readonly nextShotId: () => number;
  /** The one-element combat target list of a bot shot. */
  readonly targets: readonly PlayerState[];
}

// Shallow predicates. They say "object" and nothing more: the owners (buildMapRuntime, spawnBots,
// createPlayer, BotDirector) own the deep checks and throw their own literals (SDD-RE-1).
export function isMapLike(v: unknown): v is MapDefinition {
  return typeof v === 'object' && v !== null;
}

export function isProfileLike(v: unknown): v is QualityProfile {
  return typeof v === 'object' && v !== null;
}

export function isSpawnLike(v: unknown): v is SpawnPoint {
  return typeof v === 'object' && v !== null;
}

/**
 * A frozen copy of the config from three reads and three predicates, or null (SDD-RE-3). A string
 * mapId that does not match the map is left to spawnBots, which throws its own literal.
 */
export function copyConfig(raw: unknown): SessionConfig | null {
  const mapId = readProp(raw, 'mapId');
  const botCount = readProp(raw, 'botCount');
  const difficulty = readProp(raw, 'difficulty');
  if (typeof mapId !== 'string' || !isBotCount(botCount) || !isDifficulty(difficulty)) return null;
  return Object.freeze({ mapId, botCount, difficulty });
}

/** An object goes to the director, which counts bad rates; anything else is Medium (SDD-RE-4). */
export function resolveProfile(p: unknown): QualityProfile {
  return isProfileLike(p) ? p : getQualityProfile('medium');
}

/** A closure counter from 0. One per round. */
export function counterFrom0(): () => number {
  let n = 0;
  return () => {
    const v = n;
    n += 1;
    return v;
  };
}

/**
 * Builds everything of one round on locals. The spawn is chosen by one draw from the first fork:
 * the list is read once, its length once, the chosen element once (GT-RE-6). Exactly three
 * streams are forked from createRng(seed) and the root is never drawn from (BR-RE-07).
 */
export function buildRound(
  rt: MapRuntime,
  cfg: SessionConfig,
  settings: Settings,
  profile: QualityProfile,
  seed: number,
  tracker: StatsTracker,
): RoundParts {
  const root = createRng(seed);
  const spawnList = readProp(rt.def, 'playerSpawns');
  const n = readProp(spawnList, 'length');
  // One draw when the list has a spawn, none otherwise; one literal covers a missing list, an
  // empty list and an element that is not an object (GT-RE-6).
  const spawn =
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 1
      ? readIndexed(spawnList, root.fork(ROUND_CONFIG.SPAWN_STREAM).nextInt(n))
      : undefined;
  if (!isSpawnLike(spawn)) fail('RoundEngine.create: map has no player spawn point');
  const player = createPlayer(spawn, settings);
  const bots = spawnBots({
    config: cfg,
    map: rt.def,
    playerSpawn: spawn,
    rng: root.fork(ROUND_CONFIG.BOT_STREAM),
  });
  if (bots.length !== cfg.botCount) {
    fail('RoundEngine.create: roster size differs from the bot count');
  }
  return Object.freeze({
    player,
    director: new BotDirector(bots, profile),
    ledger: new DamageLedger(),
    playerRng: root.fork(ROUND_CONFIG.PLAYER_STREAM),
    tickLog: new EventLog(),
    stats: tracker,
    nextShotId: counterFrom0(),
    targets: Object.freeze([player]),
  });
}

function copyVec(v: Vec3): Vec3 {
  return Object.freeze({ x: v.x, y: v.y, z: v.z });
}

export function phaseEvent(tick: number, phase: Phase): SimEvent {
  return Object.freeze({ type: 'RoundPhaseChanged' as const, tick, phase });
}

export function endedEvent(tick: number, end: EndCondition): SimEvent {
  return Object.freeze({
    type: 'RoundEnded' as const,
    tick,
    result: end.result,
    reason: end.reason,
  });
}

export function shotFiredEvent(tick: number, shot: ShotRequest): SimEvent {
  return Object.freeze({
    type: 'ShotFired' as const,
    tick,
    shotId: shot.shotId,
    shooterId: ROUND_CONFIG.PLAYER_ID,
    weaponId: shot.weaponId,
    origin: copyVec(shot.origin),
    dir: copyVec(shot.dir),
  });
}

/** At the feet centre of the player, so Investigate targets a floor point (D-RE-6). */
export function noiseEvent(tick: number, feet: Vec3, radius: number): NoiseEvent {
  return Object.freeze({
    type: 'NoiseEmitted' as const,
    tick,
    sourceId: ROUND_CONFIG.PLAYER_ID,
    pos: copyVec(feet),
    radius,
  });
}

/** The two tick-log emits of one player shot. Returns the noise for the bots of this tick. */
export function emitPlayerShot(
  tickLog: EventLog,
  tick: number,
  shot: ShotRequest,
  feet: Vec3,
): NoiseEvent {
  tickLog.emit(shotFiredEvent(tick, shot));
  const noise = noiseEvent(tick, feet, shot.noiseRadius);
  tickLog.emit(noise);
  return noise;
}

/** The only emit on the public log. One call per step, after the whole tick succeeded. */
export function emitAll(log: EventLog, events: readonly SimEvent[]): void {
  const n = events.length;
  for (let i = 0; i < n; i++) log.emit(at(events, i));
}

/** A fresh frozen adapter every tick. A PlayerView is never a bot target (C-RE-1, D-RE-7). */
export function botTargetOf(p: PlayerState): BotContext['player'] {
  return Object.freeze({
    id: ROUND_CONFIG.PLAYER_ID,
    alive: p.alive,
    pos: copyVec(p.pos),
    height: p.capsuleHeight,
    radius: PLAYER_CONFIG.RADIUS,
  });
}
