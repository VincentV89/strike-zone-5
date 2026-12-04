// buildWorld, buildMapNavGraph and buildMapRuntime (business logic model 4.2; decisions FD-MP-6,
// FD-MP-23, SDD-MP-9; rules BR-MP-D3, BR-MP-D13).
//
// All three delegate invalid input to the lower units, which raise their own literal
// InvariantError. maps adds no second throw site. An invalid definition is reported by
// validateMap first, and the shipping guard (T-MP-8) keeps every shipped map valid.
//
// round-engine builds the runtime once per create and keeps it across reset(). Because one call
// makes the pair, the identity rule of nodesHiddenFrom (the graph's world must be the object that
// is passed in) holds for every consumer that takes both from the runtime.

import type { Aabb } from '../sim-core/index';
import { buildNavGraph } from '../navigation/index';
import type { NavGraph, NavNode } from '../navigation/index';
import { COLLISION_CONFIG, createCollisionWorld } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import { MAP_NAV, readOwn } from './map-config';
import type { MapDefinition, MapRuntime } from './map-types';

/** Solid i of the world is solid i of the definition, and the bounds are the definition's bounds. */
export function buildWorld(def: MapDefinition): CollisionWorld {
  const solids = readOwn(def, 'solids');
  const length = readOwn(solids, 'length');
  const bounds = readOwn(def, 'bounds');
  if (
    typeof length === 'number' &&
    Number.isInteger(length) &&
    length >= 0 &&
    length <= COLLISION_CONFIG.MAX_SOLIDS
  ) {
    const boxes: Aabb[] = [];
    for (let i = 0; i < length; i += 1) {
      // The lower unit reads every box through its own gate and rejects an invalid one.
      boxes.push(readOwn(readOwn(solids, '' + i), 'box') as Aabb);
    }
    return createCollisionWorld(boxes, bounds as Aabb);
  }
  // An unusable list is passed through unread, so the lower unit raises its own error.
  return createCollisionWorld(solids as readonly Aabb[], bounds as Aabb);
}

/** The one place that fixes agent, step height and link range for the shipped maps. */
export function buildMapNavGraph(def: MapDefinition, world: CollisionWorld): NavGraph {
  const nodes = readOwn(def, 'navNodes');
  const options = Object.freeze({
    agent: MAP_NAV.AGENT,
    stepHeight: MAP_NAV.STEP_HEIGHT,
    maxLinkDist: MAP_NAV.MAX_LINK_DIST,
  });
  return buildNavGraph(nodes as readonly NavNode[], world, options);
}

export function buildMapRuntime(def: MapDefinition): MapRuntime {
  const world = buildWorld(def);
  const graph = buildMapNavGraph(def, world);
  return Object.freeze({ def, world, graph });
}
