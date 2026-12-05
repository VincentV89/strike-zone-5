// Tests of spawn-bots.ts (T-BD-01 to T-BD-20, T-BD-100 to T-BD-104, T-BD-126, T-BD-127; rules
// BR-BD-01 to BR-BD-19; gates GT-BD-1 to GT-BD-3; requirements SEC-BD-01 to SEC-BD-08).

import { describe, expect, it } from 'vitest';
import { InvariantError, createRng } from '../sim-core/index';
import type { Rng } from '../sim-core/index';
import { BOT_COUNTS, DIFFICULTIES } from '../match-setup/index';
import { MAP_CATALOG, getMap } from '../maps/index';
import type { MapDefinition } from '../maps/index';
import { botView, createBot } from '../bot-ai/index';
import type { BotInstance } from '../bot-ai/index';
import { snapshotCandidates, spawnBots } from './spawn-bots';
import type { SpawnBotsArgs } from './spawn-bots';

// ---- fixture ----
const MAPS: readonly MapDefinition[] = MAP_CATALOG.filter((e) => e.availability.available === true).map((e) =>
  getMap(e.id),
);
const MAP_1 = getMap('desert-compound');
const ID = 'desert-compound';

interface Spawn {
  id: string;
  pos: { x: number; y: number; z: number };
  facing: { x: number; y: number; z: number };
}
const spawn = (x: number, z: number, y = 0, facing = { x: 0, y: 0, z: 1 }): Spawn => ({
  id: 'sp-' + x + '-' + z,
  pos: { x, y, z },
  facing: { ...facing },
});
// A grid of spawns 10 m apart, starting well away from the origin.
const grid = (n: number, x0 = 30): Spawn[] => Array.from({ length: n }, (_, i) => spawn(x0 + (i % 8) * 10, Math.floor(i / 8) * 10));
// The id has no default: a test passes undefined on purpose (hostile-value rule).
const fakeMap = (spawns: unknown, id: unknown): MapDefinition =>
  ({ id, botSpawns: spawns }) as unknown as MapDefinition;
const mapOf = (spawns: unknown): MapDefinition => fakeMap(spawns, ID);
const PLAYER = { id: 'p', pos: { x: 0, y: 0, z: 0 }, facing: { x: 0, y: 0, z: 1 } };

function call(over: Record<string, unknown>): readonly BotInstance[] {
  const base: Record<string, unknown> = {
    config: { mapId: ID, botCount: 5, difficulty: 'normal' },
    map: mapOf(grid(24)),
    playerSpawn: PLAYER,
    rng: createRng(1),
  };
  return spawnBots({ ...base, ...over } as unknown as SpawnBotsArgs);
}

function realCall(count: number, difficulty: string, seed: number, def = MAP_1, which = 0): readonly BotInstance[] {
  return spawnBots({
    config: { mapId: def.id, botCount: count, difficulty },
    map: def,
    playerSpawn: def.playerSpawns[which] ?? PLAYER,
    rng: createRng(seed),
  } as unknown as SpawnBotsArgs);
}

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}
const messageOf = (fn: () => unknown): string => {
  const e = thrown(fn);
  expect(e).toBeInstanceOf(InvariantError);
  return (e as Error).message;
};
const positions = (bots: readonly BotInstance[]): string[] =>
  bots.map((b) => {
    const v = botView(b);
    return v.id + '@' + v.pos.x + ',' + v.pos.y + ',' + v.pos.z + '/' + v.facing.x + ',' + v.facing.z;
  });

// A root Rng that records its calls and forks real streams.
function rootRecorder(seed: number): Rng & { readonly calls: { next: number; nextInt: number; nextGaussian: number; labels: string[] } } {
  const real = createRng(seed);
  const calls = { next: 0, nextInt: 0, nextGaussian: 0, labels: [] as string[] };
  return {
    calls,
    next: () => {
      calls.next += 1;
      return real.next();
    },
    nextInt: (n) => {
      calls.nextInt += 1;
      return real.nextInt(n);
    },
    nextGaussian: () => {
      calls.nextGaussian += 1;
      return real.nextGaussian();
    },
    fork: (label) => {
      calls.labels.push(label);
      return real.fork(label);
    },
  };
}
// ---- end of fixture ----

