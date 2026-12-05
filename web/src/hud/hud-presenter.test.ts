// Tests of hud-presenter.ts (BR-HUD-40 to BR-HUD-49, BR-HUD-45 to BR-HUD-48; T-HUD-40 to T-HUD-49,
// T-HUD-102, T-HUD-108, T-HUD-109, T-HUD-110, T-HUD-121, T-HUD-122). Fixtures live inside this
// file. The gate is driven by fake millisecond values; no clock is read.

import { describe, expect, it } from 'vitest';
import type { GameView, PlayerView, SimEvent, WeaponView } from '../round-engine/index';
import { HUD_CONFIG } from './hud-config';
import { HudPresenter } from './hud-presenter';
import type { HudFrame } from './hud-presenter';

const ZERO = Object.freeze({ x: 0, y: 0, z: 0 });
const INTERVAL = 1000 / HUD_CONFIG.UPDATE_HZ;

function cast<T>(value: unknown): T {
  return value as T;
}

function weapon(id: WeaponView['id'], magazine: number, reserve: number): WeaponView {
  return Object.freeze({ id, magazine, reserve, phase: 'ready', scoped: false });
}

interface Spec {
  readonly tick: number;
  readonly health?: number;
  readonly magazine?: number;
  readonly enemies?: number;
  readonly phase?: GameView['phase'];
}

function makeView(spec: Spec): GameView {
  const player: PlayerView = Object.freeze({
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
    health: spec.health ?? 100,
    armor: 100,
    alive: true,
    activeSlot: 1,
    weapons: Object.freeze([
      weapon('assault-rifle', spec.magazine ?? 30, 90),
      weapon('pistol', 12, 36),
      weapon('sniper', 5, 20),
    ] as const),
  });
  return Object.freeze({
    tick: spec.tick,
    phase: spec.phase ?? 'Combat',
    countdownSec: 0,
    timer: Object.freeze({ remainingTicks: 10800, remainingSec: 180, totalTicks: 10800, totalSec: 180 }),
    mapId: 'desert-compound',
    player,
    bots: Object.freeze([]),
    enemiesRemaining: spec.enemies ?? 5,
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
  });
}

function shotHit(tick: number, zone: 'head' | 'body'): SimEvent {
  return Object.freeze({ type: 'ShotHit', tick, shotId: 1, targetId: 'bot-01', zone, damage: 22, absorbed: 0 });
}

const NONE: readonly SimEvent[] = Object.freeze([]);

function frameOf(f: HudFrame | null): HudFrame {
  if (f === null) {
    throw new Error('expected a frame');
  }
  return f;
}

describe('HudPresenter: first call, unchanged model, changed model (BR-HUD-40, BR-HUD-45 to BR-HUD-47)', () => {
  it('returns a frame on the first call (T-HUD-40)', () => {
    const p = new HudPresenter();
    const frame = frameOf(p.present(makeView({ tick: 1 }), NONE, 0));
    expect(frame.model.health).toBe(100);
    expect(frame.announcement).toEqual({ seq: 0, key: null });
  });

  it('returns null while neither the model nor the announcement changed (T-HUD-45)', () => {
    const p = new HudPresenter();
    p.present(makeView({ tick: 1 }), NONE, 0);
    for (let i = 1; i <= 120; i += 1) {
      expect(p.present(makeView({ tick: 1 + i }), NONE, i * 17)).toBeNull();
    }
  });

  it('returns a change after a quiet period by the same call, with no frame of delay (T-HUD-46)', () => {
    const p = new HudPresenter();
    p.present(makeView({ tick: 1 }), NONE, 0);
    const frame = frameOf(p.present(makeView({ tick: 2, health: 80 }), NONE, 500));
    expect(frame.model.health).toBe(80);
  });

  it('holds a change inside the interval and returns it at the first call at or after the interval (T-HUD-47, T-HUD-44)', () => {
    const p = new HudPresenter();
    p.present(makeView({ tick: 1 }), NONE, 0);
    expect(p.present(makeView({ tick: 2, health: 80 }), NONE, 10)).toBeNull();
    expect(p.present(makeView({ tick: 3, health: 80 }), NONE, 20)).toBeNull();
    const frame = frameOf(p.present(makeView({ tick: 4, health: 80 }), NONE, INTERVAL));
    expect(frame.model.health).toBe(80);
    // The change is delivered once, then the presenter is quiet again.
    expect(p.present(makeView({ tick: 5, health: 80 }), NONE, 100)).toBeNull();
  });

  it('does not consume the interval for an unchanged model (T-HUD-44)', () => {
    const p = new HudPresenter();
    p.present(makeView({ tick: 1 }), NONE, 0);
    expect(p.present(makeView({ tick: 2 }), NONE, 5)).toBeNull();
    // A change at 6 ms is still held because the last commit was at 0, not at 5.
    expect(p.present(makeView({ tick: 3, health: 70 }), NONE, 6)).toBeNull();
    expect(frameOf(p.present(makeView({ tick: 4, health: 70 }), NONE, 34)).model.health).toBe(70);
  });

  it('never returns two equal consecutive frames (IV-HUD-8)', () => {
    const p = new HudPresenter();
    let previous: HudFrame | null = null;
    let returned = 0;
    for (let i = 0; i < 600; i += 1) {
      const f = p.present(makeView({ tick: i + 1, health: 100 - Math.floor(i / 7), magazine: 30 - (i % 30) }), NONE, i * (1000 / 60));
      if (f !== null) {
        if (previous !== null) {
          const modelChanged = JSON.stringify(f.model) !== JSON.stringify(previous.model);
          expect(modelChanged || f.announcement.seq !== previous.announcement.seq).toBe(true);
        }
        previous = f;
        returned += 1;
      }
    }
    expect(returned).toBeGreaterThan(50);
  });
});

