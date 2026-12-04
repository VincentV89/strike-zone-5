// Tests of hud-model.ts (BR-HUD-01 to BR-HUD-14; T-HUD-01 to T-HUD-16, T-HUD-100, T-HUD-109,
// T-HUD-112, T-HUD-116, T-HUD-117, T-HUD-123; amendments AM-SDD-HN-1, AM-SDD-HN-6, AM-SDD-HN-8).
// Fixtures live inside this file.

import { describe, expect, it } from 'vitest';
import type { GameView, PlayerView, WeaponView } from '../round-engine/index';
import { NO_HIT_MARKER } from './hit-marker';
import type { HitMarkerState } from './hit-marker';
import { hudModelEquals, selectHudModel } from './hud-model';
import type { HudModel } from './hud-model';

const ZERO = Object.freeze({ x: 0, y: 0, z: 0 });

function cast<T>(value: unknown): T {
  return value as T;
}

function weapon(
  id: WeaponView['id'],
  magazine: number,
  reserve: number,
  phase: WeaponView['phase'],
): WeaponView {
  return Object.freeze({ id, magazine, reserve, phase, scoped: false });
}

function makePlayer(patch: Partial<PlayerView>): PlayerView {
  return Object.freeze({
    id: 'player',
    pos: ZERO,
    eye: ZERO,
    velocity: ZERO,
    yawDeg: 0,
    pitchDeg: 0,
    recoilDeg: 0,
    dir: ZERO,
    fovDeg: 75,
    scoped: false,
    crouched: false,
    grounded: true,
    capsuleHeight: 1.8,
    health: 100,
    armor: 100,
    alive: true,
    activeSlot: 1,
    weapons: Object.freeze([
      weapon('assault-rifle', 30, 90, 'ready'),
      weapon('pistol', 12, 36, 'ready'),
      weapon('sniper', 5, 20, 'ready'),
    ] as const),
    ...patch,
  });
}

function makeView(patch: Partial<GameView>, playerPatch: Partial<PlayerView>): GameView {
  return Object.freeze({
    tick: 1,
    phase: 'Combat',
    countdownSec: 0,
    timer: Object.freeze({ remainingTicks: 10800, remainingSec: 180, totalTicks: 10800, totalSec: 180 }),
    mapId: 'desert-compound',
    player: makePlayer(playerPatch),
    bots: Object.freeze([]),
    enemiesRemaining: 5,
    stats: Object.freeze({
      kills: 0,
      deaths: 0,
      headshots: 0,
      shotsFired: 0,
      shotsHit: 0,
      accuracy: 0,
      damageDealt: 0,
      damageReceived: 0,
    }),
    session: Object.freeze({ won: 0, lost: 0 }),
    ...patch,
  });
}

function view(): GameView {
  return makeView({}, {});
}

function withPlayer(playerPatch: Partial<PlayerView>): GameView {
  return makeView({}, playerPatch);
}

function withWeapons(
  slot: PlayerView['activeSlot'],
  a: WeaponView,
  b: WeaponView,
  c: WeaponView,
): GameView {
  return makeView({}, { activeSlot: slot, weapons: Object.freeze([a, b, c] as const) });
}

const MODEL_KEYS: readonly string[] = [
  'visible',
  'timerText',
  'enemies',
  'kills',
  'lastEnemy',
  'health',
  'armor',
  'lowHealth',
  'weaponId',
  'activeSlot',
  'magazine',
  'reserve',
  'reloading',
  'ammoPrompt',
  'scoped',
  'crosshair',
  'scopeMask',
  'hit',
];

