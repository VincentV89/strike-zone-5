// spawnBots: the roster of one round (rules BR-BD-01 to BR-BD-19; decisions DD-BD-1 to DD-BD-4,
// SDD-BD-4, SDD-BD-5; gates GT-BD-1 to GT-BD-3; amendments AM-NFR-BD-1, AM-SDD-BD-4,
// AM-SDD-BD-7; security design sections 4.1 and 5.5).
//
// Every value that comes from the caller is read once, at this trust boundary, into a frozen
// private snapshot (at most 64 candidates of five numbers each). The plan and the creation loop
// work on the snapshot only, and createBot gets a fresh frozen spawn literal, never the caller's
// spawn object. The root Rng is a port: only its `fork` is called, once for the spawn stream and
// once per bot. A createBot or fork exception propagates unchanged and nothing is returned.

import type { Rng } from '../sim-core/index';
import { createBot } from '../bot-ai/index';
import type { BotInstance } from '../bot-ai/index';
import { isBotCount, isDifficulty } from '../match-setup/index';
import type { SessionConfig } from '../match-setup/index';
import type { MapDefinition, SpawnPoint } from '../maps/index';
import { planSpawns } from './spawn-plan';
import type { SpawnAnchor, SpawnCandidate } from './spawn-plan';
import {
  DIRECTOR_CONFIG,
  at,
  fail,
  isBoundedNumber,
  limitLength,
  readIndexed,
  readProp,
} from './director-config';

export interface SpawnBotsArgs<M extends string = string> {
  readonly config: SessionConfig<M>;
  readonly map: MapDefinition;
  readonly playerSpawn: SpawnPoint;
  readonly rng: Rng;
}

export interface CandidateSnapshot {
  readonly list: readonly SpawnCandidate[];
  /** Entries among the first maxSpawnCandidates that were not usable. */
  readonly skipped: number;
}

function isRng(v: unknown): v is Rng {
  return typeof readProp(v, 'fork') === 'function';
}

function isBoundedCoordinate(n: unknown): boolean {
  return isBoundedNumber(n, DIRECTOR_CONFIG.maxActorCoordinate);
}

// One facing component: the value when both parts are numbers, else 0 (so createBot falls back).
function facingPart(part: unknown, other: unknown): number {
  return typeof part === 'number' && typeof other === 'number' ? part : 0;
}

/**
 * The first maxSpawnCandidates entries of a caller list, each read once. `length` is the value the
 * caller already read from the list, so the list is never asked for it twice. An entry whose
 * position is not three bounded finite numbers is skipped and counted. A facing with a part that is
 * not a number becomes (0, 0), which createBot reads as its fallback facing, like any near-zero
 * facing; so the bot faces as createBot would make it face given the raw value.
 */
export function snapshotCandidates(list: unknown, length: unknown): CandidateSnapshot {
  const n = limitLength(length, DIRECTOR_CONFIG.maxSpawnCandidates);
  const out: SpawnCandidate[] = [];
  let skipped = 0;
  for (let i = 0; i < n; i++) {
    const entry = readIndexed(list, i);
    const pos = readProp(entry, 'pos');
    const facing = readProp(entry, 'facing');
    const x = readProp(pos, 'x');
    const y = readProp(pos, 'y');
    const z = readProp(pos, 'z');
    const rawFx = readProp(facing, 'x');
    const rawFz = readProp(facing, 'z');
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      typeof z !== 'number' ||
      !(isBoundedCoordinate(x) && isBoundedCoordinate(y) && isBoundedCoordinate(z))
    ) {
      skipped += 1;
    } else {
      // createBot falls back to (0, 0, 1) when either part is not a number, so both become 0.
      const fx = facingPart(rawFx, rawFz);
      const fz = facingPart(rawFz, rawFx);
      out.push(Object.freeze({ x, y, z, fx, fz }));
    }
  }
  return Object.freeze({ list: Object.freeze(out), skipped });
}

/** The player spawn as a horizontal point, or null when its position is not usable (BR-BD-09). */
function readAnchor(playerSpawn: unknown): SpawnAnchor | null {
  const pos = readProp(playerSpawn, 'pos');
  const x = readProp(pos, 'x');
  const y = readProp(pos, 'y');
  const z = readProp(pos, 'z');
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof z !== 'number' ||
    !(isBoundedCoordinate(x) && isBoundedCoordinate(y) && isBoundedCoordinate(z))
  ) {
    return null;
  }
  return Object.freeze({ x, z });
}

/**
 * Returns exactly config.botCount bots, in roster order, or throws InvariantError with one of
 * seven literal messages. Never returns fewer or more.
 */
export function spawnBots<M extends string>(args: SpawnBotsArgs<M>): readonly BotInstance[] {
  if (typeof args !== 'object' || args === null) fail('spawnBots: args is not an object');
  const config = readProp(args, 'config');
  const map = readProp(args, 'map');
  const playerSpawn = readProp(args, 'playerSpawn');
  const rng = readProp(args, 'rng');
  const botCount = readProp(config, 'botCount');
  const difficulty = readProp(config, 'difficulty');
  const mapId = readProp(config, 'mapId');
  const spawns = readProp(map, 'botSpawns');
  const spawnsLength = readProp(spawns, 'length');
  const mapOwnId = readProp(map, 'id');

  if (!isBotCount(botCount)) fail('spawnBots: botCount is not an allowed count');
  if (!isDifficulty(difficulty)) fail('spawnBots: difficulty is not allowed');
  if (typeof spawnsLength !== 'number') fail('spawnBots: map has no bot spawn list');
  if (typeof mapId !== 'string' || mapOwnId !== mapId) {
    fail('spawnBots: map does not match the session config');
  }
  if (!isRng(rng)) fail('spawnBots: rng is not usable');

  const snapshot = snapshotCandidates(spawns, spawnsLength);
  const anchor = readAnchor(playerSpawn);
  const child = rng.fork(DIRECTOR_CONFIG.spawnStreamLabel);
  if (typeof readProp(child, 'nextInt') !== 'function') fail('spawnBots: rng is not usable');

  const plan = planSpawns(snapshot.list, botCount, anchor, child);
  if (plan.picks.length < botCount) fail('spawnBots: not enough usable bot spawn points');

  const bots: BotInstance[] = [];
  for (let k = 0; k < botCount; k++) {
    const c = at(snapshot.list, at(plan.picks, k));
    const id = DIRECTOR_CONFIG.idPrefix + String(k + 1).padStart(DIRECTOR_CONFIG.idDigits, '0');
    const spawn = Object.freeze({
      pos: Object.freeze({ x: c.x, y: c.y, z: c.z }),
      facing: Object.freeze({ x: c.fx, y: 0, z: c.fz }),
    });
    const botRng = rng.fork(DIRECTOR_CONFIG.botStreamPrefix + id);
    bots.push(createBot({ id, spawn, difficulty, rng: botRng }));
  }
  return Object.freeze(bots);
}
