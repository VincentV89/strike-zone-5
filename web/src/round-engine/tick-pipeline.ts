// The phase handlers and the assembly of one step (rules BR-RE-18 to BR-RE-40, BR-RE-44, BR-RE-45,
// BR-RE-48, BR-RE-50; decisions D-RE-2 to D-RE-7, D-RE-16; SDD-RE-7, SDD-RE-12 to SDD-RE-14,
// SDD-RE-19; gates GT-RE-8, GT-RE-9; amendments AM-SDD-RE-6, AM-SDD-RE-9, AM-SDD-RE-12; security
// design sections 6 and 7.2).
//
// A step is two module functions and one commit block (in round-engine.ts):
//
//   S2 runPhase      every port call of the step, and nothing else. It returns a plain outcome.
//   S3 assembleStep  total: it calls no port except the tracker, builds the next tick, phase,
//                    counters, views, result and ONE fresh relay array.
//
// Handlers compute a trigger and never name a target phase: nextPhase reads PHASE_MOVES. There is
// no `this` in this file, so a handler cannot assign an engine field (ST-RE-20).
//
// Ports of combatStep, in call order: P1 normalizeSimInput, P2 stepPlayer, P3 and P4 the player
// shot events, P5 and P6 resolveShot and applyShot for the player, P7 director.step, P8 the first
// drain of the tick log, P9 drainShots, P10 and P11 resolveShot and applyShot for the bots, P12 the
// second drain, P13 the player health read, P14 aliveCount, P15 playerView and views, P16
// resolveEndCondition. A throw at any of them leaves S3 to S6 of the step unrun.
//
// assembleStep keeps one order (ST-RE-22): folds of the round figures, nextPhase, engine events,
// the relay array (the last use of `at`), then finishRound as the LAST tracker mutation, then
// only pure builders. The session counters outlive the engine, so they change only when nothing
// after them can throw.

import { applyShot, resolveShot } from '../combat/index';
import type { BotView } from '../bot-director/index';
import type { MapRuntime } from '../maps/index';
import { playerView, stepPlayer } from '../player/index';
import type { PlayerView } from '../player/index';
import { normalizeSimInput } from '../sim-core/index';
import type { SimEvent } from '../sim-core/index';
import type { Settings } from '../settings/index';
import { resolveEndCondition } from './end-condition';
import type { EndCondition } from './end-condition';
import { buildResult, buildView } from './game-view';
import type { GameView, RoundResultView } from './game-view';
import { botTargetOf, emitPlayerShot, endedEvent, phaseEvent } from './round-parts';
import type { NoiseEvent, RoundParts } from './round-parts';
import { ROUND_CONFIG, at, fail, nextPhase } from './round-config';
import type { Phase, Trigger } from './round-config';

/** What Combat read after its ports were called. Plain values, no live object. */
export interface CombatReads {
  readonly enemies: number;
  readonly player: PlayerView;
  readonly bots: readonly BotView[];
}

/** The result of S2: a trigger, the counters, the two drains and, in Combat, the reads. */
export interface PhaseOutcome {
  readonly trigger: Trigger;
  readonly countdownTicks: number;
  readonly timerTicks: number;
  readonly a: readonly SimEvent[];
  readonly b: readonly SimEvent[];
  readonly end: EndCondition | null;
  readonly combat: CombatReads | null;
}

/** The result of S3: the next values of every engine field that a step changes, and the relay. */
export interface StepResult {
  readonly view: GameView;
  readonly finished: RoundResultView | null;
  readonly tick: number;
  readonly phase: Phase;
  readonly countdownTicks: number;
  readonly timerTicks: number;
  readonly relay: readonly SimEvent[];
}

const NO_EVENTS: readonly SimEvent[] = Object.freeze([]);

