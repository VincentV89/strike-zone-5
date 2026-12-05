// Hostile input to the validator (T-MP-24, T-MP-60 to T-MP-62, T-MP-71, T-MP-73, T-MP-84, T-MP-86,
// T-MP-88). validateMap never throws and never lets a caller object answer twice.
//
// Every test that expects "no throw" calls through a recorder, so a throw fails the test with the
// recorded error. Seeds come from createRng.

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import { DESERT_COMPOUND } from './desert-compound';
import { MAP_LIMITS } from './map-config';
import { VIOLATION_CODES } from './map-types';
import type { MapDefinition, MapIntegrityReport, ViolationCode } from './map-types';
import { VIOLATION_MESSAGES, runValidation, validateMap } from './validate';
import { readView } from './validate-data';
import { runFeatures } from './validate-features';
import { runGraph } from './validate-graph';
import { runNodes } from './validate-nodes';
import { runSpawns } from './validate-spawns';
import { runWorld } from './validate-world';
import { buildMapNavGraph } from './world';

type Loose = { [key: string]: unknown };

const fresh = (): Loose => JSON.parse(JSON.stringify(DESERT_COMPOUND)) as Loose;
const codesOf = (r: MapIntegrityReport): ViolationCode[] => r.violations.map((v) => v.code);

/** Runs validateMap and records any thrown error. */
function safe(def: unknown): { report: MapIntegrityReport | null; errors: unknown[] } {
  const errors: unknown[] = [];
  let report: MapIntegrityReport | null = null;
  try {
    report = validateMap(def as MapDefinition);
  } catch (error) {
    errors.push(error);
  }
  return { report, errors };
}

const REAL_STEPS = {
  data: readView,
  world: runWorld,
  spawns: runSpawns,
  nodes: runNodes,
  graph: runGraph,
  features: runFeatures,
};
const REAL_DEPS = { buildGraph: buildMapNavGraph };

describe('T-MP-24 and T-MP-60: a hostile definition gives a frozen report and never throws', () => {
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const throwingGetters = {
    get id(): string {
      throw new Error('id');
    },
    get solids(): unknown {
      throw new Error('solids');
    },
  };
  const corpus: readonly (readonly [string, unknown])[] = [
    ['null', null],
    ['undefined', undefined],
    ['number', 42],
    ['NaN', Number.NaN],
    ['string', 'desert-compound'],
    ['array', []],
    ['array of solids', fresh().solids],
    ['function', () => 1],
    ['revoked proxy', revoked.proxy],
    ['throwing getters', throwingGetters],
    ['Object.create of a valid map', Object.create(DESERT_COMPOUND)],
    ['symbol', Symbol('x')],
    ['boolean', true],
  ];

  for (const [label, value] of corpus) {
    it(`${label}`, () => {
      const { report, errors } = safe(value);
      expect(errors).toEqual([]);
      expect(report).not.toBeNull();
      const r = report as MapIntegrityReport;
      expect(Object.isFrozen(r) && Object.isFrozen(r.violations) && Object.isFrozen(r.stats)).toBe(true);
      expect(r.violations.length).toBeGreaterThan(0);
      expect(r.stats.skipped.length).toBeGreaterThan(0);
    });
  }

  it('a non-object gives def-shape and every later step skipped', () => {
    const r = validateMap(null as unknown as MapDefinition);
    expect(codesOf(r)).toEqual(['def-shape']);
    expect(r.stats.skipped).toEqual(['world', 'spawns', 'nodes', 'graph', 'features']);
    expect(r.mapId).toBeNull();
    expect(r.stats.candidatePairs).toBeNull();
  });

  it('a 10,000-element solid list gives solid-budget and NaN coordinates give solid-invalid', () => {
    const d = fresh();
    d.solids = Array.from({ length: 10000 }, () => d.solids);
    expect(codesOf(validateMap(d as unknown as MapDefinition))).toContain('solid-budget');
    const e = fresh();
    (e.solids as { box: { min: { x: number } } }[])[4]!.box.min.x = Number.NaN;
    expect(codesOf(validateMap(e as unknown as MapDefinition))).toContain('solid-invalid');
  });

  it('a spawn that is a proxy whose descriptor read and get trap disagree is read by its descriptor', () => {
    let gets = 0;
    const d = fresh();
    const real = (d.botSpawns as Loose[])[0] as Loose;
    (d.botSpawns as unknown[])[0] = new Proxy(real, {
      get() {
        gets += 1;
        return 99;
      },
    });
    const { report, errors } = safe(d);
    expect(errors).toEqual([]);
    expect(gets).toBe(0);
    expect(report?.violations).toEqual([]);
  });
});

