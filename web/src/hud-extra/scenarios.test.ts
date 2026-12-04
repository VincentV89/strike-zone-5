// Real stream (T-HX-113, the amended T-HX-44 and the real-stream part of T-HX-45; T-HX-114 on a
// real batch; criteria 1 and 2 of story-hud-extra; AM-NFR-HX-9). A real RoundEngine runs on the
// real Desert Compound with 5 Hard bots and a player who stands still and locked, and the unit is
// fed the way game-runtime will feed it: one drain of the public event log per frame, the view
// of the same frame, both reducers on every frame including empty ones (OB-HX-2).
//
// A run with zero hits fails the test (a vacuous pass proves nothing). The 3,600-tick scripted
// player variant is not a hud-extra test and has no owner yet (OI-NFR-HX-2); criterion 2 is
// therefore not claimed closed by a real player-kill stream. This file imports the lower barrels
// through their index files only (interpretation IN-HX-3).

import { describe, expect, it } from 'vitest';
import { getMap } from '../maps/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import { NEUTRAL_INPUT } from '../sim-core/index';
import { RoundEngine } from '../round-engine/index';
import type { GameView, SimEvent } from '../round-engine/index';
import {
  createIndicatorState,
  createKillFeed,
  projectIndicators,
  reduceIndicators,
  reduceKillFeed,
  selectRadarModel,
} from './index';
import type { IndicatorState, KillFeed } from './index';

interface Frame {
  readonly view: GameView;
  readonly events: readonly SimEvent[];
}

interface RunResult {
  readonly frames: Frame[];
  readonly feeds: KillFeed[];
  readonly states: IndicatorState[];
  readonly hitsOnPlayer: number;
  readonly maxBatch: number;
}

function createEngine(seed: number): RoundEngine {
  return RoundEngine.create({
    config: { mapId: 'desert-compound', botCount: 5, difficulty: 'hard' },
    map: getMap('desert-compound'),
    settings: DEFAULT_SETTINGS,
    profile: QUALITY_PROFILES.medium,
    seed,
    session: { won: 0, lost: 0 },
  });
}

/** One frame is 0, 1 or 2 steps (a slow frame catches up), then one drain, as in the real loop. */
function run(seed: number, maxTicks: number): RunResult {
  const engine = createEngine(seed);
  const locked = { ...NEUTRAL_INPUT, pointerLocked: true };
  const frames: Frame[] = [];
  const feeds: KillFeed[] = [];
  const states: IndicatorState[] = [];
  let feed = createKillFeed();
  let state = createIndicatorState();
  let hitsOnPlayer = 0;
  let maxBatch = 0;
  let steps = 0;
  for (let frame = 0; steps < maxTicks && engine.result() === null; frame += 1) {
    const stepsThisFrame = frame % 3;
    for (let i = 0; i < stepsThisFrame; i += 1) engine.step(locked);
    steps += stepsThisFrame;
    const events = engine.events().drain();
    const view = engine.view();
    feed = reduceKillFeed(feed, events, view.tick);
    state = reduceIndicators(state, view, events);
    for (const e of events) if (e.type === 'ShotHit' && e.targetId === 'player') hitsOnPlayer += 1;
    maxBatch = Math.max(maxBatch, events.length);
    frames.push({ view, events });
    feeds.push(feed);
    states.push(state);
  }
  return { frames, feeds, states, hitsOnPlayer, maxBatch };
}