function quiet(trigger: Trigger, countdownTicks: number, timerTicks: number): PhaseOutcome {
  return Object.freeze({
    trigger,
    countdownTicks,
    timerTicks,
    a: NO_EVENTS,
    b: NO_EVENTS,
    end: null,
    combat: null,
  });
}

/**
 * Countdown: steps 1 to 179 read no input. The 180th decides Combat or AwaitingLock from
 * pointerLocked and does nothing else (D-RE-3). Player, bots, statistics and timer are untouched.
 */
export function countdownStep(
  countdownTicks: number,
  timerTicks: number,
  input: unknown,
): PhaseOutcome {
  const left = countdownTicks - 1;
  if (left > 0) return quiet('none', left, timerTicks);
  const locked = normalizeSimInput(input).pointerLocked === true;
  return quiet(locked ? 'countdown-locked' : 'countdown-open', 0, timerTicks);
}

/** AwaitingLock: nothing changes until a step arrives with pointerLocked true (BR-RE-21). */
export function awaitingStep(
  countdownTicks: number,
  timerTicks: number,
  input: unknown,
): PhaseOutcome {
  const locked = normalizeSimInput(input).pointerLocked === true;
  return quiet(locked ? 'locked' : 'none', countdownTicks, timerTicks);
}

/**
 * The shooter of a drained bot shot: the shooterId of the ShotFired of the same shot id in this
 * tick's first drain that is not the player's. Null when there is none (the caller fails with the
 * literal of BR-RE-34). A bot shot never takes the player as owner (SDD-RE-12).
 */
export function findOwner(a: readonly SimEvent[], shotId: number): string | null {
  const n = a.length;
  for (let i = 0; i < n; i++) {
    const e = at(a, i);
    if (e.type === 'ShotFired' && e.shotId === shotId && e.shooterId !== ROUND_CONFIG.PLAYER_ID) {
      return e.shooterId;
    }
  }
  return null;
}

/** One Combat tick: the nine steps of services 2.2 in order (BR-RE-26). */
export function combatStep(
  parts: RoundParts,
  rt: MapRuntime,
  settings: Settings,
  tick: number,
  timerTicks: number,
  input: unknown,
): PhaseOutcome {
  const tickLog = parts.tickLog;
  const world = rt.world;
  const director = parts.director;
  const roster = director.roster();
  const inp = normalizeSimInput(input);
  const stepped = stepPlayer(
    parts.player,
    inp,
    world,
    settings,
    parts.playerRng,
    parts.nextShotId,
    tickLog,
    tick,
  );
  const shots = stepped.shots;
  const shotCount = Math.min(shots.length, ROUND_CONFIG.MAX_SHOTS_PER_TICK);
  const noises: NoiseEvent[] = [];
  for (let i = 0; i < shotCount; i++) {
    noises.push(emitPlayerShot(tickLog, tick, at(shots, i), parts.player.pos));
  }
  for (let i = 0; i < shotCount; i++) {
    const hit = resolveShot(world, roster, at(shots, i), {
      id: ROUND_CONFIG.PLAYER_ID,
      kind: 'player',
    });
    applyShot(hit, roster, parts.ledger, tickLog, tick);
  }
  director.step({
    world,
    nav: rt.graph,
    player: botTargetOf(parts.player),
    noises,
    tick,
    log: tickLog,
    nextShotId: parts.nextShotId,
  });
  const a = tickLog.drain();
  const botShots = director.drainShots();
  const botShotCount = Math.min(botShots.length, ROUND_CONFIG.MAX_DRAINED_SHOTS);
  for (let i = 0; i < botShotCount; i++) {
    const shot = at(botShots, i);
    const owner = findOwner(a, shot.shotId);
    if (owner === null) fail('RoundEngine.step: bot shot has no ShotFired event');
    const hit = resolveShot(world, parts.targets, shot, { id: owner, kind: 'bot' });
    applyShot(hit, parts.targets, parts.ledger, tickLog, tick);
  }
  const b = tickLog.drain();
  const health = parts.player.health;
  const enemies = director.aliveCount();
  const player = playerView(parts.player);
  const bots = director.views();
  const end = resolveEndCondition({
    playerHealth: health,
    botsAlive: enemies,
    remainingTicks: timerTicks,
  });
  return Object.freeze({
    trigger: end === null ? 'none' : 'ended',
    countdownTicks: 0,
    timerTicks,
    a,
    b,
    end,
    combat: Object.freeze({ enemies, player, bots }),
  });
}

