// Step G2, world: builds the collision world and checks the geometry rules (business logic model
// 4.3 G2; rules BR-MP-V4, V5, V23; decisions FD-MP-4, FD-MP-7, FD-MP-21, FD-MP-22, FD-MP-24).
//
// Every tag question is answered by testing points against the solids of the view (containment),
// never from the solidIndex of a ray hit. A range test of a size or a height gets CONTACT_EPS slack
// so that authored heights such as 0.3 + 1.5 are not rejected for a rounding error.

import { COLLISION_CONFIG, createCollisionWorld } from '../world-collision/index';
import {
  MAP_LIMITS,
  floorCovers,
  hasTag,
  listHasTag,
  sampleCount,
  supportUnder,
  tagsContaining,
} from './map-config';
import type { SolidView, ValidationContext } from './map-config';

const EPS = COLLISION_CONFIG.CONTACT_EPS;

/** Whether the solid has the box height, footprint and support of a cover solid. */
function passesCover(solid: SolidView, solids: readonly SolidView[]): boolean {
  const b = solid.box;
  const height = b.max.y - b.min.y;
  const sx = b.max.x - b.min.x;
  const sz = b.max.z - b.min.z;
  if (height < MAP_LIMITS.COVER_MIN_HEIGHT - EPS) return false;
  if (Math.min(sx, sz) < MAP_LIMITS.COVER_MIN_EXTENT - EPS) return false;
  const cx = (b.min.x + b.max.x) / 2;
  const cz = (b.min.z + b.max.z) / 2;
  return supportUnder(solids, cx, cz, b.min.y, MAP_LIMITS.COVER_SUPPORT_TOL);
}

export function runWorld(ctx: ValidationContext): void {
  const { view, acc } = ctx;
  const bounds = view.bounds;
  const solids = view.solids;
  const count = solids.length;

  // The world is built from the view's boxes. A throw here is contained by the caller and becomes
  // validator-internal, which blocks every step that needs the world.
  const boxes = solids.map((s) => s.box);
  ctx.world = createCollisionWorld(boxes, bounds);

  // solid-outside-bounds, then solid-straddles-bounds.
  for (let i = 0; i < count; i += 1) {
    const s = solids[i];
    if (s === undefined) continue;
    const b = s.box;
    const outside =
      b.min.x >= bounds.max.x - EPS ||
      b.max.x <= bounds.min.x + EPS ||
      b.min.y >= bounds.max.y - EPS ||
      b.max.y <= bounds.min.y + EPS ||
      b.min.z >= bounds.max.z - EPS ||
      b.max.z <= bounds.min.z + EPS;
    if (outside) acc.add('solid-outside-bounds', i);
  }
  for (let i = 0; i < count; i += 1) {
    const s = solids[i];
    if (s === undefined) continue;
    const b = s.box;
    const straddles =
      (b.min.x < bounds.min.x - EPS && b.max.x > bounds.min.x + EPS) ||
      (b.min.x < bounds.max.x - EPS && b.max.x > bounds.max.x + EPS) ||
      (b.min.y < bounds.min.y - EPS && b.max.y > bounds.min.y + EPS) ||
      (b.min.y < bounds.max.y - EPS && b.max.y > bounds.max.y + EPS) ||
      (b.min.z < bounds.min.z - EPS && b.max.z > bounds.min.z + EPS) ||
      (b.min.z < bounds.max.z - EPS && b.max.z > bounds.max.z + EPS);
    if (straddles) acc.add('solid-straddles-bounds', i);
  }

  // Floor by footprint containment (FD-MP-21). Terrain, stairs and props are never tested.
  let anyFloor = false;
  for (const s of solids) {
    const atZero = Math.abs(s.box.max.y - MAP_LIMITS.FLOOR_TOP_Y) <= EPS;
    if (hasTag(s, 'floor') && atZero) anyFloor = true;
  }
  const spanX = bounds.max.x - bounds.min.x;
  const spanZ = bounds.max.z - bounds.min.z;
  const inset = MAP_LIMITS.FLOOR_SAMPLE_INSET;
  const step = MAP_LIMITS.FLOOR_SAMPLE_STEP;
  const nx = sampleCount(spanX - 2 * inset, step);
  const nz = sampleCount(spanZ - 2 * inset, step);
  let floorRow = -1;
  for (let row = 0; row < nz && floorRow < 0; row += 1) {
    const z = bounds.min.z + inset + row * step;
    for (let col = 0; col < nx; col += 1) {
      const x = bounds.min.x + inset + col * step;
      if (!floorCovers(solids, x, z)) {
        floorRow = row;
        break;
      }
    }
  }
  if (!anyFloor) acc.add('floor-missing');
  else if (floorRow >= 0) acc.add('floor-missing', floorRow);

  // Boundary by containment: faces 0 and 1 are x min and x max, faces 2 and 3 are z min and z max.
  const depth = MAP_LIMITS.BOUNDARY_INSET;
  const along = MAP_LIMITS.BOUNDARY_SAMPLE_STEP;
  for (let face = 0; face < 4; face += 1) {
    const alongX = face >= 2;
    const span = alongX ? spanX : spanZ;
    const origin = alongX ? bounds.min.x : bounds.min.z;
    const n = sampleCount(span - 2 * depth, along);
    let gap = false;
    for (let k = 0; k < n && !gap; k += 1) {
      const t = origin + depth + k * along;
      let x = t;
      let z = t;
      if (face === 0) x = bounds.min.x + depth;
      else if (face === 1) x = bounds.max.x - depth;
      else if (face === 2) z = bounds.min.z + depth;
      else z = bounds.max.z - depth;
      for (const h of MAP_LIMITS.BOUNDARY_PROBE_HEIGHTS) {
        if (!listHasTag(tagsContaining(solids, x, h, z), 'boundary')) {
          gap = true;
          break;
        }
      }
    }
    if (gap) acc.add('boundary-gap', face);
  }
  for (let i = 0; i < count; i += 1) {
    const s = solids[i];
    if (s === undefined || !hasTag(s, 'boundary')) continue;
    const b = s.box;
    const smallest = Math.min(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
    if (smallest < MAP_LIMITS.BOUNDARY_MIN_THICKNESS - EPS) acc.add('boundary-thin', i);
  }

  // Cover (FD-MP-4): a solid tagged cover must pass the geometry test, or it is a mis-tag.
  let passing = 0;
  for (let i = 0; i < count; i += 1) {
    const s = solids[i];
    if (s === undefined || !hasTag(s, 'cover')) continue;
    if (passesCover(s, solids)) passing += 1;
    else acc.add('cover-mistag', i);
  }
  ctx.stats.coverSolids = passing;
  if (passing < MAP_LIMITS.MIN_COVER_SOLIDS) acc.add('cover-count');
}