describe('selectHudModel: shape and purity (BR-HUD-01, BR-HUD-03, T-HUD-01, T-HUD-03, T-HUD-108)', () => {
  it('equals the call with the empty marker when the second argument is missing', () => {
    const v = view();
    expect(selectHudModel(v)).toEqual(selectHudModel(v, NO_HIT_MARKER));
    expect(selectHudModel(v, undefined)).toEqual(selectHudModel(v, NO_HIT_MARKER));
  });

  it('returns a fresh frozen flat object of primitives with the 18 fields', () => {
    const v = view();
    const a = selectHudModel(v);
    const b = selectHudModel(v);
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
    expect(Object.isFrozen(a)).toBe(true);
    expect(Object.keys(a).sort()).toEqual([...MODEL_KEYS].sort());
    for (const key of Object.keys(a)) {
      const value: unknown = Reflect.get(a, key);
      expect(value === null || typeof value !== 'object').toBe(true);
    }
  });

  it('does not mutate the view (frozen input, strict mode)', () => {
    const v = view();
    const before = JSON.stringify(v);
    selectHudModel(v, Object.freeze({ kind: 'head', untilTick: 50, lastTick: 1 }));
    expect(JSON.stringify(v)).toBe(before);
  });

  it('shows the first combat tick of a default round (all fields)', () => {
    expect(selectHudModel(view())).toEqual({
      visible: true,
      timerText: '3:00',
      enemies: 5,
      kills: 0,
      lastEnemy: false,
      health: 100,
      armor: 100,
      lowHealth: false,
      weaponId: 'assault-rifle',
      activeSlot: 1,
      magazine: 30,
      reserve: 90,
      reloading: false,
      ammoPrompt: 'none',
      scoped: false,
      crosshair: true,
      scopeMask: false,
      hit: 'none',
    });
  });
});

describe('selectHudModel: visibility (BR-HUD-02, T-HUD-02, IV-HUD-4)', () => {
  it('is hidden only in the Ended phase', () => {
    for (const phase of ['Countdown', 'AwaitingLock', 'Combat'] as const) {
      expect(selectHudModel(makeView({ phase }, {})).visible).toBe(true);
    }
    expect(selectHudModel(makeView({ phase: 'Ended' }, {})).visible).toBe(false);
  });

  it('treats an unknown phase as visible (BR-HUD-12)', () => {
    expect(selectHudModel(makeView(cast<Partial<GameView>>({ phase: 'Lobby' }), {})).visible).toBe(true);
  });

  it('turns every visual state off when not visible', () => {
    const v = makeView(
      { phase: 'Ended', enemiesRemaining: 1 },
      { health: 5, scoped: true },
    );
    const hit: HitMarkerState = Object.freeze({ kind: 'head', untilTick: 50, lastTick: 1 });
    const m = selectHudModel(v, hit);
    expect(m.visible).toBe(false);
    expect(m.crosshair).toBe(false);
    expect(m.scopeMask).toBe(false);
    expect(m.scoped).toBe(false);
    expect(m.lowHealth).toBe(false);
    expect(m.lastEnemy).toBe(false);
    expect(m.hit).toBe('none');
  });
});

describe('selectHudModel: health and armor (BR-HUD-04, BR-HUD-05, BR-HUD-06; T-HUD-04 to T-HUD-06)', () => {
  const CASES: readonly (readonly [number, number])[] = [
    [100, 100],
    [89, 89],
    [88.75, 89],
    [72.5, 73],
    [27.5, 28],
    [1, 1],
    [0.2, 1],
    [5e-324, 1],
    [0, 0],
    [-0, 0],
    [-3, 0],
    [Number.NaN, 0],
    [Infinity, 0],
    [-Infinity, 0],
    [1e21, 9999],
    [2 ** 53, 9999],
    [1e308, 9999],
    [9999.4, 9999],
  ];

  it('shows the ceiling of a positive value, never 0 for a positive value, and 0 otherwise', () => {
    let evaluated = 0;
    for (const [state, expected] of CASES) {
      const m = selectHudModel(withPlayer({ health: state, armor: state }));
      expect(Object.is(m.health, expected)).toBe(true);
      expect(Object.is(m.armor, expected)).toBe(true);
      evaluated += 1;
    }
    expect(evaluated).toBe(CASES.length);
  });

  it('shows 0 for a value that is not a number, without coercion (T-HUD-109)', () => {
    for (const bad of ['5', '100', null, undefined, true, [], [7], {}, 10n]) {
      const m = selectHudModel(withPlayer(cast<Partial<PlayerView>>({ health: bad, armor: bad })));
      expect(m.health).toBe(0);
      expect(m.armor).toBe(0);
    }
  });

  it('raises lowHealth below 30 for a living player (displayed value, BR-HUD-06)', () => {
    expect(selectHudModel(withPlayer({ health: 29 })).lowHealth).toBe(true);
    expect(selectHudModel(withPlayer({ health: 29.0001 })).lowHealth).toBe(false);
    expect(selectHudModel(withPlayer({ health: 30 })).lowHealth).toBe(false);
    expect(selectHudModel(withPlayer({ health: 0.5 })).lowHealth).toBe(true);
    expect(selectHudModel(withPlayer({ health: 0 })).lowHealth).toBe(true);
    expect(selectHudModel(withPlayer({ health: 10, alive: false })).lowHealth).toBe(false);
  });

  it('keeps the two vitals independent', () => {
    const m = selectHudModel(withPlayer({ health: 40, armor: 0 }));
    expect(m.health).toBe(40);
    expect(m.armor).toBe(0);
  });
});

