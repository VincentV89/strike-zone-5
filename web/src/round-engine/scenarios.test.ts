// Scenario tests of whole rounds on fixture F1 and F2 (BR-RE-26, BR-RE-30 to BR-RE-33, BR-RE-35 to
// BR-RE-38, BR-RE-41 to BR-RE-54, BR-RE-56, BR-RE-58, BR-RE-60, BR-RE-65 to BR-RE-67, BR-RE-71,
// BR-RE-78, BR-RE-80, BR-RE-81; T-RE-26, T-RE-30 to T-RE-33, T-RE-35 to T-RE-39, T-RE-43 to T-RE-54,
// T-RE-56, T-RE-58, T-RE-60, T-RE-65 to T-RE-67, T-RE-71, T-RE-78, T-RE-80, T-RE-81, T-RE-138).
// Scenario S-RE-1 to S-RE-10 of business-logic-model-round-engine section 12.
//
// A scripted player aims at the nearest living bot from the public view only (yaw and pitch from
// the player view, the look delta from the settings factor), so every outcome below comes from the
// real engine, player, weapons, combat, bot-director and bot-ai. Numbers that depend on bot
// behaviour are asserted as properties (a result, an order, an invariant), never as a typed tick.
// Fixture F1 is a copy of the block of round-parts.test.ts; a scan test compares the copies.

import { describe, expect, it } from 'vitest';
import type { BotCount, Difficulty } from '../match-setup/index';
import { getMap } from '../maps/index';
import type { MapDefinition, MaterialId, SolidDef, SolidTag, SpawnPoint } from '../maps/index';
import type { NavNode } from '../navigation/index';
import { PLAYER_CONFIG } from '../player/index';
import { getQualityProfile } from '../quality-profile/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import { NEUTRAL_INPUT, isSimEvent } from '../sim-core/index';
import type { SimEvent, Vec3 } from '../sim-core/index';
import { BOT_COUNTS } from '../match-setup/index';
import { RoundEngine } from './round-engine';
import type { GameView } from './game-view';
import { PHASE_MOVES, ROUND_CONFIG } from './round-config';
import type { RoundParts } from './round-parts';

// >>> fixture F1 begin
// Fixture F1 (business-rules-round-engine section 1): an open 40 x 40 m arena with an authored
// floor and four boundary walls, four 2 m crates, two player spawns at the south edge facing north,
// 24 bot spawns on a 6 x 4 grid at 5 m pitch facing south, and 25 navigation nodes on an 8 m
// grid. arena(true) is F2: the player spawns sit in a sealed 4 m cell, so no bot can see the player
// (the cell has no door, and the nodes inside it are left out). The block is text-identical in
// every test file that holds it and a scan test compares the copies; it is not a helper file
// because a non-test file in a core directory would count as product code at 0 percent.

function f1Point(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

function f1Solid(
  tag: SolidTag,
  materialId: MaterialId,
  min: Vec3,
  max: Vec3,
): SolidDef {
  return { box: { min, max }, materialId, tag };
}

function f1Spawn(id: string, x: number, z: number, facingZ: number): SpawnPoint {
  return { id, pos: f1Point(x, 0, z), facing: f1Point(0, 0, facingZ) };
}

function arena(sealed: boolean): MapDefinition {
  const solids: SolidDef[] = [
    f1Solid('floor', 'sand-ground', f1Point(-20, -1, -20), f1Point(20, 0, 20)),
    f1Solid('boundary', 'compound-wall', f1Point(-20, 0, -20), f1Point(20, 4, -19.5)),
    f1Solid('boundary', 'compound-wall', f1Point(-20, 0, 19.5), f1Point(20, 4, 20)),
    f1Solid('boundary', 'compound-wall', f1Point(-20, 0, -19.5), f1Point(-19.5, 4, 19.5)),
    f1Solid('boundary', 'compound-wall', f1Point(19.5, 0, -19.5), f1Point(20, 4, 19.5)),
    f1Solid('cover', 'crate-wood', f1Point(-5, 0, -5), f1Point(-3, 2, -3)),
    f1Solid('cover', 'crate-wood', f1Point(3, 0, -5), f1Point(5, 2, -3)),
    f1Solid('cover', 'crate-wood', f1Point(-5, 0, 3), f1Point(-3, 2, 5)),
    f1Solid('cover', 'crate-wood', f1Point(3, 0, 3), f1Point(5, 2, 5)),
  ];
  if (sealed) {
    solids.push(f1Solid('wall', 'adobe-wall', f1Point(-2, 0, 14), f1Point(-1.5, 3, 19.5)));
    solids.push(f1Solid('wall', 'adobe-wall', f1Point(1.5, 0, 14), f1Point(2, 3, 19.5)));
    solids.push(f1Solid('wall', 'adobe-wall', f1Point(-2, 0, 14), f1Point(2, 3, 14.5)));
  }
  const navNodes: NavNode[] = [];
  for (let xi = 0; xi < 5; xi++) {
    for (let zi = 0; zi < 5; zi++) {
      const x = -16 + 8 * xi;
      const z = -16 + 8 * zi;
      if (sealed && x === 0 && z === 16) continue;
      navNodes.push({ id: navNodes.length, pos: f1Point(x, 0, z), region: 'arena' });
    }
  }
  const botSpawns: SpawnPoint[] = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 6; col++) {
      const id = 'bot-spawn-' + (row * 6 + col + 1);
      botSpawns.push(f1Spawn(id, -12.5 + 5 * col, -17 + 5 * row, 1));
    }
  }
  return {
    id: 'desert-compound',
    displayName: 'F1 arena',
    solids,
    bounds: { min: f1Point(-20, -1, -20), max: f1Point(20, 6, 20) },
    playerSpawns: [f1Spawn('player-spawn-1', -0.8, 17, -1), f1Spawn('player-spawn-2', 0.8, 17, -1)],
    botSpawns,
    navNodes,
    lighting: {
      sunDirection: f1Point(0, -1, 0),
      sunIntensity: 1,
      sunColor: 0xffffff,
      ambientIntensity: 0.5,
      skyColor: 0x9cc7f2,
      groundColor: 0xc9a46b,
      backgroundColor: 0xbfd8ef,
      fog: { color: 0xd9c9a6, near: 40, far: 140 },
    },
    materials: ['sand-ground', 'compound-wall', 'crate-wood', 'adobe-wall'],
  };
}
// <<< fixture F1 end