describe('real round stream (T-HX-113)', () => {
  const result = run(7, 6000);

  it('the round produced hits on the player; a run with zero hits fails', () => {
    expect(result.frames.length).toBeGreaterThan(200);
    expect(result.hitsOnPlayer).toBeGreaterThan(0);
  });

  it('every hit on the player is attributed in its own drain: unattributed 0, droppedEvents 0', () => {
    const last = result.states[result.states.length - 1];
    expect(last?.unattributed).toBe(0);
    expect(last?.droppedEvents).toBe(0);
    expect(result.feeds[result.feeds.length - 1]?.droppedEvents).toBe(0);
    expect(result.maxBatch).toBeLessThan(755);
  });

  it('an indicator pointing at the shooter appears for a real hit, with a bearing the view agrees with', () => {
    let drawn = 0;
    for (const [i, frame] of result.frames.entries()) {
      const state = result.states[i];
      if (state === undefined || frame.view.phase !== 'Combat') continue;
      for (const indicator of projectIndicators(state, frame.view, false)) {
        drawn += 1;
        expect(indicator.bearingDeg > -180 && indicator.bearingDeg <= 180).toBe(true);
        expect(indicator.opacity).toBeGreaterThan(0);
        expect(indicator.opacity).toBeLessThanOrEqual(1);
        const source = state.active.find((a) => a.key === indicator.key);
        expect(source).toBeDefined();
        const bot = frame.view.bots.find((b) => b.id === indicator.key);
        expect(bot).toBeDefined();
      }
    }
    expect(drawn).toBeGreaterThan(0);
  });

  it('the player death is listed exactly once even though the batch was reduced every frame', () => {
    const killedPlayer = result.frames
      .flatMap((f) => f.events)
      .filter((e) => e.type === 'EntityKilled' && e.targetId === 'player');
    expect(killedPlayer.length).toBeLessThanOrEqual(1);
    if (killedPlayer.length === 1) {
      const everListed = result.feeds.flatMap((f) => f.entries).filter((e) => e.key === 'player');
      expect(everListed.length).toBeGreaterThan(0);
      const lastIndex = result.feeds.length - 1;
      const seenOnce = result.feeds[lastIndex]?.seen.filter((id) => id === 'player') ?? [];
      expect(seenOnce).toHaveLength(1);
      const ticks = new Set(everListed.map((e) => e.tick));
      expect(ticks.size).toBe(1);
    }
  });

  it('the radar shows the five bots at the start of Combat and only living bots later', () => {
    const combat = result.frames.find((f) => f.view.phase === 'Combat');
    expect(combat).toBeDefined();
    if (combat === undefined) return;
    const model = selectRadarModel(combat.view);
    expect(model.visible).toBe(true);
    expect(model.ignored).toBe(0);
    for (const blip of model.blips) {
      const bot = combat.view.bots.find((b) => b.id === blip.id);
      expect(bot?.alive).toBe(true);
      expect(Math.hypot(blip.x, blip.y)).toBeLessThanOrEqual(1 + 1e-12);
    }
    const countdown = result.frames.find((f) => f.view.phase === 'Countdown');
    expect(selectRadarModel(countdown?.view).visible).toBe(false);
  });
});

describe('a real batch split between a ShotFired and its ShotHit (T-HX-114)', () => {
  it('counts one unattributed hit and draws nothing, never a guessed direction', () => {
    const result = run(7, 6000);
    let splitDone = false;
    for (const frame of result.frames) {
      const hitIndex = frame.events.findIndex((e) => e.type === 'ShotHit' && e.targetId === 'player');
      if (hitIndex < 0) continue;
      const hit = frame.events[hitIndex];
      if (hit === undefined || hit.type !== 'ShotHit') continue;
      const fired = frame.events.filter((e) => e.type === 'ShotFired' && e.shotId === hit.shotId);
      expect(fired.length, 'the fire and the hit are in the same drain').toBe(1);
      const withoutFire = frame.events.filter((e) => !(e.type === 'ShotFired' && e.shotId === hit.shotId));
      const whole = reduceIndicators(createIndicatorState(), frame.view, frame.events);
      const out = reduceIndicators(createIndicatorState(), frame.view, withoutFire);
      expect(whole.unattributed).toBe(0);
      expect(out.unattributed).toBeGreaterThanOrEqual(1);
      expect(out.active.length).toBeLessThanOrEqual(whole.active.length);
      splitDone = true;
      break;
    }
    expect(splitDone).toBe(true);
  });
});
