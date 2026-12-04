// Tests of cue-map.ts (BR-AU-CUE-01 to 12, T-AU-CUE-1 to 14, T-AU-100, T-AU-101, T-AU-121; SD-AU-3).
// Events are plain literals built here; they must pass the real isSimEvent.

import { describe, expect, it } from 'vitest';
import { isSimEvent } from '../sim-core/index';
import type { EventSnap, RosterEntry } from './audio-types';
import { createViewMemo, mapEvent, rosterFrom, snapshotEvent } from './cue-map';

const P = { x: 1, y: 1.65, z: 2 };
const DIR = { x: 0, y: 0, z: -1 };

function shot(shooterId: string, weaponId: string, tick = 5) {
  return { type: 'ShotFired', tick, shotId: 1, shooterId, weaponId, origin: P, dir: DIR };
}
function hit(targetId: string, zone = 'body') {
  return { type: 'ShotHit', tick: 6, shotId: 1, targetId, zone, damage: 20, absorbed: 0 };
}
function snap(event: unknown): EventSnap {
  const s = snapshotEvent(event);
  if (s === null) throw new Error('fixture event was rejected');
  return s;
}
function mapped(event: unknown, roster: readonly RosterEntry[] = []) {
  return mapEvent(snap(event), () => roster);
}

describe('fixtures are real events', () => {
  it('pass the real isSimEvent', () => {
    for (const e of [shot('player', 'pistol'), hit('bot-01')]) expect(isSimEvent(e)).toBe(true);
  });
});

describe('ShotFired (BR-AU-CUE-01 to 03)', () => {
  it('the player fires: an own cue of priority 2 for each known weapon (T-AU-CUE-1)', () => {
    const table: [string, string][] = [
      ['assault-rifle', 'fire-rifle'],
      ['pistol', 'fire-pistol'],
      ['sniper', 'fire-sniper'],
    ];
    for (const [weaponId, sound] of table) {
      expect(mapped(shot('player', weaponId))).toEqual({
        kind: 'cue',
        cue: { sound, priority: 2, source: null, tick: 5 },
      });
    }
  });

  it('a bot fires: a world cue at the origin, priority 1 (T-AU-CUE-2)', () => {
    expect(mapped(shot('bot-03', 'assault-rifle'))).toEqual({
      kind: 'cue',
      cue: { sound: 'fire-rifle', priority: 1, source: P, tick: 5 },
    });
  });

  it('an unknown weapon gives unknown-weapon, whoever fires (T-AU-CUE-3)', () => {
    for (const shooter of ['player', 'bot-01']) {
      expect(mapped(shot(shooter, 'rocket')).kind).toBe('unknown-weapon');
    }
    expect(mapped(shot('player', '__proto__')).kind).toBe('unknown-weapon');
    expect(mapped(shot('player', 'constructor')).kind).toBe('unknown-weapon');
  });
});

describe('ShotHit (BR-AU-CUE-04, 05)', () => {
  it('a hit on a bot is a hit-confirm own cue, for both zones (T-AU-CUE-4, 5)', () => {
    for (const zone of ['head', 'body']) {
      expect(mapped(hit('bot-02', zone))).toEqual({
        kind: 'cue',
        cue: { sound: 'hit-confirm', priority: 2, source: null, tick: 6 },
      });
    }
  });

  it('a hit on the player is player-damage, priority 3, also when armour took it all (T-AU-CUE-6)', () => {
    const armoured = { ...hit('player'), damage: 20, absorbed: 20 };
    for (const e of [hit('player'), armoured]) {
      expect(mapped(e)).toEqual({
        kind: 'cue',
        cue: { sound: 'player-damage', priority: 3, source: null, tick: 6 },
      });
    }
  });
});

