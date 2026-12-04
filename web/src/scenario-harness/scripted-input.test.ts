// Tests of scripted-input.ts (BR-SH-07, BR-SH-08; T-SH-07a to T-SH-08).

import { describe, expect, it } from 'vitest';
import { InvariantError, NEUTRAL_INPUT, normalizeSimInput } from '../sim-core/index';
import type { SimInput } from '../sim-core/index';
import { HARNESS_CONFIG } from './harness-config';
import type { PressAction, ScriptAction } from './harness-config';
import { ScriptedInput } from './scripted-input';

function first(frames: readonly SimInput[]): SimInput {
  const frame = frames[0];
  if (frame === undefined) throw new Error('no frame');
  return frame;
}

function throwsLiteral(fn: () => unknown, message: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(InvariantError);
  expect((caught as Error).message).toBe(message);
}

describe('frames', () => {
  it('are frozen plain objects with 13 own data fields that normalizeSimInput keeps (T-SH-07a)', () => {
    const frames = new ScriptedInput().idle(2).hold('forward', 2).press('jump').build();
    expect(frames).toHaveLength(5);
    for (const frame of frames) {
      expect(Object.isFrozen(frame)).toBe(true);
      expect(Object.keys(frame)).toHaveLength(13);
      expect(normalizeSimInput(frame)).toEqual(frame);
    }
    expect(first(new ScriptedInput().idle(1).build())).toEqual({ ...NEUTRAL_INPUT, pointerLocked: true });
  });

  it('cancels opposite actions in the same tick (T-SH-07b)', () => {
    const both = first(new ScriptedInput().holdAll(['forward', 'back', 'left', 'right'], 1).build());
    expect(both.moveForward).toBe(0);
    expect(both.moveRight).toBe(0);
    const forward = first(new ScriptedInput().hold('forward', 1).build());
    expect(forward.moveForward).toBe(1);
    expect(first(new ScriptedInput().hold('back', 1).build()).moveForward).toBe(-1);
    expect(first(new ScriptedInput().hold('left', 1).build()).moveRight).toBe(-1);
    expect(first(new ScriptedInput().hold('right', 1).build()).moveRight).toBe(1);
  });

  it('sets the fire edge once and holds the trigger (T-SH-07c)', () => {
    const frames = new ScriptedInput().hold('fire', 3).build();
    expect(frames.map((f) => f.fireHeld)).toEqual([true, true, true]);
    expect(frames.map((f) => f.firePressed)).toEqual([true, false, false]);
  });

  it('applies a look impulse on the first tick only (T-SH-07d)', () => {
    const frames = new ScriptedInput().look(12, -3, 3).build();
    expect(frames.map((f) => f.lookDeltaX)).toEqual([12, 0, 0]);
    expect(frames.map((f) => f.lookDeltaY)).toEqual([-3, 0, 0]);
    expect(new ScriptedInput().look(1, 1).build()).toHaveLength(1);
  });

  it('unlocks the pointer for the range given to lock(false) only (T-SH-07e)', () => {
    const frames = new ScriptedInput().idle(1).lock(false, 2).idle(1).build();
    expect(frames.map((f) => f.pointerLocked)).toEqual([true, false, false, true]);
  });

  it('sets edges for exactly one tick (T-SH-07f)', () => {
    const frames = new ScriptedInput().press('fire').press('reload').press('jump').slot(2).idle(1).build();
    expect(frames[0]).toMatchObject({ firePressed: true, fireHeld: true });
    expect(frames[1]).toMatchObject({ reloadPressed: true, firePressed: false });
    expect(frames[2]).toMatchObject({ jumpPressed: true });
    expect(frames[3]).toMatchObject({ selectSlot: 2 });
    expect(frames[4]).toMatchObject({ selectSlot: 0, jumpPressed: false });
  });

  it('holds sprint, crouch and scope for the whole range', () => {
    const actions: [ScriptAction, keyof SimInput][] = [
      ['sprint', 'sprintHeld'],
      ['crouch', 'crouchHeld'],
      ['scope', 'scopeHeld'],
    ];
    for (const [action, field] of actions) {
      const frames = new ScriptedInput().hold(action, 2).build();
      expect(frames.map((f) => f[field])).toEqual([true, true]);
    }
  });
});

describe('bounds (T-SH-08)', () => {
  it('rejects tick counts that are not integers in 1 to 36,000 with literal 10', () => {
    const message = 'scripted input: tick count is not an integer in range';
    for (const bad of [0, -1, 1.5, Number.NaN, HARNESS_CONFIG.SCRIPT_MAX_TICKS + 1]) {
      throwsLiteral(() => new ScriptedInput().idle(bad), message);
      throwsLiteral(() => new ScriptedInput().hold('forward', bad), message);
      throwsLiteral(() => new ScriptedInput().look(0, 0, bad), message);
      throwsLiteral(() => new ScriptedInput().lock(true, bad), message);
    }
  });

  it('rejects a script above 36,000 ticks in total with literal 12', () => {
    const script = new ScriptedInput().idle(HARNESS_CONFIG.SCRIPT_MAX_TICKS);
    throwsLiteral(() => script.idle(1), 'scripted input: script is too long');
    throwsLiteral(() => script.press('jump'), 'scripted input: script is too long');
    expect(script.build()).toHaveLength(HARNESS_CONFIG.SCRIPT_MAX_TICKS);
  });

  it('rejects an unknown action or slot with literal 11', () => {
    const message = 'scripted input: action is not known';
    throwsLiteral(() => new ScriptedInput().hold('crawl' as ScriptAction, 1), message);
    throwsLiteral(() => new ScriptedInput().holdAll(['forward', 'dance' as ScriptAction], 1), message);
    throwsLiteral(() => new ScriptedInput().press('dance' as PressAction), message);
    throwsLiteral(() => new ScriptedInput().slot(4 as 1), message);
  });

  it('build returns a fresh frozen array each call', () => {
    const script = new ScriptedInput().idle(2);
    const a = script.build();
    const b = script.build();
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
    expect(Object.isFrozen(a)).toBe(true);
    script.idle(1);
    expect(a).toHaveLength(2);
    expect(script.build()).toHaveLength(3);
  });
});
