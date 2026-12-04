// moveCapsule (business logic model 4.6; rules BR-WN-M1 to M12; amendments AM-NFR-WN-2, AM-NFR-WN-8).
//
// Horizontal motion uses sub-steps of at most half the radius with a push-out after each, so a
// step is always shorter than any wall the capsule can reach. Vertical motion is an exact sweep.
// The caller owns gravity and jump; bots are kinematic (D-WN-4, D-WN-26). The unit holds no state
// between calls. All arithmetic stays finite for every argument the gate accepts.

import type { Capsule, Vec3 } from '../sim-core/index';
import { COLLISION_CONFIG, at, fail, isBounded } from './collision-config';
import { allIndices, gather } from './gather';
import { groundHeightAt, hasSupport, sweepVertical } from './ground';
import { depenetrate, firstOverlap, horizontalExit, isClearAt } from './overlap';
import type { CollisionWorld, MoveOptions, MoveResult } from './world';
import { isPointBounded, isValidShape } from './world';

function saturate(x: number): number {
  return x === Infinity ? Number.MAX_VALUE : x === -Infinity ? -Number.MAX_VALUE : x;
}

/**
 * Horizontal displacement limited to `cap` metres with the direction kept. Inputs are products of
 * two finite numbers, so they are finite or infinite and never NaN. The output is finite and at
 * most `cap` long. Saturate, divide by the larger magnitude, take the unit-scale length, then
 * scale (SDD-WN-7). A displacement within the cap is returned bit-identical.
 */
export function limitDisplacement(
  dxRaw: number,
  dzRaw: number,
  cap: number,
): readonly [number, number] {
  const dx = saturate(dxRaw);
  const dz = saturate(dzRaw);
  const m = Math.max(Math.abs(dx), Math.abs(dz));
  if (m === 0) return [0, 0];
  const ux = dx / m;
  const uz = dz / m;
  const unit = Math.sqrt(ux * ux + uz * uz);
  if (m <= cap && m * unit <= cap) return [dx, dz];
  const k = cap / unit;
  return [ux * k, uz * k];
}

interface Slide {
  readonly x: number;
  readonly z: number;
  readonly ok: boolean;
}

// Up to MAX_SLIDE_ITERATIONS rounds of horizontal push-out against the first overlapping obstacle.
// Contact normals are appended to nxs and nzs. When overlap remains, the sub-step is cancelled.
function slideResolve(
  world: CollisionWorld,
  candidates: readonly number[],
  x0: number,
  y: number,
  z0: number,
  r: number,
  h: number,
  nxs: number[],
  nzs: number[],
): Slide {
  const mark = nxs.length;
  let x = x0;
  let z = z0;
  for (let pass = 0; pass < COLLISION_CONFIG.MAX_SLIDE_ITERATIONS; pass += 1) {
    const k = firstOverlap(world, candidates, x, y, z, r, h);
    if (k < 0) return { x, z, ok: true };
    const e = horizontalExit(at(world.solids, k), x, z, r);
    x += e.dx;
    z += e.dz;
    nxs.push(e.nx);
    nzs.push(e.nz);
  }
  if (firstOverlap(world, candidates, x, y, z, r, h) < 0) return { x, z, ok: true };
  nxs.length = mark;
  nzs.length = mark;
  return { x: x0, z: z0, ok: false };
}

interface Clamped {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly clampedX: boolean;
  readonly clampedY: boolean;
  readonly clampedZ: boolean;
}

function clampAxis(c: number, lo: number, hi: number): number {
  if (hi < lo) return (lo + hi) * 0.5;
  return Math.max(lo, Math.min(hi, c));
}

// Footprint inside the x and z ranges, y at least bounds.min.y and the top at most bounds.max.y.
// On an axis narrower than the capsule the centre of the bounds is used (BR-WN-M7).
function clampToBounds(
  world: CollisionWorld,
  px: number,
  py: number,
  pz: number,
  r: number,
  h: number,
): Clamped {
  const b = world.bounds;
  const x = clampAxis(px, b.min.x + r, b.max.x - r);
  const z = clampAxis(pz, b.min.z + r, b.max.z - r);
  const top = Math.min(py, b.max.y - h);
  const y = Math.max(top, b.min.y);
  return { x, y, z, clampedX: x !== px, clampedY: y !== py, clampedZ: z !== pz };
}

function finiteOrZero(v: number): number {
  return Number.isFinite(v) ? v : 0;
}

