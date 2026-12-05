// The read gates (GT-AV-1 to GT-AV-9; BR-AV-04 to BR-AV-07, BR-AV-50; SEC-AV-01 to SEC-AV-03;
// T-AV-100, T-AV-103, T-AV-105 to T-AV-108, T-AV-122).

import { describe, expect, it } from 'vitest';
import { ACTOR_CONFIG } from './actor-config';
import {
  BAD_IMPACT_EVENT,
  EV_BAD_IMPACT,
  EV_ENTITY_KILLED,
  EV_SHOT_FIRED,
  EV_SHOT_HIT,
  EV_SHOT_IMPACT,
  EV_UNUSED,
  EV_WEAPON,
  REJECT_BAD_BOTS,
  REJECT_BAD_PHASE,
  REJECT_BAD_PLAYER,
  REJECT_BAD_TICK,
  REJECT_MAP_MISMATCH,
  REJECT_NONE,
  REJECT_NOT_OBJECT,
  UNUSED_EVENT,
  ViewSnapshot,
  WEAPON_EMPTY,
  batchLength,
  gateEvent,
  gateHost,
  isFiniteNumber,
  isTick,
  phaseCode,
  readBatchEvent,
  readMapId,
  readQuality,
  readReducedOption,
  snapshotView,
  weaponCodeOf,
} from './view-gate';

const v3 = (x: number, y: number, z: number): { x: number; y: number; z: number } => ({ x, y, z });

function player(): Record<string, unknown> {
  return {
    id: 'player',
    pos: v3(0, 0, 0),
    eye: v3(0, 1.65, 0),
    velocity: v3(0, 0, 0),
    yawDeg: 10,
    pitchDeg: -5,
    alive: true,
    scoped: false,
    grounded: true,
    activeSlot: 2,
    weapons: [
      { id: 'assault-rifle', phase: 'ready' },
      { id: 'pistol', phase: 'drawing' },
      { id: 'sniper', phase: 'reloading' },
    ],
  };
}

function bot(id: string, x: number, state = 'Patrol', alive = true): Record<string, unknown> {
  return { id, pos: v3(x, 0, 0), facing: v3(0, 0, -1), state, health: 100, alive };
}

function view(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tick: 10,
    phase: 'Combat',
    mapId: 'm',
    player: player(),
    bots: [bot('bot-01', 1), bot('bot-02', 2, 'Engage')],
    ...extra,
  };
}