describe('selectHudModel: weapon plate (BR-HUD-07, BR-HUD-10, BR-HUD-11, BR-HUD-12; T-HUD-07, T-HUD-10 to T-HUD-14)', () => {
  const RIFLE = weapon('assault-rifle', 30, 90, 'ready');
  const PISTOL = weapon('pistol', 12, 36, 'ready');
  const SNIPER = weapon('sniper', 5, 20, 'ready');

  it('follows the active slot', () => {
    const one = selectHudModel(withWeapons(1, RIFLE, PISTOL, SNIPER));
    const two = selectHudModel(withWeapons(2, RIFLE, PISTOL, SNIPER));
    const three = selectHudModel(withWeapons(3, RIFLE, PISTOL, SNIPER));
    expect([one.weaponId, one.activeSlot, one.magazine, one.reserve]).toEqual(['assault-rifle', 1, 30, 90]);
    expect([two.weaponId, two.activeSlot, two.magazine, two.reserve]).toEqual(['pistol', 2, 12, 36]);
    expect([three.weaponId, three.activeSlot, three.magazine, three.reserve]).toEqual(['sniper', 3, 5, 20]);
  });

  it('shows the state values while reloading (the criterion wins over the mockup dash)', () => {
    const m = selectHudModel(withWeapons(1, weapon('assault-rifle', 0, 90, 'reloading'), PISTOL, SNIPER));
    expect(m.reloading).toBe(true);
    expect(m.magazine).toBe(0);
    expect(m.reserve).toBe(90);
    expect(m.ammoPrompt).toBe('none');
  });

  it('does not count a drawing weapon as reloading', () => {
    const m = selectHudModel(withWeapons(1, weapon('assault-rifle', 30, 90, 'drawing'), PISTOL, SNIPER));
    expect(m.reloading).toBe(false);
  });

  it('prompts a reload for an empty magazine with reserve ammunition', () => {
    const m = selectHudModel(withWeapons(1, weapon('assault-rifle', 0, 90, 'ready'), PISTOL, SNIPER));
    expect(m.ammoPrompt).toBe('reload');
  });

  it('says no ammunition when magazine and reserve are both empty, also while reloading', () => {
    const ready = selectHudModel(withWeapons(1, weapon('assault-rifle', 0, 0, 'ready'), PISTOL, SNIPER));
    const reloading = selectHudModel(withWeapons(1, weapon('assault-rifle', 0, 0, 'reloading'), PISTOL, SNIPER));
    expect(ready.ammoPrompt).toBe('no-ammo');
    expect(reloading.ammoPrompt).toBe('no-ammo');
  });

  it('gives no prompt for a loaded magazine and for an empty reserve with a loaded magazine', () => {
    expect(selectHudModel(withWeapons(1, weapon('assault-rifle', 1, 0, 'ready'), PISTOL, SNIPER)).ammoPrompt).toBe('none');
  });

  it('floors counts, clamps them, and turns bad values into 0 (including -0)', () => {
    const m = selectHudModel(withWeapons(1, weapon('assault-rifle', 29.9, 1e21, 'ready'), PISTOL, SNIPER));
    expect(m.magazine).toBe(29);
    expect(m.reserve).toBe(9999);
    for (const bad of [-1, Number.NaN, Infinity, -Infinity, -0, '5', null, undefined, true, [], 10n]) {
      const bw = cast<WeaponView>({ id: 'assault-rifle', magazine: bad, reserve: bad, phase: 'ready' });
      const out = selectHudModel(withWeapons(1, bw, PISTOL, SNIPER));
      expect(Object.is(out.magazine, 0)).toBe(true);
      expect(Object.is(out.reserve, 0)).toBe(true);
    }
  });

  it('gives no weapon, no counts and no prompt for an unknown slot', () => {
    for (const slot of [0, 4, -1, 1.5, Number.NaN, Infinity, '1', null, undefined, {}, [], '__proto__']) {
      const m = selectHudModel(withPlayer(cast<Partial<PlayerView>>({ activeSlot: slot })));
      expect(m.weaponId).toBeNull();
      expect(m.activeSlot).toBeNull();
      expect(m.magazine).toBe(0);
      expect(m.reserve).toBe(0);
      expect(m.reloading).toBe(false);
      expect(m.ammoPrompt).toBe('none');
    }
  });

  it('treats an unknown weapon phase as not reloading', () => {
    const odd = cast<WeaponView>({ id: 'pistol', magazine: 3, reserve: 3, phase: 'jammed' });
    expect(selectHudModel(withWeapons(2, RIFLE, odd, SNIPER)).reloading).toBe(false);
  });

  it('passes an unknown weapon id through as data; the label function owns the text', () => {
    const odd = cast<WeaponView>({ id: '__proto__', magazine: 3, reserve: 3, phase: 'ready' });
    expect(selectHudModel(withWeapons(2, RIFLE, odd, SNIPER)).weaponId).toBe('__proto__');
  });
});

