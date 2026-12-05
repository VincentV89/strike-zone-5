// The DamageTarget port, hit volumes and the validated readers (rules BR-WC-62, BR-WC-67,
// BR-WC-92; decisions D-WC-3, D-WC-4, D-WC-5; SDD-WC-9, SDD-WC-10; amendments AM-WC-1, AM-WC-3).
//
// player and bot-ai implement DamageTarget, combat never imports them. Combat reads the state of a
// target and changes it only through applyDamage. A member read of a roster element is plain and
// unwrapped (class B port): a getter that throws propagates to the game-runtime boundary.
//
// readVec3 and readUnitVec3 read first-party value objects (class A) through readProp, so a
// malformed value gives null and never an exception.

import type { Vec3 } from '../sim-core/index';
import { length } from '../sim-core/index';
import { COLLISION_CONFIG } from '../world-collision/index';
import { COMBAT_CONFIG, isBoundedNumber, isPositiveUpTo, readProp } from './combat-config';

export type Zone = 'head' | 'body';
export type ShooterKind = 'player' | 'bot';

export interface ShooterRef {
  readonly id: string;
  readonly kind: ShooterKind;
}

/** Vertical cylinder with flat ends. pos is the feet centre, height the full height. */
export interface BodyVolume {
  readonly pos: Vec3;
  readonly radius: number;
  readonly height: number;
}

export interface HeadVolume {
  readonly center: Vec3;
  readonly radius: number;
}

export interface HitVolumes {
  readonly body: BodyVolume;
  /** null when the target has no head volume. undefined is not accepted. */
  readonly head: HeadVolume | null;
}

/** Implemented by player (kind player) and by every bot (kind bot). */
export interface DamageTarget {
  readonly id: string;
  readonly kind: ShooterKind;
  readonly health: number;
  readonly armor: number;
  readonly alive: boolean;
  volumes(): HitVolumes;
  /** Both numbers are finite and at least 0. The implementor clamps health and armor at 0 and updates alive. */
  applyDamage(healthLost: number, armorLost: number): void;
}

/** A fresh vector from three bounded numbers (each read once), or null. */
export function readVec3(source: unknown): Vec3 | null {
  const x = readProp(source, 'x');
  const y = readProp(source, 'y');
  const z = readProp(source, 'z');
  const max = COLLISION_CONFIG.MAX_COORDINATE;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return null;
  if (!(isBoundedNumber(x, max) && isBoundedNumber(y, max) && isBoundedNumber(z, max))) return null;
  return { x, y, z };
}

/** As readVec3, and the length must be 1 within UNIT_TOLERANCE. */
export function readUnitVec3(source: unknown): Vec3 | null {
  const v = readVec3(source);
  if (v === null) return null;
  return Math.abs(length(v) - 1) <= COMBAT_CONFIG.UNIT_TOLERANCE ? v : null;
}

// A point of a port result: plain reads, each coordinate once.
function readPoint(p: { readonly x: unknown; readonly y: unknown; readonly z: unknown } | null | undefined): Vec3 | null {
  if (typeof p !== 'object' || p === null) return null;
  const x = p.x;
  const y = p.y;
  const z = p.z;
  const max = COLLISION_CONFIG.MAX_COORDINATE;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return null;
  if (!(isBoundedNumber(x, max) && isBoundedNumber(y, max) && isBoundedNumber(z, max))) return null;
  return { x, y, z };
}

/**
 * Calls target.volumes() once and returns a fresh validated copy, or null when anything is
 * malformed (NaN, a zero or oversize radius, a missing body, a head that is neither null nor a
 * valid sphere). A null result means the target cannot be hit and does not block other targets.
 * An exception of volumes() or of a getter inside its result propagates.
 */
export function readVolumes(target: DamageTarget): HitVolumes | null {
  const v = target.volumes();
  if (typeof v !== 'object' || v === null) return null;
  const b = v.body;
  const h = v.head;
  if (typeof b !== 'object' || b === null) return null;
  const pos = readPoint(b.pos);
  const radius = b.radius;
  const height = b.height;
  const extent = COMBAT_CONFIG.MAX_VOLUME_EXTENT;
  if (pos === null || !isPositiveUpTo(radius, extent) || !isPositiveUpTo(height, extent)) return null;
  if (h === null) return { body: { pos, radius, height }, head: null };
  if (typeof h !== 'object') return null;
  const center = readPoint(h.center);
  const headRadius = h.radius;
  if (center === null || !isPositiveUpTo(headRadius, extent)) return null;
  return { body: { pos, radius, height }, head: { center, radius: headRadius } };
}