describe('snapshotView (GT-AV-3, GT-AV-5, GT-AV-6)', () => {
  it('copies a good view', () => {
    const s = new ViewSnapshot();
    expect(snapshotView(view(), s, 'm')).toBe(REJECT_NONE);
    expect(s.ok).toBe(true);
    expect(s.tick).toBe(10);
    expect(s.count).toBe(2);
    expect(s.bots[0]?.id).toBe('bot-01');
    expect(s.bots[0]?.usable).toBe(true);
    expect(s.bots[0]?.facingOk).toBe(true);
    expect(s.bots[1]?.engage).toBe(true);
    expect(s.player.usable).toBe(true);
    expect(s.player.slot).toBe(2);
    expect(s.player.weaponCode).toEqual([0, 1, 2]);
    expect(s.player.weaponPhase).toEqual([0, 1, 2]);
  });

  it('rejects each bad curr with its closed code', () => {
    const s = new ViewSnapshot();
    expect(snapshotView(null, s, 'm')).toBe(REJECT_NOT_OBJECT);
    expect(snapshotView('x', s, 'm')).toBe(REJECT_NOT_OBJECT);
    expect(snapshotView(view({ tick: -1 }), s, 'm')).toBe(REJECT_BAD_TICK);
    expect(snapshotView(view({ tick: 1.5 }), s, 'm')).toBe(REJECT_BAD_TICK);
    expect(snapshotView(view({ tick: 1000000001 }), s, 'm')).toBe(REJECT_BAD_TICK);
    expect(snapshotView(view({ tick: 1e308 }), s, 'm')).toBe(REJECT_BAD_TICK);
    expect(snapshotView(view({ tick: Number.NaN }), s, 'm')).toBe(REJECT_BAD_TICK);
    expect(snapshotView(view({ tick: '5' }), s, 'm')).toBe(REJECT_BAD_TICK);
    expect(snapshotView(view({ phase: 'Paused' }), s, 'm')).toBe(REJECT_BAD_PHASE);
    expect(snapshotView(view({ mapId: 'other' }), s, 'm')).toBe(REJECT_MAP_MISMATCH);
    expect(snapshotView(view({ player: null }), s, 'm')).toBe(REJECT_BAD_PLAYER);
    expect(snapshotView(view({ bots: 'abc' }), s, 'm')).toBe(REJECT_BAD_BOTS);
    expect(snapshotView(view({ bots: { length: -1 } }), s, 'm')).toBe(REJECT_BAD_BOTS);
    expect(s.ok).toBe(false);
  });

  it('accepts the tick boundaries 0 and 1e9 and rejects 1e9 + 1 (T-AV-101)', () => {
    const s = new ViewSnapshot();
    expect(snapshotView(view({ tick: 0 }), s, 'm')).toBe(REJECT_NONE);
    expect(snapshotView(view({ tick: 1000000000 }), s, 'm')).toBe(REJECT_NONE);
    expect(snapshotView(view({ tick: 1000000001 }), s, 'm')).toBe(REJECT_BAD_TICK);
    expect(isTick(2 ** 53)).toBe(false);
    expect(isTick(-0)).toBe(true);
  });

  it('hides a bot with a bad position and keeps the others (T-AV-103)', () => {
    const s = new ViewSnapshot();
    const cases: readonly number[] = [Number.NaN, Infinity, -Infinity, 1000.0000001, 1e5, -1e5];
    let cells = 0;
    for (const x of cases) {
      snapshotView(view({ bots: [bot('a', x), bot('b', 3)] }), s, 'm');
      expect(s.bots[0]?.usable).toBe(false);
      expect(s.bots[1]?.usable).toBe(true);
      cells += 1;
    }
    snapshotView(view({ bots: [bot('a', 1000), bot('b', -1000)] }), s, 'm');
    expect(s.bots[0]?.usable).toBe(true);
    expect(s.bots[1]?.usable).toBe(true);
    expect(cells).toBe(cases.length);
  });

  it('a zero or denormal horizontal facing is not usable for yaw (AM-SDD-AV-10)', () => {
    const s = new ViewSnapshot();
    const mk = (fx: number, fz: number): Record<string, unknown> => ({
      ...bot('a', 0),
      facing: v3(fx, 0, fz),
    });
    snapshotView(
      view({ bots: [mk(0, 0), mk(1e-320, 0), mk(1e-6, 0), mk(2e-6, 0), mk(0, -1), mk(Number.NaN, 1)] }),
      s,
      'm',
    );
    // 1e-6 squared is exactly the limit, and the limit itself is still zero (at most 1e-12).
    expect(s.bots.slice(0, 6).map((b) => b.facingOk)).toEqual([false, false, false, true, true, false]);
  });

  it('treats an unknown state as not engaging and alive other than true as dead', () => {
    const s = new ViewSnapshot();
    snapshotView(
      view({ bots: [{ ...bot('a', 0), state: 'Weird' }, { ...bot('b', 0), alive: 'yes' }] }),
      s,
      'm',
    );
    expect(s.bots[0]?.engage).toBe(false);
    expect(s.bots[1]?.alive).toBe(false);
  });

  it('marks an unusable id empty and caps the roster at 20', () => {
    const s = new ViewSnapshot();
    const many: Record<string, unknown>[] = [];
    for (let k = 0; k < 25; k += 1) many.push(bot('b' + String(k), k));
    many[0] = { ...bot('x', 0), id: 'y'.repeat(65) };
    many[1] = { ...bot('x', 0), id: '' };
    many[2] = { ...bot('x', 0), id: 7 };
    snapshotView(view({ bots: many }), s, 'm');
    expect(s.reported).toBe(25);
    expect(s.count).toBe(20);
    expect(s.bots[0]?.id).toBe('');
    expect(s.bots[1]?.id).toBe('');
    expect(s.bots[2]?.id).toBe('');
    expect(s.bots[3]?.id).toBe('b3');
  });

  it('a bad player turns only the view model off, never the frame (GT-AV-5)', () => {
    const s = new ViewSnapshot();
    const cases: readonly Record<string, unknown>[] = [
      { ...player(), activeSlot: 4 },
      { ...player(), activeSlot: '1' },
      { ...player(), yawDeg: Number.NaN },
      { ...player(), pitchDeg: 2e6 },
      { ...player(), eye: v3(0, Number.NaN, 0) },
      { ...player(), velocity: null },
      { ...player(), alive: 1 },
      { ...player(), weapons: [] },
      { ...player(), weapons: [{ id: 'bazooka', phase: 'ready' }, {}, {}] },
      { ...player(), weapons: [{ id: 'pistol', phase: 'jammed' }, {}, {}] },
    ];
    let cells = 0;
    for (const p of cases) {
      expect(snapshotView(view({ player: p }), s, 'm')).toBe(REJECT_NONE);
      expect(s.player.usable).toBe(false);
      cells += 1;
    }
    expect(cells).toBe(cases.length);
  });

  it('reads every field once and the first answer wins (T-AV-105)', () => {
    const counts = new Map<string, number>();
    const spy = <T>(name: string, first: T, second: T): { get: () => T } => ({
      get: () => {
        const n = (counts.get(name) ?? 0) + 1;
        counts.set(name, n);
        return n === 1 ? first : second;
      },
    });
    const source: Record<string, unknown> = {};
    Object.defineProperty(source, 'tick', spy('tick', 10, 'bad'));
    Object.defineProperty(source, 'phase', spy('phase', 'Combat', 'nope'));
    Object.defineProperty(source, 'mapId', spy('mapId', 'm', 'x'));
    Object.defineProperty(source, 'player', spy('player', player(), null));
    Object.defineProperty(source, 'bots', spy('bots', [bot('a', 1)], 'x'));
    const s = new ViewSnapshot();
    expect(snapshotView(source, s, 'm')).toBe(REJECT_NONE);
    expect(s.tick).toBe(10);
    for (const [name, n] of counts) expect([name, n]).toEqual([name, 1]);
    expect(counts.size).toBe(5);
  });

  it('never reads bot health or any field outside the closed set (T-AV-122)', () => {
    const touched = new Set<string>();
    const watched = (name: string, value: unknown): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      Object.defineProperty(out, name, {
        get: () => {
          touched.add(name);
          return value;
        },
      });
      return out;
    };
    void watched;
    const b: Record<string, unknown> = {};
    for (const key of ['id', 'pos', 'facing', 'state', 'alive', 'health', 'secret']) {
      const value = bot('a', 0)[key] ?? 1;
      Object.defineProperty(b, key, {
        enumerable: true,
        get: () => {
          touched.add(key);
          return value;
        },
      });
    }
    snapshotView(view({ bots: [b] }), new ViewSnapshot(), 'm');
    expect([...touched].sort()).toEqual(['alive', 'facing', 'id', 'pos', 'state']);
  });

  it('a throwing getter, a revoked proxy and a huge-length proxy never throw', () => {
    const s = new ViewSnapshot();
    const throwing: Record<string, unknown> = {};
    for (const key of ['tick', 'phase', 'mapId', 'player', 'bots']) {
      Object.defineProperty(throwing, key, {
        get: () => {
          throw new Error('boom');
        },
      });
    }
    expect(snapshotView(throwing, s, 'm')).toBe(REJECT_BAD_TICK);
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(snapshotView(revoked.proxy, s, 'm')).toBe(REJECT_BAD_TICK);
    let reads = 0;
    const huge = new Proxy([], {
      get(target, key) {
        if (key === 'length') return 1e9;
        reads += 1;
        return Reflect.get(target, key);
      },
    });
    expect(snapshotView(view({ bots: huge }), s, 'm')).toBe(REJECT_NONE);
    expect(s.count).toBe(20);
    expect(reads).toBeLessThanOrEqual(20);
  });
});