describe('selectHudModel: scope and crosshair (BR-HUD-13, T-HUD-15, IV-HUD-4)', () => {
  it('opens the mask and closes the crosshair while scoped', () => {
    const m = selectHudModel(withPlayer({ scoped: true }));
    expect(m.scoped).toBe(true);
    expect(m.scopeMask).toBe(true);
    expect(m.crosshair).toBe(false);
  });

  it('shows the crosshair and no mask while not scoped', () => {
    const m = selectHudModel(withPlayer({ scoped: false }));
    expect(m.scoped).toBe(false);
    expect(m.scopeMask).toBe(false);
    expect(m.crosshair).toBe(true);
  });

  it('never sets crosshair and scopeMask together, over every phase and scope value', () => {
    let evaluated = 0;
    for (const phase of ['Countdown', 'AwaitingLock', 'Combat', 'Ended'] as const) {
      for (const scoped of [true, false]) {
        const m = selectHudModel(makeView({ phase }, { scoped }));
        expect(m.crosshair && m.scopeMask).toBe(false);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(8);
  });

  it('counts only a strict true as scoped', () => {
    for (const odd of ['true', 1, {}, [], null, undefined]) {
      expect(selectHudModel(withPlayer(cast<Partial<PlayerView>>({ scoped: odd }))).scoped).toBe(false);
    }
  });
});

describe('selectHudModel: timer, enemies, kills (BR-HUD-08, BR-HUD-09; T-HUD-08, T-HUD-09, T-HUD-112, T-HUD-117)', () => {
  function withTimer(remainingSec: unknown): GameView {
    const timer = Object.freeze({ remainingTicks: 0, remainingSec: cast<number>(remainingSec), totalTicks: 0, totalSec: 0 });
    return makeView({ timer }, {});
  }

  it('formats the remaining seconds as M:SS', () => {
    expect(selectHudModel(withTimer(180)).timerText).toBe('3:00');
    expect(selectHudModel(withTimer(61)).timerText).toBe('1:01');
    expect(selectHudModel(withTimer(1)).timerText).toBe('0:01');
    expect(selectHudModel(withTimer(0)).timerText).toBe('0:00');
    expect(selectHudModel(withTimer(600)).timerText).toBe('10:00');
  });

  it('clamps the timer to 99:59 and gives 0:00 for a bad value', () => {
    expect(selectHudModel(withTimer(5999)).timerText).toBe('99:59');
    expect(selectHudModel(withTimer(6000)).timerText).toBe('99:59');
    for (const huge of [1e5, 1e21, 1e308, Number.MAX_VALUE]) {
      expect(selectHudModel(withTimer(huge)).timerText).toBe('99:59');
    }
    for (const bad of [Number.NaN, Infinity, -Infinity, -1, '180', null, undefined, true, [], 10n]) {
      expect(selectHudModel(withTimer(bad)).timerText).toBe('0:00');
    }
  });

  it('always gives printable ASCII of the shape digits colon two digits, at most 5 characters', () => {
    const corpus: unknown[] = [];
    for (let s = 0; s <= 600; s += 1) {
      corpus.push(s);
    }
    corpus.push(5999, 6000, 1e5, 1e21, 1e308, Infinity, Number.NaN, -1, '12', null);
    let evaluated = 0;
    for (const s of corpus) {
      const text = selectHudModel(withTimer(s)).timerText;
      expect(/^\d+:\d\d$/.test(text)).toBe(true);
      expect(text.length).toBeLessThanOrEqual(5);
      evaluated += 1;
    }
    expect(evaluated).toBe(611);
  });

  it('floors enemies and kills, flags the last enemy, and clamps (BR-HUD-09)', () => {
    const base = selectHudModel(makeView({ enemiesRemaining: 1 }, {}));
    expect(base.enemies).toBe(1);
    expect(base.lastEnemy).toBe(true);
    expect(selectHudModel(makeView({ enemiesRemaining: 2 }, {})).lastEnemy).toBe(false);
    expect(selectHudModel(makeView({ enemiesRemaining: 0 }, {})).lastEnemy).toBe(false);
    expect(selectHudModel(makeView({ enemiesRemaining: 3.9 }, {})).enemies).toBe(3);
    expect(selectHudModel(makeView({ enemiesRemaining: 1e21 }, {})).enemies).toBe(9999);
    for (const bad of [-2, Number.NaN, Infinity, '4', null, undefined]) {
      expect(selectHudModel(makeView(cast<Partial<GameView>>({ enemiesRemaining: bad }), {})).enemies).toBe(0);
    }
    const stats = Object.freeze({ kills: 7.8, deaths: 0, headshots: 0, shotsFired: 0, shotsHit: 0, accuracy: 0, damageDealt: 0, damageReceived: 0 });
    expect(selectHudModel(makeView({ stats }, {})).kills).toBe(7);
    const bigStats = Object.freeze({ ...stats, kills: 2 ** 53 });
    expect(selectHudModel(makeView({ stats: bigStats }, {})).kills).toBe(9999);
  });
});

describe('selectHudModel: hit marker (BR-HUD-20; T-HUD-30, T-HUD-125)', () => {
  const head: HitMarkerState = Object.freeze({ kind: 'head', untilTick: 115, lastTick: 101 });
  const body: HitMarkerState = Object.freeze({ kind: 'body', untilTick: 115, lastTick: 101 });

  it('shows the marker kind while the view tick is below untilTick', () => {
    expect(selectHudModel(makeView({ tick: 101 }, {}), head).hit).toBe('head');
    expect(selectHudModel(makeView({ tick: 114 }, {}), body).hit).toBe('body');
    expect(selectHudModel(makeView({ tick: 115 }, {}), body).hit).toBe('none');
  });

  it('shows nothing for the empty marker and for a bad tick', () => {
    expect(selectHudModel(view(), NO_HIT_MARKER).hit).toBe('none');
    expect(selectHudModel(makeView({ tick: Number.NaN }, {}), head).hit).toBe('none');
    expect(selectHudModel(makeView(cast<Partial<GameView>>({ tick: '101' }), {}), head).hit).toBe('none');
  });
});

describe('selectHudModel: a missing object is the one permitted throw (SEC-HN-06, D-HUD-14)', () => {
  it('throws a TypeError for a view without player, timer or stats', () => {
    expect(() => selectHudModel(cast<GameView>({ ...view(), player: undefined }))).toThrow(TypeError);
    expect(() => selectHudModel(cast<GameView>({ ...view(), timer: undefined }))).toThrow(TypeError);
    expect(() => selectHudModel(cast<GameView>({ ...view(), stats: undefined }))).toThrow(TypeError);
    expect(() => selectHudModel(cast<GameView>({ ...view(), player: null }))).toThrow(TypeError);
  });

  it('throws nothing for NaN, infinities and negative numbers in every numeric field (T-HUD-12)', () => {
    const odd: readonly number[] = [Number.NaN, Infinity, -Infinity, -1, -0, 1e308, -1e308];
    let evaluated = 0;
    for (const n of odd) {
      const v = makeView(
        { tick: n, enemiesRemaining: n, timer: Object.freeze({ remainingTicks: n, remainingSec: n, totalTicks: n, totalSec: n }) },
        { health: n, armor: n },
      );
      expect(() => selectHudModel(v)).not.toThrow();
      evaluated += 1;
    }
    expect(evaluated).toBe(odd.length);
  });
});

// A view of recording accessors: every property of the view, the player, the timer, the stats and
// the weapon views counts its reads in one log (T-HUD-100, T-HUD-116, NC-HND-7).
function recordingView(log: Record<string, number>): GameView {
  const tracked = (name: string, source: object): object => {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source)) {
      const value: unknown = Reflect.get(source, key);
      Object.defineProperty(out, key, {
        enumerable: true,
        get(): unknown {
          const label = `${name}.${key}`;
          log[label] = (log[label] ?? 0) + 1;
          return value;
        },
      });
    }
    return out;
  };
  const base = view();
  const weapons = base.player.weapons.map((w, i) => tracked(`weapon${i}`, w));
  const player = tracked('player', { ...base.player, weapons });
  return cast<GameView>(
    tracked('view', {
      ...base,
      player,
      timer: tracked('timer', base.timer),
      stats: tracked('stats', base.stats),
    }),
  );
}

