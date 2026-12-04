// The steps called directly with a context that lacks what they need, and a seam whose first step
// returns garbage. A step never throws for a missing prerequisite: it reports validator-internal
// and returns. These are defence in depth: runValidation never calls a step without its prerequisite.

import { describe, expect, it } from 'vitest';
import { DESERT_COMPOUND } from './desert-compound';
import { EMPTY_VIEW } from './map-config';
import type { GraphBuildOutcome, ValidationContext } from './map-config';
import { createAccumulator, runValidation } from './validate';
import { readView } from './validate-data';
import { runFeatures } from './validate-features';
import { runGraph } from './validate-graph';
import { runNodes } from './validate-nodes';
import { runSpawns } from './validate-spawns';
import { runWorld } from './validate-world';
import { buildMapNavGraph } from './world';

function context(build: () => GraphBuildOutcome): ValidationContext {
  return {
    view: EMPTY_VIEW,
    acc: createAccumulator(),
    stats: { candidatePairs: null, links: null, regions: null, coverSolids: null },
    world: null,
    graph: null,
    build,
  };
}

const failing = (): GraphBuildOutcome => ({ ok: false, graph: null });

describe('steps without their prerequisite', () => {
  it('spawns, nodes, graph and features each report validator-internal and return', () => {
    for (const step of [runSpawns, runNodes, runGraph, runFeatures]) {
      const ctx = context(failing);
      step(ctx);
      expect(ctx.acc.has('validator-internal')).toBe(true);
      expect(ctx.stats.candidatePairs).toBeNull();
    }
  });

  it('the graph step reports validator-internal when the builder returned no graph', () => {
    const ctx = context(() => ({ ok: true, graph: null }));
    ctx.world = { solids: [], bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } } };
    runGraph(ctx);
    expect(ctx.acc.has('validator-internal')).toBe(true);
    expect(ctx.acc.has('nav-build-failed')).toBe(false);
  });

  it('the features step reports validator-internal when only the world is missing', () => {
    const ctx = context(failing);
    runFeatures(ctx);
    expect(ctx.acc.has('validator-internal')).toBe(true);
  });
});

describe('a seam whose first step returns garbage', () => {
  const real = {
    data: readView,
    world: runWorld,
    spawns: runSpawns,
    nodes: runNodes,
    graph: runGraph,
    features: runFeatures,
  };

  it('is contained: validator-internal, a frozen report, no throw', () => {
    for (const garbage of [5, 'x', {}, { counts: 7 }]) {
      const steps = { ...real, data: () => garbage as never };
      const report = runValidation(DESERT_COMPOUND, steps, { buildGraph: buildMapNavGraph });
      expect(report.violations.some((v) => v.code === 'validator-internal')).toBe(true);
      expect(report.stats.solids).toBe(0);
      expect(Object.isFrozen(report)).toBe(true);
    }
  });
});