describe('gateEvent (GT-AV-8)', () => {
  const fired = { type: 'ShotFired', tick: 5, shotId: 7, shooterId: 'bot-01', weaponId: 'sniper', origin: v3(0, 0, 0), dir: v3(0, 0, -1) };
  const hit = { type: 'ShotHit', tick: 5, shotId: 7, targetId: 'bot-02', zone: 'head', damage: 55, absorbed: 0 };
  const impact = { type: 'ShotImpact', tick: 5, shotId: 8, point: v3(1, 2, 3), normal: v3(0, 1, 0) };
  const killed = { type: 'EntityKilled', tick: 6, targetId: 'bot-02', killerId: 'player', headshot: true };
  const weapon = { type: 'WeaponEvent', tick: 7, entityId: 'player', kind: 'empty' };

  it('turns the five drawn types into private records', () => {
    expect(gateEvent(fired)).toMatchObject({ kind: EV_SHOT_FIRED, tick: 5, shotId: 7, id: 'bot-01', weapon: 2 });
    expect(gateEvent(hit)).toMatchObject({ kind: EV_SHOT_HIT, id: 'bot-02', head: true });
    expect(gateEvent({ ...hit, zone: 'body' })).toMatchObject({ head: false });
    expect(gateEvent(impact)).toMatchObject({ kind: EV_SHOT_IMPACT, px: 1, py: 2, pz: 3, ny: 1 });
    expect(gateEvent(killed)).toMatchObject({ kind: EV_ENTITY_KILLED, id: 'bot-02', tick: 6 });
    expect(gateEvent(weapon)).toMatchObject({ kind: EV_WEAPON, wkind: WEAPON_EMPTY, id: 'player' });
  });

  it('an unknown weapon id uses the rifle table', () => {
    expect(gateEvent({ ...fired, weaponId: 'bazooka' })).toMatchObject({ weapon: 0 });
    expect(gateEvent({ ...fired, weaponId: 5 })).toMatchObject({ weapon: 0 });
    expect(weaponCodeOf('pistol')).toBe(1);
    expect(weaponCodeOf('__proto__')).toBe(-1);
  });

  it('known unused types are skipped without a count and unknown types are malformed', () => {
    for (const type of ['NoiseEmitted', 'Footstep', 'BotStateChanged', 'RoundPhaseChanged', 'RoundEnded']) {
      expect(gateEvent({ type })).toBe(UNUSED_EVENT);
    }
    expect(UNUSED_EVENT.kind).toBe(EV_UNUSED);
    expect(gateEvent({ type: 'Mystery' })).toBeNull();
    expect(gateEvent({ type: 5 })).toBeNull();
    expect(gateEvent(null)).toBeNull();
    expect(gateEvent(undefined)).toBeNull();
    expect(gateEvent('ShotFired')).toBeNull();
  });

  it('rejects bad ticks, shot ids and ids', () => {
    const bad: readonly Record<string, unknown>[] = [
      { ...fired, tick: -1 },
      { ...fired, tick: 1.5 },
      { ...fired, tick: 1000000001 },
      { ...fired, shotId: -1 },
      { ...fired, shotId: 2 ** 53 },
      { ...fired, shotId: '7' },
      { ...fired, shooterId: '' },
      { ...fired, shooterId: 'x'.repeat(65) },
      { ...hit, targetId: 5 },
      { ...hit, zone: 5 },
      { ...killed, targetId: '' },
      { ...weapon, kind: 5 },
      { ...weapon, entityId: '' },
    ];
    let cells = 0;
    for (const e of bad) {
      expect(gateEvent(e)).toBeNull();
      cells += 1;
    }
    expect(cells).toBe(bad.length);
  });

  it('a bad impact normal or point gives the right outcome (BR-AV-43)', () => {
    expect(gateEvent({ ...impact, normal: v3(0, 0, 0) })).toBe(BAD_IMPACT_EVENT);
    expect(gateEvent({ ...impact, normal: v3(0, 0.89, 0) })).toBe(BAD_IMPACT_EVENT);
    expect(gateEvent({ ...impact, normal: v3(0, 1.11, 0) })).toBe(BAD_IMPACT_EVENT);
    expect(gateEvent({ ...impact, normal: v3(0, Number.NaN, 0) })).toBe(BAD_IMPACT_EVENT);
    expect(gateEvent({ ...impact, normal: null })).toBe(BAD_IMPACT_EVENT);
    expect(BAD_IMPACT_EVENT.kind).toBe(EV_BAD_IMPACT);
    expect(gateEvent({ ...impact, normal: v3(0, 0.9, 0) })).toMatchObject({ kind: EV_SHOT_IMPACT });
    expect(gateEvent({ ...impact, normal: v3(0, 1.1, 0) })).toMatchObject({ kind: EV_SHOT_IMPACT });
    expect(gateEvent({ ...impact, point: v3(1001, 0, 0) })).toBeNull();
    expect(gateEvent({ ...impact, point: null })).toBeNull();
  });

  it('never reads origin or dir (SD-AV-8)', () => {
    let touched = 0;
    const e = { ...fired };
    Object.defineProperty(e, 'origin', { get: () => ((touched += 1), v3(0, 0, 0)) });
    Object.defineProperty(e, 'dir', { get: () => ((touched += 1), v3(0, 0, 1)) });
    gateEvent(e);
    expect(touched).toBe(0);
  });

  it('a type getter that flips its answer is read once', () => {
    let reads = 0;
    const e = {
      ...fired,
      get type(): string {
        reads += 1;
        return reads === 1 ? 'ShotFired' : 'Footstep';
      },
    };
    expect(gateEvent(e)).toMatchObject({ kind: EV_SHOT_FIRED });
    expect(reads).toBe(1);
  });

  it('hostile ids that look like inherited names are plain strings and never look anything up', () => {
    for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(gateEvent({ ...fired, shooterId: id })).toMatchObject({ id });
    }
  });

  it('batch helpers read length and index only', () => {
    expect(batchLength([1, 2])).toBe(2);
    expect(batchLength({ length: 'x' })).toBe(-1);
    expect(readBatchEvent([fired], 0)).toMatchObject({ kind: EV_SHOT_FIRED });
    expect(readBatchEvent([fired], 4)).toBeNull();
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    expect(batchLength(revoked.proxy)).toBe(-1);
  });
});