describe('HudPresenter: events are reduced on every call (BR-HUD-48, T-HUD-48, T-HUD-122)', () => {
  it('shows a hit that arrived on a call the gate withheld (NC-HND-4)', () => {
    const p = new HudPresenter();
    expect(frameOf(p.present(makeView({ tick: 100 }), NONE, 0)).model.hit).toBe('none');
    // The hit arrives while the gate waits: no frame.
    expect(p.present(makeView({ tick: 101 }), [shotHit(100, 'body')], 5)).toBeNull();
    // The next due call, with no events, delivers it.
    const frame = frameOf(p.present(makeView({ tick: 102 }), NONE, 40));
    expect(frame.model.hit).toBe('body');
  });

  it('shows the marker for 14 view ticks through present and then clears it', () => {
    const p = new HudPresenter();
    p.present(makeView({ tick: 100 }), NONE, 0);
    let ms = 100;
    const seen: string[] = [];
    const first = p.present(makeView({ tick: 101 }), [shotHit(100, 'head')], ms);
    seen.push(frameOf(first).model.hit);
    for (let tick = 102; tick < 125; tick += 1) {
      ms += 40;
      const f = p.present(makeView({ tick }), NONE, ms);
      if (f !== null) {
        seen.push(f.model.hit);
      }
    }
    expect(seen).toEqual(['head', 'none']);
  });

  it('does not lose a hit that starts and ends between two committed frames', () => {
    const p = new HudPresenter();
    p.present(makeView({ tick: 1 }), NONE, 0);
    expect(p.present(makeView({ tick: 2 }), [shotHit(1, 'body')], 10)).toBeNull();
    // The marker lasts 14 view ticks, so a call 3 ticks later is still inside it.
    const frame = frameOf(p.present(makeView({ tick: 5 }), NONE, 40));
    expect(frame.model.hit).toBe('body');
  });
});

describe('HudPresenter: announcements (BR-HUD-55)', () => {
  it('delivers a rising edge with a new sequence number and key', () => {
    const p = new HudPresenter();
    expect(frameOf(p.present(makeView({ tick: 1 }), NONE, 0)).announcement).toEqual({ seq: 0, key: null });
    const frame = frameOf(p.present(makeView({ tick: 2, health: 20 }), NONE, 100));
    expect(frame.announcement).toEqual({ seq: 1, key: 'low-health' });
    expect(frame.model.lowHealth).toBe(true);
  });

  it('makes a frame dirty by a change of the sequence alone', () => {
    const p = new HudPresenter();
    p.present(makeView({ tick: 100 }), NONE, 0);
    // Same model content at tick 3: only the announcement sequence changes (a new round).
    const frame = frameOf(p.present(makeView({ tick: 3 }), NONE, 500));
    expect(frame.announcement.seq).toBe(1);
    expect(frame.model.health).toBe(100);
  });
});

