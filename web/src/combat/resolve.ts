// Shot resolution (rules BR-WC-60 to BR-WC-66, BR-WC-77; decisions D-WC-6, D-WC-7, D-WC-21,
// D-WC-22; SDD-WC-8, SDD-WC-9, SDD-WC-13; amendment AM-WC-3).
//
// resolveShot is pure and total: it changes nothing, emits nothing and never throws for a bad
// request, a bad shooter or a bad roster (the result is { kind: 'invalid' }). The gate runs before
// raycast, so no InvariantError can come from it. A port exception (a throwing volumes() or
// getter, a world that is not a CollisionWorld) propagates.
//
// One ray hits one thing. A volume counts only when its entry distance is strictly below the
// first solid distance and at most MAX_SHOT_RANGE. The nearest target wins, a tie with a solid
// goes to the solid and a tie between targets to the earlier one in the roster. A player shot
// considers bots only, a bot shot considers the player only and never tests the head sphere.
// Loops over the caller's roster are counted loops over a length that was read once and capped.

import type { Vec3 } from '../sim-core/index';
import { length, normalize } from '../sim-core/index';
import type { CollisionWorld } from '../world-collision/index';
import { raycast } from '../world-collision/index';
import type { ShotRequest } from '../weapons/index';
import { COMBAT_CONFIG, isId, isPositiveUpTo, readProp } from './combat-config';
import type { DamageTarget, HitVolumes, ShooterKind, ShooterRef, Zone } from './damage-target';
import { readVec3, readVolumes } from './damage-target';
import { rayVsCylinder, rayVsSphere } from './volumes';

export type ShotResolution =
  | { readonly kind: 'invalid' }
  | { readonly kind: 'none'; readonly shotId: number }
  | {
      readonly kind: 'solid';
      readonly shotId: number;
      readonly distance: number;
      readonly point: Vec3;
      readonly normal: Vec3;
      readonly solidIndex: number;
    }
  | {
      readonly kind: 'target';
      readonly shotId: number;
      readonly shooter: ShooterRef;
      readonly bodyDamage: number;
      readonly targetId: string;
      readonly zone: Zone;
      readonly distance: number;
      readonly point: Vec3;
    };

interface ValidRequest {
  readonly shotId: number;
  readonly origin: Vec3;
  readonly dir: Vec3;
  readonly bodyDamage: number;
}

interface Candidate {
  readonly targetId: string;
  readonly zone: Zone;
  readonly dist: number;
}

const INVALID: ShotResolution = Object.freeze({ kind: 'invalid' } as const);

// Each field and each coordinate is read once. The direction is checked on its normalised length.
function readRequest(req: unknown): ValidRequest | null {
  const shotId = readProp(req, 'shotId');
  const origin = readVec3(readProp(req, 'origin'));
  const rawDir = readVec3(readProp(req, 'dir'));
  const bodyDamage = readProp(req, 'bodyDamage');
  if (typeof shotId !== 'number' || !Number.isSafeInteger(shotId) || shotId < 0) return null;
  if (origin === null || rawDir === null) return null;
  if (typeof bodyDamage !== 'number') return null;
  if (!isPositiveUpTo(bodyDamage, COMBAT_CONFIG.MAX_BASE_DAMAGE)) return null;
  const lengthSq = rawDir.x * rawDir.x + rawDir.y * rawDir.y + rawDir.z * rawDir.z;
  if (!(lengthSq > COMBAT_CONFIG.MIN_AIM_LENGTH_SQ)) return null;
  const dir = normalize(rawDir);
  if (!(Math.abs(length(dir) - 1) <= COMBAT_CONFIG.UNIT_TOLERANCE)) return null;
  return { shotId, origin, dir, bodyDamage };
}

function readShooter(shooter: unknown): ShooterRef | null {
  const id = readProp(shooter, 'id');
  const kind = readProp(shooter, 'kind');
  if (typeof id !== 'string' || !isId(id)) return null;
  if (kind !== 'player' && kind !== 'bot') return null;
  return { id, kind };
}