describe('T-MP-61: list caps (hang-sensitive: the cap is the only protection)', () => {
  const sparse = (): unknown[] => {
    const a: unknown[] = [];
    a.length = 4_000_000_000;
    return a;
  };
  const LISTS: readonly (readonly [string, number, ViolationCode])[] = [
    ['solids', MAP_LIMITS.MAX_SOLIDS, 'solid-budget'],
    ['playerSpawns', MAP_LIMITS.MAX_PLAYER_SPAWNS, 'def-shape'],
    ['botSpawns', MAP_LIMITS.MAX_BOT_SPAWNS, 'def-shape'],
    ['navNodes', MAP_LIMITS.MAX_NODE_LIST, 'def-shape'],
    ['landmarks', MAP_LIMITS.MAX_LANDMARKS, 'def-shape'],
    ['materials', MAP_LIMITS.MAX_MATERIALS, 'def-shape'],
  ];

  for (const [field, cap, code] of LISTS) {
    it(`${field}: at the cap the cap check passes, at cap + 1 it gives ${code}, a sparse list of 4e9 gives ${code} at once`, () => {
      const atCap = fresh();
      atCap[field] = Array.from({ length: cap }, () => null);
      expect(codesOf(validateMap(atCap as unknown as MapDefinition))).not.toContain(code);

      const over = fresh();
      over[field] = Array.from({ length: cap + 1 }, () => null);
      expect(codesOf(validateMap(over as unknown as MapDefinition))).toContain(code);

      const huge = fresh();
      huge[field] = sparse();
      expect(codesOf(validateMap(huge as unknown as MapDefinition))).toContain(code);
    }, 10000);
  }
});

describe('T-MP-62: the bounds table', () => {
  const withBounds = (mutate: (b: { min: Loose; max: Loose }) => void): MapIntegrityReport => {
    const d = fresh();
    mutate(d.bounds as { min: Loose; max: Loose });
    return validateMap(d as unknown as MapDefinition);
  };

  it('spans of 200 and 64 pass, 200.001 and 64.001 fail', () => {
    const wide = (b: { min: Loose; max: Loose }, hi: number): void => {
      b.min.x = -100;
      b.max.x = hi;
    };
    expect(codesOf(withBounds((b) => wide(b, 100)))).not.toContain('bounds-invalid');
    expect(codesOf(withBounds((b) => wide(b, 100.001)))).toContain('bounds-invalid');
    const tall = (b: { min: Loose; max: Loose }, hi: number): void => {
      b.min.y = -32;
      b.max.y = hi;
    };
    expect(codesOf(withBounds((b) => tall(b, 32)))).not.toContain('bounds-invalid');
    expect(codesOf(withBounds((b) => tall(b, 32.001)))).toContain('bounds-invalid');
  });

  it('large, non-finite and reversed values fail with bounds-invalid', () => {
    for (const bad of [2000, 100000, 1e308, Number.NaN, Infinity, -Infinity]) {
      expect(codesOf(withBounds((b) => (b.max.x = bad)))).toContain('bounds-invalid');
    }
    expect(codesOf(withBounds((b) => (b.min.x = 40)))).toContain('bounds-invalid');
  });

  it('a coordinate of 1,000 passes and 1,000.001 fails (the spawn domain)', () => {
    const at = (x: number): MapIntegrityReport => {
      const d = fresh();
      ((d.botSpawns as Loose[])[0]?.pos as Loose).x = x;
      return validateMap(d as unknown as MapDefinition);
    };
    expect(codesOf(at(1000))).not.toContain('spawn-invalid');
    expect(codesOf(at(1000.001))).toContain('spawn-invalid');
  });
});