describe('selectHudModel: the closed read set (SEC-HN-08, T-HUD-100, T-HUD-116)', () => {
  it('never reads bots, session, mapId, countdownSec or any position, direction or velocity', () => {
    const log: Record<string, number> = {};
    selectHudModel(recordingView(log));
    for (const forbidden of [
      'view.bots',
      'view.session',
      'view.mapId',
      'view.countdownSec',
      'player.pos',
      'player.eye',
      'player.dir',
      'player.velocity',
      'player.fovDeg',
      'player.capsuleHeight',
      'player.yawDeg',
      'player.pitchDeg',
      'player.recoilDeg',
      'player.id',
      'player.crouched',
      'player.grounded',
      'stats.deaths',
      'stats.headshots',
      'stats.accuracy',
      'timer.remainingTicks',
      'timer.totalTicks',
      'timer.totalSec',
    ]) {
      expect(log[forbidden] ?? 0).toBe(0);
    }
  });

  it('reads each used property exactly once per call and touches only the closed set', () => {
    const log: Record<string, number> = {};
    selectHudModel(recordingView(log));
    expect(Object.keys(log).sort()).toEqual(
      [
        'view.tick',
        'view.phase',
        'view.player',
        'view.timer',
        'view.enemiesRemaining',
        'view.stats',
        'player.health',
        'player.armor',
        'player.alive',
        'player.scoped',
        'player.activeSlot',
        'player.weapons',
        'timer.remainingSec',
        'stats.kills',
        'weapon0.id',
        'weapon0.magazine',
        'weapon0.reserve',
        'weapon0.phase',
      ].sort(),
    );
    for (const key of Object.keys(log)) {
      expect(log[key]).toBe(1);
    }
  });
});

