// T-RN-01 (full transition table), T-RN-02 (hostile values), T-RN-03 (disposed absorbing),
// T-RN-04 (allows table). Status: written, run only under a Bun stand-in.

import { describe, expect, it } from 'vitest';
import { RENDERER_ACTIONS, RENDERER_EVENTS, RENDERER_STATES, allows, transition } from './lifecycle';
import type { RendererState } from './lifecycle';

const TABLE: Readonly<Record<RendererState, Readonly<Record<string, RendererState>>>> = {
  ready: { 'context-lost': 'context-lost', 'context-restored': 'ready', dispose: 'disposed' },
  'context-lost': { 'context-lost': 'context-lost', 'context-restored': 'ready', dispose: 'disposed' },
  disposed: { 'context-lost': 'disposed', 'context-restored': 'disposed', dispose: 'disposed' },
};

const ALLOWS: Readonly<Record<RendererState, readonly string[]>> = {
  ready: ['render', 'warmup', 'resize', 'applyQuality', 'dispose'],
  'context-lost': ['resize', 'applyQuality', 'dispose'],
  disposed: [],
};

describe('transition (BR-RN-01 to BR-RN-02)', () => {
  it('matches the full table for every state and event', () => {
    let cells = 0;
    for (const state of RENDERER_STATES) {
      for (const event of RENDERER_EVENTS) {
        expect(transition(state, event)).toBe(TABLE[state][event]);
        cells += 1;
      }
    }
    expect(cells).toBe(9);
  });

  it('leaves the state unchanged for an event without a row, also for hostile names', () => {
    const hostile: unknown[] = ['', 'constructor', '__proto__', 'toString', 5, null, undefined, {}, [], Symbol('x')];
    for (const event of hostile) {
      expect(transition('ready', event)).toBe('ready');
      expect(transition('context-lost', event)).toBe('context-lost');
      expect(transition('disposed', event)).toBe('disposed');
    }
  });

  it('treats a hostile state as disposed (fail closed)', () => {
    const hostile: unknown[] = ['', 'READY', 'constructor', '__proto__', 5, null, undefined, {}, Symbol('x')];
    for (const state of hostile) {
      for (const event of RENDERER_EVENTS) expect(transition(state, event)).toBe('disposed');
    }
  });

  it('keeps disposed absorbing under every event', () => {
    for (const event of RENDERER_EVENTS) expect(transition('disposed', event)).toBe('disposed');
  });
});

describe('allows (BR-RN-03)', () => {
  it('matches the table for every state and action', () => {
    for (const state of RENDERER_STATES) {
      for (const action of RENDERER_ACTIONS) {
        expect(allows(state, action)).toBe(ALLOWS[state].includes(action));
      }
    }
  });

  it('refuses unknown actions and unknown states', () => {
    for (const action of ['', 'draw', 'constructor', 5, null, undefined]) {
      expect(allows('ready', action)).toBe(false);
    }
    for (const state of ['', 'x', 5, null, undefined, {}]) expect(allows(state, 'render')).toBe(false);
  });
});
