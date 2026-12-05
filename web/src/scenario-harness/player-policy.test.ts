// Tests of player-policy.ts (BR-SH-09 to BR-SH-12; T-SH-09b to T-SH-12).

import { describe, expect, it } from 'vitest';
import type { GameView } from '../round-engine/index';
import { NEUTRAL_INPUT, createRng, normalizeSimInput } from '../sim-core/index';
import type { SimInput } from '../sim-core/index';
import type { PolicyContext } from './harness-config';
import { hunter, idleLocked, shortestArcDeg, walkLoop } from './player-policy';
import { runScenario } from './run-scenario';

function context(over: Partial<PolicyContext> & { view?: unknown } = {}): PolicyContext {
  const view = over.view ?? { phase: 'Combat', bots: [], player: { yawDeg: 0, pitchDeg: 0, pos: { x: 0, y: 0, z: 0 }, eye: { x: 0, y: 1.65, z: 0 } } };
  return {
    view: view as GameView,
    previous: view as GameView,
    step: 0,
    round: 0,
    roundStep: 0,
    combatTick: 0,
    rng: createRng(1),
    ...over,
  } as PolicyContext;
}

describe('idleLocked (T-SH-10)', () => {
  it('returns the neutral input with the pointer locked', () => {
    const frame = idleLocked()(context());
    expect(frame).toEqual({ ...NEUTRAL_INPUT, pointerLocked: true });
    expect(normalizeSimInput(frame)).toEqual(frame);
    expect(Object.isFrozen(frame)).toBe(true);
  });
});

describe('walkLoop (T-SH-11)', () => {
  const frames = (round: number, ticks: number): SimInput[] => {
    const policy = walkLoop();
    const rng = createRng(7).fork('policy:' + round);
    const out: SimInput[] = [];
    for (let t = 0; t < ticks; t++) out.push(policy(context({ combatTick: t, rng })));
    return out;
  };

  it('is the same function of the same round and differs between rounds', () => {
    expect(frames(0, 400)).toEqual(frames(0, 400));
    expect(frames(0, 400)).not.toEqual(frames(1, 400));
  });

  it('walks forward 120 ticks then pauses 120, strafes in a period of 360, never fires', () => {
    const f = frames(0, 720);
    expect(f.slice(0, 120).every((x) => x.moveForward === 1)).toBe(true);
    expect(f.slice(120, 240).every((x) => x.moveForward === 0)).toBe(true);
    expect(f[240]?.moveForward).toBe(1);
    expect(f.map((x) => x.moveRight).slice(0, 360)).toContain(1);
    expect(f.map((x) => x.moveRight).slice(0, 360)).toContain(-1);
    expect(f[0]?.moveRight).toBe(f[360]?.moveRight);
    expect(f.every((x) => !x.fireHeld && !x.firePressed && x.pointerLocked)).toBe(true);
  });

  it('draws a look impulse every 90 ticks and none in between', () => {
    const f = frames(0, 400);
    for (let t = 0; t < f.length; t++) {
      if (t % 90 !== 0) expect(f[t]?.lookDeltaX).toBe(0);
    }
    expect(f.filter((x) => x.lookDeltaX !== 0).length).toBeGreaterThan(0);
  });

  it('only holds the lock outside Combat', () => {
    const idle = walkLoop()(context({ view: { phase: 'Countdown' } }));
    expect(idle).toEqual({ ...NEUTRAL_INPUT, pointerLocked: true });
  });
});

describe('shortestArcDeg', () => {
  it('maps any angle into [-180, 180)', () => {
    expect(shortestArcDeg(190)).toBe(-170);
    expect(shortestArcDeg(-190)).toBe(170);
    expect(shortestArcDeg(180)).toBe(-180);
    expect(shortestArcDeg(0)).toBe(0);
    expect(shortestArcDeg(720 + 5)).toBe(5);
  });
});

describe('hunter (T-SH-12)', () => {
  const player = (yaw: number): unknown => ({ yawDeg: yaw, pitchDeg: 0, pos: { x: 0, y: 0, z: 0 }, eye: { x: 0, y: 1.65, z: 0 } });
  const bots = [{ alive: true, pos: { x: 0, y: 0, z: -10 } }];

  it('calibrates from the yaw change of its first two Combat ticks', () => {
    const policy = hunter();
    expect(policy.calibration?.()).toBe('pending');
    const first = policy(context({ view: { phase: 'Combat', bots, player: player(0) } }));
    expect(first.lookDeltaX).toBe(100);
    // 100 counts turned the view by -10 degrees, so one count is 0.1 degree.
    const second = policy(context({ combatTick: 1, view: { phase: 'Combat', bots, player: player(-10) } }));
    expect(policy.calibration?.()).toBe('ok');
    expect(second.fireHeld).toBe(true);
    // The bot is straight ahead (yaw 0) and the view is at -10: turn +10 degrees, which is -100 counts.
    expect(second.lookDeltaX).toBeCloseTo(-100, 6);
  });

  it('reports a failed calibration when the view did not turn, and then idles', () => {
    const policy = hunter();
    policy(context({ view: { phase: 'Combat', bots, player: player(0) } }));
    const after = policy(context({ combatTick: 1, view: { phase: 'Combat', bots, player: player(0) } }));
    expect(policy.calibration?.()).toBe('failed');
    expect(after).toEqual({ ...NEUTRAL_INPUT, pointerLocked: true });
    const again = policy(context({ combatTick: 2, view: { phase: 'Combat', bots, player: player(0) } }));
    expect(again.fireHeld).toBe(false);
  });

  it('idles when no bot lives and outside Combat', () => {
    const policy = hunter();
    expect(policy(context({ view: { phase: 'Countdown' } })).fireHeld).toBe(false);
    policy(context({ view: { phase: 'Combat', bots: [], player: player(0) } }));
    const out = policy(context({ combatTick: 1, view: { phase: 'Combat', bots: [{ alive: false, pos: { x: 0, y: 0, z: -3 } }], player: player(-10) } }));
    expect(out.fireHeld).toBe(false);
  });

  it('calibrates on the real engine to a finite non-zero value within two Combat ticks', () => {
    let seen: string | undefined;
    const factory = (): ReturnType<typeof hunter> => {
      const policy = hunter();
      const wrapped = Object.assign((ctx: PolicyContext) => {
        const out = policy(ctx);
        seen = policy.calibration?.();
        return out;
      }, { calibration: () => policy.calibration?.() ?? 'pending' });
      return wrapped;
    };
    const result = runScenario({
      id: 'hunter-calibration', map: 'desert-compound', bots: 1, difficulty: 'easy', seed: 7,
      combatSeconds: 1, input: factory, continuation: 'stop',
    });
    expect(result.findings).toEqual([]);
    expect(seen).toBe('ok');
  }, 20_000);
});
