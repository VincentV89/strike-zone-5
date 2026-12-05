// Hang guards (T-HX-112, PF-HX-03). These tests only guard against a hang or a runaway loop. Each
// one carries a two second per-test timeout and reads no clock (the core lint bans performance.now).
// They are labelled as such and are never quoted as performance evidence: the bounds below are
// about 6 and 19 times the prototype figures of performance-design-hud-extra section 4.4, and
// coverage instrumentation is unmeasured. A failure is first re-run once and both runs are
// recorded; the bound is never loosened silently (three timed coverage runs go into the delivery
// notes first).

import { describe, expect, it } from 'vitest';
import { createIndicatorState, createKillFeed, reduceIndicators, reduceKillFeed } from './index';

const GUARD_MS = 2000;

const VIEW = {
  tick: 100,
  phase: 'Combat',
  player: { pos: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } },
  bots: [],
};

function typicalBatch(): unknown[] {
  const batch: unknown[] = [];
  for (let i = 0; i < 24; i += 1) {
    batch.push({ type: 'ShotFired', tick: 100, shotId: i, shooterId: 'bot-0' + (1 + (i % 4)), origin: { x: 5 + i, z: 3 } });
    batch.push({ type: 'ShotHit', tick: 100, shotId: i, targetId: 'player' });
  }
  for (let i = 0; i < 16; i += 1) {
    batch.push({ type: 'EntityKilled', tick: 100, targetId: 'bot-' + String(i + 1).padStart(2, '0'), killerId: 'player', headshot: false });
  }
  return batch;
}

function adversarialBatch(): unknown[] {
  const batch: unknown[] = [];
  for (let i = 0; i < 64; i += 1) {
    batch.push({ type: 'ShotFired', tick: 100, shotId: i, shooterId: 'bot-' + String(1 + (i % 20)).padStart(2, '0'), origin: { x: 5 + i, z: 3 } });
  }
  for (let i = 0; i < 4032; i += 1) {
    batch.push({ type: 'ShotHit', tick: 100, shotId: i % 64, targetId: 'player' });
  }
  return batch;
}

describe('hang guards (T-HX-112; not performance evidence)', () => {
  it('20,000 reducer calls on a 64-event batch finish within 2 s', () => {
    const batch = typicalBatch();
    expect(batch).toHaveLength(64);
    let feed = createKillFeed();
    let state = createIndicatorState();
    for (let i = 0; i < 20000; i += 1) {
      feed = reduceKillFeed(feed, batch, 100);
      state = reduceIndicators(state, VIEW, batch);
    }
    expect(feed.entries).toHaveLength(5);
    expect(state.active.length).toBeGreaterThan(0);
  }, GUARD_MS);

  it('200 calls on a 4,096-event batch (64 fired, 4,032 hits) finish within 2 s', () => {
    const batch = adversarialBatch();
    expect(batch).toHaveLength(4096);
    let state = createIndicatorState();
    let feed = createKillFeed();
    for (let i = 0; i < 200; i += 1) {
      state = reduceIndicators(state, VIEW, batch);
      feed = reduceKillFeed(feed, batch, 100);
    }
    expect(state.active).toHaveLength(4);
    expect(state.unattributed).toBe(0);
    expect(feed.droppedEvents).toBe(0);
  }, GUARD_MS);
});