describe('EntityKilled (BR-AU-CUE-06, 07)', () => {
  const killed = (targetId: string) => ({
    type: 'EntityKilled',
    tick: 9,
    targetId,
    killerId: 'player',
    headshot: false,
  });
  const roster: RosterEntry[] = [
    { id: 'bot-01', pos: { x: 5, y: 0, z: 5 } },
    { id: 'bot-02', pos: { x: -5, y: 0, z: 1 } },
  ];

  it('a bot found in the roster gives enemy-death at its position (T-AU-CUE-7)', () => {
    expect(mapped(killed('bot-02'), roster)).toEqual({
      kind: 'cue',
      cue: { sound: 'enemy-death', priority: 1, source: { x: -5, y: 0, z: 1 }, tick: 9 },
    });
  });

  it('the player, an id not in the roster or an empty roster give no cue (T-AU-CUE-8)', () => {
    expect(mapped(killed('player'), roster).kind).toBe('none');
    expect(mapped(killed('bot-99'), roster).kind).toBe('none');
    expect(mapped(killed('bot-01'), []).kind).toBe('none');
  });

  it('the roster is asked only for an EntityKilled event', () => {
    let asked = 0;
    const ask = (): readonly RosterEntry[] => {
      asked += 1;
      return roster;
    };
    mapEvent(snap(shot('player', 'pistol')), ask);
    mapEvent(snap(hit('bot-01')), ask);
    expect(asked).toBe(0);
    mapEvent(snap(killed('bot-01')), ask);
    expect(asked).toBe(1);
  });

  it('scans at most 64 roster entries', () => {
    const long: RosterEntry[] = [];
    for (let i = 0; i < 70; i++) long.push({ id: `bot-${i}`, pos: P });
    expect(mapped(killed('bot-63'), long).kind).toBe('cue');
    expect(mapped(killed('bot-64'), long).kind).toBe('none');
  });
});

describe('the other events (BR-AU-CUE-08 to 11)', () => {
  it('own footstep is an own cue of priority 0, another entity is a world cue (T-AU-CUE-9)', () => {
    const step = (entityId: string) => ({ type: 'Footstep', tick: 3, entityId, pos: P });
    expect(mapped(step('player'))).toEqual({
      kind: 'cue',
      cue: { sound: 'footstep', priority: 0, source: null, tick: 3 },
    });
    expect(mapped(step('bot-04'))).toEqual({
      kind: 'cue',
      cue: { sound: 'footstep', priority: 0, source: P, tick: 3 },
    });
  });

  it('only the player reload-start gives reload (T-AU-CUE-10, 11)', () => {
    const weapon = (entityId: string, kind: string) => ({ type: 'WeaponEvent', tick: 4, entityId, kind });
    expect(mapped(weapon('player', 'reload-start'))).toEqual({
      kind: 'cue',
      cue: { sound: 'reload', priority: 1, source: null, tick: 4 },
    });
    for (const kind of ['reload-end', 'switch', 'empty']) expect(mapped(weapon('player', kind)).kind).toBe('none');
    expect(mapped(weapon('bot-01', 'reload-start')).kind).toBe('none');
  });

  it('RoundEnded gives victory or defeat, priority 3 (T-AU-CUE-12)', () => {
    const ended = (result: string) => ({ type: 'RoundEnded', tick: 800, result, reason: 'all-bots-down' });
    expect(mapped(ended('Victory'))).toEqual({
      kind: 'cue',
      cue: { sound: 'victory', priority: 3, source: null, tick: 800 },
    });
    expect(mapped(ended('Defeat'))).toEqual({
      kind: 'cue',
      cue: { sound: 'defeat', priority: 3, source: null, tick: 800 },
    });
  });

  it('impact, noise, bot state and phase events give no cue (T-AU-CUE-13)', () => {
    const silent = [
      { type: 'ShotImpact', tick: 1, shotId: 1, point: P, normal: DIR },
      { type: 'NoiseEmitted', tick: 1, sourceId: 'player', pos: P, radius: 35 },
      { type: 'BotStateChanged', tick: 1, botId: 'bot-01', from: 'Patrol', to: 'Engage' },
      { type: 'RoundPhaseChanged', tick: 1, phase: 'Combat' },
    ];
    for (const e of silent) {
      expect(isSimEvent(e)).toBe(true);
      expect(snapshotEvent(e)).toEqual({ type: 'ignored' });
      expect(mapped(e).kind).toBe('none');
    }
  });

  it('the mapping is deterministic and frozen (T-AU-CUE-14)', () => {
    const a = mapped(shot('bot-01', 'pistol'));
    const b = mapped(shot('bot-01', 'pistol'));
    expect(a).toEqual(b);
    expect(Object.isFrozen(a)).toBe(true);
    expect(Object.isFrozen(snapshotEvent(shot('player', 'pistol')))).toBe(true);
  });
});