// The roster length, or -1 when the roster is not a real array of at most MAX_TARGETS elements.
function rosterLength(targets: unknown): number {
  const n = readProp(targets, 'length');
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return -1;
  return n <= COMBAT_CONFIG.MAX_TARGETS ? n : -1;
}

// Entry distance and zone of one target, or null. Entry distances are compared with the first
// solid distance strictly, so a tie goes to the solid.
function hitOf(
  origin: Vec3,
  dir: Vec3,
  volumes: HitVolumes,
  testHead: boolean,
  solidDist: number,
): { readonly dist: number; readonly zone: Zone } | null {
  const maxDist = COMBAT_CONFIG.MAX_SHOT_RANGE;
  const tBody = rayVsCylinder(origin, dir, volumes.body);
  const tHead =
    testHead && volumes.head !== null ? rayVsSphere(origin, dir, volumes.head) : null;
  let dist = Infinity;
  let zone: Zone = 'body';
  if (tBody !== null && tBody < solidDist && tBody <= maxDist) dist = tBody;
  if (tHead !== null && tHead < solidDist && tHead <= maxDist) {
    zone = 'head';
    if (tHead < dist) dist = tHead;
  }
  return dist === Infinity ? null : { dist, zone };
}

// The candidate filter order is the cheapest rejection first: object, alive, id, kind, volumes.
function nearestTarget(
  targets: readonly DamageTarget[],
  count: number,
  shooter: ShooterRef,
  origin: Vec3,
  dir: Vec3,
  solidDist: number,
): Candidate | null {
  const wanted: ShooterKind = shooter.kind === 'player' ? 'bot' : 'player';
  let best: Candidate | null = null;
  for (let i = 0; i < count; i += 1) {
    const t = targets[i];
    if (typeof t !== 'object' || t === null) continue;
    if (t.alive !== true) continue;
    const id = t.id;
    if (!isId(id) || id === shooter.id) continue;
    if (t.kind !== wanted) continue;
    const volumes = readVolumes(t);
    if (volumes === null) continue;
    const hit = hitOf(origin, dir, volumes, shooter.kind === 'player', solidDist);
    if (hit === null) continue;
    if (best === null || hit.dist < best.dist) best = { targetId: id, zone: hit.zone, dist: hit.dist };
  }
  return best;
}

export function resolveShot(
  world: CollisionWorld,
  targets: readonly DamageTarget[],
  req: ShotRequest,
  shooter: ShooterRef,
): ShotResolution {
  const request = readRequest(req);
  const who = readShooter(shooter);
  const count = rosterLength(targets);
  if (request === null || who === null || count < 0) return INVALID;
  const { shotId, origin, dir, bodyDamage } = request;

  const solid = raycast(world, origin, dir, COMBAT_CONFIG.MAX_SHOT_RANGE);
  const solidDist = solid === null ? Infinity : solid.distance;
  const best = nearestTarget(targets, count, who, origin, dir, solidDist);
  if (best !== null) {
    return Object.freeze({
      kind: 'target' as const,
      shotId,
      shooter: Object.freeze({ id: who.id, kind: who.kind }),
      bodyDamage,
      targetId: best.targetId,
      zone: best.zone,
      distance: best.dist,
      point: Object.freeze({
        x: origin.x + dir.x * best.dist,
        y: origin.y + dir.y * best.dist,
        z: origin.z + dir.z * best.dist,
      }),
    });
  }
  if (solid !== null) {
    return Object.freeze({
      kind: 'solid' as const,
      shotId,
      distance: solid.distance,
      point: Object.freeze({ x: solid.point.x, y: solid.point.y, z: solid.point.z }),
      normal: Object.freeze({ x: solid.normal.x, y: solid.normal.y, z: solid.normal.z }),
      solidIndex: solid.solidIndex,
    });
  }
  return Object.freeze({ kind: 'none' as const, shotId });
}