describe('scalar gates (GT-AV-1, GT-AV-2, GT-AV-9)', () => {
  const group = { add: () => undefined, remove: () => undefined };
  const host = { scene: group, anchors: { actors: group, effects: group, viewModel: group } };

  it('gateHost wants a scene and three anchors with add and remove functions', () => {
    expect(gateHost(host)).toBe(true);
    expect(gateHost(null)).toBe(false);
    expect(gateHost({ ...host, scene: {} })).toBe(false);
    expect(gateHost({ ...host, anchors: { actors: group, effects: group } })).toBe(false);
    expect(gateHost({ ...host, anchors: { ...host.anchors, viewModel: { add: 1, remove: 2 } } })).toBe(false);
    const throwing = new Proxy({}, { get: () => { throw new Error('x'); } });
    expect(gateHost(throwing)).toBe(false);
  });

  it('readMapId accepts a non-empty string of at most 64 units', () => {
    expect(readMapId({ mapId: 'desert-compound' })).toBe('desert-compound');
    expect(readMapId({ mapId: '' })).toBe('');
    expect(readMapId({ mapId: 'x'.repeat(65) })).toBe('');
    expect(readMapId(null)).toBe('');
    expect(readMapId({ mapId: 5 })).toBe('');
  });

  it('readQuality: density clamps to [0, 1], a bad density counts as 1, only true enables', () => {
    const out = { density: 0, advanced: true };
    readQuality({ effectDensity: 0.7, advancedEffects: true }, out);
    expect(out).toEqual({ density: 0.7, advanced: true });
    readQuality({ effectDensity: 5, advancedEffects: 1 }, out);
    expect(out).toEqual({ density: 1, advanced: false });
    readQuality({ effectDensity: -5, advancedEffects: 'true' }, out);
    expect(out).toEqual({ density: 0, advanced: false });
    for (const bad of [Number.NaN, Infinity, 'x', null, undefined]) {
      readQuality({ effectDensity: bad }, out);
      expect(out.density).toBe(1);
    }
    readQuality(null, out);
    expect(out).toEqual({ density: 1, advanced: false });
  });

  it('readReducedOption is on only for true', () => {
    expect(readReducedOption({ reducedMotion: true })).toBe(true);
    expect(readReducedOption({ reducedMotion: 'true' })).toBe(false);
    expect(readReducedOption(undefined)).toBe(false);
  });

  it('phaseCode compares with === over the four phases', () => {
    expect([phaseCode('Countdown'), phaseCode('AwaitingLock'), phaseCode('Combat'), phaseCode('Ended')]).toEqual([0, 1, 2, 3]);
    expect(phaseCode('constructor')).toBe(-1);
    expect(phaseCode(undefined)).toBe(-1);
    expect(isFiniteNumber(1)).toBe(true);
    expect(isFiniteNumber(Number.NaN)).toBe(false);
    expect(ACTOR_CONFIG.MAX_ID_UNITS).toBe(64);
  });
});