describe('snapshotEvent is total and reads each used field once (T-AU-100, T-AU-101)', () => {
  it('rejects anything isSimEvent rejects', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    for (const v of [null, undefined, 5, 'x', {}, [], proxy, { type: 'ShotFired' }, { ...shot('player', 'pistol'), tick: -1 }]) {
      expect(snapshotEvent(v)).toBeNull();
    }
  });

  it('a getter that flips after the guard cannot produce a mixed snapshot', () => {
    function flipping(key: string, first: unknown, second: unknown): Record<string, unknown> {
      const event: Record<string, unknown> = { ...shot('player', 'pistol') };
      let n = 0;
      Object.defineProperty(event, key, {
        enumerable: true,
        get() {
          n += 1;
          return n === 1 ? first : second;
        },
      });
      return event;
    }
    const hostileText = {
      toString() {
        throw new Error('no');
      },
    };
    // The first read is isSimEvent's. The snapshot's own read sees the second answer and judges it.
    expect(snapshotEvent(flipping('type', 'ShotFired', 'Footstep'))).toBeNull();
    expect(snapshotEvent(flipping('type', 'ShotFired', 'Bogus'))).toBeNull();
    const ended = { type: 'RoundEnded', tick: 1, result: 'Victory', reason: 'x' };
    let reads = 0;
    Object.defineProperty(ended, 'result', {
      get() {
        reads += 1;
        return reads === 1 ? 'Victory' : 'Draw';
      },
    });
    expect(snapshotEvent(ended)).toBeNull();
    expect(snapshotEvent(flipping('weaponId', 'pistol', hostileText))).toBeNull();
    expect(snapshotEvent(flipping('shooterId', 'player', ''))).toBeNull();
    expect(snapshotEvent(flipping('tick', 5, -1))).toBeNull();
    expect(snapshotEvent(flipping('origin', P, { x: NaN, y: 0, z: 0 }))).toBeNull();
  });

  it('the snapshot reads each field once after the guard (counted accessor)', () => {
    const counts: Record<string, number> = {};
    const event: Record<string, unknown> = {};
    const fields = shot('player', 'pistol') as Record<string, unknown>;
    for (const key of Object.keys(fields)) {
      const value = fields[key];
      Object.defineProperty(event, key, {
        enumerable: true,
        get() {
          counts[key] = (counts[key] ?? 0) + 1;
          return value;
        },
      });
    }
    expect(snapshotEvent(event)).not.toBeNull();
    // one read by isSimEvent plus one by the snapshot, never three
    for (const key of ['type', 'tick', 'shooterId', 'weaponId', 'origin']) {
      expect(counts[key]).toBe(2);
    }
  });

  it('ids over 64 units, a 1 MB weaponId and a throwing getter are skipped', () => {
    expect(snapshotEvent(shot('x'.repeat(65), 'pistol'))).toBeNull();
    expect(snapshotEvent(shot('player', 'w'.repeat(1_000_000)))).toBeNull();
    const thrower = { ...shot('player', 'pistol') };
    Object.defineProperty(thrower, 'weaponId', {
      get() {
        throw new Error('no');
      },
    });
    expect(snapshotEvent(thrower)).toBeNull();
  });
});

describe('the view memo (T-AU-121)', () => {
  const view = {
    player: { eye: { x: 0, y: 1.65, z: 0 }, yawDeg: 90 },
    bots: [
      { id: 'bot-01', pos: { x: 3, y: 0, z: 4 }, alive: false },
      { id: 7, pos: P },
      { id: 'bot-02', pos: { x: NaN, y: 0, z: 0 } },
      null,
      { id: 'bot-03', pos: { x: 1, y: 0, z: 1 } },
    ],
  };

  it('keeps dead bots and skips malformed entries', () => {
    expect(rosterFrom(view).map((e) => e.id)).toEqual(['bot-01', 'bot-03']);
  });

  it('reads view.player and view.bots at most once per memo, however often it is asked', () => {
    let playerReads = 0;
    let botReads = 0;
    const counted = {
      get player() {
        playerReads += 1;
        return view.player;
      },
      get bots() {
        botReads += 1;
        return view.bots;
      },
    };
    const memo = createViewMemo(counted);
    for (let i = 0; i < 5; i++) {
      memo.listener();
      memo.roster();
    }
    expect(playerReads).toBe(1);
    expect(botReads).toBe(1);
  });

  it('is lazy: nothing is read until asked', () => {
    let reads = 0;
    createViewMemo({
      get player() {
        reads += 1;
        return null;
      },
    });
    expect(reads).toBe(0);
  });

  it('a hostile view gives a null listener and an empty roster, never a throw', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    for (const hostile of [null, undefined, 5, proxy, { player: null, bots: 5 }, { bots: { length: 1e9 } }]) {
      const memo = createViewMemo(hostile);
      expect(memo.listener()).toBeNull();
      expect(memo.roster()).toEqual([]);
    }
  });

  it('a proxy bots list with length 1e9 reads at most 64 entries', () => {
    let reads = 0;
    const bots = new Proxy([] as unknown[], {
      get(target, key, receiver) {
        if (key === 'length') return 1e9;
        reads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    expect(rosterFrom({ bots })).toEqual([]);
    expect(reads).toBeLessThanOrEqual(64);
  });
});
