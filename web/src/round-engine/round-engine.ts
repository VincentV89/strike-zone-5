// RoundEngine: the orchestrator of one round (rules BR-RE-01 to BR-RE-15, BR-RE-24, BR-RE-25,
// BR-RE-55, BR-RE-68 to BR-RE-78; decisions D-RE-2, D-RE-8 to D-RE-10, D-RE-13 to D-RE-18;
// SDD-RE-2, SDD-RE-6 to SDD-RE-8, SDD-RE-15, SDD-RE-17; amendments AM-RE-2, AM-RE-3, AM-SDD-RE-1,
// AM-SDD-RE-3, AM-SDD-RE-13; security design sections 5.1 and 7).
//
// The engine owns no movement, weapon, hit or bot rule. It holds the phase, the countdown, the
// timer, the two views, the result, the public log and the per-round parts, and it is the only
// writer of all of them. Every method that calls a lower unit and changes state is fail-stop:
//
//   step           S0 guards (no write), S1 inert = true, S2 runPhase (every port call), S3
//                  assembleStep (no port), S4 one commit block of assignments, S5 one emitAll on
//                  the public log, S6 inert = false as the LAST statement. A throw skips S3 to
//                  S6, so the engine stays inert: later steps are counted no-ops and only
//                  reset() recovers it.
//   reset          builds a new tracker, the new parts, the first view and the Countdown event on
//                  locals, then commits once. A throw leaves the old round intact.
//   applySettings  normalises and resolves the profile (total). Inert: stores both and calls no
//                  lower unit. Otherwise fail-stop around three ports (AM-SDD-RE-1).
//
// Nothing here is caught: there is no try. The marked commit blocks hold only assignments of
// literals, identifiers and member chains (ST-RE-19). `private` fields are plain own data at run
// time, as in BotDirector. There is no test hook in this file (SDD-RE-15).

import { StatsTracker } from '../match-stats/index';
import { buildMapRuntime } from '../maps/index';
import type { MapDefinition, MapRuntime } from '../maps/index';
import type { SessionConfig } from '../match-setup/index';
import { applyPlayerSettings, playerView } from '../player/index';
import type { QualityProfile } from '../quality-profile/index';
import { EventLog, secondsToTicks } from '../sim-core/index';
import { normalizeSettings } from '../settings/index';
import type { Settings } from '../settings/index';
import type { SessionCounters } from '../match-stats/index';
import { buildView } from './game-view';
import type { GameView, RoundResultView } from './game-view';
import {
  ROUND_CONFIG,
  bump,
  fail,
  isCounter,
  isObjectLike,
  readProp,
} from './round-config';
import type { Phase } from './round-config';
import {
  buildRound,
  copyConfig,
  emitAll,
  isMapLike,
  phaseEvent,
  resolveProfile,
} from './round-parts';
import type { RoundParts } from './round-parts';
import { assembleStep, runPhase } from './tick-pipeline';

export interface RoundArgs {
  readonly config: SessionConfig;
  readonly map: MapDefinition;
  readonly settings: Settings;
  readonly profile: QualityProfile;
  /** An integer. Reduced to 32 bits by createRng, so 0 to 4,294,967,295 give distinct streams. */
  readonly seed: number;
  /** The page-session counters; carried by game-runtime from result().session. */
  readonly session: SessionCounters;
}

export interface RoundDiagnostics {
  readonly engineRejectedSteps: number;
  readonly directorRejectedSteps: number;
  readonly directorProfileFallbacks: number;
}

export class RoundEngine {
  // Plain own data fields at run time (ST-RE-20): the modifiers exist for the compiler only.
  private readonly rt: MapRuntime;
  private readonly cfg: SessionConfig;
  private readonly seed: number;
  private readonly log: EventLog;
  private settings: Settings;
  private profile: QualityProfile;
  private parts: RoundParts;
  private phase: Phase;
  private tick: number;
  private countdownTicks: number;
  private totalTicks: number;
  private timerTicks: number;
  private current: GameView;
  private previous: GameView;
  private finished: RoundResultView | null;
  private inert: boolean;
  private rejectedSteps: number;

  private constructor(
    rt: MapRuntime,
    cfg: SessionConfig,
    seed: number,
    settings: Settings,
    profile: QualityProfile,
    parts: RoundParts,
  ) {
    const total = secondsToTicks(settings.roundDurationSec);
    const view = buildView(
      0,
      'Countdown',
      ROUND_CONFIG.COUNTDOWN_TICKS,
      total,
      total,
      cfg.mapId,
      playerView(parts.player),
      parts.director.views(),
      parts.director.aliveCount(),
      parts.stats.round(),
      parts.stats.session(),
    );
    const log = new EventLog();
    const countdown = phaseEvent(0, 'Countdown');
    // >>> commit begin
    this.rt = rt;
    this.cfg = cfg;
    this.seed = seed;
    this.log = log;
    this.settings = settings;
    this.profile = profile;
    this.parts = parts;
    this.phase = 'Countdown';
    this.tick = 0;
    this.countdownTicks = ROUND_CONFIG.COUNTDOWN_TICKS;
    this.totalTicks = total;
    this.timerTicks = total;
    this.current = view;
    this.previous = view;
    this.finished = null;
    this.inert = false;
    this.rejectedSteps = 0;
    // <<< commit end
    emitAll(log, Object.freeze([countdown]));
  }

