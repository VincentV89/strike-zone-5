// Tests of the StatsTracker (BR-RE-58 to BR-RE-64; T-RE-58 to T-RE-64, T-RE-136, T-RE-137;
// SDD-RE-9, SDD-RE-19; gate GT-RE-10).

import { describe, expect, it } from 'vitest';
import { InvariantError } from '../sim-core/index';
import type { SimEvent } from '../sim-core/index';
import { STATS_CONFIG } from './round-stats';
import { StatsTracker } from './stats-tracker';

const PLAYER = 'player';
const BOT = 'bot-01';
const BOT2 = 'bot-02';
const ZERO = Object.freeze({ x: 0, y: 0, z: 0 });
const FORWARD = Object.freeze({ x: 0, y: 0, z: -1 });

// Event builders have required parameters (a default would swallow a hostile undefined).
function shotFired(shooterId: string): SimEvent {
  return Object.freeze({
    type: 'ShotFired' as const,
    tick: 3,
    shotId: 0,
    shooterId,
    weaponId: 'assault-rifle',
    origin: ZERO,
    dir: FORWARD,
  });
}

function shotHit(targetId: string, damage: number): SimEvent {
  return Object.freeze({
    type: 'ShotHit' as const,
    tick: 3,
    shotId: 0,
    targetId,
    zone: 'body' as const,
    damage,
    absorbed: 0,
  });
}

function killed(targetId: string, killerId: string, headshot: boolean): SimEvent {
  return Object.freeze({
    type: 'EntityKilled' as const,
    tick: 3,
    targetId,
    killerId,
    headshot,
  });
}

function fresh(): StatsTracker {
  return new StatsTracker({ won: 0, lost: 0 });
}

describe('StatsTracker constructor (BR-RE-64, T-RE-64)', () => {
  it('builds from two non-negative safe integers and copies them', () => {
    const t = new StatsTracker({ won: 2, lost: 1 });
    expect(t.session()).toEqual({ won: 2, lost: 1 });
    expect(new StatsTracker({ won: 0, lost: 0, extra: 'ignored' }).session()).toEqual({
      won: 0,
      lost: 0,
    });
    expect(new StatsTracker({ won: Number.MAX_SAFE_INTEGER, lost: 0 }).session().won).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });

  it('throws one literal message for every unusable field', () => {
    const bad: unknown[] = [
      undefined,
      null,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '1',
      5n,
      2 ** 53,
      {},
      [],
    ];
    let thrown = 0;
    for (const v of bad) {
      expect(() => new StatsTracker({ won: v, lost: 0 })).toThrow(
        'StatsTracker: session counters are not usable',
      );
      expect(() => new StatsTracker({ won: 0, lost: v })).toThrow(InvariantError);
      thrown += 2;
    }
    expect(thrown).toBe(bad.length * 2);
    for (const whole of [undefined, null, 5, 'x', true, () => 1]) {
      expect(() => new StatsTracker(whole)).toThrow('StatsTracker: session counters are not usable');
    }
    const getter = {
      get won(): number {
        throw new Error('no');
      },
      lost: 0,
    };
    expect(() => new StatsTracker(getter)).toThrow(InvariantError);
  });

  it('session() is a fresh frozen value on every call', () => {
    const t = fresh();
    const a = t.session();
    const b = t.session();
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(Object.isFrozen(a)).toBe(true);
  });
});

describe('StatsTracker fold (BR-RE-58, T-RE-58)', () => {
  it('counts each row of the table once', () => {
    const t = fresh();
    t.onEvents([shotFired(PLAYER)]);
    expect(t.round().shotsFired).toBe(1);
    t.onEvents([shotFired(BOT)]);
    expect(t.round().shotsFired).toBe(1);
    t.onEvents([shotHit(BOT, 22)]);
    expect(t.round()).toMatchObject({ shotsHit: 1, damageDealt: 22, damageReceived: 0 });
    t.onEvents([shotHit(PLAYER, 18)]);
    expect(t.round()).toMatchObject({ shotsHit: 1, damageDealt: 22, damageReceived: 18 });
    t.onEvents([killed(BOT, PLAYER, false)]);
    expect(t.round()).toMatchObject({ kills: 1, headshots: 0, deaths: 0 });
    t.onEvents([killed(BOT2, PLAYER, true)]);
    expect(t.round()).toMatchObject({ kills: 2, headshots: 1 });
    t.onEvents([killed(PLAYER, BOT, false)]);
    expect(t.round()).toMatchObject({ kills: 2, deaths: 1 });
  });

  it('a mixed stream gives the expected totals and 40 percent accuracy', () => {
    const t = fresh();
    const stream: SimEvent[] = [];
    for (let i = 0; i < 10; i++) stream.push(shotFired(PLAYER));
    for (let i = 0; i < 4; i++) stream.push(shotHit(BOT, 22));
    stream.push(killed(BOT, PLAYER, true));
    stream.push(shotHit(PLAYER, 18), shotFired(BOT));
    t.onEvents(stream);
    expect(t.round()).toEqual({
      kills: 1,
      deaths: 0,
      headshots: 1,
      shotsFired: 10,
      shotsHit: 4,
      accuracy: 40,
      damageDealt: 88,
      damageReceived: 18,
    });
  });

  it('a kill of a bot by another bot and a death of a bot by a bot are not the player kills', () => {
    const t = fresh();
    t.onEvents([killed(BOT, BOT2, true), shotHit(PLAYER, 0)]);
    expect(t.round()).toMatchObject({ kills: 0, headshots: 0, deaths: 0, damageReceived: 0 });
  });

  it('with no shots the accuracy is 0', () => {
    expect(fresh().round().accuracy).toBe(0);
  });

  it('shotsHit never exceeds shotsFired in a stream that pairs every hit with a shot', () => {
    const t = fresh();
    for (let i = 0; i < 100; i++) {
      t.onEvents([shotFired(PLAYER)]);
      if (i % 3 === 0) t.onEvents([shotHit(BOT, 22)]);
      const r = t.round();
      expect(r.shotsHit <= r.shotsFired).toBe(true);
      expect(r.accuracy >= 0 && r.accuracy <= 100).toBe(true);
    }
  });
});

