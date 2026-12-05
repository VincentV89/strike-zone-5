// Tests of trace-digest.ts (BR-SH-47, BR-SH-50, BR-SH-51; T-SH-47, T-SH-50a to T-SH-50e).

import { describe, expect, it } from 'vitest';
import type { GameView, SimEvent } from '../round-engine/index';
import {
  FNV_OFFSET_BASIS,
  TraceDigest,
  firstEventMismatch,
  fnvText,
  valuesEqual,
} from './trace-digest';

function view(x: number, tick = 1): GameView {
  return {
    tick,
    phase: 'Combat',
    bots: [{ id: 'bot-01', state: 'Patrol', pos: { x, y: 0, z: 2 }, alive: true, health: 100, facing: { x: 0, y: 0, z: 1 } }],
    player: { pos: { x: 1, y: 0, z: 1 } },
  } as unknown as GameView;
}

const phase: SimEvent = { type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' };
const shot: SimEvent = {
  type: 'ShotFired', tick: 3, shotId: 0, shooterId: 'player', weaponId: 'pistol',
  origin: { x: 0, y: 1, z: 0 }, dir: { x: 0, y: 0, z: 1 },
};

describe('fnvText', () => {
  it('matches the published FNV-1a 32 vectors', () => {
    expect(fnvText(FNV_OFFSET_BASIS, '')).toBe(FNV_OFFSET_BASIS);
    expect(fnvText(FNV_OFFSET_BASIS, 'a')).toBe(0xe40c292c);
    expect(fnvText(FNV_OFFSET_BASIS, 'foobar')).toBe(0xbf9cf968);
  });
});

describe('TraceDigest', () => {
  it('is equal for equal steps and changes with one coordinate (T-SH-47)', () => {
    const a = new TraceDigest();
    const b = new TraceDigest();
    const c = new TraceDigest();
    for (const d of [a, b]) d.addStep(view(1), [phase]);
    c.addStep(view(1.0000000000000002), [phase]);
    expect(a.runValue()).toBe(b.runValue());
    expect(a.roundValue()).toBe(b.roundValue());
    expect(c.runValue()).not.toBe(a.runValue());
  });

  it('uses the exact text of numbers, so +0 and -0 differ', () => {
    const a = new TraceDigest();
    const b = new TraceDigest();
    a.addStep(view(0), []);
    b.addStep(view(-0), []);
    expect(a.runValue()).not.toBe(b.runValue());
  });

  it('keeps one digest per round and one for the run', () => {
    const d = new TraceDigest();
    d.addStep(view(1), [phase]);
    const first = d.endRound();
    expect(d.roundValue()).toBe(FNV_OFFSET_BASIS);
    d.addStep(view(1), [phase]);
    const second = d.endRound();
    expect(second).toBe(first);
    const other = new TraceDigest();
    other.addStep(view(1), [phase]);
    other.endRound();
    other.addStep(view(9), [phase]);
    other.endRound();
    expect(other.runValue()).not.toBe(d.runValue());
  });

  it('changes only the round digest of the round that changed', () => {
    const base = new TraceDigest();
    const changed = new TraceDigest();
    base.addStep(view(1), []);
    changed.addStep(view(1), []);
    const r1 = base.endRound();
    expect(changed.endRound()).toBe(r1);
    base.addStep(view(2), []);
    changed.addStep(view(3), []);
    expect(changed.endRound()).not.toBe(base.endRound());
  });

  it('folds event types and ticks', () => {
    const a = new TraceDigest();
    const b = new TraceDigest();
    a.addStep(view(1), [shot]);
    b.addStep(view(1), [{ ...shot, tick: 4 }]);
    expect(a.runValue()).not.toBe(b.runValue());
  });
});

describe('valuesEqual (T-SH-50a to T-SH-50e)', () => {
  it('compares numbers by Object.is', () => {
    expect(valuesEqual(0, -0, 0)).toBe(false);
    expect(valuesEqual(Number.NaN, Number.NaN, 0)).toBe(true);
    expect(valuesEqual(1, 1, 0)).toBe(true);
    expect(valuesEqual(1, '1', 0)).toBe(false);
  });

  it('ignores key order and rejects an extra field', () => {
    expect(valuesEqual({ a: 1, b: { x: 1, y: 2 } }, { b: { y: 2, x: 1 }, a: 1 }, 0)).toBe(true);
    expect(valuesEqual({ a: 1 }, { a: 1, b: 2 }, 0)).toBe(false);
    expect(valuesEqual({ a: 1, b: 2 }, { a: 1, c: 2 }, 0)).toBe(false);
  });

  it('rejects objects deeper than four levels, arrays against objects, null against objects', () => {
    const deep = (): unknown => ({ a: { b: { c: { d: { e: 1 } } } } });
    expect(valuesEqual(deep(), deep(), 0)).toBe(false);
    expect(valuesEqual({ a: { b: { c: { d: 1 } } } }, { a: { b: { c: { d: 1 } } } }, 0)).toBe(true);
    expect(valuesEqual([1], { 0: 1 }, 0)).toBe(false);
    expect(valuesEqual(null, {}, 0)).toBe(false);
    expect(valuesEqual(null, null, 0)).toBe(true);
    expect(valuesEqual([1, 2], [1, 2], 0)).toBe(true);
    expect(valuesEqual('a', 'a', 0)).toBe(true);
  });
});

describe('firstEventMismatch', () => {
  it('returns -1 for equal arrays and the first differing index otherwise', () => {
    expect(firstEventMismatch([phase, shot], [phase, shot])).toBe(-1);
    expect(firstEventMismatch([phase, shot], [phase, { ...shot, shotId: 1 }])).toBe(1);
    expect(firstEventMismatch([phase], [phase, shot])).toBe(1);
    expect(firstEventMismatch([], [])).toBe(-1);
  });
});
