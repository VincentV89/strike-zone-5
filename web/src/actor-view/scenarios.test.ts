// Real stream (T-AV-84; real-stream part of BR-AV-52, BR-AV-36, BR-AV-40, BR-AV-42; criteria 1 to
// 3 of story-weapon-hit-feedback as far as the core can show them). A real RoundEngine runs on the
// real Desert Compound with 5 Hard bots and a player who stands still and locked, and the unit is
// fed the way game-runtime will feed it: per frame 0, 1 or 2 steps, one drain of the public event
// log, onEvents with that batch, then advance with the previous and the current view and a
// confirm after each frame (OB-AV-1).
//
// A run with no bot shot, no hit or no mark fails the test (a vacuous pass proves nothing). The
// three-bound half is not exercised here. This file imports the lower barrels through their index
// files only (interpretation IN-HX-3).

import { describe, expect, it } from 'vitest';
import { getMap } from '../maps/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import { NEUTRAL_INPUT } from '../sim-core/index';
import { RoundEngine } from '../round-engine/index';
import type { GameView, SimEvent } from '../round-engine/index';
import type { ActorFrame } from './actor-config';
import { ActorScene } from './actor-scene';

/** What one frame showed. The unit reuses one frame record, so a test copies what it needs at once. */
interface Observation {
  readonly viewModel: boolean;
  readonly playerFlash: boolean;
  readonly botFlash: boolean;
  readonly marks: number;
  readonly evaluated: number;
  readonly nonFinite: number;
}

interface RunResult {
  readonly observations: Observation[];
  readonly events: SimEvent[];
  readonly scene: ActorScene;
  readonly lastView: GameView;
  readonly skipped: number;
  readonly lastMarkNormals: number[];
}

function createEngine(seed: number): RoundEngine {
  return RoundEngine.create({
    config: { mapId: 'desert-compound', botCount: 5, difficulty: 'hard' },
    map: getMap('desert-compound'),
    settings: DEFAULT_SETTINGS,
    profile: QUALITY_PROFILES.high,
    seed,
    session: { won: 0, lost: 0 },
  });
}

function observe(f: ActorFrame): Observation {
  const numbers: number[] = [f.camera.yawRad, f.camera.pitchRad, f.viewModel.x, f.viewModel.y, f.viewModel.z, f.viewModel.pitchRad, f.viewModel.rollRad];
  for (const b of f.bots) numbers.push(b.x, b.y, b.z, b.yawRad, b.fallRad, b.bobM, b.rollRad, b.gunPitchRad);
  for (const q of f.botFlashes) numbers.push(q.x, q.y, q.z, q.scale, q.spinRad);
  for (let i = 0; i < f.marks.count * 16; i += 1) numbers.push(f.marks.matrices[i] ?? Number.NaN);
  return {
    viewModel: f.viewModel.visible,
    playerFlash: f.viewModel.flash.visible,
    botFlash: f.botFlashes.some((q) => q.visible),
    marks: f.marks.count,
    evaluated: numbers.length,
    nonFinite: numbers.filter((n) => !Number.isFinite(n)).length,
  };
}

function run(seed: number, maxTicks: number): RunResult {
  const engine = createEngine(seed);
  const scene = new ActorScene('desert-compound', QUALITY_PROFILES.high, false);
  const locked = { ...NEUTRAL_INPUT, pointerLocked: true };
  const observations: Observation[] = [];
  const events: SimEvent[] = [];
  const lastMarkNormals: number[] = [];
  let skipped = 0;
  let steps = 0;
  let previous = engine.view();
  for (let frame = 0; steps < maxTicks && engine.result() === null; frame += 1) {
    const stepsThisFrame = frame % 3;
    for (let i = 0; i < stepsThisFrame; i += 1) engine.step(locked);
    steps += stepsThisFrame;
    const batch = engine.events().drain();
    events.push(...batch);
    scene.queue(batch);
    const view = engine.view();
    const f = scene.advance(stepsThisFrame === 0 ? view : previous, view, (frame % 4) / 3, 16);
    if (f === null) skipped += 1;
    else {
      observations.push(observe(f));
      lastMarkNormals.length = 0;
      for (let i = 0; i < f.marks.count; i += 1) {
        const m = f.marks.matrices;
        lastMarkNormals.push(Math.hypot(m[i * 16 + 8] ?? 0, m[i * 16 + 9] ?? 0, m[i * 16 + 10] ?? 0));
      }
      scene.confirm(f.seq);
    }
    if (stepsThisFrame > 0) previous = engine.previousView() ?? view;
  }
  return { observations, events, scene, lastView: engine.view(), skipped, lastMarkNormals };
}