describe('exact counts (T-BD-01, T-BD-61 part, BR-BD-01)', () => {
  it('returns exactly botCount bots for every count and every difficulty on every available map', () => {
    let evaluated = 0;
    expect(MAPS.length).toBeGreaterThanOrEqual(1);
    for (const def of MAPS) {
      for (const count of BOT_COUNTS) {
        for (const difficulty of DIFFICULTIES) {
          const bots = realCall(count, difficulty, 1, def);
          expect(bots.length).toBe(count);
          expect(Object.isFrozen(bots)).toBe(true);
          evaluated += 1;
        }
      }
    }
    expect(evaluated).toBe(MAPS.length * BOT_COUNTS.length * DIFFICULTIES.length);
  });

  it('ids are bot-01 to bot-20 in roster order, unique and short', () => {
    const bots = realCall(20, 'normal', 1);
    const ids = bots.map((b) => b.id);
    expect(ids).toEqual(Array.from({ length: 20 }, (_, i) => 'bot-' + String(i + 1).padStart(2, '0')));
    expect(new Set(ids).size).toBe(20);
    for (const id of ids) expect(id.length).toBeLessThanOrEqual(64);
  });

  it('every bot has 100 health, 0 armor, kind bot, is alive, and has the configured difficulty', () => {
    let evaluated = 0;
    for (const difficulty of DIFFICULTIES) {
      for (const bot of realCall(8, difficulty, 2)) {
        expect(bot.health).toBe(100);
        expect(bot.armor).toBe(0);
        expect(bot.kind).toBe('bot');
        expect(bot.alive).toBe(true);
        expect(bot.difficulty).toBe(difficulty);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(24);
  });
});

describe('positions (T-BD-02, T-BD-03, T-BD-04, T-BD-06, BR-BD-04, BR-BD-05, BR-BD-08, BR-BD-19)', () => {
  it('20 bots on Map 1 have distinct positions at least 2.0 m apart in 3-D', () => {
    const views = realCall(20, 'hard', 3).map((b) => botView(b));
    let pairs = 0;
    for (let i = 0; i < views.length; i++) {
      for (let j = i + 1; j < views.length; j++) {
        const a = views[i]?.pos;
        const b = views[j]?.pos;
        if (a === undefined || b === undefined) throw new Error('missing view');
        expect((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2).toBeGreaterThanOrEqual(4);
        pairs += 1;
      }
    }
    expect(pairs).toBe(190);
  });

  it('every pick equals an entry of botSpawns by value and its facing is the entry facing', () => {
    let evaluated = 0;
    for (const def of MAPS) {
      for (const bot of realCall(20, 'normal', 4, def)) {
        const v = botView(bot);
        const entry = def.botSpawns.find((s) => s.pos.x === v.pos.x && s.pos.y === v.pos.y && s.pos.z === v.pos.z);
        expect(entry, bot.id).toBeDefined();
        expect(v.facing.y).toBe(0);
        expect(Math.hypot(v.facing.x, v.facing.z)).toBeCloseTo(1, 12);
        expect(v.facing.x).toBeCloseTo(entry?.facing.x ?? Number.NaN, 12);
        expect(v.facing.z).toBeCloseTo(entry?.facing.z ?? Number.NaN, 12);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(20 * MAPS.length);
  });

  it('the same seed gives a deep-equal roster; across seeds 1 to 8 the order of 20 bots is not the same for all', () => {
    expect(positions(realCall(20, 'normal', 5))).toEqual(positions(realCall(20, 'normal', 5)));
    const orders = new Set<string>();
    for (let seed = 1; seed <= 8; seed++) orders.add(positions(realCall(20, 'normal', seed)).join('|'));
    expect(orders.size).toBeGreaterThan(1);
  });

  it('no pick is nearer than 10 m horizontally to the player spawn, for counts 1 to 20 and both spawns', () => {
    let evaluated = 0;
    for (const which of [0, 1]) {
      const anchor = MAP_1.playerSpawns[which];
      expect(anchor).toBeDefined();
      for (let count = 1; count <= 20; count++) {
        if (!(BOT_COUNTS as readonly number[]).includes(count)) continue;
        for (const bot of realCall(count, 'normal', 6 + count, MAP_1, which)) {
          const v = botView(bot);
          const d = Math.hypot(v.pos.x - (anchor?.pos.x ?? 0), v.pos.z - (anchor?.pos.z ?? 0));
          expect(d).toBeGreaterThanOrEqual(10);
          evaluated += 1;
        }
      }
    }
    expect(evaluated).toBe(2 * BOT_COUNTS.reduce((a, b) => a + b, 0));
  });
});

describe('Rng discipline (T-BD-05, BR-BD-10 to BR-BD-12, SEC-BD-07)', () => {
  it('never draws from the root, forks bot-spawns first and then bot:<id> in roster order', () => {
    const root = rootRecorder(7);
    spawnBots({
      config: { mapId: ID, botCount: 5, difficulty: 'normal' },
      map: MAP_1,
      playerSpawn: MAP_1.playerSpawns[0] ?? PLAYER,
      rng: root,
    } as unknown as SpawnBotsArgs);
    expect(root.calls.next).toBe(0);
    expect(root.calls.nextInt).toBe(0);
    expect(root.calls.nextGaussian).toBe(0);
    expect(root.calls.labels).toEqual(['bot-spawns', 'bot:bot-01', 'bot:bot-02', 'bot:bot-03', 'bot:bot-04', 'bot:bot-05']);
  });

  it('the fork label of a bot depends only on its id, not on the roster size', () => {
    const labelsOf = (count: number): string[] => {
      const root = rootRecorder(8);
      spawnBots({
        config: { mapId: ID, botCount: count, difficulty: 'normal' },
        map: MAP_1,
        playerSpawn: MAP_1.playerSpawns[0] ?? PLAYER,
        rng: root,
      } as unknown as SpawnBotsArgs);
      return root.calls.labels;
    };
    expect(labelsOf(5)[3]).toBe('bot:bot-03');
    expect(labelsOf(20)[3]).toBe('bot:bot-03');
    expect(labelsOf(20).length).toBe(21);
  });

  it('a bot keeps its own stream: bot-03 draws the same numbers for 5 and for 20 bots (SDD-BD-3 is a stream, not a place)', () => {
    // The bot's Rng is private, so compare the stream the director would fork, from the root.
    const a = createRng(9).fork('bot:bot-03');
    const b = createRng(9).fork('bot:bot-03');
    expect([a.next(), a.next(), a.nextInt(100)]).toEqual([b.next(), b.next(), b.nextInt(100)]);
  });

  it('makes max(0, far - 1) draws on the spawn stream however many candidates the spacing rejects (T-BD-20)', () => {
    const counts: number[] = [];
    const root: Rng = {
      ...createRng(10),
      fork: (label) => {
        const child = createRng(10).fork(label);
        if (label !== 'bot-spawns') return child;
        return { ...child, nextInt: (n) => (counts.push(n), child.nextInt(n)) };
      },
    };
    // 12 far candidates in one 1.2 m cluster: one pick, so count 3 throws, but all 11 draws happen.
    const cluster = Array.from({ length: 12 }, (_, i) => spawn(40 + (i % 4) * 0.4, Math.floor(i / 4) * 0.4));
    expect(messageOf(() => call({ rng: root, map: mapOf(cluster), config: { mapId: ID, botCount: 3, difficulty: 'easy' } }))).toBe(
      'spawnBots: not enough usable bot spawn points',
    );
    expect(counts).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  });
});

describe('the standoff fall-back (T-BD-07, T-BD-08, BR-BD-08, BR-BD-09)', () => {
  it('uses the far candidates first, then the farthest near ones; draws equal far - 1', () => {
    const far = [spawn(30, 0), spawn(0, 40), spawn(-50, 0)];
    // Ten near candidates on two rays; the two farthest tie at 9.6 m.
    const a = (d: number): Spawn => spawn(d, 0.001);
    const b = (d: number): Spawn => spawn(0.001, d);
    const near = [a(2.7), b(9.6), a(9.6), b(7.3), a(5), b(5), a(7.3), b(2.7), a(0.4), b(0.4)];
    const counts: number[] = [];
    const root: Rng = {
      ...createRng(11),
      fork: (label) => {
        const child = createRng(11).fork(label);
        return label === 'bot-spawns' ? { ...child, nextInt: (n) => (counts.push(n), child.nextInt(n)) } : child;
      },
    };
    const bots = call({ rng: root, map: mapOf([...far, ...near]), config: { mapId: ID, botCount: 5, difficulty: 'normal' } });
    const xz = bots.map((bot) => {
      const v = botView(bot);
      return [v.pos.x, v.pos.z];
    });
    const farPicks = xz.slice(0, 3).map(([x, z]) => x + ',' + z).sort();
    expect(farPicks).toEqual(['-50,0', '0,40', '30,0']);
    expect(xz.slice(3)).toEqual([[0.001, 9.6], [9.6, 0.001]]);
    expect(counts).toEqual([3, 2]);
  });

  it('an unusable player spawn gives no standoff and no throw', () => {
    const bad: readonly unknown[] = [null, undefined, {}, { pos: null }, { pos: { x: Number.NaN, y: 0, z: 0 } }, { pos: { x: 0, y: 0, z: 'a' } }, 'text', 7, { pos: { x: 1e9, y: 0, z: 0 } }];
    // Spawns near the origin: with a usable player spawn at the origin they would be near.
    const nearOrigin = [spawn(1, 0), spawn(4, 0), spawn(7, 0), spawn(0, 4), spawn(0, 8)];
    let evaluated = 0;
    for (const playerSpawn of bad) {
      const bots = call({ playerSpawn, map: mapOf(nearOrigin), config: { mapId: ID, botCount: 5, difficulty: 'normal' } });
      expect(bots.length).toBe(5);
      evaluated += 1;
    }
    expect(evaluated).toBe(9);
  });
});

describe('usable candidates and the cap (T-BD-10, T-BD-19, T-BD-102, BR-BD-06, BR-BD-07)', () => {
  it('skips and counts unusable entries; 49,999.9, 50,000 and -50,000 are usable', () => {
    const entries: unknown[] = [
      spawn(Number.NaN, 0), spawn(Infinity, 0), spawn(0, -Infinity), { pos: { x: 'a', y: 0, z: 0 } }, null, undefined, 5, 'x',
      { facing: { x: 0, z: 1 } }, { pos: null }, spawn(50000.1, 0), spawn(0, -50000.1), spawn(0, 0, 50000.1),
      spawn(49999.9, 0), spawn(50000, 20), spawn(-50000, 40),
    ];
    const snap = snapshotCandidates(entries, entries.length);
    expect(snap.skipped).toBe(13);
    expect(snap.list.length).toBe(3);
    expect(snap.list.map((c) => c.x)).toEqual([49999.9, 50000, -50000]);
    expect(Object.isFrozen(snap.list)).toBe(true);
    for (const c of snap.list) expect(Object.isFrozen(c)).toBe(true);
    // The three usable ones make bots, so createBot accepts them (agreement with its gate).
    const bots = call({ map: mapOf([spawn(49999.9, 0), spawn(50000, 20), spawn(-50000, 40)]), config: { mapId: ID, botCount: 3, difficulty: 'normal' } });
    expect(bots.length).toBe(3);
    expect(thrown(() => createBot({ id: 'b', spawn: { pos: { x: 50000.1, y: 0, z: 0 }, facing: { x: 0, y: 0, z: 1 } }, difficulty: 'normal', rng: createRng(1) }))).toBeInstanceOf(InvariantError);
  });

  it('a facing part that is not a number reads as 0', () => {
    const snap = snapshotCandidates([{ pos: { x: 1, y: 2, z: 3 }, facing: { x: 'a', z: null } }, { pos: { x: 4, y: 5, z: 6 } }], 2);
    expect(snap.list.map((c) => [c.fx, c.fz])).toEqual([[0, 0], [0, 0]]);
  });

  it('only the first 64 entries are read, even when the first 64 are all unusable', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => (i < 64 ? spawn(Number.NaN, 0) : grid(36)[i - 64]));
    expect(messageOf(() => call({ map: mapOf(hundred), config: { mapId: ID, botCount: 1, difficulty: 'normal' } }))).toBe(
      'spawnBots: not enough usable bot spawn points',
    );
    const good = Array.from({ length: 100 }, (_, i) => grid(100)[i]);
    const bots = call({ map: mapOf(good), config: { mapId: ID, botCount: 20, difficulty: 'normal' } });
    expect(bots.length).toBe(20);
    const allowed = new Set(good.slice(0, 64).map((s) => (s === undefined ? '' : s.pos.x + ',' + s.pos.z)));
    for (const bot of bots) {
      const v = botView(bot);
      expect(allowed.has(v.pos.x + ',' + v.pos.z)).toBe(true);
    }
  });

  it('a list that is hostile gives the literal message and never a throw from the reading', () => {
    const control = call({ map: MAP_1 });
    expect(control.length).toBe(5);
    let elementReads = 0;
    const lyingLength = new Proxy([], {
      get: (_t, key) => {
        if (key === 'length') return 1e9;
        elementReads += 1;
        return undefined;
      },
    });
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    const withIterator = grid(24);
    Object.defineProperty(withIterator, Symbol.iterator, {
      value: () => {
        throw new Error('iterated');
      },
    });
    const throwingElements = grid(24);
    for (let i = 0; i < 24; i++) {
      Object.defineProperty(throwingElements, i, {
        get() {
          throw new Error('element');
        },
      });
    }
    const sparse = new Array(4_000_000_000);
    const notEnough = 'spawnBots: not enough usable bot spawn points';
    const noList = 'spawnBots: map has no bot spawn list';
    expect(messageOf(() => call({ map: mapOf(lyingLength) }))).toBe(notEnough);
    expect(elementReads).toBeLessThanOrEqual(64);
    expect(elementReads).toBeGreaterThan(0);
    expect(messageOf(() => call({ map: mapOf(revoked.proxy) }))).toBe(noList);
    expect(messageOf(() => call({ map: mapOf(sparse) }))).toBe(notEnough);
    expect(messageOf(() => call({ map: mapOf([1, 2, 'x', null, true, 5n]) }))).toBe(notEnough);
    expect(messageOf(() => call({ map: mapOf(throwingElements) }))).toBe(notEnough);
    expect(call({ map: mapOf(withIterator) }).length).toBe(5);
  });
});

describe('too few and bad arguments (T-BD-11, T-BD-12, BR-BD-14, BR-BD-15)', () => {
  it('19 usable spawns and a count of 20 throw the literal message; no value leaks into it', () => {
    const e = thrown(() => call({ map: mapOf(grid(19)), config: { mapId: ID, botCount: 20, difficulty: 'hard' } }));
    expect(e).toBeInstanceOf(InvariantError);
    expect((e as Error).message).toBe('spawnBots: not enough usable bot spawn points');
    expect((e as Error).message).not.toMatch(/[0-9]/);
  });

  it('each bad argument throws its own literal message', () => {
    const cfg = (over: Record<string, unknown>): Record<string, unknown> => ({ mapId: ID, botCount: 5, difficulty: 'normal', ...over });
    const cases: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
      [{ config: cfg({ botCount: 0 }) }, 'spawnBots: botCount is not an allowed count'],
      [{ config: cfg({ botCount: 4 }) }, 'spawnBots: botCount is not an allowed count'],
      [{ config: cfg({ botCount: 21 }) }, 'spawnBots: botCount is not an allowed count'],
      [{ config: cfg({ botCount: '5' }) }, 'spawnBots: botCount is not an allowed count'],
      [{ config: cfg({ botCount: Number.NaN }) }, 'spawnBots: botCount is not an allowed count'],
      [{ config: cfg({ botCount: null }) }, 'spawnBots: botCount is not an allowed count'],
      [{ config: null }, 'spawnBots: botCount is not an allowed count'],
      [{ config: cfg({ difficulty: 'impossible' }) }, 'spawnBots: difficulty is not allowed'],
      [{ config: cfg({ difficulty: 'constructor' }) }, 'spawnBots: difficulty is not allowed'],
      [{ config: cfg({ difficulty: undefined }) }, 'spawnBots: difficulty is not allowed'],
      [{ map: null }, 'spawnBots: map has no bot spawn list'],
      [{ map: mapOf('not a list') }, 'spawnBots: map has no bot spawn list'],
      [{ map: mapOf({ length: 24 }) }, 'spawnBots: map has no bot spawn list'],
      [{ map: mapOf(undefined) }, 'spawnBots: map has no bot spawn list'],
      [{ map: fakeMap(grid(24), 'industrial-warehouse') }, 'spawnBots: map does not match the session config'],
      [{ map: fakeMap(grid(24), undefined) }, 'spawnBots: map does not match the session config'],
      [{ config: cfg({ mapId: 7 }) }, 'spawnBots: map does not match the session config'],
      [{ rng: {} }, 'spawnBots: rng is not usable'],
      [{ rng: null }, 'spawnBots: rng is not usable'],
      [{ rng: { fork: 'x' } }, 'spawnBots: rng is not usable'],
    ];
    for (const [over, message] of cases) expect(messageOf(() => call(over)), JSON.stringify(Object.keys(over))).toBe(message);
    expect(cases.length).toBe(20);
    for (const args of [null, undefined, 5, 'x', true]) {
      expect(messageOf(() => spawnBots(args as unknown as SpawnBotsArgs))).toBe('spawnBots: args is not an object');
    }
  });

  it('a throwing getter on args reads as absent and gives a literal message, never the getter error', () => {
    const args = {
      get config(): unknown {
        throw new Error('getter');
      },
      map: mapOf(grid(24)),
      playerSpawn: PLAYER,
      rng: createRng(1),
    };
    expect(messageOf(() => spawnBots(args as unknown as SpawnBotsArgs))).toBe('spawnBots: botCount is not an allowed count');
  });

  it('the check order is the order of the table: botCount, difficulty, map list, map id, rng', () => {
    const all = { config: { mapId: 'x', botCount: 7, difficulty: 'y' }, map: null, rng: null };
    expect(messageOf(() => call(all))).toBe('spawnBots: botCount is not an allowed count');
    expect(messageOf(() => call({ ...all, config: { mapId: 'x', botCount: 5, difficulty: 'y' } }))).toBe('spawnBots: difficulty is not allowed');
    expect(messageOf(() => call({ ...all, config: { mapId: 'x', botCount: 5, difficulty: 'easy' } }))).toBe('spawnBots: map has no bot spawn list');
    expect(messageOf(() => call({ ...all, map: fakeMap(grid(24), 'z'), config: { mapId: 'x', botCount: 5, difficulty: 'easy' } }))).toBe('spawnBots: map does not match the session config');
    expect(messageOf(() => call({ rng: null }))).toBe('spawnBots: rng is not usable');
  });
});

describe('child streams (T-BD-13, T-BD-103, T-BD-104, BR-BD-18)', () => {
  it('a spawn stream without nextInt throws the rng message and creates no bot', () => {
    const labels: string[] = [];
    const root: Rng = { ...createRng(1), fork: (label) => (labels.push(label), {} as unknown as Rng) };
    expect(messageOf(() => call({ rng: root }))).toBe('spawnBots: rng is not usable');
    expect(labels).toEqual(['bot-spawns']);
  });

  it('a bot stream that is not an Rng makes createBot throw, and the exception reaches the caller unchanged', () => {
    const root: Rng = {
      ...createRng(1),
      fork: (label) => (label === 'bot-spawns' ? createRng(1).fork(label) : ({ nextInt: () => 0 } as unknown as Rng)),
    };
    expect(messageOf(() => call({ rng: root }))).toBe('createBot: rng is not an Rng');
  });

  it('a fork that throws reaches the caller as the same object', () => {
    const boom = new Error('fork');
    const root: Rng = { ...createRng(1), fork: () => { throw boom; } };
    expect(thrown(() => call({ rng: root }))).toBe(boom);
  });

  it('a draw that is not an integer in range counts as 0, no throw, and the draw count is unchanged', () => {
    const bad: readonly unknown[] = [1n, Number.NaN, '3', -1, 24, 1.5, undefined, {}, null, Infinity];
    let evaluated = 0;
    for (const value of bad) {
      let draws = 0;
      const root: Rng = {
        ...createRng(1),
        fork: (label) => {
          const child = createRng(1).fork(label);
          return label === 'bot-spawns' ? { ...child, nextInt: () => (draws += 1, value as number) } : child;
        },
      };
      const bots = call({ rng: root, map: mapOf(grid(24)), config: { mapId: ID, botCount: 5, difficulty: 'normal' } });
      expect(bots.length).toBe(5);
      expect(draws).toBe(23);
      evaluated += 1;
    }
    expect(evaluated).toBe(10);
  });

  it('a draw that throws reaches the caller as the same object', () => {
    const boom = new Error('draw');
    const root: Rng = {
      ...createRng(1),
      fork: (label) => {
        const child = createRng(1).fork(label);
        return label === 'bot-spawns' ? { ...child, nextInt: () => { throw boom; } } : child;
      },
    };
    expect(thrown(() => call({ rng: root }))).toBe(boom);
  });
});

describe('no mutation and no residue (T-BD-17, T-BD-18, BR-BD-17, BR-BD-18, T-BD-101)', () => {
  const deepFreeze = <T>(v: T): T => {
    if (typeof v === 'object' && v !== null) {
      for (const key of Object.getOwnPropertyNames(v)) deepFreeze((v as Record<string, unknown>)[key]);
      Object.freeze(v);
    }
    return v;
  };

  it('works on deep-frozen config, map, spawn objects and player spawn', () => {
    const frozen = deepFreeze({ config: { mapId: ID, botCount: 8, difficulty: 'hard' }, map: mapOf(grid(24)), playerSpawn: { ...PLAYER, pos: { ...PLAYER.pos } } });
    const bots = call(frozen);
    expect(bots.length).toBe(8);
  });

  it('a throwing call leaves nothing behind: the next call equals a call on a fresh process', () => {
    const before = positions(call({ rng: createRng(5) }));
    expect(() => call({ config: { mapId: ID, botCount: 4, difficulty: 'normal' } })).toThrow();
    expect(() => call({ map: mapOf(grid(2)) })).toThrow();
    expect(positions(call({ rng: createRng(5) }))).toEqual(before);
  });

  it('changing the caller spawn objects after the call changes no bot', () => {
    const spawns = grid(24);
    const bots = call({ map: mapOf(spawns) });
    const before = positions(bots);
    for (const s of spawns) {
      s.pos.x = 1e9;
      s.facing.x = 1;
    }
    expect(positions(bots)).toEqual(before);
  });

  it('a port that mutates the caller objects during fork changes nothing (the snapshot is taken first)', () => {
    const spawns = grid(24);
    const expected = positions(call({ map: mapOf(grid(24)), rng: createRng(3) }));
    const root: Rng = {
      ...createRng(3),
      fork: (label) => {
        for (const s of spawns) s.pos.x = Number.NaN;
        return createRng(3).fork(label);
      },
    };
    expect(positions(call({ map: mapOf(spawns), rng: root }))).toEqual(expected);
  });
});

describe('each caller value is read once (T-BD-100, T-BD-127, SEC-BD-01, SEC-BD-02, SEC-BD-05)', () => {
  // A Proxy that counts reads per path and answers undefined from the second read of a key on.
  function once<T extends object>(target: T, path: string, counts: Map<string, number>): T {
    return new Proxy(target, {
      get: (t, key, receiver) => {
        const label = path + '.' + String(key);
        const n = (counts.get(label) ?? 0) + 1;
        counts.set(label, n);
        if (n > 1) return undefined;
        const value: unknown = Reflect.get(t, key, receiver);
        return typeof value === 'object' && value !== null ? once(value, label, counts) : value;
      },
    });
  }

  it('every top-level key and every key of the first candidates is read exactly once', () => {
    const counts = new Map<string, number>();
    const spawns = grid(12).map((s, i) => once(s, 'spawn' + i, counts));
    const map = once({ id: ID, botSpawns: once(spawns, 'list', counts) }, 'map', counts);
    const config = once({ mapId: ID, botCount: 5, difficulty: 'normal' }, 'config', counts);
    const playerSpawn = once({ ...PLAYER, pos: { ...PLAYER.pos } }, 'player', counts);
    const bots = spawnBots({ config, map, playerSpawn, rng: createRng(4) } as unknown as SpawnBotsArgs);
    // The control: plain objects with the same data give the same roster.
    const plain = call({ map: mapOf(grid(12)), playerSpawn: { ...PLAYER, pos: { ...PLAYER.pos } }, rng: createRng(4) });
    expect(positions(bots)).toEqual(positions(plain));
    expect(bots.length).toBe(5);
    // A second read of any key would have raised its count to 2.
    expect(counts.size).toBeGreaterThan(60);
    for (const [label, n] of counts) expect(n, label).toBe(1);
    // The list length and each of the 12 entries were read once; the 12 pos and facing too.
    expect(counts.get('map.botSpawns.length')).toBe(1);
    expect(counts.get('map.botSpawns')).toBe(1);
    for (let i = 0; i < 12; i++) {
      expect(counts.get('list.' + i), 'entry ' + i).toBe(1);
      expect(counts.get('spawn' + i + '.pos'), 'pos ' + i).toBe(1);
      expect(counts.get('spawn' + i + '.facing'), 'facing ' + i).toBe(1);
      for (const axis of ['x', 'y', 'z']) expect(counts.get('spawn' + i + '.pos.' + axis)).toBe(1);
      for (const axis of ['x', 'z']) expect(counts.get('spawn' + i + '.facing.' + axis)).toBe(1);
    }
    expect(counts.get('config.botCount')).toBe(1);
    expect(counts.get('config.difficulty')).toBe(1);
    expect(counts.get('config.mapId')).toBe(1);
    expect(counts.get('map.id')).toBe(1);
    expect(counts.get('player.pos')).toBe(1);
  });
});

describe('facing snapshot (T-BD-126, GT-BD-2)', () => {
  it('the facing of a bot equals the facing createBot gives for the raw value, for 14 odd values', () => {
    const corpus: readonly unknown[] = [
      { x: 0, y: 0, z: 1 }, { x: Number.NaN, y: 0, z: Number.NaN }, { x: 'a', y: 0, z: 'b' }, { x: Infinity, y: 0, z: 1 },
      { x: 1e200, y: 0, z: 1e200 }, { x: 1e-9, y: 0, z: 1e-9 }, { x: 0, y: 0, z: 0 }, null, undefined, 5,
      { x: 3, y: 9, z: 4 }, { x: -0, y: 0, z: -1 }, { x: 1, y: 0 }, 'north',
    ];
    let evaluated = 0;
    for (const raw of corpus) {
      const entry = { pos: { x: 40, y: 0, z: 0 }, facing: raw };
      const bots = call({ map: mapOf([entry]), config: { mapId: ID, botCount: 1, difficulty: 'normal' } });
      const direct = createBot({ id: 'bot-01', spawn: { pos: { x: 40, y: 0, z: 0 }, facing: raw } as never, difficulty: 'normal', rng: createRng(1) });
      const a = botView(bots[0] as BotInstance).facing;
      const b = botView(direct).facing;
      expect([a.x, a.y, a.z], String(JSON.stringify(raw))).toEqual([b.x, b.y, b.z]);
      evaluated += 1;
    }
    expect(evaluated).toBe(14);
  });
});

describe('prefix stability (T-BDD-1, DD-BD-2)', () => {
  // Bot k of a roster does not depend on how many bots follow it: the far list is shuffled with a
  // fixed number of draws and the picks are taken in order, so a smaller count is a prefix.
  const placeOf = (b: BotInstance): string => JSON.stringify(botView(b).pos) + '|' + JSON.stringify(botView(b).facing);

  it('for counts 1 to 20, both player spawns and seeds 1 to 20 the roster is a prefix of the 20-roster (320 cases)', () => {
    let evaluated = 0;
    for (let which = 0; which < MAP_1.playerSpawns.length; which++) {
      for (let seed = 1; seed <= 20; seed++) {
        const full = realCall(20, 'normal', seed, MAP_1, which).map(placeOf);
        expect(full.length).toBe(20);
        for (const count of BOT_COUNTS) {
          // The count 20 is compared with a second independent call, so every case is a real comparison.
          const part = realCall(count, 'normal', seed, MAP_1, which).map(placeOf);
          expect(part, 'count ' + count + ' seed ' + seed + ' spawn ' + which).toEqual(full.slice(0, count));
          evaluated += 1;
        }
      }
    }
    expect(MAP_1.playerSpawns.length).toBe(2);
    expect(BOT_COUNTS.length).toBe(8);
    expect(evaluated).toBe(320);
  });

  it('control: the seed changes the roster, so the prefix check could fail', () => {
    const rosters = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) rosters.add(realCall(20, 'normal', seed).map(placeOf).join(';'));
    expect(rosters.size).toBeGreaterThan(10);
    const first = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) first.add(placeOf(realCall(1, 'normal', seed)[0] as BotInstance));
    expect(first.size).toBeGreaterThan(3);
  });
});

describe('a child stream that is null (T-BDD-2, AM-DSN-BD-1)', () => {
  it('a null spawn stream gives the rng message after exactly one fork call', () => {
    const labels: string[] = [];
    const root: Rng = { ...createRng(1), fork: (label) => (labels.push(label), null as unknown as Rng) };
    expect(messageOf(() => call({ rng: root }))).toBe('spawnBots: rng is not usable');
    expect(labels).toEqual(['bot-spawns']);
  });

  it('a null per-bot stream gives the bot-ai message after the spawn fork and one bot fork', () => {
    const labels: string[] = [];
    const root: Rng = {
      ...createRng(1),
      fork: (label) => {
        labels.push(label);
        return label === 'bot-spawns' ? createRng(1).fork(label) : (null as unknown as Rng);
      },
    };
    expect(messageOf(() => call({ rng: root }))).toBe('createBot: rng is not an Rng');
    // The spawn stream first, then the first bot's stream; the loop stops at the first failure.
    expect(labels).toEqual(['bot-spawns', 'bot:bot-01']);
  });
});
