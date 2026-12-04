// Tests of the pure parts of the tick pipeline: the Countdown and AwaitingLock handlers, the owner
// lookup, the engine events, the relay array and assembleStep (BR-RE-18 to BR-RE-22, BR-RE-33,
// BR-RE-40, BR-RE-48, BR-RE-50; T-RE-18, T-RE-19, T-RE-20, T-RE-21, T-RE-135, T-RE-145;
// SDD-RE-12 to SDD-RE-14, SDD-RE-19). The Combat handler runs inside the engine tests.

import { describe, expect, it } from 'vitest';
import type { BotView } from '../bot-director/index';
import { StatsTracker } from '../match-stats/index';
import type { PlayerView } from '../player/index';
import { NEUTRAL_INPUT, isSimEvent } from '../sim-core/index';
import type { SimEvent } from '../sim-core/index';
import { buildView } from './game-view';
import type { GameView } from './game-view';
import type { RoundParts } from './round-parts';
import {
  assembleStep,
  awaitingStep,
  countdownStep,
  findOwner,
  joinEvents,
  ownEvents,
  runPhase,
} from './tick-pipeline';
import type { PhaseOutcome } from './tick-pipeline';

const LOCKED = Object.freeze({ ...NEUTRAL_INPUT, pointerLocked: true });
const ZERO = Object.freeze({ x: 0, y: 0, z: 0 });
const UNIT = Object.freeze({ x: 0, y: 0, z: -1 });
const SESSION = Object.freeze({ won: 0, lost: 0 });
const PLAYER = Object.freeze({ id: 'player' }) as unknown as PlayerView;
const BOTS: readonly BotView[] = Object.freeze([]);

function shotFired(shotId: number, shooterId: string): SimEvent {
  return Object.freeze({
    type: 'ShotFired' as const,
    tick: 5,
    shotId,
    shooterId,
    weaponId: 'assault-rifle',
    origin: ZERO,
    dir: UNIT,
  });
}

function currentView(): GameView {
  const stats = new StatsTracker(SESSION).round();
  return buildView(10, 'Combat', 0, 500, 10_800, 'desert-compound', PLAYER, BOTS, 3, stats, SESSION);
}

// assembleStep reads only parts.stats, so a parts object with a real tracker is enough.
function partsWith(stats: StatsTracker): RoundParts {
  return { stats } as unknown as RoundParts;
}

function outcome(overrides: Partial<PhaseOutcome>): PhaseOutcome {
  return {
    trigger: 'none',
    countdownTicks: 0,
    timerTicks: 500,
    a: [],
    b: [],
    end: null,
    combat: null,
    ...overrides,
  };
}

describe('countdownStep (BR-RE-18, BR-RE-20, T-RE-18, T-RE-20)', () => {
  it('steps 1 to 179 change only the counter and read no input', () => {
    for (let left = 180; left > 1; left--) {
      const out = countdownStep(left, 999, undefined);
      expect(out.trigger).toBe('none');
      expect(out.countdownTicks).toBe(left - 1);
      expect(out.timerTicks).toBe(999);
      expect(out.a).toEqual([]);
      expect(out.b).toEqual([]);
      expect(out.end).toBeNull();
      expect(out.combat).toBeNull();
    }
  });

  it('the 180th step decides from pointerLocked: true is locked, anything else is open', () => {
    expect(countdownStep(1, 10, LOCKED).trigger).toBe('countdown-locked');
    expect(countdownStep(1, 10, NEUTRAL_INPUT).trigger).toBe('countdown-open');
    for (const bad of [undefined, null, 5, 'x', { pointerLocked: 'yes' }, { pointerLocked: 1 }, []]) {
      expect(countdownStep(1, 10, bad).trigger).toBe('countdown-open');
    }
    expect(countdownStep(1, 10, LOCKED).countdownTicks).toBe(0);
  });
});

describe('awaitingStep (BR-RE-21, T-RE-21)', () => {
  it('moves only on a locked input and changes nothing else', () => {
    expect(awaitingStep(0, 700, NEUTRAL_INPUT).trigger).toBe('none');
    expect(awaitingStep(0, 700, LOCKED).trigger).toBe('locked');
    expect(awaitingStep(0, 700, undefined).trigger).toBe('none');
    expect(awaitingStep(0, 700, LOCKED).timerTicks).toBe(700);
    expect(awaitingStep(0, 700, LOCKED).combat).toBeNull();
  });
});

describe('runPhase case Ended (SDD-RE-14)', () => {
  it('returns a quiet outcome and reads nothing: no parts are needed', () => {
    const out = runPhase(
      partsWith(new StatsTracker(SESSION)),
      {} as never,
      {} as never,
      'Ended',
      9,
      0,
      123,
      undefined,
    );
    expect(out).toEqual(outcome({ timerTicks: 123 }));
  });
});

describe('findOwner (SDD-RE-12, BR-RE-33, T-RE-135)', () => {
  it('returns the shooterId of the bot ShotFired with the same shot id', () => {
    const a = [shotFired(0, 'player'), shotFired(1, 'bot-02'), shotFired(2, 'bot-01')];
    expect(findOwner(a, 1)).toBe('bot-02');
    expect(findOwner(a, 2)).toBe('bot-01');
  });

  it('never takes the player as owner and returns null for no match', () => {
    const a = [shotFired(0, 'player'), shotFired(1, 'bot-02')];
    expect(findOwner(a, 0)).toBeNull();
    expect(findOwner(a, 7)).toBeNull();
    expect(findOwner([], 0)).toBeNull();
  });

  it('skips events of other types and a player event with the same id', () => {
    const noise: SimEvent = Object.freeze({
      type: 'NoiseEmitted' as const,
      tick: 5,
      sourceId: 'player',
      pos: ZERO,
      radius: 35,
    });
    const a = [noise, shotFired(3, 'player'), shotFired(3, 'bot-09')];
    expect(findOwner(a, 3)).toBe('bot-09');
  });

  it('two bots with different shots in one tick resolve to their own owners', () => {
    const a = [shotFired(4, 'bot-01'), shotFired(5, 'bot-03')];
    expect([findOwner(a, 4), findOwner(a, 5)]).toEqual(['bot-01', 'bot-03']);
  });
});