/** S2: the only place where ports are called. The case 'Ended' is unreachable from step (S0). */
export function runPhase(
  parts: RoundParts,
  rt: MapRuntime,
  settings: Settings,
  phase: Phase,
  tick: number,
  countdownTicks: number,
  timerTicks: number,
  input: unknown,
): PhaseOutcome {
  switch (phase) {
    case 'Countdown':
      return countdownStep(countdownTicks, timerTicks, input);
    case 'AwaitingLock':
      return awaitingStep(countdownTicks, timerTicks, input);
    case 'Combat':
      return combatStep(parts, rt, settings, tick, timerTicks, input);
    case 'Ended':
      return quiet('none', countdownTicks, timerTicks);
  }
}

/** The engine events of a step: RoundEnded first, then the phase event when the phase changed. */
export function ownEvents(
  tick: number,
  from: Phase,
  to: Phase,
  end: EndCondition | null,
): readonly SimEvent[] {
  const own: SimEvent[] = [];
  if (end !== null) own.push(endedEvent(tick, end));
  if (to !== from) own.push(phaseEvent(tick, to));
  return own;
}

/** A fresh array: A, then B, then E (BR-RE-40). The last use of `at` in the assembly. */
export function joinEvents(
  a: readonly SimEvent[],
  b: readonly SimEvent[],
  own: readonly SimEvent[],
): readonly SimEvent[] {
  const out: SimEvent[] = [];
  const na = a.length;
  const nb = b.length;
  const no = own.length;
  for (let i = 0; i < na; i++) out.push(at(a, i));
  for (let i = 0; i < nb; i++) out.push(at(b, i));
  for (let i = 0; i < no; i++) out.push(at(own, i));
  return out;
}

/** S3. The order of the statements is the contract (ST-RE-22). */
export function assembleStep(
  parts: RoundParts,
  mapId: string,
  total: number,
  tick: number,
  from: Phase,
  out: PhaseOutcome,
  current: GameView,
): StepResult {
  const stats = parts.stats;
  if (from === 'Combat') {
    stats.onEvents(out.a);
    stats.onEvents(out.b);
  }
  const to = nextPhase(from, out.trigger);
  const own = ownEvents(tick, from, to, out.end);
  const relay = joinEvents(out.a, out.b, own);
  const session = out.end === null ? stats.session() : stats.finishRound(out.end.result);
  // Below this line: only buildView, buildResult, stats.round() and Object.freeze.
  const timer = out.end === null && from === 'Combat' ? out.timerTicks - 1 : out.timerTicks;
  const view =
    out.combat === null
      ? buildView(
          tick + 1,
          to,
          out.countdownTicks,
          timer,
          total,
          mapId,
          current.player,
          current.bots,
          current.enemiesRemaining,
          current.stats,
          current.session,
        )
      : buildView(
          tick + 1,
          to,
          out.countdownTicks,
          timer,
          total,
          mapId,
          out.combat.player,
          out.combat.bots,
          out.combat.enemies,
          stats.round(),
          session,
        );
  const finished =
    out.end === null || out.combat === null
      ? null
      : buildResult(
          out.end,
          stats.round(),
          out.combat.enemies,
          total - out.timerTicks,
          session,
          tick,
        );
  return Object.freeze({
    view,
    finished,
    tick: tick + 1,
    phase: to,
    countdownTicks: out.countdownTicks,
    timerTicks: timer,
    relay,
  });
}