function freezeResult(
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  grounded: boolean,
  hitWall: boolean,
): MoveResult {
  return Object.freeze({
    pos: Object.freeze({ x, y, z }),
    vel: Object.freeze({ x: vx, y: vy, z: vz }),
    grounded,
    hitWall,
  });
}

export function moveCapsule(
  world: CollisionWorld,
  pos: Vec3,
  vel: Vec3,
  shape: Capsule,
  dt: number,
  opts: MoveOptions,
): MoveResult {
  // Read block: each field once. After this block nothing touches the argument objects again.
  const px = pos.x;
  const py = pos.y;
  const pz = pos.z;
  const vx0 = vel.x;
  const vy0 = vel.y;
  const vz0 = vel.z;
  const r = shape.radius;
  const h = shape.height;
  const stepHeight = opts.stepHeight;
  const max = COLLISION_CONFIG.MAX_COORDINATE;
  // Check block, in the order of the argument table.
  if (!isPointBounded(px, py, pz)) fail('moveCapsule: pos is not a bounded finite point');
  if (!(Number.isFinite(vx0) && Number.isFinite(vy0) && Number.isFinite(vz0))) {
    fail('moveCapsule: vel is not a finite vector');
  }
  if (!(Number.isFinite(dt) && dt >= 0)) {
    fail('moveCapsule: dt is not a finite number at or above zero');
  }
  if (!(isBounded(stepHeight, max) && stepHeight >= 0)) {
    fail('moveCapsule: stepHeight is not a finite number in range');
  }
  if (!isValidShape(r, h)) fail('moveCapsule: shape is not a valid capsule');

  const eps = COLLISION_CONFIG.CONTACT_EPS;
  const bounds = world.bounds;
  let vx = vx0;
  let vy = vy0;
  let vz = vz0;
  let hitWall = false;

  // 1. Start pose: push out of any overlap (the full list is used only in this rare case),
  // then clamp to the bounds.
  let x = px;
  let y = py;
  let z = pz;
  const near = gather(world, x - r, y, z - r, x + r, y + h, z + r);
  if (firstOverlap(world, near, x, y, z, r, h) >= 0) {
    const d = depenetrate(world, allIndices(world), x, y, z, r, h);
    x = d.x;
    y = d.y;
    z = d.z;
    if (!d.clear) hitWall = true;
  }
  const c0 = clampToBounds(world, x, y, z, r, h);
  x = c0.x;
  y = c0.y;
  z = c0.z;
  if (c0.clampedX || c0.clampedZ) {
    hitWall = true;
    if (c0.clampedX) vx = 0;
    if (c0.clampedZ) vz = 0;
  }
  if (c0.clampedY) vy = 0;

  // 2. Displacement. The horizontal part is limited to MAX_SUBSTEPS sub-steps of half a radius.
  const sub = COLLISION_CONFIG.SUBSTEP_RADIUS_FRACTION * r;
  const lim = limitDisplacement(vx * dt, vz * dt, COLLISION_CONFIG.MAX_SUBSTEPS * sub);
  const dx = lim[0];
  const dz = lim[1];
  const height = bounds.max.y - bounds.min.y;
  const dy = Math.max(-height, Math.min(height, saturate(vy * dt)));
  const length = Math.sqrt(dx * dx + dz * dz);
  const rawCount = Math.ceil(length / sub);
  const count = rawCount > 1 ? Math.min(rawCount, COLLISION_CONFIG.MAX_SUBSTEPS) : 1;

  // Candidates for the whole call: the pose box grown by the displacement and the vertical ranges.
  const snap = stepHeight + COLLISION_CONFIG.GROUND_PROBE + 2 * eps;
  const down = Math.max(-dy, snap) + eps;
  // A sub-step can climb one riser, so the span grows with the sub-step count.
  const up = stepHeight * count + Math.max(dy, 0) + 2 * eps;
  const candidates = gather(
    world,
    Math.min(x, x + dx) - r - eps,
    y - down,
    Math.min(z, z + dz) - r - eps,
    Math.max(x, x + dx) + r + eps,
    y + h + up,
    Math.max(z, z + dz) + r + eps,
  );

  if (dt === 0) {
    const supported = hasSupport(world, candidates, x, y, z, r) || y <= bounds.min.y + eps;
    const groundedNow = vy <= 0 && supported;
    return freezeResult(x, y, z, vx, vy, vz, groundedNow, hitWall);
  }

  const startGrounded = hasSupport(world, candidates, x, y, z, r);

  // 3. Horizontal sub-steps.
  const nxs: number[] = [];
  const nzs: number[] = [];
  const sdx = dx / count;
  const sdz = dz / count;
  const sLen = Math.sqrt(sdx * sdx + sdz * sdz);
  for (let s = 0; s < count; s += 1) {
    const mark = nxs.length;
    const slide = slideResolve(world, candidates, x + sdx, y, z + sdz, r, h, nxs, nzs);
    let nx = slide.ok ? slide.x : x;
    let nz = slide.ok ? slide.z : z;
    let ny = y;
    let blocked = !slide.ok;
    const contacted = nxs.length > mark || !slide.ok;
    const canStep = contacted && vy <= 0 && stepHeight > 0 && sLen > 0;
    if (canStep && hasSupport(world, candidates, x, y, z, r)) {
      const raised = y + stepHeight;
      if (isClearAt(world, candidates, x, raised, z, r, h)) {
        const mark2 = nxs.length;
        const attempt = slideResolve(world, candidates, x + sdx, raised, z + sdz, r, h, nxs, nzs);
        if (attempt.ok) {
          const slideProgress = ((nx - x) * sdx + (nz - z) * sdz) / sLen;
          const raisedProgress = ((attempt.x - x) * sdx + (attempt.z - z) * sdz) / sLen;
          const landing = groundHeightAt(
            world,
            candidates,
            attempt.x,
            raised,
            attempt.z,
            r,
            h,
            eps,
            stepHeight,
          );
          if (raisedProgress > slideProgress + 1e-6 && landing !== null) {
            // Step-up accepted: keep only the contacts of the raised attempt.
            nxs.splice(mark, mark2 - mark);
            nzs.splice(mark, mark2 - mark);
            nx = attempt.x;
            nz = attempt.z;
            ny = landing;
            blocked = false;
          } else {
            nxs.length = mark2;
            nzs.length = mark2;
          }
        } else {
          nxs.length = mark2;
          nzs.length = mark2;
        }
      }
    }
    if (blocked) hitWall = true;
    x = nx;
    y = ny;
    z = nz;
  }
  if (nxs.length > 0) hitWall = true;
  // Remove the velocity component into every contact surface (the tangential part is kept).
  // Half-scale products keep every intermediate finite for any finite velocity.
  for (let i = 0; i < nxs.length; i += 1) {
    const nx = at(nxs, i);
    const nz = at(nzs, i);
    const intoHalf = vx * 0.5 * nx + vz * 0.5 * nz;
    if (intoHalf < 0) {
      vx -= intoHalf * nx * 2;
      vz -= intoHalf * nz * 2;
    }
  }

  // 4. Vertical move.
  if (startGrounded && vy <= 0) {
    const snapDown = Math.max(-dy, snap);
    const sw = sweepVertical(world, candidates, x, y, z, r, h, -snapDown);
    if (sw.hit) {
      y = sw.y;
      vy = 0;
    } else {
      y += dy;
    }
  } else if (dy < 0) {
    const sw = sweepVertical(world, candidates, x, y, z, r, h, dy);
    if (sw.hit) {
      y = sw.y;
      vy = 0;
    } else {
      y += dy;
    }
  } else if (dy > 0) {
    const sw = sweepVertical(world, candidates, x, y, z, r, h, dy);
    if (sw.hit) {
      y = sw.y;
      vy = Math.min(vy, 0);
    } else {
      y += dy;
    }
  }

  // 5. Finish: push out of any remaining overlap, clamp, then probe for ground.
  if (firstOverlap(world, candidates, x, y, z, r, h) >= 0) {
    const d = depenetrate(world, allIndices(world), x, y, z, r, h);
    x = d.x;
    y = d.y;
    z = d.z;
    if (!d.clear) hitWall = true;
  }
  const c1 = clampToBounds(world, x, y, z, r, h);
  x = c1.x;
  y = c1.y;
  z = c1.z;
  if (c1.clampedX || c1.clampedZ) {
    hitWall = true;
    if (c1.clampedX) vx = 0;
    if (c1.clampedZ) vz = 0;
  }
  if (c1.clampedY) vy = 0;
  const supported = hasSupport(world, candidates, x, y, z, r) || y <= bounds.min.y + eps;
  const grounded = vy <= 0 && supported;
  const outX = finiteOrZero(vx);
  const outY = finiteOrZero(vy);
  const outZ = finiteOrZero(vz);
  return freezeResult(x, y, z, outX, outY, outZ, grounded, hitWall);
}