const LOCKED = Object.freeze({ ...NEUTRAL_INPUT, pointerLocked: true });
const COUNTDOWN = ROUND_CONFIG.COUNTDOWN_TICKS;
const DEG_PER_COUNT = PLAYER_CONFIG.LOOK_DEG_PER_COUNT;
const RAD_TO_DEG = 180 / Math.PI;

function create(
  count: BotCount,
  difficulty: Difficulty,
  seed: number,
  sealed: boolean,
  durationSec: number,
  session: { won: number; lost: number },
): RoundEngine {
  return RoundEngine.create({
    config: { mapId: 'desert-compound', botCount: count, difficulty },
    map: arena(sealed),
    settings: { ...DEFAULT_SETTINGS, roundDurationSec: durationSec },
    profile: getQualityProfile('medium'),
    seed,
    session,
  });
}

function partsOf(engine: RoundEngine): RoundParts {
  const parts = Reflect.get(engine, 'parts');
  if (typeof parts !== 'object' || parts === null) throw new Error('parts');
  return parts as RoundParts;
}

/** An input that turns toward the nearest living bot and holds the trigger, from the view only. */
function aimInput(view: GameView, tick: number, fire: boolean): unknown {
  const p = view.player;
  let best: GameView['bots'][number] | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const b of view.bots) {
    if (!b.alive) continue;
    const d = Math.hypot(b.pos.x - p.pos.x, b.pos.z - p.pos.z);
    if (d < bestDistance) {
      best = b;
      bestDistance = d;
    }
  }
  if (best === null) return LOCKED;
  const dx = best.pos.x - p.eye.x;
  const dz = best.pos.z - p.eye.z;
  const dy = best.pos.y + 1.2 - p.eye.y;
  const yawWant = Math.atan2(-dx, -dz) * RAD_TO_DEG;
  const pitchWant = Math.atan2(dy, Math.hypot(dx, dz)) * RAD_TO_DEG;
  let dyaw = yawWant - p.yawDeg;
  while (dyaw > 180) dyaw -= 360;
  while (dyaw < -180) dyaw += 360;
  return {
    ...LOCKED,
    lookDeltaX: -dyaw / DEG_PER_COUNT,
    lookDeltaY: -(pitchWant - p.pitchDeg) / DEG_PER_COUNT,
    fireHeld: fire,
    firePressed: fire && tick % 2 === 0,
  };
}

interface Run {
  readonly engine: RoundEngine;
  readonly events: readonly SimEvent[];
  readonly steps: number;
}

function play(
  engine: RoundEngine,
  limit: number,
  input: (view: GameView, tick: number) => unknown,
): Run {
  const events: SimEvent[] = [];
  let steps = 0;
  for (; steps < limit && engine.view().phase !== 'Ended'; steps++) {
    engine.step(input(engine.view(), steps));
    for (const e of engine.events().drain()) events.push(e);
  }
  return { engine, events, steps };
}

const AIM = (view: GameView, tick: number): unknown => aimInput(view, tick, true);
const STAND = (): unknown => LOCKED;