describe('T-MP-71: hang guard over seeded hostile calls (not performance evidence)', () => {
  it('200 calls that fail in the first step return within the test timeout', () => {
    const rng = createRng(71);
    const pool: unknown[] = [null, undefined, 0, -1, 1e308, Number.NaN, 'x', '', [], {}, true, Symbol('s')];
    const fields = [
      'id',
      'displayName',
      'solids',
      'bounds',
      'playerSpawns',
      'botSpawns',
      'navNodes',
      'landmarks',
      'lighting',
      'materials',
    ];
    let evaluated = 0;
    for (let i = 0; i < 200; i += 1) {
      const d = fresh();
      const hits = 1 + Math.floor(rng.next() * 4);
      for (let k = 0; k < hits; k += 1) {
        const field = fields[Math.floor(rng.next() * fields.length)] as string;
        d[field] = pool[Math.floor(rng.next() * pool.length)];
      }
      const { report, errors } = safe(d);
      expect(errors).toEqual([]);
      if (report !== null) evaluated += 1;
    }
    expect(evaluated).toBe(200);
  }, 60000);
});

describe('T-MP-73 and T-MP-88: messages carry no received value', () => {
  const CLOSED = /^[A-Za-z][A-Za-z0-9 ,.:'()_-]*$/;

  it('the table has 44 records in VIOLATION_CODES order, closed pattern, at most 120 characters', () => {
    expect(VIOLATION_MESSAGES.length).toBe(44);
    expect(VIOLATION_MESSAGES.map((m) => m.code)).toEqual([...VIOLATION_CODES]);
    const texts = VIOLATION_MESSAGES.map((m) => m.message);
    for (const t of texts) {
      expect(CLOSED.test(t)).toBe(true);
      expect(t.length).toBeLessThanOrEqual(120);
      expect(/\$\{|`|\n/.test(t)).toBe(false);
    }
    expect(new Set(texts).size).toBe(44);
  });

  it('hostile values with unique markers never appear in a report', () => {
    const d = fresh();
    d.id = 'MARKER-ID-7f3a';
    d.displayName = 'MARKER-NAME-91bc';
    ((d.solids as Loose[])[3] as Loose).tag = 'MARKER-TAG-22de';
    ((d.botSpawns as Loose[])[0] as Loose).id = 'MARKER SPAWN 55ef';
    d.landmarks = [{ kind: 'MARKER-KIND-88aa', id: 'x', box: null }];
    const { report, errors } = safe(d);
    expect(errors).toEqual([]);
    const text = JSON.stringify(report);
    expect(text).not.toContain('MARKER');
    for (const v of (report as MapIntegrityReport).violations) expect(CLOSED.test(v.message)).toBe(true);
  });
});

describe('T-MP-84: containment of every thrown shape', () => {
  it('seven throw shapes in one step each give one validator-internal and no marker', () => {
    let toStringCalls = 0;
    const counting = {
      toString: () => {
        toStringCalls += 1;
        return 'MARKER';
      },
    };
    const overflow = (): never => {
      const recurse = (n: number): number => recurse(n + 1) + 1;
      recurse(0);
      throw new Error('unreachable');
    };
    const shapes: readonly (() => never)[] = [
      () => {
        throw new Error('MARKER');
      },
      () => {
        throw 'MARKER';
      },
      () => {
        throw null;
      },
      () => {
        throw Symbol('MARKER');
      },
      () => {
        throw undefined;
      },
      () => {
        throw counting;
      },
      overflow,
    ];
    for (const shape of shapes) {
      const steps = { ...REAL_STEPS, spawns: shape };
      const report = runValidation(DESERT_COMPOUND, steps, REAL_DEPS);
      expect(codesOf(report)).toEqual(['validator-internal']);
      expect(Object.isFrozen(report)).toBe(true);
      expect(JSON.stringify(report)).not.toContain('MARKER');
    }
    expect(toStringCalls).toBe(0);
  });
});

describe('T-MP-86: the view isolates the caller object', () => {
  it('a proxy whose descriptor answers change per call gives the report of the first answers, one read per field', () => {
    const plain = fresh();
    const reads: Record<string, number> = {};
    const proxy = new Proxy(plain, {
      getOwnPropertyDescriptor(target, key) {
        const name = String(key);
        reads[name] = (reads[name] ?? 0) + 1;
        const real = Object.getOwnPropertyDescriptor(target, key);
        if (real === undefined || reads[name] === 1) return real;
        return { ...real, value: 'changed answer' };
      },
    });
    const first = validateMap(proxy as unknown as MapDefinition);
    expect(first).toEqual(validateMap(plain as unknown as MapDefinition));
    const topLevel = ['id', 'bounds', 'solids', 'playerSpawns', 'botSpawns', 'navNodes', 'landmarks', 'lighting', 'materials'];
    for (const field of topLevel) expect(reads[field]).toBe(1);
  });

  it('getters on the definition are refused and read as absent', () => {
    const d = fresh();
    let calls = 0;
    Object.defineProperty(d, 'id', {
      get() {
        calls += 1;
        return 'desert-compound';
      },
      enumerable: true,
    });
    const codes = codesOf(validateMap(d as unknown as MapDefinition));
    expect(codes).toContain('id-unknown');
    expect(calls).toBe(0);
  });
});

describe('T-MPN-2: the caller object is read once per field and never through get (SEC-MPN-05)', () => {
  it('a recording proxy sees one descriptor read per top-level field, no get call, and the report is valid', () => {
    const plain = fresh();
    const descriptorReads: Record<string, number> = {};
    let gets = 0;
    const proxy = new Proxy(plain, {
      getOwnPropertyDescriptor(target, key) {
        descriptorReads[String(key)] = (descriptorReads[String(key)] ?? 0) + 1;
        return Object.getOwnPropertyDescriptor(target, key);
      },
      get(target, key, receiver) {
        gets += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    const report = validateMap(proxy as unknown as MapDefinition);
    expect(report.violations).toEqual([]);
    expect(report.stats.skipped).toEqual([]);
    const fields = ['id', 'displayName', 'solids', 'bounds', 'playerSpawns', 'botSpawns', 'navNodes', 'landmarks', 'lighting', 'materials'];
    for (const field of fields) expect(descriptorReads[field], field).toBe(1);
    expect(Object.keys(descriptorReads).sort()).toEqual([...fields].sort());
    expect(gets).toBe(0);
  }, 30000);

  it('control: a plain read of the same proxy is counted, so the recorder can see a get call', () => {
    let gets = 0;
    const proxy = new Proxy(fresh(), {
      get(target, key, receiver) {
        gets += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    expect(proxy.id).toBe('desert-compound');
    expect(gets).toBe(1);
  });
});

describe('T-MPD-2: accessor fields (F-MPD-2)', () => {
  const accessor = (def: Loose, field: string): Loose => {
    const value = def[field];
    Object.defineProperty(def, field, { get: () => value, enumerable: true, configurable: true });
    return def;
  };

  it('an accessor landmarks reads as absent: landmark-missing, the report is not valid, nothing is thrown', () => {
    const { report, errors } = safe(accessor(fresh(), 'landmarks'));
    expect(errors).toEqual([]);
    expect(report).not.toBeNull();
    const codes = codesOf(report as MapIntegrityReport);
    expect(codes.filter((c) => c === 'landmark-missing').length).toBe(3);
    expect(codes).not.toContain('def-shape');
    expect((report as MapIntegrityReport).violations.length).toBeGreaterThan(0);
  }, 30000);

  it('an accessor solids gives def-shape and skips the later steps', () => {
    const { report, errors } = safe(accessor(fresh(), 'solids'));
    expect(errors).toEqual([]);
    const codes = codesOf(report as MapIntegrityReport);
    expect(codes).toContain('def-shape');
    expect((report as MapIntegrityReport).stats.skipped.length).toBeGreaterThan(0);
  });
});

describe('T-MPD-1: the pair budget skips the graph and the features (GT-MPD-4)', () => {
  // An open map keeps every node clear and supported, so only the pair count can block the graph.
  // Nodes sit in clusters on a 1 m grid. A cluster spans at most 6 m by 5 m, so all its pairs are
  // within 10 m; clusters are 17 m apart, so no pair crosses clusters.
  const openMap = (sizes: readonly number[]): Loose => {
    const d = fresh();
    d.solids = (d.solids as { tag: string }[]).filter((s) => s.tag === 'floor' || s.tag === 'boundary');
    const nodes: Loose[] = [];
    sizes.forEach((size, cluster) => {
      const x0 = -28 + (cluster % 4) * 17;
      const z0 = cluster < 4 ? -26 : 0;
      for (let i = 0; i < size; i += 1) {
        nodes.push({ id: nodes.length, pos: { x: x0 + (i % 7), y: 0, z: z0 + Math.floor(i / 7) }, region: 'r' + (cluster % 6) });
      }
    });
    d.navNodes = nodes;
    return d;
  };
  const pairCount = (d: Loose): number => {
    const nodes = d.navNodes as { pos: { x: number; y: number; z: number } }[];
    let pairs = 0;
    for (let a = 0; a < nodes.length; a += 1) {
      for (let b = a + 1; b < nodes.length; b += 1) {
        const p = nodes[a]?.pos as { x: number; y: number; z: number };
        const q = nodes[b]?.pos as { x: number; y: number; z: number };
        const dx = p.x - q.x;
        const dy = p.y - q.y;
        const dz = p.z - q.z;
        if (dx * dx + dy * dy + dz * dz <= 10 * 10) pairs += 1;
      }
    }
    return pairs;
  };

  it('4,101 pairs give pair-budget and skip the graph and the features; 4,084 pairs do not', () => {
    const over = openMap([39, 36, 36, 36, 36, 36, 21]);
    const under = openMap([38, 36, 36, 36, 36, 36, 22]);
    expect((over.navNodes as unknown[]).length).toBe(240);
    expect((under.navNodes as unknown[]).length).toBe(240);
    // Fixture checks: the first is over the limit and the control is under it.
    expect(pairCount(over)).toBe(4101);
    expect(pairCount(under)).toBe(4084);
    expect(MAP_LIMITS.MAX_NODE_LIST).toBe(240);

    const overReport = validateMap(over as unknown as MapDefinition);
    expect(codesOf(overReport)).toContain('pair-budget');
    expect(codesOf(overReport)).not.toContain('node-blocked');
    expect(codesOf(overReport)).not.toContain('node-unsupported');
    expect(overReport.stats.skipped).toEqual(['graph', 'features']);
    expect(overReport.stats.candidatePairs).toBe(pairCount(over));
    expect(overReport.stats.links).toBeNull();

    const underReport = validateMap(under as unknown as MapDefinition);
    expect(codesOf(underReport)).not.toContain('pair-budget');
    expect(underReport.stats.candidatePairs).toBe(pairCount(under));
    expect(underReport.stats.skipped).not.toContain('graph');
  }, 60000);
});

describe('T-MP-94: a declared node count over the graph limit skips G5 through the data seam (4.1)', () => {
  const withDeclared = (nodes: number) => ({
    ...REAL_STEPS,
    data: (def: unknown, acc: Parameters<typeof readView>[1]) => {
      const view = readView(def, acc);
      return { ...view, counts: { ...view.counts, nodes } };
    },
  });

  it('1,025 gives node-count and a skipped graph and features; 1,024 does not skip the graph', () => {
    const over = runValidation(DESERT_COMPOUND, withDeclared(1025), REAL_DEPS);
    expect(codesOf(over)).toContain('node-count');
    expect(over.stats.skipped).toEqual(['graph', 'features']);
    expect(over.stats.nodes).toBe(1025);

    const edge = runValidation(DESERT_COMPOUND, withDeclared(1024), REAL_DEPS);
    expect(edge.stats.skipped).not.toContain('graph');
    expect(edge.stats.nodes).toBe(1024);
  }, 30000);
});
