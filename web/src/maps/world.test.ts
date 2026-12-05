// buildWorld, buildMapNavGraph and buildMapRuntime (T-MP-11 to T-MP-14, T-MP-48, SDD-MP-9).

import { describe, expect, it } from 'vitest';
import { InvariantError } from '../sim-core/index';
import { NAV_CONFIG, buildNavGraph, nodesHiddenFrom } from '../navigation/index';
import { COLLISION_CONFIG } from '../world-collision/index';
import { DESERT_COMPOUND } from './desert-compound';
import { MAP_NAV } from './map-config';
import type { MapDefinition } from './map-types';
import { buildMapNavGraph, buildMapRuntime, buildWorld } from './world';

interface Raw {
  solids: unknown;
  bounds: unknown;
  navNodes: unknown;
}

const withParts = (parts: Partial<Raw>): MapDefinition =>
  ({
    solids: DESERT_COMPOUND.solids,
    bounds: DESERT_COMPOUND.bounds,
    navNodes: DESERT_COMPOUND.navNodes,
    ...parts,
  }) as unknown as MapDefinition;

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('T-MP-11: buildWorld', () => {
  it('keeps the solid order and the bounds, and two calls give equal worlds', () => {
    const world = buildWorld(DESERT_COMPOUND);
    expect(world.solids.length).toBe(DESERT_COMPOUND.solids.length);
    DESERT_COMPOUND.solids.forEach((s, i) => expect(world.solids[i]).toEqual(s.box));
    expect(world.bounds).toEqual(DESERT_COMPOUND.bounds);
    expect(buildWorld(DESERT_COMPOUND)).toEqual(world);
    expect(Object.isFrozen(world)).toBe(true);
  });
});

describe('T-MP-12: buildMapNavGraph', () => {
  it('equals buildNavGraph with the shared options: same nodes, same links per node', () => {
    const world = buildWorld(DESERT_COMPOUND);
    const a = buildMapNavGraph(DESERT_COMPOUND, world);
    const b = buildNavGraph(DESERT_COMPOUND.navNodes, world, {
      agent: NAV_CONFIG.DEFAULT_AGENT,
      stepHeight: COLLISION_CONFIG.STEP_HEIGHT,
      maxLinkDist: 10,
    });
    expect(a.nodes).toEqual(b.nodes);
    expect(a.nodes.length).toBe(DESERT_COMPOUND.navNodes.length);
    for (let i = 0; i < a.nodes.length; i += 1) expect(a.links(i)).toEqual(b.links(i));
    expect(MAP_NAV.MAX_LINK_DIST).toBe(10);
  });
});

describe('T-MP-13: invalid data reaches the lower unit', () => {
  it('a non-finite coordinate, a thin box, a non-list and an over-long list throw InvariantError', () => {
    const bad = {
      box: { min: { x: Number.NaN, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } },
      tag: 'prop',
      materialId: 'crate-wood',
    };
    const thin = {
      box: { min: { x: 0, y: 0, z: 0 }, max: { x: 0.01, y: 1, z: 1 } },
      tag: 'prop',
      materialId: 'crate-wood',
    };
    const huge: unknown[] = [];
    huge.length = 5000;
    for (const solids of [[bad], [thin], 'not a list', null, huge]) {
      const error = thrown(() => buildWorld(withParts({ solids })));
      expect(error).toBeInstanceOf(InvariantError);
    }
  });

  it('a missing bounds value throws InvariantError', () => {
    expect(thrown(() => buildWorld(withParts({ bounds: undefined })))).toBeInstanceOf(InvariantError);
  });
});

describe('T-MP-14: buildMapRuntime', () => {
  it('returns a frozen record, and the graph was built from that world', () => {
    const runtime = buildMapRuntime(DESERT_COMPOUND);
    expect(Object.isFrozen(runtime)).toBe(true);
    expect(runtime.def).toBe(DESERT_COMPOUND);
    const eye = { x: -3, y: 1.65, z: -28 };
    const centre = { x: 0, y: 0, z: 0 };
    const hidden = nodesHiddenFrom(runtime.graph, runtime.world, eye, centre, 20);
    expect(Array.isArray(hidden)).toBe(true);
  });

  it("a second world from buildWorld is not the graph's world (the identity rule is documented)", () => {
    const runtime = buildMapRuntime(DESERT_COMPOUND);
    const other = buildWorld(DESERT_COMPOUND);
    const eye = { x: -3, y: 1.65, z: -28 };
    const error = thrown(() => nodesHiddenFrom(runtime.graph, other, eye, { x: 0, y: 0, z: 0 }, 20));
    expect(error).toBeInstanceOf(InvariantError);
  });

  it('two calls give equal nodes and equal links per node', () => {
    const a = buildMapRuntime(DESERT_COMPOUND);
    const b = buildMapRuntime(DESERT_COMPOUND);
    expect(a.graph.nodes).toEqual(b.graph.nodes);
    for (let i = 0; i < a.graph.nodes.length; i += 1) expect(a.graph.links(i)).toEqual(b.graph.links(i));
  });

  it('nodesHiddenFrom from each player spawn eye and from the centre eye finds at least 5 nodes (T-MP-48)', () => {
    const runtime = buildMapRuntime(DESERT_COMPOUND);
    const centre = { x: 0, y: 0, z: 0 };
    const eyes = [
      ...DESERT_COMPOUND.playerSpawns.map((s) => ({ x: s.pos.x, y: s.pos.y + 1.65, z: s.pos.z })),
      { x: 0, y: 1.65, z: 0 },
    ];
    expect(eyes.length).toBe(3);
    for (const eye of eyes) {
      expect(nodesHiddenFrom(runtime.graph, runtime.world, eye, centre, 20).length).toBeGreaterThanOrEqual(5);
    }
  });

  it('an invalid definition throws InvariantError and gives no partial result', () => {
    const solids: unknown[] = [];
    solids.length = 5000;
    expect(thrown(() => buildMapRuntime(withParts({ solids })))).toBeInstanceOf(InvariantError);
    expect(thrown(() => buildMapRuntime(withParts({ navNodes: 'nope' })))).toBeInstanceOf(InvariantError);
  });
});