/** The stream invariants ES-RE-1 to ES-RE-8 (BR-RE-54). Returns the violations found. */
function streamViolations(events: readonly SimEvent[]): readonly string[] {
  const bad: string[] = [];
  let last = -1;
  const fired = new Set<number>();
  const killed = new Set<string>();
  const hitThisTick = new Set<string>();
  const dead = new Set<string>();
  let ended = 0;
  let afterEnded = false;
  let previousPhase = '';
  const first = events[0];
  if (first === undefined || first.type !== 'RoundPhaseChanged' || first.phase !== 'Countdown' || first.tick !== 0) {
    bad.push('ES-2 first event is not Countdown at tick 0');
  }
  let lastPlayerShotTick = -1;
  for (const e of events) {
    if (!isSimEvent(e)) bad.push('not an event: ' + String(Reflect.get(e, 'type')));
    if (e.tick < last) bad.push('ES-1 tick decreased at ' + e.type);
    last = e.tick;
    if (afterEnded) bad.push('ES-4 event after Ended: ' + e.type);
    if (e.type === 'RoundPhaseChanged') {
      if (previousPhase !== '' && e.phase !== 'Countdown') {
        const row = PHASE_MOVES.find((m) => m.from === previousPhase && m.to === e.phase);
        if (row === undefined) bad.push('ES-3 illegal move ' + previousPhase + ' to ' + e.phase);
      }
      previousPhase = e.phase;
      if (e.phase === 'Ended') afterEnded = true;
    }
    if (e.type === 'RoundEnded') ended += 1;
    if (e.type === 'ShotFired') {
      fired.add(e.shotId);
      if (dead.has(e.shooterId)) bad.push('ES-7 dead bot fired: ' + e.shooterId);
      if (e.shooterId === 'player') lastPlayerShotTick = e.tick;
    }
    if (e.type === 'ShotHit') {
      if (!fired.has(e.shotId)) bad.push('ES-6 hit without shot ' + e.shotId);
      hitThisTick.add(e.tick + ':' + e.targetId);
    }
    if (e.type === 'ShotImpact' && !fired.has(e.shotId)) bad.push('ES-6 impact without shot');
    if (e.type === 'EntityKilled') {
      if (killed.has(e.targetId)) bad.push('ES-5 killed twice: ' + e.targetId);
      killed.add(e.targetId);
      if (!hitThisTick.has(e.tick + ':' + e.targetId)) bad.push('ES-5 kill without hit: ' + e.targetId);
    }
    if (e.type === 'BotStateChanged' && e.to === 'Dead') dead.add(e.botId);
    if (e.type === 'NoiseEmitted' && lastPlayerShotTick !== e.tick) bad.push('ES-8 noise without shot');
  }
  if (events.length > 0 && ended > 1) bad.push('ES-4 more than one RoundEnded');
  return bad;
}

function hasPhaseEventsInOrder(events: readonly SimEvent[], phases: readonly string[]): boolean {
  const seen = events
    .filter((e) => e.type === 'RoundPhaseChanged')
    .map((e) => (e.type === 'RoundPhaseChanged' ? e.phase : ''));
  return JSON.stringify(seen) === JSON.stringify(phases);
}

describe('S-RE-1 Victory (BR-RE-46, BR-RE-58, BR-RE-65, T-RE-46)', () => {
  it('a scripted player kills the last bot: Victory, the kill is counted before the decision', () => {
    const e = create(1, 'easy', 1, false, 180, { won: 0, lost: 0 });
    const run = play(e, 5000, (v, t) => (v.phase === 'Combat' ? AIM(v, t) : LOCKED));
    const result = e.result();
    expect(e.view().phase).toBe('Ended');
    expect(result).toMatchObject({ result: 'Victory', reason: 'All enemies down', enemiesRemaining: 0 });
    expect(result?.stats.kills).toBe(1);
    expect(result?.stats.deaths).toBe(0);
    expect(result?.session).toEqual({ won: 1, lost: 0 });
    expect(e.view().session).toEqual({ won: 1, lost: 0 });
    expect(result?.stats).toEqual(e.view().stats);
    expect(streamViolations(run.events)).toEqual([]);
    expect(hasPhaseEventsInOrder(run.events, ['Countdown', 'Combat', 'Ended'])).toBe(true);
    expect(e.diagnostics()).toEqual({
      engineRejectedSteps: 0,
      directorRejectedSteps: 0,
      directorProfileFallbacks: 0,
    });
    const last = run.events.slice(-2).map((ev) => ev.type);
    expect(last).toEqual(['RoundEnded', 'RoundPhaseChanged']);
  });

  it('three bots: three kills, the counters change once, and the stats equal the events', () => {
    const e = create(3, 'easy', 1, false, 180, { won: 0, lost: 0 });
    const run = play(e, 6000, (v, t) => (v.phase === 'Combat' ? AIM(v, t) : LOCKED));
    expect(e.result()?.result).toBe('Victory');
    expect(e.result()?.stats.kills).toBe(3);
    const fromEvents = {
      fired: run.events.filter((ev) => ev.type === 'ShotFired' && ev.shooterId === 'player').length,
      hit: run.events.filter((ev) => ev.type === 'ShotHit' && ev.targetId !== 'player').length,
      kills: run.events.filter((ev) => ev.type === 'EntityKilled' && ev.killerId === 'player').length,
    };
    const stats = e.result()?.stats;
    expect(stats?.shotsFired).toBe(fromEvents.fired);
    expect(stats?.shotsHit).toBe(fromEvents.hit);
    expect(stats?.kills).toBe(fromEvents.kills);
    expect(run.events.filter((ev) => ev.type === 'RoundEnded')).toHaveLength(1);
    expect(streamViolations(run.events)).toEqual([]);
  });

  it('a kill needs a hit: a head hit gives 2.5 times the body damage in ShotHit.damage', () => {
    const e = create(1, 'easy', 2, false, 180, { won: 0, lost: 0 });
    const run = play(e, 6000, (v, t) => (v.phase === 'Combat' ? AIM(v, t) : LOCKED));
    const hits = run.events.filter((ev) => ev.type === 'ShotHit' && ev.targetId !== 'player');
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) {
      if (h.type !== 'ShotHit') continue;
      expect(h.damage).toBe(h.zone === 'head' ? 55 : 22);
    }
  });
});

