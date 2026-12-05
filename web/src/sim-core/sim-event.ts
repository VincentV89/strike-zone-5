// The closed union of simulation events and its run-time guard (decisions D-13, D-14, SDD-SIM-9).
//
// Simulation units tell presentation units what happened through these ten variants and nothing
// else (the published language). Adding, renaming or removing a variant or a field is a contract
// change that touches every consumer. Field meanings that code cannot show:
//
// - tick is the tick index of the emitting step.
// - ShotHit.damage is GROSS damage: after the zone multiplier and before armour.
//   absorbed is the share that armour took, so health lost is damage - absorbed.
// - phase, state names, reason and weaponId are plain strings, because the names belong to
//   higher layers.

import type { Vec3 } from './vec3';

export type SimEvent =
  | {
      readonly type: 'ShotFired';
      readonly tick: number;
      readonly shotId: number;
      readonly shooterId: string;
      readonly weaponId: string;
      readonly origin: Vec3;
      readonly dir: Vec3;
    }
  | {
      readonly type: 'ShotHit';
      readonly tick: number;
      readonly shotId: number;
      readonly targetId: string;
      readonly zone: 'head' | 'body';
      readonly damage: number;
      readonly absorbed: number;
    }
  | {
      readonly type: 'ShotImpact';
      readonly tick: number;
      readonly shotId: number;
      readonly point: Vec3;
      readonly normal: Vec3;
    }
  | {
      readonly type: 'EntityKilled';
      readonly tick: number;
      readonly targetId: string;
      readonly killerId: string;
      readonly headshot: boolean;
    }
  | {
      readonly type: 'NoiseEmitted';
      readonly tick: number;
      readonly sourceId: string;
      readonly pos: Vec3;
      readonly radius: number;
    }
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
      readonly kind: 'reload-start' | 'reload-end' | 'switch' | 'empty';
    }
  | {
      readonly type: 'BotStateChanged';
      readonly tick: number;
      readonly botId: string;
      readonly from: string;
      readonly to: string;
    }
  | { readonly type: 'RoundPhaseChanged'; readonly tick: number; readonly phase: string }
  | {
      readonly type: 'RoundEnded';
      readonly tick: number;
      readonly result: 'Victory' | 'Defeat';
      readonly reason: string;
    };

export type SimEventType = SimEvent['type'];

export const SIM_EVENT_TYPES: readonly SimEventType[] = Object.freeze([
  'ShotFired',
  'ShotHit',
  'ShotImpact',
  'EntityKilled',
  'NoiseEmitted',
  'Footstep',
  'WeaponEvent',
  'BotStateChanged',
  'RoundPhaseChanged',
  'RoundEnded',
] as const);

const UNIT_LENGTH_TOLERANCE = 1e-6;

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null;
}

function isTick(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isId(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

// A vector is an object with finite x, y and z. Each field is read once.
function readVec(value: unknown): { x: number; y: number; z: number } | null {
  if (!isFields(value)) return null;
  const x = value.x;
  const y = value.y;
  const z = value.z;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return null;
  return { x, y, z };
}

function isVec(value: unknown): boolean {
  return readVec(value) !== null;
}

function isUnitVec(value: unknown): boolean {
  const v = readVec(value);
  if (v === null) return false;
  const len = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  return Math.abs(len - 1) <= UNIT_LENGTH_TOLERANCE;
}

// Checks one candidate. Every field is read once into a local. The switch compares the type
// string against ten constants, so no table is indexed with an untrusted key.
function check(value: unknown): boolean {
  if (!isFields(value)) return false;
  const type = value.type;
  const tick = value.tick;
  switch (type) {
    case 'ShotFired':
      return (
        isTick(tick) &&
        isTick(value.shotId) &&
        isId(value.shooterId) &&
        isId(value.weaponId) &&
        isVec(value.origin) &&
        isUnitVec(value.dir)
      );
    case 'ShotHit': {
      const damage = value.damage;
      const absorbed = value.absorbed;
      const zone = value.zone;
      return (
        isTick(tick) &&
        isTick(value.shotId) &&
        isId(value.targetId) &&
        (zone === 'head' || zone === 'body') &&
        isFiniteNumber(damage) &&
        damage >= 0 &&
        isFiniteNumber(absorbed) &&
        absorbed >= 0 &&
        absorbed <= damage
      );
    }
    case 'ShotImpact':
      return (
        isTick(tick) && isTick(value.shotId) && isVec(value.point) && isUnitVec(value.normal)
      );
    case 'EntityKilled':
      return (
        isTick(tick) &&
        isId(value.targetId) &&
        isId(value.killerId) &&
        typeof value.headshot === 'boolean'
      );
    case 'NoiseEmitted': {
      const radius = value.radius;
      return (
        isTick(tick) &&
        isId(value.sourceId) &&
        isVec(value.pos) &&
        isFiniteNumber(radius) &&
        radius > 0
      );
    }
    case 'Footstep':
      return isTick(tick) && isId(value.entityId) && isVec(value.pos);
    case 'WeaponEvent': {
      const kind = value.kind;
      return (
        isTick(tick) &&
        isId(value.entityId) &&
        (kind === 'reload-start' || kind === 'reload-end' || kind === 'switch' || kind === 'empty')
      );
    }
    case 'BotStateChanged': {
      const from = value.from;
      const to = value.to;
      return isTick(tick) && isId(value.botId) && isId(from) && isId(to) && from !== to;
    }
    case 'RoundPhaseChanged':
      return isTick(tick) && isId(value.phase);
    case 'RoundEnded': {
      const result = value.result;
      return isTick(tick) && (result === 'Victory' || result === 'Defeat') && isId(value.reason);
    }
    default:
      return false;
  }
}

/**
 * True only for a value that is one of the ten variants with a valid payload. Never throws: a
 * throwing getter, a revoked Proxy, a cyclic or deeply nested value gives false. It exists so
 * tests and the scenario harness can assert that every logged event belongs to the closed union.
 */
export function isSimEvent(value: unknown): value is SimEvent {
  try {
    return check(value);
  } catch {
    return false;
  }
}
