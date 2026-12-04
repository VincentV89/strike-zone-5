// Step G5, graph: builds the nav graph and checks connectivity (business logic model 4.3 G5;
// rules BR-MP-V13 to V17; decisions FD-MP-18, FD-MP-19, SDD-MP-7, amendment AM-SDD-MP-7).
//
// The graph comes from ctx.build(), which calls the injected dependency inside a try. A throw from
// the build is nav-build-failed. The value that comes back is probed with isConnected(graph, 0, 0):
// for a graph that buildNavGraph did not build it throws (the throw is contained by the caller and
// becomes validator-internal), and for a real graph it returns without effect.

import { findPath, isConnected, nearestNode } from '../navigation/index';
import { isCapsuleClear } from '../world-collision/index';
import { MAP_NAV } from './map-config';
import type { SpawnView, ValidationContext } from './map-config';

interface Indexed {
  readonly index: number;
  readonly spawn: SpawnView;
}

export function runGraph(ctx: ValidationContext): void {
  const { view, acc } = ctx;
  const world = ctx.world;
  if (world === null) {
    acc.add('validator-internal');
    return;
  }
  const outcome = ctx.build();
  if (!outcome.ok) {
    acc.add('nav-build-failed');
    return;
  }
  const graph = outcome.graph;
  if (graph === null) {
    // The builder returned without throwing but returned no graph.
    acc.add('validator-internal');
    return;
  }
  // Provenance probe. The result is ignored on purpose.
  isConnected(graph, 0, 0);
  ctx.graph = graph;

  const nodeCount = graph.nodes.length;
  let directed = 0;
  for (let i = 0; i < nodeCount; i += 1) directed += graph.links(i).length;
  ctx.stats.links = Math.floor(directed / 2);

  // nav-fragmented: every node in the component of node 0.
  let fragmented = false;
  for (let i = 1; i < nodeCount; i += 1) {
    if (!isConnected(graph, 0, i)) fragmented = true;
  }
  if (fragmented) acc.add('nav-fragmented');

  // Valid-shape spawns with their combined index: players first, then bots.
  const spawns: Indexed[] = [];
  for (let i = 0; i < view.playerSpawns.length; i += 1) {
    const spawn = view.playerSpawns[i];
    if (spawn !== undefined && spawn.ok) spawns.push({ index: i, spawn });
  }
  for (let i = 0; i < view.botSpawns.length; i += 1) {
    const spawn = view.botSpawns[i];
    if (spawn !== undefined && spawn.ok) {
      spawns.push({ index: view.playerSpawns.length + i, spawn });
    }
  }

  const withNode: Indexed[] = [];
  for (const entry of spawns) {
    if (nearestNode(graph, entry.spawn.pos) < 0) acc.add('spawn-no-node', entry.index);
    else withNode.push(entry);
  }

  // Every ordered pair: a path exists and every waypoint is in open space. One report per source.
  for (const a of withNode) {
    let broken = false;
    for (const b of withNode) {
      if (a === b || broken) continue;
      const path = findPath(graph, a.spawn.pos, b.spawn.pos);
      if (path === null) {
        broken = true;
        continue;
      }
      for (const waypoint of path.waypoints) {
        if (!isCapsuleClear(world, waypoint, MAP_NAV.AGENT)) broken = true;
      }
    }
    if (broken) acc.add('spawn-disconnected', a.index);
  }
}