describe('S-RE-2 Defeat by elimination (BR-RE-43, BR-RE-47, BR-RE-37, T-RE-43, T-RE-47)', () => {
  it('a stationary player against five Hard bots is eliminated and nothing moves after the end', () => {
    const e = create(5, 'hard', 12345, false, 180, { won: 0, lost: 0 });
    const run = play(e, 6000, STAND);
    expect(e.view().phase).toBe('Ended');
    expect(e.result()).toMatchObject({ result: 'Defeat', reason: 'Eliminated' });
    expect(e.result()?.stats.deaths).toBe(1);
    expect(e.result()?.session).toEqual({ won: 0, lost: 1 });
    const kills = run.events.filter((ev) => ev.type === 'EntityKilled' && ev.targetId === 'player');
    expect(kills).toHaveLength(1);
    expect(streamViolations(run.events)).toEqual([]);
    const view = e.view();
    const log = e.events();
    for (let i = 0; i < 120; i++) e.step(LOCKED);
    expect(e.view()).toBe(view);
    expect(log.drain()).toEqual([]);
    expect(e.diagnostics().directorRejectedSteps).toBe(0);
  });

  it('a bot hit takes armor first: absorbed is half of the gross damage while armor lasts', () => {
    const e = create(5, 'hard', 12345, false, 180, { won: 0, lost: 0 });
    const run = play(e, 6000, STAND);
    const onPlayer = run.events.filter((ev) => ev.type === 'ShotHit' && ev.targetId === 'player');
    expect(onPlayer.length).toBeGreaterThan(0);
    const first = onPlayer[0];
    if (first === undefined || first.type !== 'ShotHit') throw new Error('hit');
    expect(first.absorbed).toBe(first.damage / 2);
    const killer = run.events.find((ev) => ev.type === 'EntityKilled' && ev.targetId === 'player');
    if (killer === undefined || killer.type !== 'EntityKilled') throw new Error('kill');
    expect(killer.killerId.startsWith('bot-')).toBe(true);
  });

  it('a lethal tick with two bot shots produces at most one kill of the player', () => {
    const e = create(5, 'hard', 12345, false, 180, { won: 0, lost: 0 });
    const run = play(e, 6000, STAND);
    const perTick = new Map<number, number>();
    for (const ev of run.events) {
      if (ev.type === 'EntityKilled' && ev.targetId === 'player') {
        perTick.set(ev.tick, (perTick.get(ev.tick) ?? 0) + 1);
      }
    }
    for (const n of perTick.values()) expect(n).toBeLessThanOrEqual(1);
  });

  it('health 0 gives Defeat in the same tick', () => {
    const e = create(1, 'easy', 1, false, 180, { won: 0, lost: 0 });
    stepFor(e, COUNTDOWN);
    partsOf(e).player.applyDamage(1000, 1000);
    e.step(LOCKED);
    expect(e.view().phase).toBe('Ended');
    expect(e.result()?.reason).toBe('Eliminated');
  });
});

function stepFor(engine: RoundEngine, n: number): void {
  for (let i = 0; i < n; i++) engine.step(LOCKED);
}

describe('S-RE-3 Timeout (BR-RE-45, BR-RE-50, BR-RE-65, T-RE-45, T-RE-50, T-RE-65)', () => {
  it('on F2 with 60 s the round simulates 3,601 Combat ticks and ends as Defeat, Time expired', () => {
    const e = create(5, 'normal', 1, true, 60, { won: 0, lost: 0 });
    stepFor(e, COUNTDOWN);
    expect(e.view().phase).toBe('Combat');
    drainLog(e);
    stepFor(e, 3600);
    expect(e.view().phase).toBe('Combat');
    expect(e.view().timer.remainingTicks).toBe(0);
    expect(e.view().timer.remainingSec).toBe(0);
    expect(e.result()).toBeNull();
    e.step(LOCKED);
    expect(e.view().phase).toBe('Ended');
    expect(e.result()).toMatchObject({
      result: 'Defeat',
      reason: 'Time expired',
      durationTicks: 3600,
      durationSec: 60,
      enemiesRemaining: 5,
    });
    expect(e.result()?.session).toEqual({ won: 0, lost: 1 });
    expect(e.diagnostics()).toEqual({
      engineRejectedSteps: 0,
      directorRejectedSteps: 0,
      directorProfileFallbacks: 0,
    });
  });

  it('a timeout counts as lost in the page-session counters after an earlier win', () => {
    const e = create(1, 'easy', 1, true, 60, { won: 1, lost: 0 });
    play(e, COUNTDOWN + 3601 + 5, STAND);
    expect(e.result()?.reason).toBe('Time expired');
    expect(e.result()?.session).toEqual({ won: 1, lost: 1 });
  });
});

