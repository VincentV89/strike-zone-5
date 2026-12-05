// Tests of round-config.ts: the helper block, the counters, the phase table and ROUND_CONFIG
// (BR-RE-16, BR-RE-19, BR-RE-25; T-RE-16, T-RE-127, T-RE-138, T-RE-144; SDD-RE-14, SDD-RE-20).

import { describe, expect, it } from 'vitest';
import { BotDirector } from '../bot-director/index';
import type { BotContext } from '../bot-director/index';
import { PLAYER_CONFIG } from '../player/index';
import { getQualityProfile } from '../quality-profile/index';
import { InvariantError, secondsToTicks } from '../sim-core/index';
import {
  PHASE_MOVES,
  ROUND_CONFIG,
  at,
  bump,
  fail,
  failAt,
  isBoundedNumber,
  isCounter,
  isObjectLike,
  nextPhase,
  readIndexed,
  readProp,
} from './round-config';
import type { Phase, Trigger } from './round-config';

const PHASES: readonly Phase[] = ['Countdown', 'AwaitingLock', 'Combat', 'Ended'];
const TRIGGERS: readonly Trigger[] = [
  'none',
  'countdown-locked',
  'countdown-open',
  'locked',
  'ended',
];
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

class WithGetter {
  get value(): number {
    return 5;
  }
}

function hostileValues(): readonly unknown[] {
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  return [
    undefined,
    null,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    'x',
    '1',
    true,
    5n,
    {},
    [],
    new Number(3),
    new WithGetter(),
    revoked.proxy,
    () => 1,
  ];
}

describe('round-engine helper block (the fifth text copy)', () => {
  it('fail throws InvariantError with the message and failAt adds a bounded integer only', () => {
    expect(() => fail('round: boom')).toThrow(InvariantError);
    expect(() => fail('round: boom')).toThrow('round: boom');
    expect(() => failAt('round: boom', 9)).toThrow('round: boom: 9');
    expect(() => failAt('round: boom', -1)).toThrow(/^round: boom$/);
    expect(() => failAt('round: boom', 0.5)).toThrow(/^round: boom$/);
  });

  it('at returns an element and throws the literal of vocabulary entry 11 for a missing one', () => {
    expect(at(['a', 'b'], 1)).toBe('b');
    expect(() => at([], 0)).toThrow('internal: index out of range');
    expect(() => at([], 0)).toThrow(InvariantError);
    expect(() => at([1, 2], 2)).toThrow('internal: index out of range');
  });

  it('readProp never throws and reads data, getters of classes and array lengths', () => {
    expect(readProp({ a: 1 }, 'a')).toBe(1);
    expect(readProp(new WithGetter(), 'value')).toBe(5);
    expect(readProp([1, 2], 'length')).toBe(2);
    expect(readProp({ length: 2 }, 'length')).toBeUndefined();
    for (const bad of [undefined, null, 1, 'x', true]) expect(readProp(bad, 'a')).toBeUndefined();
    const throwing = {
      get a(): number {
        throw new Error('no');
      },
    };
    expect(readProp(throwing, 'a')).toBeUndefined();
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(readProp(revoked.proxy, 'a')).toBeUndefined();
  });

  it('isBoundedNumber is an accept form', () => {
    expect(isBoundedNumber(0, 1)).toBe(true);
    expect(isBoundedNumber(1, 1)).toBe(true);
    expect(isBoundedNumber(1.0000001, 1)).toBe(false);
    expect(isBoundedNumber(Number.NaN, Number.MAX_VALUE)).toBe(false);
    expect(isBoundedNumber(Number.POSITIVE_INFINITY, Number.MAX_VALUE)).toBe(false);
    expect(isBoundedNumber(null, 1)).toBe(false);
  });
});