describe('ownEvents and joinEvents (BR-RE-52, BR-RE-48, BR-RE-40)', () => {
  it('has no event for a step without a phase change and without an end', () => {
    expect(ownEvents(5, 'Combat', 'Combat', null)).toEqual([]);
  });

  it('has the phase event for a move and the ended event before the Ended phase event', () => {
    expect(ownEvents(179, 'Countdown', 'Combat', null)).toEqual([
      { type: 'RoundPhaseChanged', tick: 179, phase: 'Combat' },
    ]);
    const end = { result: 'Victory', reason: 'All enemies down' } as const;
    const own = ownEvents(300, 'Combat', 'Ended', end);
    expect(own).toEqual([
      { type: 'RoundEnded', tick: 300, result: 'Victory', reason: 'All enemies down' },
      { type: 'RoundPhaseChanged', tick: 300, phase: 'Ended' },
    ]);
    for (const e of own) expect(isSimEvent(e)).toBe(true);
  });

  it('joinEvents is a fresh array with A, then B, then E, keeping the same event objects', () => {
    const a = [shotFired(0, 'bot-01')];
    const b = [shotFired(1, 'bot-02')];
    const e = ownEvents(1, 'Countdown', 'Combat', null);
    const joined = joinEvents(a, b, e);
    expect(joined).toHaveLength(3);
    expect(joined[0]).toBe(a[0]);
    expect(joined[1]).toBe(b[0]);
    expect(joined[2]).toBe(e[0]);
    expect(joinEvents([], [], [])).toEqual([]);
    expect(joinEvents(a, b, e)).not.toBe(joinEvents(a, b, e));
  });
});

describe('assembleStep (SDD-RE-19, AM-SDD-RE-12, T-RE-145)', () => {
  it('a Countdown step builds the next view from the current parts and relays nothing', () => {
    const stats = new StatsTracker(SESSION);
    const current = currentView();
    const step = assembleStep(
      partsWith(stats),
      'desert-compound',
      10_800,
      12,
      'Countdown',
      outcome({ countdownTicks: 167, timerTicks: 10_800 }),
      current,
    );
    expect(step.tick).toBe(13);
    expect(step.phase).toBe('Countdown');
    expect(step.view.tick).toBe(13);
    expect(step.view.countdownSec).toBe(3);
    expect(step.view.player).toBe(current.player);
    expect(step.view.bots).toBe(current.bots);
    expect(step.view.stats).toBe(current.stats);
    expect(step.view.session).toBe(current.session);
    expect(step.finished).toBeNull();
    expect(step.relay).toEqual([]);
    expect(step.timerTicks).toBe(10_800);
  });

  it('the 180th step moves to Combat with the phase event and a zero countdown', () => {
    const step = assembleStep(
      partsWith(new StatsTracker(SESSION)),
      'desert-compound',
      10_800,
      179,
      'Countdown',
      outcome({ trigger: 'countdown-locked', countdownTicks: 0, timerTicks: 10_800 }),
      currentView(),
    );
    expect(step.phase).toBe('Combat');
    expect(step.view.countdownSec).toBe(0);
    expect(step.relay).toEqual([{ type: 'RoundPhaseChanged', tick: 179, phase: 'Combat' }]);
  });

  it('a Combat step that continues decrements the timer once and counts nothing', () => {
    const stats = new StatsTracker(SESSION);
    const a = [shotFired(0, 'player')];
    const step = assembleStep(
      partsWith(stats),
      'desert-compound',
      10_800,
      200,
      'Combat',
      outcome({
        timerTicks: 500,
        a,
        combat: { enemies: 2, player: PLAYER, bots: BOTS },
      }),
      currentView(),
    );
    expect(step.timerTicks).toBe(499);
    expect(step.view.timer.remainingTicks).toBe(499);
    expect(step.view.enemiesRemaining).toBe(2);
    expect(step.view.stats.shotsFired).toBe(1);
    expect(step.view.session).toEqual(SESSION);
    expect(step.finished).toBeNull();
    expect(step.relay).toEqual(a);
  });

  it('an ending step keeps the timer, counts the round once and builds the result', () => {
    const stats = new StatsTracker({ won: 2, lost: 3 });
    const end = { result: 'Victory', reason: 'All enemies down' } as const;
    const step = assembleStep(
      partsWith(stats),
      'desert-compound',
      10_800,
      400,
      'Combat',
      outcome({
        trigger: 'ended',
        timerTicks: 9_000,
        end,
        combat: { enemies: 0, player: PLAYER, bots: BOTS },
      }),
      currentView(),
    );
    expect(step.phase).toBe('Ended');
    expect(step.timerTicks).toBe(9_000);
    expect(step.finished).toMatchObject({
      result: 'Victory',
      reason: 'All enemies down',
      enemiesRemaining: 0,
      durationTicks: 1_800,
      durationSec: 30,
      endedAtTick: 400,
      session: { won: 3, lost: 3 },
    });
    expect(step.view.session).toEqual({ won: 3, lost: 3 });
    expect(step.relay.map((e) => e.type)).toEqual(['RoundEnded', 'RoundPhaseChanged']);
    expect(Object.isFrozen(step)).toBe(true);
  });
});