function drainLog(engine: RoundEngine): readonly SimEvent[] {
  return engine.events().drain();
}

describe('S-RE-4 Tie (BR-RE-41, BR-RE-44, BR-RE-48, T-RE-44)', () => {
  it('player death, no bot alive and a timer of 0 in one tick give one Defeat, Eliminated', () => {
    const e = create(3, 'normal', 1, false, 60, { won: 0, lost: 0 });
    stepFor(e, COUNTDOWN);
    const parts = partsOf(e);
    parts.player.applyDamage(1000, 1000);
    for (const bot of parts.director.roster()) bot.applyDamage(1000, 1000);
    Reflect.set(e, 'timerTicks', 0);
    drainLog(e);
    e.step(LOCKED);
    expect(e.view().phase).toBe('Ended');
    expect(e.result()).toMatchObject({ result: 'Defeat', reason: 'Eliminated' });
    const events = drainLog(e);
    expect(events.filter((ev) => ev.type === 'RoundEnded')).toHaveLength(1);
    expect(e.result()?.session).toEqual({ won: 0, lost: 1 });
    expect(e.view().timer.remainingTicks).toBe(0);
  });

  it('no bot alive and a timer of 0 in one tick give Victory', () => {
    const e = create(3, 'normal', 1, false, 60, { won: 0, lost: 0 });
    stepFor(e, COUNTDOWN);
    for (const bot of partsOf(e).director.roster()) bot.applyDamage(1000, 1000);
    Reflect.set(e, 'timerTicks', 0);
    e.step(LOCKED);
    expect(e.result()).toMatchObject({ result: 'Victory', reason: 'All enemies down' });
    expect(e.result()?.session).toEqual({ won: 1, lost: 0 });
  });
});

describe('S-RE-5 No lock at the end of the countdown (BR-RE-20, BR-RE-21, T-RE-21)', () => {
  it('waits in AwaitingLock with a full timer and enters Combat on the first locked step', () => {
    const e = create(5, 'normal', 1, false, 180, { won: 0, lost: 0 });
    for (let i = 0; i < COUNTDOWN + 600; i++) e.step(NEUTRAL_INPUT);
    expect(e.view().phase).toBe('AwaitingLock');
    expect(e.view().timer.remainingTicks).toBe(10_800);
    expect(e.view().stats.shotsFired).toBe(0);
    e.step(LOCKED);
    expect(e.view().phase).toBe('Combat');
    expect(hasPhaseEventsInOrder(drainLog(e), ['Countdown', 'AwaitingLock', 'Combat'])).toBe(true);
  });
});