describe('HudPresenter: a new round and reset (BR-HUD-49, T-HUD-49, T-HUD-115)', () => {
  it('clears the marker and returns a frame for a tick that went backwards, even inside the interval', () => {
    const p = new HudPresenter();
    p.present(makeView({ tick: 4999 }), NONE, 0);
    frameOf(p.present(makeView({ tick: 5000 }), [shotHit(4999, 'head')], 40));
    const restart = frameOf(p.present(makeView({ tick: 3 }), NONE, 45));
    expect(restart.model.hit).toBe('none');
    expect(restart.announcement.seq).toBe(1);
  });

  it('returns to empty on reset and keeps the sequence counter going (IV-HUD-7)', () => {
    const p = new HudPresenter();
    p.present(makeView({ tick: 1 }), NONE, 0);
    const low = frameOf(p.present(makeView({ tick: 2, health: 10 }), NONE, 100));
    expect(low.announcement.seq).toBe(1);
    p.reset();
    const after = frameOf(p.present(makeView({ tick: 3, health: 10 }), NONE, 100));
    // The alert that is already up after a reset is baseline, so no key; the counter is not reused.
    expect(after.announcement).toEqual({ seq: 1, key: null });
    const again = frameOf(p.present(makeView({ tick: 4, health: 100 }), NONE, 200));
    expect(again.announcement.seq).toBe(1);
  });

  it('gives a frame on the first call after reset even inside the interval', () => {
    const p = new HudPresenter();
    p.present(makeView({ tick: 1 }), NONE, 1000);
    p.reset();
    expect(p.present(makeView({ tick: 2 }), NONE, 1001)).not.toBeNull();
  });

  it('can be reset repeatedly and while empty', () => {
    const p = new HudPresenter();
    p.reset();
    p.reset();
    expect(p.present(makeView({ tick: 1 }), NONE, 0)).not.toBeNull();
  });
});

describe('HudPresenter: atomicity (SEC-HN-07, T-HUD-102, T-HUD-121)', () => {
  const history: readonly (readonly [Spec, readonly SimEvent[], number])[] = [
    [{ tick: 1 }, NONE, 0],
    [{ tick: 2, health: 60 }, [shotHit(1, 'head')], 50],
    [{ tick: 3, health: 20 }, NONE, 60],
    [{ tick: 4, health: 20, enemies: 1 }, NONE, 120],
    [{ tick: 5, health: 20, enemies: 1 }, [shotHit(4, 'body')], 130],
    [{ tick: 6, health: 20, enemies: 1 }, NONE, 200],
    [{ tick: 20, health: 20, enemies: 1 }, NONE, 400],
  ];

  function run(p: HudPresenter): (HudFrame | null)[] {
    return history.map(([spec, events, ms]) => p.present(makeView(spec), events, ms));
  }

  const BAD_CALLS: readonly (readonly [string, () => readonly [GameView, readonly SimEvent[]]])[] = [
    ['missing player', () => [cast<GameView>({ ...makeView({ tick: 2 }), player: undefined }), NONE]],
    ['missing timer', () => [cast<GameView>({ ...makeView({ tick: 2 }), timer: undefined }), NONE]],
    ['missing stats', () => [cast<GameView>({ ...makeView({ tick: 2 }), stats: undefined }), NONE]],
    [
      'throwing event type',
      () => [
        makeView({ tick: 2 }),
        cast<readonly SimEvent[]>([
          shotHit(1, 'head'),
          {
            get type(): string {
              throw new Error('boom');
            },
          },
        ]),
      ],
    ],
    [
      'throwing event tick',
      () => [
        makeView({ tick: 2 }),
        cast<readonly SimEvent[]>([
          {
            type: 'ShotHit',
            get tick(): number {
              throw new Error('boom');
            },
          },
        ]),
      ],
    ],
    ['missing events', () => [makeView({ tick: 2 }), cast<readonly SimEvent[]>(undefined)]],
  ];

  it('leaves the presenter as if the bad call never happened, at every throw site', () => {
    let evaluated = 0;
    for (const [label, build] of BAD_CALLS) {
      const clean = new HudPresenter();
      const faulted = new HudPresenter();
      // A shared prefix, then the bad call on one of them only.
      const prefix = history.slice(0, 2);
      for (const [spec, events, ms] of prefix) {
        clean.present(makeView(spec), events, ms);
        faulted.present(makeView(spec), events, ms);
      }
      const [view, events] = build();
      expect(() => faulted.present(view, events, 55), label).toThrow();
      const tail = history.slice(2);
      for (const [spec, events2, ms] of tail) {
        expect(faulted.present(makeView(spec), events2, ms), label).toEqual(
          clean.present(makeView(spec), events2, ms),
        );
      }
      evaluated += 1;
    }
    expect(evaluated).toBe(BAD_CALLS.length);
  });

  it('gives the same frames for two presenters that see the same history (no shared state, T-HUD-110)', () => {
    const a = new HudPresenter();
    const b = new HudPresenter();
    const fa = run(a);
    const fb = run(b);
    expect(fa).toEqual(fb);
    expect(fa.filter((f) => f !== null).length).toBeGreaterThan(2);
    // A third presenter is unaffected by what the first two did.
    const c = new HudPresenter();
    expect(c.present(makeView({ tick: 1 }), NONE, 0)).toEqual(fa[0]);
  });
});

