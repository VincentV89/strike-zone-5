// Step G4, nodes: per-node clearance and support, node count, regions and the candidate-pair
// budget (business logic model 4.3 G4; rules BR-MP-V11 to V13; decision SDD-MP-6, amendment
// AM-SDD-MP-6).
//
// The validator must give the verdict of buildNavGraph, so the three expressions below repeat the
// ones in navigation/graph.ts exactly and do not use an equivalent form. A scratch run found that
// the squared test and the square-root test disagree for 335,755 of 2,000,000 random pairs 10 m
// apart, and that a different order of the sum differs in 470,197. Source of each expression:
//   node clearance and support  readNode in navigation/graph.ts
//   candidate-pair test         step 4 of buildNavGraph in navigation/graph.ts
// The tests T-MP-81 and T-MP-82 guard the agreement at the boundary values.

import { NAV_CONFIG } from '../navigation/index';
import { COLLISION_CONFIG, groundHeight, isCapsuleClear } from '../world-collision/index';
import { MAP_LIMITS, MAP_NAV } from './map-config';
import type { NodeView, ValidationContext } from './map-config';

export function runNodes(ctx: ValidationContext): void {
  const { view, acc } = ctx;
  const world = ctx.world;
  if (world === null) {
    acc.add('validator-internal');
    return;
  }
  const agent = MAP_NAV.AGENT;
  const probe = COLLISION_CONFIG.GROUND_PROBE;
  const nodes = view.nodes;

  // node-blocked over all valid-shape nodes, then node-unsupported over the clear ones.
  const clear: boolean[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node === undefined || !node.ok) {
      clear.push(false);
      continue;
    }
    const isClear = isCapsuleClear(world, node.pos, agent);
    clear.push(isClear);
    if (!isClear) acc.add('node-blocked', i);
  }
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node === undefined || !node.ok || clear[i] !== true) continue;
    const ground = groundHeight(world, node.pos, agent, probe, probe);
    if (ground === null || Math.abs(ground - node.pos.y) > probe + COLLISION_CONFIG.CONTACT_EPS) {
      acc.add('node-unsupported', i);
    }
  }

  const listed = view.counts.nodes;
  if (listed < MAP_LIMITS.MIN_NODES || listed > MAP_LIMITS.MAX_NODES) acc.add('node-count');

  // Distinct region labels among valid-shape nodes.
  const regions: string[] = [];
  for (const node of nodes) {
    if (node.ok && !regions.includes(node.region)) regions.push(node.region);
  }
  ctx.stats.regions = regions.length;
  if (regions.length < MAP_LIMITS.MIN_REGIONS) acc.add('region-count');

  // Candidate pairs: the squared sum in x, y, z order, inclusive, no square root, no early exit.
  const limitSq = MAP_NAV.MAX_LINK_DIST * MAP_NAV.MAX_LINK_DIST;
  let pairs = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    const a: NodeView | undefined = nodes[i];
    if (a === undefined || !a.ok) continue;
    for (let j = i + 1; j < nodes.length; j += 1) {
      const b = nodes[j];
      if (b === undefined || !b.ok) continue;
      const dx = a.pos.x - b.pos.x;
      const dy = a.pos.y - b.pos.y;
      const dz = a.pos.z - b.pos.z;
      if (dx * dx + dy * dy + dz * dz <= limitSq) pairs += 1;
    }
  }
  ctx.stats.candidatePairs = pairs;
  if (!(pairs <= NAV_CONFIG.MAX_CANDIDATE_PAIRS)) acc.add('pair-budget');
}