  /**
   * Builds the map runtime once and the first round, in Countdown at tick 0. Cheap checks come
   * first, so a bad argument never pays the graph build (SDD-RE-2). Throws InvariantError with a
   * literal message for an unusable argument; a lower unit may throw its own literal.
   */
  static create(args: RoundArgs): RoundEngine {
    if (!isObjectLike(args)) fail('RoundEngine.create: args is not an object');
    const map = readProp(args, 'map');
    const rawConfig = readProp(args, 'config');
    const seed = readProp(args, 'seed');
    const rawSettings = readProp(args, 'settings');
    const rawProfile = readProp(args, 'profile');
    const session = readProp(args, 'session');
    if (typeof seed !== 'number' || !Number.isInteger(seed)) {
      fail('RoundEngine.create: seed must be an integer');
    }
    const won = readProp(session, 'won');
    const lost = readProp(session, 'lost');
    if (!isCounter(won) || !isCounter(lost)) {
      fail('RoundEngine.create: session counters are not usable');
    }
    const tracker = new StatsTracker(Object.freeze({ won, lost }));
    const cfg = copyConfig(rawConfig);
    if (cfg === null) fail('RoundEngine.create: config is not usable');
    if (!isMapLike(map)) fail('RoundEngine.create: map is not an object');
    const settings = normalizeSettings(rawSettings);
    const profile = resolveProfile(rawProfile);
    const rt = buildMapRuntime(map);
    const parts = buildRound(rt, cfg, settings, profile, seed, tracker);
    return new RoundEngine(rt, cfg, seed, settings, profile, parts);
  }

  /**
   * One tick. Never throws because of its argument. A throw from a lower unit passes through
   * unchanged and leaves the engine inert until reset(). A step after Ended is a no-op.
   */
  step(input: unknown): void {
    if (this.inert) {
      this.rejectedSteps = bump(this.rejectedSteps);
      return;
    }
    if (this.phase === 'Ended') return;
    if (this.tick >= ROUND_CONFIG.MAX_TICK) {
      this.rejectedSteps = bump(this.rejectedSteps);
      return;
    }
    this.inert = true;
    const out = runPhase(
      this.parts,
      this.rt,
      this.settings,
      this.phase,
      this.tick,
      this.countdownTicks,
      this.timerTicks,
      input,
    );
    const next = assembleStep(
      this.parts,
      this.cfg.mapId,
      this.totalTicks,
      this.tick,
      this.phase,
      out,
      this.current,
    );
    // >>> commit begin
    this.previous = this.current;
    this.current = next.view;
    this.finished = next.finished;
    this.tick = next.tick;
    this.phase = next.phase;
    this.countdownTicks = next.countdownTicks;
    this.timerTicks = next.timerTicks;
    // <<< commit end
    emitAll(this.log, next.relay);
    this.inert = false;
  }

  /**
   * A new round with the same map runtime, config, seed, the latest normalised settings and
   * profile, and the current session counters. Equal to a fresh create. Legal in every phase and
   * after a fault. Clears undrained events, then emits the Countdown event.
   */
  reset(): void {
    const tracker = new StatsTracker(this.parts.stats.session());
    const parts = buildRound(this.rt, this.cfg, this.settings, this.profile, this.seed, tracker);
    const total = secondsToTicks(this.settings.roundDurationSec);
    const view = buildView(
      0,
      'Countdown',
      ROUND_CONFIG.COUNTDOWN_TICKS,
      total,
      total,
      this.cfg.mapId,
      playerView(parts.player),
      parts.director.views(),
      parts.director.aliveCount(),
      parts.stats.round(),
      parts.stats.session(),
    );
    const countdown = phaseEvent(0, 'Countdown');
    // >>> commit begin
    this.parts = parts;
    this.phase = 'Countdown';
    this.tick = 0;
    this.countdownTicks = ROUND_CONFIG.COUNTDOWN_TICKS;
    this.totalTicks = total;
    this.timerTicks = total;
    this.current = view;
    this.previous = view;
    this.finished = null;
    this.inert = false;
    // <<< commit end
    this.log.clear();
    emitAll(this.log, Object.freeze([countdown]));
  }

  /**
   * Stores new settings and a new quality profile and shows the new field of view at once. Never
   * throws because of its arguments. Does not change the timer, the phase, the statistics or the
   * tick. While inert it only stores the values for the next reset (AM-SDD-RE-1).
   */
  applySettings(s: unknown, p: unknown): void {
    const settings = normalizeSettings(s);
    const profile = resolveProfile(p);
    if (this.inert) {
      this.settings = settings;
      this.profile = profile;
      return;
    }
    this.inert = true;
    applyPlayerSettings(this.parts.player, settings);
    this.parts.director.setProfile(profile);
    const player = playerView(this.parts.player);
    const view = buildView(
      this.current.tick,
      this.phase,
      this.countdownTicks,
      this.timerTicks,
      this.totalTicks,
      this.cfg.mapId,
      player,
      this.current.bots,
      this.current.enemiesRemaining,
      this.current.stats,
      this.current.session,
    );
    // >>> commit begin
    this.settings = settings;
    this.profile = profile;
    this.current = view;
    // <<< commit end
    this.inert = false;
  }

  view(): GameView {
    return this.current;
  }

  /** The snapshot before the last processed step; view() itself after create or reset. */
  previousView(): GameView {
    return this.previous;
  }

  /** Null until the round ends, then the same frozen object on every call. */
  result(): RoundResultView | null {
    return this.finished;
  }

  /** The public log. The engine never drains it: consumers do, and reset() clears it. */
  events(): EventLog {
    return this.log;
  }

  /** The only query that calls a lower unit. All values are 0 in a clean run. */
  diagnostics(): RoundDiagnostics {
    const c = this.parts.director.counters();
    return Object.freeze({
      engineRejectedSteps: this.rejectedSteps,
      directorRejectedSteps: c.rejectedSteps,
      directorProfileFallbacks: c.profileFallbacks,
    });
  }
}