describe('hudModelEquals (BR-HUD-14, T-HUD-16, T-HUD-123)', () => {
  const base: HudModel = selectHudModel(view());

  it('is true for a model and a copy, and false for a change of any single field', () => {
    expect(hudModelEquals(base, base)).toBe(true);
    expect(hudModelEquals(base, { ...base })).toBe(true);
    const changes: Record<string, unknown> = {
      visible: false,
      timerText: '2:59',
      enemies: 4,
      kills: 1,
      lastEnemy: true,
      health: 99,
      armor: 99,
      lowHealth: true,
      weaponId: 'pistol',
      activeSlot: 2,
      magazine: 29,
      reserve: 89,
      reloading: true,
      ammoPrompt: 'reload',
      scoped: true,
      crosshair: false,
      scopeMask: true,
      hit: 'head',
    };
    let evaluated = 0;
    for (const key of MODEL_KEYS) {
      const mutated = cast<HudModel>({ ...base, [key]: changes[key] });
      expect(hudModelEquals(base, mutated)).toBe(false);
      expect(hudModelEquals(mutated, base)).toBe(false);
      evaluated += 1;
    }
    expect(evaluated).toBe(18);
  });

  it('has a test-owned field list equal to the keys of a real model', () => {
    expect(Object.keys(base).sort()).toEqual([...MODEL_KEYS].sort());
    expect(MODEL_KEYS.length).toBe(18);
  });

  it('compares null fields too', () => {
    const none = selectHudModel(withPlayer(cast<Partial<PlayerView>>({ activeSlot: 9 })));
    expect(none.weaponId).toBeNull();
    expect(hudModelEquals(none, { ...none })).toBe(true);
    expect(hudModelEquals(none, base)).toBe(false);
  });
});