describe('real round stream (T-AV-84)', () => {
  const result = run(7, 4000);

  it('the round ran and produced bot shots, hits on the player and wall impacts; none of these may be zero', () => {
    expect(result.observations.length).toBeGreaterThan(200);
    const fired = result.events.filter((e) => e.type === 'ShotFired' && e.shooterId !== 'player').length;
    const hits = result.events.filter((e) => e.type === 'ShotHit').length;
    const impacts = result.events.filter((e) => e.type === 'ShotImpact').length;
    expect(fired).toBeGreaterThan(0);
    expect(hits).toBeGreaterThan(0);
    expect(impacts).toBeGreaterThan(0);
  });

  it('no frame was skipped and every number of every frame is finite', () => {
    expect(result.skipped).toBe(0);
    let evaluated = 0;
    for (const o of result.observations) {
      expect(o.nonFinite).toBe(0);
      evaluated += o.evaluated;
    }
    expect(evaluated).toBeGreaterThan(10000);
  });

  it('bot flashes are shown for real bot shots (BR-AV-40)', () => {
    expect(result.observations.filter((o) => o.botFlash).length).toBeGreaterThan(0);
  });

  it('every real event falls inside the admission window: nothing is future or stale (OB-AV-5)', () => {
    const stats = result.scene.stats();
    expect(stats.eventsFuture).toBe(0);
    expect(stats.eventsStale).toBe(0);
    expect(stats.eventsIgnored).toBe(0);
    expect(stats.eventsApplied).toBeGreaterThan(0);
  });

  it('the real combat unit never emits an impact together with a hit: nothing is suppressed', () => {
    expect(result.scene.stats().marksSuppressed).toBe(0);
    expect(result.scene.stats().eventsUnbound).toBe(0);
  });

  it('marks were created from real wall impacts and carry a unit normal', () => {
    const last = result.observations[result.observations.length - 1];
    expect(last?.marks).toBeGreaterThan(0);
    expect(result.lastMarkNormals.length).toBe(last?.marks);
    for (const length of result.lastMarkNormals) expect(length).toBeCloseTo(1, 4);
  });

  it('the first-person weapon is drawn while the player lives and the player flash never appears for a still player', () => {
    expect(result.observations[10]?.viewModel).toBe(true);
    expect(result.observations.some((o) => o.playerFlash)).toBe(false);
  });

  it('the roster is bound once: no backstop reset, no duplicate or unusable id in a real round', () => {
    expect(result.scene.stats().resets).toBe(0);
    expect(result.scene.stats().rosterDuplicates).toBe(0);
    expect(result.scene.stats().idsUnusable).toBe(0);
  });

  it('a restart resets the unit once and the new round draws from a clean state', () => {
    const engine = createEngine(8);
    const scene = new ActorScene('desert-compound', QUALITY_PROFILES.high, false);
    const locked = { ...NEUTRAL_INPUT, pointerLocked: true };
    for (let i = 0; i < 400; i += 1) {
      engine.step(locked);
      scene.queue(engine.events().drain());
      scene.advance(engine.previousView() ?? engine.view(), engine.view(), 1, 16);
    }
    engine.reset();
    scene.reset();
    expect(scene.pendingCount()).toBe(0);
    const f = scene.advance(engine.view(), engine.view(), 1, 16);
    expect(f?.marks.count).toBe(0);
    expect(scene.stats().resets).toBe(1);
  });
});
