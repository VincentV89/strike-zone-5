// T-RN-41 (BR-RN-62): the core barrel exports exactly 5 value names and 3 type names. The type
// names are pinned by the public-surface scan, which reads the barrel text; this file pins the
// values and checks that the type names resolve at compile time.
// Status: written, run only under a Bun stand-in.

import { describe, expect, it } from 'vitest';
import * as barrel from './index';
import type { RenderStats, RendererInitReason, RendererState } from './index';

describe('core barrel (T-RN-41)', () => {
  it('exports exactly the five value names', () => {
    expect(Object.keys(barrel).sort()).toEqual(
      ['RENDERER_CONFIG', 'RendererInitError', 'lerpVec3', 'sanitiseAlpha', 'shortestArcDeg'].sort(),
    );
  });

  it('exports usable values', () => {
    expect(Object.isFrozen(barrel.RENDERER_CONFIG)).toBe(true);
    expect(new barrel.RendererInitError('init-invalid')).toBeInstanceOf(Error);
    expect(barrel.sanitiseAlpha(2)).toBe(1);
    expect(barrel.shortestArcDeg(179, -179, 0.5)).toBe(180);
    expect(barrel.lerpVec3({ x: 0, y: 0, z: 0 }, { x: 2, y: 4, z: 6 }, 0.5)).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('names the three types', () => {
    const types: { reason?: RendererInitReason; state?: RendererState; stats?: RenderStats } = {};
    expect(types).toEqual({});
  });
});