describe('StatsTracker gates (BR-RE-59, GT-RE-10, T-RE-59, T-RE-136)', () => {
  it('ignores unknown types, malformed events and bad damage without throwing', () => {
    const t = fresh();
    const errors: unknown[] = [];
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const corpus: unknown[] = [
      undefined,
      null,
      5,
      'x',
      {},
      [],
      { type: 'Nope', tick: 1 },
      { type: 'ShotHit', tick: 1, shotId: 0, targetId: BOT, zone: 'body', damage: -1, absorbed: 0 },
      {
        type: 'ShotHit',
        tick: 1,
        shotId: 0,
        targetId: BOT,
        zone: 'body',
        damage: Number.POSITIVE_INFINITY,
        absorbed: 0,
      },
      shotHit(BOT, STATS_CONFIG.MAX_EVENT_DAMAGE + 1),
      { type: 'EntityKilled', tick: 1, targetId: 5, killerId: PLAYER, headshot: true },
      revoked.proxy,
    ];
    try {
      t.onEvents(corpus);
    } catch (e) {
      errors.push(e);
    }
    expect(errors).toEqual([]);
    expect(t.round()).toMatchObject({ kills: 0, shotsFired: 0, shotsHit: 0, damageDealt: 0 });
  });

  it('replaying the same array counts it again: it is the caller job not to', () => {
    const t = fresh();
    const events = [shotFired(PLAYER)];
    t.onEvents(events);
    t.onEvents(events);
    expect(t.round().shotsFired).toBe(2);
  });

  it('ignores a list that is not an array, and a list over the call limit as a whole', () => {
    const t = fresh();
    t.onEvents(undefined);
    t.onEvents(null);
    t.onEvents({ length: 1, 0: shotFired(PLAYER) });
    t.onEvents('shot');
    expect(t.round().shotsFired).toBe(0);
    const ok: SimEvent[] = [];
    for (let i = 0; i < STATS_CONFIG.MAX_EVENTS_PER_CALL; i++) ok.push(shotFired(PLAYER));
    t.onEvents(ok);
    expect(t.round().shotsFired).toBe(STATS_CONFIG.MAX_EVENTS_PER_CALL);
    const tooMany = ok.concat([shotFired(PLAYER)]);
    t.onEvents(tooMany);
    expect(t.round().shotsFired).toBe(STATS_CONFIG.MAX_EVENTS_PER_CALL);
  });

  it('a proxy over an empty array that reports a huge length costs nothing', () => {
    const t = fresh();
    const proxy = new Proxy([], {
      get(target, key, receiver) {
        return key === 'length' ? 1e9 : Reflect.get(target, key, receiver);
      },
    });
    t.onEvents(proxy);
    expect(t.round().shotsFired).toBe(0);
  });

  it('objects that answer validly once and hostilely afterwards change no total', () => {
    const fields = ['type', 'targetId', 'damage', 'killerId', 'headshot', 'shooterId'] as const;
    const base: Record<string, Record<string, unknown>> = {
      ShotFired: {
        type: 'ShotFired',
        tick: 1,
        shotId: 0,
        shooterId: PLAYER,
        weaponId: 'w',
        origin: ZERO,
        dir: FORWARD,
      },
      ShotHit: {
        type: 'ShotHit',
        tick: 1,
        shotId: 0,
        targetId: BOT,
        zone: 'body',
        damage: 22,
        absorbed: 0,
      },
      EntityKilled: { type: 'EntityKilled', tick: 1, targetId: BOT, killerId: PLAYER, headshot: true },
    };
    let probes = 0;
    for (const kind of Object.keys(base)) {
      const source = base[kind];
      if (source === undefined) continue;
      for (const field of fields) {
        if (!(field in source)) continue;
        const reads = { n: 0 };
        const flipping: Record<string, unknown> = {};
        for (const key of Object.keys(source)) {
          if (key === field) {
            Object.defineProperty(flipping, key, {
              enumerable: true,
              get() {
                reads.n += 1;
                return reads.n === 1 ? source[key] : { hostile: true };
              },
            });
          } else {
            flipping[key] = source[key];
          }
        }
        const t = fresh();
        t.onEvents([flipping]);
        expect(t.round()).toEqual(fresh().round());
        probes += 1;
      }
    }
    expect(probes).toBeGreaterThanOrEqual(6);
  });

  it('damage sums stay finite after 1,000 replays of 4,096 hits of 1,000,000', () => {
    const t = fresh();
    const hit = shotHit(BOT, STATS_CONFIG.MAX_EVENT_DAMAGE);
    const batch: SimEvent[] = [];
    for (let i = 0; i < STATS_CONFIG.MAX_EVENTS_PER_CALL; i++) batch.push(hit);
    for (let i = 0; i < 1000; i++) t.onEvents(batch);
    const r = t.round();
    expect(Number.isFinite(r.damageDealt)).toBe(true);
    expect(r.shotsHit).toBe(4_096_000);
  });

  it('a damage sum at Number.MAX_VALUE stays there', () => {
    const t = fresh();
    Reflect.set(t, 'damageDealt', Number.MAX_VALUE);
    t.onEvents([shotHit(BOT, 22)]);
    expect(t.round().damageDealt).toBe(Number.MAX_VALUE);
  });

  it('counters saturate at 9,007,199,254,740,991', () => {
    const t = fresh();
    Reflect.set(t, 'shotsFired', Number.MAX_SAFE_INTEGER);
    t.onEvents([shotFired(PLAYER)]);
    expect(t.round().shotsFired).toBe(Number.MAX_SAFE_INTEGER);
    const s = new StatsTracker({ won: Number.MAX_SAFE_INTEGER, lost: 0 });
    expect(s.finishRound('Victory').won).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('StatsTracker snapshots and counters (BR-RE-61 to BR-RE-63, T-RE-61 to T-RE-63)', () => {
  it('round() is a fresh frozen snapshot; later events never change an earlier one', () => {
    const t = fresh();
    t.onEvents([shotFired(PLAYER)]);
    const first = t.round();
    const copy = { ...first };
    t.onEvents([shotFired(PLAYER), shotHit(BOT, 22)]);
    expect(first).toEqual(copy);
    expect(Object.isFrozen(first)).toBe(true);
    expect(t.round()).not.toBe(t.round());
  });

  it('finishRound counts a Victory once and a Defeat once', () => {
    const won = new StatsTracker({ won: 0, lost: 0 });
    expect(won.finishRound('Victory')).toEqual({ won: 1, lost: 0 });
    expect(won.finishRound('Victory')).toEqual({ won: 1, lost: 0 });
    expect(won.finishRound('Defeat')).toEqual({ won: 1, lost: 0 });
    const lost = new StatsTracker({ won: 0, lost: 0 });
    expect(lost.finishRound('Defeat')).toEqual({ won: 0, lost: 1 });
    expect(Object.isFrozen(lost.finishRound('Defeat'))).toBe(true);
  });

  it('any other argument changes nothing and does not arm the guard', () => {
    const t = fresh();
    for (const bad of [undefined, null, 'victory', 'VICTORY', 1, {}, ...[[]]]) {
      expect(t.finishRound(bad)).toEqual({ won: 0, lost: 0 });
    }
    expect(t.finishRound('Victory')).toEqual({ won: 1, lost: 0 });
  });

  it('resetRound zeroes the round figures, keeps the counters and re-arms finishRound', () => {
    const t = new StatsTracker({ won: 2, lost: 1 });
    t.onEvents([shotFired(PLAYER), shotHit(BOT, 22), killed(BOT, PLAYER, true)]);
    t.finishRound('Victory');
    t.resetRound();
    expect(t.round()).toEqual(fresh().round());
    expect(t.session()).toEqual({ won: 3, lost: 1 });
    expect(t.finishRound('Defeat')).toEqual({ won: 3, lost: 2 });
  });

  it('a round won and then a round lost give 1 and 1', () => {
    const t = fresh();
    t.finishRound('Victory');
    t.resetRound();
    t.finishRound('Defeat');
    expect(t.session()).toEqual({ won: 1, lost: 1 });
  });
});

describe('StatsTracker public members (ST-RE-20)', () => {
  it('has exactly the five public methods', () => {
    const names = Object.getOwnPropertyNames(StatsTracker.prototype).filter((n) => n !== 'constructor');
    const publicNames = names.filter((n) => n !== 'fold');
    expect(publicNames.sort()).toEqual(['finishRound', 'onEvents', 'resetRound', 'round', 'session']);
  });
});