describe('HudPresenter: no retention (IV-HUD-1, IV-HUD-10, T-HUD-108)', () => {
  it('returns a frozen frame of primitives that is not an input and holds no input reference', () => {
    const p = new HudPresenter();
    const view = makeView({ tick: 1 });
    const events: SimEvent[] = [shotHit(0, 'body')];
    const frame = frameOf(p.present(view, events, 0));
    expect(Object.isFrozen(frame)).toBe(true);
    expect(Object.isFrozen(frame.model)).toBe(true);
    expect(Object.isFrozen(frame.announcement)).toBe(true);
    expect(cast<unknown>(frame) === cast<unknown>(view)).toBe(false);
    for (const key of Object.keys(frame.model)) {
      const value: unknown = Reflect.get(frame.model, key);
      expect(value === null || typeof value !== 'object').toBe(true);
    }
    const before = JSON.stringify(frame);
    events.push(shotHit(1, 'head'));
    events.length = 0;
    expect(JSON.stringify(frame)).toBe(before);
  });

  it('does not write to the view or the events (frozen inputs, strict mode)', () => {
    const p = new HudPresenter();
    const view = makeView({ tick: 1 });
    const events: readonly SimEvent[] = Object.freeze([Object.freeze(shotHit(0, 'head'))]);
    const before = JSON.stringify([view, events]);
    p.present(view, events, 0);
    p.present(view, events, 100);
    expect(JSON.stringify([view, events])).toBe(before);
  });
});

describe('HudPresenter: hostile nowMs (T-HUD-109)', () => {
  it('never throws and treats a non-finite or non-number time as due', () => {
    const bad: readonly unknown[] = ['5', '100', null, undefined, true, false, [], {}, 10n, Number.NaN, Infinity, -Infinity];
    let evaluated = 0;
    for (const nowMs of bad) {
      const p = new HudPresenter();
      p.present(makeView({ tick: 1 }), NONE, 1000);
      // 1 ms later by the real clock, so only a not-a-number path can make this due.
      const frame = p.present(makeView({ tick: 2, health: 50 }), NONE, nowMs as number);
      expect(frame, String(nowMs)).not.toBeNull();
      evaluated += 1;
    }
    expect(evaluated).toBe(bad.length);
  });

  it('accepts -0 and 1e308 without throwing', () => {
    const p = new HudPresenter();
    expect(() => p.present(makeView({ tick: 1 }), NONE, -0)).not.toThrow();
    expect(() => p.present(makeView({ tick: 2, health: 5 }), NONE, 1e308)).not.toThrow();
  });

  it('forgets a non-finite stamp, so the next call is due', () => {
    const p = new HudPresenter();
    p.present(makeView({ tick: 1 }), NONE, Number.NaN);
    expect(p.present(makeView({ tick: 2, health: 5 }), NONE, 1)).not.toBeNull();
  });
});

describe('HudPresenter: a played round (scenario)', () => {
  it('commits at most 31 frames in any 1,000 ms window and ends on the final state', () => {
    const p = new HudPresenter();
    const commits: number[] = [];
    let last: HudFrame | null = null;
    // 20 seconds at 60 Hz: health falls, the magazine empties and refills, a hit lands every second.
    for (let i = 0; i < 1200; i += 1) {
      const tick = i + 1;
      const health = Math.max(1, 100 - Math.floor(i / 15));
      const magazine = 30 - (i % 31);
      const events = i % 60 === 30 ? [shotHit(tick - 1, i % 120 === 30 ? 'head' : 'body')] : NONE;
      const ms = (i * 1000) / 60;
      const f = p.present(makeView({ tick, health, magazine: Math.max(0, magazine), enemies: 5 }), events, ms);
      if (f !== null) {
        commits.push(ms);
        last = f;
      }
    }
    expect(commits.length).toBeGreaterThan(100);
    let worst = 0;
    for (let a = 0; a < commits.length; a += 1) {
      let n = 0;
      for (let b = a; b < commits.length && (commits[b] ?? 0) - (commits[a] ?? 0) <= 1000; b += 1) {
        n += 1;
      }
      worst = Math.max(worst, n);
    }
    expect(worst).toBeLessThanOrEqual(31);
    // After a quiet period the presenter delivers the final state.
    const final = p.present(makeView({ tick: 1300, health: 1, magazine: 0, enemies: 5 }), NONE, 100000);
    expect(last).not.toBeNull();
    const shown = frameOf(final);
    expect(shown.model.health).toBe(1);
    expect(shown.model.magazine).toBe(0);
    expect(shown.model.ammoPrompt).toBe('reload');
  });
});
