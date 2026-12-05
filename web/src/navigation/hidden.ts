// nodesHiddenFrom (business logic model 5.6; rules BR-WN-H1 to H3; decisions D-WN-13, D-WN-21, D-WN-27).
//
// A node is hidden from an attacker point when neither sample point above its feet has line of
// sight from the attacker. The attacker is an eye point. A point on or inside a solid sees nothing,
// so no node is declared hidden from it. The query reads geometry only: a moving attacker makes
// the answer stale, and re-evaluation is bot-ai's decision.

import type { Vec3 } from '../sim-core/index';
import { distance } from '../sim-core/index';
import { COLLISION_CONFIG, hasLineOfSight } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import { isPointBounded, readGraph } from './graph';
import type { NavGraph, NavNode } from './graph';
import { NAV_CONFIG, fail } from './nav-config';

export function nodesHiddenFrom(
  g: NavGraph,
  world: CollisionWorld,
  attacker: Vec3,
  center: Vec3,
  radius: number,
): readonly NavNode[] {
  const gi = readGraph(g);
  if (gi === undefined) fail('nodesHiddenFrom: g was not built by buildNavGraph');
  if (gi.world !== world) fail('nodesHiddenFrom: world is not the world the graph was built from');
  const ax = attacker.x;
  const ay = attacker.y;
  const az = attacker.z;
  const cx = center.x;
  const cy = center.y;
  const cz = center.z;
  if (!isPointBounded(ax, ay, az)) fail('nodesHiddenFrom: attacker is not a bounded finite point');
  if (!isPointBounded(cx, cy, cz)) fail('nodesHiddenFrom: center is not a bounded finite point');
  // Every throw is above. A radius that is not finite and positive gives an empty result.
  const empty: readonly NavNode[] = Object.freeze([]);
  if (!(typeof radius === 'number' && Number.isFinite(radius) && radius > 0)) return empty;
  // hasLineOfSight(a, a) is false exactly when the point is on or inside a solid.
  // One read of each caller object: the judged numbers go on as frozen literals (AM-DSN-WN-1).
  const eye: Vec3 = Object.freeze({ x: ax, y: ay, z: az });
  const middle: Vec3 = Object.freeze({ x: cx, y: cy, z: cz });
  if (!hasLineOfSight(world, eye, eye)) return empty;

  const max = COLLISION_CONFIG.MAX_COORDINATE;
  const hits: { readonly node: NavNode; readonly d: number }[] = [];
  for (const node of gi.nodes) {
    const d = distance(middle, node.pos);
    if (!(d <= radius)) continue;
    let hidden = true;
    for (const height of NAV_CONFIG.HIDE_SAMPLE_HEIGHTS) {
      const sample = { x: node.pos.x, y: Math.min(node.pos.y + height, max), z: node.pos.z };
      if (hasLineOfSight(world, eye, sample)) {
        hidden = false;
        break;
      }
    }
    if (hidden) hits.push({ node, d });
  }
  hits.sort((a, b) => (a.d !== b.d ? a.d - b.d : a.node.id - b.node.id));
  const out: NavNode[] = [];
  for (const hit of hits) out.push(hit.node);
  return Object.freeze(out);
}