describe('round-engine counters (SDD-RE-20, T-RE-144)', () => {
  it('isCounter and bump give the same table as the match-stats copies', () => {
    for (const ok of [0, 1, 99, MAX_SAFE]) expect(isCounter(ok)).toBe(true);
    for (const no of [-1, -0.5, 1.5, MAX_SAFE + 1, 2 ** 53, ...hostileValues()]) {
      expect(isCounter(no)).toBe(false);
    }
    expect(bump(0)).toBe(1);
    expect(bump(MAX_SAFE - 2)).toBe(MAX_SAFE - 1);
    expect(bump(MAX_SAFE - 1)).toBe(MAX_SAFE);
    expect(bump(MAX_SAFE)).toBe(MAX_SAFE);
  });

  it('readIndexed reads one element through the key alias', () => {
    expect(readIndexed(['x', 'y'], 0)).toBe('x');
    expect(readIndexed(['x', 'y'], 2)).toBeUndefined();
    expect(readIndexed(null, 0)).toBeUndefined();
  });

  it('isObjectLike is true for objects and arrays and false for null and primitives', () => {
    expect(isObjectLike({})).toBe(true);
    expect(isObjectLike([])).toBe(true);
    expect(isObjectLike(null)).toBe(false);
    for (const v of [undefined, 1, 'x', true, 5n]) expect(isObjectLike(v)).toBe(false);
  });
});

describe('round-engine phase table (BR-RE-16, SDD-RE-14, T-RE-138)', () => {
  it('PHASE_MOVES has exactly the four literal rows and is frozen', () => {
    expect(PHASE_MOVES).toEqual([
      { from: 'Countdown', on: 'countdown-locked', to: 'Combat' },
      { from: 'Countdown', on: 'countdown-open', to: 'AwaitingLock' },
      { from: 'AwaitingLock', on: 'locked', to: 'Combat' },
      { from: 'Combat', on: 'ended', to: 'Ended' },
    ]);
    expect(Object.isFrozen(PHASE_MOVES)).toBe(true);
    for (const row of PHASE_MOVES) expect(Object.isFrozen(row)).toBe(true);
  });

  it('nextPhase over all 4 x 5 cells moves exactly four and keeps the phase in the other 16', () => {
    let moved = 0;
    let kept = 0;
    for (const from of PHASES) {
      for (const on of TRIGGERS) {
        const to = nextPhase(from, on);
        const row = PHASE_MOVES.find((m) => m.from === from && m.on === on);
        if (row === undefined) {
          expect(to).toBe(from);
          kept += 1;
        } else {
          expect(to).toBe(row.to);
          moved += 1;
        }
      }
    }
    expect(moved).toBe(4);
    expect(kept).toBe(16);
  });

  it('Ended has no outgoing move and an unknown trigger keeps the phase', () => {
    for (const on of TRIGGERS) expect(nextPhase('Ended', on)).toBe('Ended');
    expect(nextPhase('Combat', 'nope' as unknown as Trigger)).toBe('Combat');
  });
});

describe('ROUND_CONFIG (BR-RE-18, BR-RE-25, BR-RE-07)', () => {
  it('holds the values of the design and is frozen', () => {
    expect(Object.isFrozen(ROUND_CONFIG)).toBe(true);
    expect(ROUND_CONFIG.COUNTDOWN_TICKS).toBe(secondsToTicks(3));
    expect(ROUND_CONFIG.COUNTDOWN_TICKS).toBe(180);
    expect(ROUND_CONFIG.MAX_TICK).toBe(1_000_000_000);
    expect(ROUND_CONFIG.MAX_SHOTS_PER_TICK).toBe(4);
    expect(ROUND_CONFIG.MAX_DRAINED_SHOTS).toBe(64);
    expect(ROUND_CONFIG.PLAYER_ID).toBe(PLAYER_CONFIG.ENTITY_ID);
    expect([ROUND_CONFIG.SPAWN_STREAM, ROUND_CONFIG.PLAYER_STREAM, ROUND_CONFIG.BOT_STREAM]).toEqual([
      'player-spawn',
      'player',
      'bots',
    ]);
  });

  it('MAX_TICK agrees with the tick limit of bot-director: 1e9 is accepted, 1e9 + 1 is not', () => {
    const director = new BotDirector([], getQualityProfile('medium'));
    const ctx = (tick: number): BotContext => {
      // The director reads the context by shape; a bare object per part is enough for no bots.
      const parts = {
        world: {},
        nav: {},
        player: { id: 'player', alive: true, pos: { x: 0, y: 0, z: 0 }, height: 1.8, radius: 0.35 },
        noises: [],
        tick,
        log: { emit: () => undefined },
        nextShotId: () => 0,
      };
      return parts as unknown as BotContext;
    };
    director.step(ctx(ROUND_CONFIG.MAX_TICK));
    expect(director.counters().rejectedSteps).toBe(0);
    director.step(ctx(ROUND_CONFIG.MAX_TICK + 1));
    expect(director.counters().rejectedSteps).toBe(1);
  });
});