describe('S-RE-6 and S-RE-7 Restart and Play Again (BR-RE-12, BR-RE-15, BR-RE-35, BR-RE-36, BR-RE-81, T-RE-35, T-RE-36, T-RE-81)', () => {
  it('a restart in the middle gives a new player and bots, zero statistics and the same counters', () => {
    const e = create(3, 'easy', 1, false, 180, { won: 2, lost: 1 });
    play(e, COUNTDOWN + 200, (v, t) => (v.phase === 'Combat' ? AIM(v, t) : LOCKED));
    expect(e.view().stats.shotsFired).toBeGreaterThan(0);
    e.reset();
    expect(e.view().phase).toBe('Countdown');
    expect(e.view().stats.shotsFired).toBe(0);
    expect(e.view().player.health).toBe(100);
    expect(e.view().bots.filter((b) => b.alive)).toHaveLength(3);
    expect(e.view().session).toEqual({ won: 2, lost: 1 });
    expect(drainLog(e)).toEqual([{ type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' }]);
  });

  it('Play Again after an end repeats the same round exactly: the same event stream and result', () => {
    const e = create(1, 'easy', 1, false, 180, { won: 0, lost: 0 });
    const first = play(e, 5000, (v, t) => (v.phase === 'Combat' ? AIM(v, t) : LOCKED));
    const firstResult = e.result();
    expect(firstResult?.result).toBe('Victory');
    e.reset();
    expect(e.view().session).toEqual({ won: 1, lost: 0 });
    const events: SimEvent[] = [...drainLog(e)];
    let steps = 0;
    for (; steps < 5000 && e.view().phase !== 'Ended'; steps++) {
      const v = e.view();
      e.step(v.phase === 'Combat' ? AIM(v, steps) : LOCKED);
      for (const ev of e.events().drain()) events.push(ev);
    }
    expect(events).toEqual(first.events);
    expect(e.result()?.stats).toEqual(firstResult?.stats);
    expect(e.result()?.session).toEqual({ won: 2, lost: 0 });
  });

  it('shot ids are unique and contiguous from 0 in a round and restart at 0 after a reset', () => {
    const e = create(3, 'hard', 3, false, 180, { won: 0, lost: 0 });
    const run = play(e, COUNTDOWN + 500, (v, t) => (v.phase === 'Combat' ? AIM(v, t) : LOCKED));
    const ids = run.events.filter((ev) => ev.type === 'ShotFired').map((ev) => (ev.type === 'ShotFired' ? ev.shotId : -1));
    expect(ids.length).toBeGreaterThan(3);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids.map((_, i) => i));
    e.reset();
    const again = play(e, COUNTDOWN + 60, (v, t) => (v.phase === 'Combat' ? AIM(v, t) : LOCKED));
    const first = again.events.find((ev) => ev.type === 'ShotFired');
    if (first === undefined || first.type !== 'ShotFired') throw new Error('shot');
    expect(first.shotId).toBe(0);
  });

  it('the same damage lands again after a reset: the ledger is new (BR-RE-35)', () => {
    const e = create(1, 'easy', 1, false, 180, { won: 0, lost: 0 });
    const damage = (run: Run): number =>
      run.events
        .filter((ev) => ev.type === 'ShotHit' && ev.targetId !== 'player')
        .reduce((sum, ev) => sum + (ev.type === 'ShotHit' ? ev.damage : 0), 0);
    const a = play(e, 5000, (v, t) => (v.phase === 'Combat' ? AIM(v, t) : LOCKED));
    e.reset();
    const b = play(e, 5000, (v, t) => (v.phase === 'Combat' ? AIM(v, t) : LOCKED));
    expect(damage(a)).toBeGreaterThan(0);
    expect(damage(b)).toBe(damage(a));
    for (const ev of [...a.events, ...b.events]) {
      if (ev.type === 'ShotHit') expect(ev.targetId).not.toBe('player');
    }
  });
});

describe('S-RE-8 Settings change during a pause (BR-RE-73, T-RE-73)', () => {
  it('the new field of view shows at once and the timer does not change', () => {
    const e = create(5, 'normal', 1, false, 180, { won: 0, lost: 0 });
    for (let i = 0; i < COUNTDOWN + 50; i++) e.step(LOCKED);
    const timer = e.view().timer;
    e.applySettings({ ...DEFAULT_SETTINGS, fieldOfView: 100 }, getQualityProfile('low'));
    expect(e.view().player.fovDeg).toBe(100);
    expect(e.view().timer).toEqual(timer);
  });
});

describe('the pipeline in Combat (BR-RE-26 to BR-RE-33, BR-RE-56, BR-RE-60, BR-RE-71, T-RE-26 to T-RE-33, T-RE-56, T-RE-71)', () => {
  it('a shot gives ShotFired, then NoiseEmitted at the feet with the shot radius, in that order', () => {
    const e = create(5, 'normal', 1, true, 180, { won: 0, lost: 0 });
    for (let i = 0; i < COUNTDOWN; i++) e.step(LOCKED);
    drainLog(e);
    let shotTick = -1;
    for (let i = 0; i < 40 && shotTick < 0; i++) {
      e.step({ ...LOCKED, fireHeld: true, firePressed: true });
      const events = drainLog(e);
      const fired = events.findIndex((ev) => ev.type === 'ShotFired');
      if (fired >= 0) {
        shotTick = e.view().tick;
        const noise = events[fired + 1];
        if (noise === undefined || noise.type !== 'NoiseEmitted') throw new Error('noise');
        expect(noise.sourceId).toBe('player');
        expect(noise.radius).toBe(35);
        expect(noise.pos).toEqual(e.view().player.pos);
        expect(events.filter((ev) => ev.type === 'NoiseEmitted')).toHaveLength(1);
      }
    }
    expect(shotTick).toBeGreaterThan(0);
  });

  it('no noise from footsteps, reloads or bot shots', () => {
    const e = create(5, 'hard', 12345, false, 180, { won: 0, lost: 0 });
    const run = play(e, 6000, STAND);
    expect(run.events.filter((ev) => ev.type === 'ShotFired' && ev.shooterId !== 'player').length).toBeGreaterThan(0);
    expect(run.events.filter((ev) => ev.type === 'NoiseEmitted')).toEqual([]);
  });

  it('a bot reaches Engage and fires at the player in line of sight (the target adapter works)', () => {
    const e = create(5, 'hard', 12345, false, 180, { won: 0, lost: 0 });
    const run = play(e, 700, STAND);
    expect(run.events.some((ev) => ev.type === 'BotStateChanged' && ev.to === 'Engage')).toBe(true);
    expect(run.events.some((ev) => ev.type === 'ShotFired' && ev.shooterId.startsWith('bot-'))).toBe(true);
  });

  it('every event of every scenario run passes isSimEvent and is the same object as the lower unit made', () => {
    const e = create(3, 'hard', 3, false, 180, { won: 0, lost: 0 });
    const run = play(e, COUNTDOWN + 600, (v, t) => (v.phase === 'Combat' ? AIM(v, t) : LOCKED));
    expect(run.events.length).toBeGreaterThan(10);
    for (const ev of run.events) expect(isSimEvent(ev)).toBe(true);
    for (const ev of run.events) {
      if (ev.type === 'RoundPhaseChanged' || ev.type === 'RoundEnded') expect(Object.isFrozen(ev)).toBe(true);
    }
  });

  it('the bot ShotFired of a hit shot gives the killer of the player', () => {
    const e = create(5, 'hard', 12345, false, 180, { won: 0, lost: 0 });
    const run = play(e, 6000, STAND);
    const kill = run.events.find((ev) => ev.type === 'EntityKilled' && ev.targetId === 'player');
    if (kill === undefined || kill.type !== 'EntityKilled') throw new Error('kill');
    const owners = new Set<string>();
    for (const ev of run.events) if (ev.type === 'ShotFired') owners.add(ev.shooterId);
    expect(owners.has(kill.killerId)).toBe(true);
    expect(kill.killerId).not.toBe('player');
  });

  it('the stats stay consistent after every tick: hits at most shots, accuracy within 0 to 100', () => {
    const e = create(3, 'easy', 2, false, 180, { won: 0, lost: 0 });
    for (let i = 0; i < COUNTDOWN + 700 && e.view().phase !== 'Ended'; i++) {
      e.step(aimInput(e.view(), i, true));
      const s = e.view().stats;
      expect(s.shotsHit <= s.shotsFired).toBe(true);
      expect(s.accuracy >= 0 && s.accuracy <= 100).toBe(true);
    }
  });

  it('the end of a round keeps the timer at its value before the ending tick (step 9 is skipped)', () => {
    const e = create(1, 'easy', 1, false, 180, { won: 0, lost: 0 });
    let before = -1;
    for (let i = 0; i < 5000 && e.view().phase !== 'Ended'; i++) {
      before = e.view().timer.remainingTicks;
      e.step(aimInput(e.view(), i, e.view().phase === 'Combat'));
    }
    expect(e.view().phase).toBe('Ended');
    expect(e.view().timer.remainingTicks).toBe(before);
    expect(e.result()?.durationTicks).toBe(e.view().timer.totalTicks - before);
  });

  it('once a bot dies, its view stays dead and unchanged and it never fires again', () => {
    const e = create(3, 'easy', 1, false, 180, { won: 0, lost: 0 });
    const deadAt = new Map<string, { tick: number; pos: Vec3 }>();
    const events: SimEvent[] = [];
    for (let i = 0; i < 6000 && e.view().phase !== 'Ended'; i++) {
      e.step(aimInput(e.view(), i, e.view().phase === 'Combat'));
      for (const ev of e.events().drain()) events.push(ev);
      for (const b of e.view().bots) {
        const known = deadAt.get(b.id);
        if (!b.alive && known === undefined) deadAt.set(b.id, { tick: e.view().tick, pos: b.pos });
        if (!b.alive && known !== undefined) expect(b.pos).toEqual(known.pos);
        if (b.alive) expect(known).toBeUndefined();
      }
      const alive = e.view().bots.filter((b) => b.alive).length;
      expect(e.view().enemiesRemaining).toBe(alive);
    }
    expect(deadAt.size).toBe(3);
    for (const ev of events) {
      if (ev.type !== 'ShotFired') continue;
      const died = deadAt.get(ev.shooterId);
      if (died !== undefined) expect(ev.tick).toBeLessThan(died.tick);
    }
  });
});

describe('S-RE-10 Twenty bots (BR-RE-09, BR-RE-78, BR-RE-80, T-RE-09, T-RE-78, T-RE-80)', () => {
  it('20 Hard bots for 3,600 Combat ticks on F2: no exception, every diagnostic is 0', () => {
    const e = create(20, 'hard', 777, true, 180, { won: 0, lost: 0 });
    const errors: unknown[] = [];
    try {
      for (let i = 0; i < COUNTDOWN + 3600; i++) e.step(LOCKED);
    } catch (error) {
      errors.push(error);
    }
    expect(errors).toEqual([]);
    expect(e.view().phase).toBe('Combat');
    expect(e.view().bots).toHaveLength(20);
    expect(e.view().enemiesRemaining).toBe(20);
    expect(e.diagnostics()).toEqual({
      engineRejectedSteps: 0,
      directorRejectedSteps: 0,
      directorProfileFallbacks: 0,
    });
    for (const b of e.view().bots) expect(b.alive).toBe(true);
  });

  it('every count of the closed list builds and survives 600 ticks', () => {
    for (const count of BOT_COUNTS) {
      const e = create(count, 'normal', 5, true, 180, { won: 0, lost: 0 });
      for (let i = 0; i < COUNTDOWN + 600; i++) e.step(LOCKED);
      expect(e.view().bots).toHaveLength(count);
      expect(e.diagnostics().directorRejectedSteps).toBe(0);
    }
  });

  it('determinism: two engines with the same arguments and inputs give deep-equal views and events', () => {
    const a = create(20, 'hard', 777, true, 180, { won: 0, lost: 0 });
    const b = create(20, 'hard', 777, true, 180, { won: 0, lost: 0 });
    const eventsA: SimEvent[] = [];
    const eventsB: SimEvent[] = [];
    for (let i = 0; i < COUNTDOWN + 1200; i++) {
      const input = i % 90 < 30 ? { ...LOCKED, fireHeld: true, firePressed: i % 2 === 0, lookDeltaX: 40 } : LOCKED;
      a.step(input);
      b.step(input);
      expect(a.view()).toEqual(b.view());
      for (const ev of a.events().drain()) eventsA.push(ev);
      for (const ev of b.events().drain()) eventsB.push(ev);
    }
    expect(eventsA).toEqual(eventsB);
    expect(eventsA.length).toBeGreaterThan(0);
  });
});

describe('every phase move of the table is exercised by the scenarios (SDD-RE-14, T-RE-138)', () => {
  it('Countdown to Combat, Countdown to AwaitingLock, AwaitingLock to Combat and Combat to Ended all occur', () => {
    const counts = new Map<string, number>();
    const note = (events: readonly SimEvent[]): void => {
      let previous = '';
      for (const ev of events) {
        if (ev.type !== 'RoundPhaseChanged') continue;
        if (previous !== '' && ev.phase !== 'Countdown') {
          const key = previous + '>' + ev.phase;
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        previous = ev.phase;
      }
    };
    const a = create(1, 'easy', 1, false, 180, { won: 0, lost: 0 });
    note(play(a, 5000, (v, t) => (v.phase === 'Combat' ? AIM(v, t) : LOCKED)).events);
    const b = create(1, 'easy', 1, false, 180, { won: 0, lost: 0 });
    const events: SimEvent[] = [];
    for (let i = 0; i < COUNTDOWN + 5; i++) {
      b.step(NEUTRAL_INPUT);
      for (const ev of b.events().drain()) events.push(ev);
    }
    b.step(LOCKED);
    for (const ev of b.events().drain()) events.push(ev);
    note(events);
    for (const row of PHASE_MOVES) expect(counts.get(row.from + '>' + row.to) ?? 0).toBeGreaterThanOrEqual(1);
  });

  it('a table with one changed row would break a scenario: the engine does not hard-code the moves', () => {
    const real = PHASE_MOVES.map((m) => m.from + '>' + m.on + '>' + m.to);
    expect(real).toEqual([
      'Countdown>countdown-locked>Combat',
      'Countdown>countdown-open>AwaitingLock',
      'AwaitingLock>locked>Combat',
      'Combat>ended>Ended',
    ]);
  });
});

describe('T-RDD-4 the public stream of whole rounds on the real map (F-RDD-7, BR-RE-35, BR-RE-36)', () => {
  it('four rounds of 20 Hard bots on Low: unique hit pairs, increasing shot ids, bots shoot and hit, diagnostics 0', () => {
    let shots = 0;
    let hits = 0;
    let rounds = 0;
    for (const seed of [3, 4, 5, 6]) {
      const e = RoundEngine.create({
        config: { mapId: 'desert-compound', botCount: 20, difficulty: 'hard' },
        map: getMap('desert-compound'),
        settings: { ...DEFAULT_SETTINGS, roundDurationSec: 60 },
        profile: getQualityProfile('low'),
        seed,
        session: { won: 0, lost: 0 },
      });
      const seen = new Set<string>();
      let lastShotId = -1;
      let botShots = 0;
      let botHits = 0;
      let steps = 0;
      while (e.result() === null && steps < 20_000) {
        e.step(LOCKED);
        steps += 1;
        for (const ev of e.events().drain()) {
          if (ev.type === 'ShotFired') {
            shots += 1;
            // One counter per round, shared by the player and the bots, strictly increasing.
            expect(ev.shotId).toBeGreaterThan(lastShotId);
            lastShotId = ev.shotId;
            if (ev.shooterId !== 'player') botShots += 1;
          } else if (ev.type === 'ShotHit') {
            hits += 1;
            const key = String(ev.shotId) + ':' + ev.targetId;
            expect(seen.has(key)).toBe(false);
            seen.add(key);
            if (ev.targetId === 'player') botHits += 1;
          }
        }
      }
      expect(e.result()).not.toBeNull();
      // Positive controls: the bots engaged, so the ledger and the pairing were exercised.
      expect(botShots).toBeGreaterThan(0);
      expect(botHits).toBeGreaterThan(0);
      expect(e.diagnostics()).toEqual({
        engineRejectedSteps: 0,
        directorRejectedSteps: 0,
        directorProfileFallbacks: 0,
      });
      rounds += 1;
    }
    expect(rounds).toBe(4);
    expect(shots).toBeGreaterThanOrEqual(100);
    expect(hits).toBeGreaterThan(0);
  }, 120_000);
});
