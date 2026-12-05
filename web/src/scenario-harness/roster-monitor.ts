// Roster and engagement monitors (BR-SH-25 to BR-SH-33, BR-SH-54, BR-SH-91): the start check, the
// per-step validity checks, solid containment every 15th Combat step, the stuck monitor with
// progress anchors, the engagement counters and the evaluation counters that tell a reader what
// was actually looked at. One RosterMonitor lives for one run; startRound resets the round state.

import type { Aabb } from '../sim-core/index';
import type { SolidDef } from '../maps/index';
import type { BotView, GameView, SimEvent } from '../round-engine/index';
import { HARNESS_CONFIG } from './harness-config';
import type { EngagementCounters, EvaluationCounters, Finding } from './harness-config';

/** The seven bot-ai states; a test keeps this list equal to the keys of BOT_STATE_RECORD. */
export const BOT_STATE_NAMES: readonly string[] = Object.freeze([
  'Patrol',
  'Investigate',
  'Engage',
  'TakeCover',
  'Flank',
  'Retreat',
  'Dead',
]);
/** A compile-time record: a state added to bot-ai without this file is a type error. */
export const BOT_STATE_RECORD: Record<BotView['state'], true> = Object.freeze({
  Patrol: true,
  Investigate: true,
  Engage: true,
  TakeCover: true,
  Flank: true,
  Retreat: true,
  Dead: true,
});

export function isBotState(state: unknown): boolean {
  return typeof state === 'string' && BOT_STATE_NAMES.includes(state);
}

export interface NavRegionNode {
  readonly pos: { readonly x: number; readonly z: number };
  readonly region: string;
}

export interface MonitorMap {
  readonly bounds: Aabb;
  readonly solids: readonly SolidDef[];
  readonly navNodes?: readonly NavRegionNode[];
}

interface StuckTrack {
  state: string;
  sinceTick: number;
  anchorTick: number;
  ax: number;
  ay: number;
  az: number;
  evaluated: boolean;
}

function finding(
  code: Finding['code'],
  round: number,
  tick: number,
  detail: string,
): Finding {
  return Object.freeze({ code, severity: 'defect', round, tick, detail });
}

function isFinite3(p: { readonly x: number; readonly y: number; readonly z: number }): boolean {
  return Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
}

export class RosterMonitor {
  readonly #map: MonitorMap;
  readonly #solids: readonly SolidDef[];
  #round = 0;
  #combatSteps = 0;
  #span = 0;
  #seenAlive: boolean[] = [];
  #invalid: boolean[] = [];
  #inSolid: boolean[] = [];
  #engaged: boolean[] = [];
  #lastEnemies = -1;
  #lastCount = -1;
  #tracks: (StuckTrack | null)[] = [];
  #flagged: boolean[] = [];
  #regions: Set<string>[] = [];
  #startChecks = 0;
  #combatMonitored = 0;
  #longest = 0;
  #evaluated = 0;
  #stuckChecks = 0;
  #solidChecks = 0;
  #botsSeenEngaged = 0;
  #botShots = 0;
  #botHitsOnPlayer = 0;
  #playerHitsOnBot = 0;

  constructor(map: MonitorMap) {
    this.#map = map;
    const kept: SolidDef[] = [];
    for (let i = 0; i < map.solids.length; i++) {
      const solid = map.solids[i];
      if (solid !== undefined && solid.tag !== 'floor') kept.push(solid);
    }
    this.#solids = kept;
  }

  /** Resets the per-round state. Run counters and the visited regions are kept. */
  startRound(round: number): void {
    this.#round = round;
    this.#combatSteps = 0;
    this.#span = 0;
    this.#seenAlive = [];
    this.#invalid = [];
    this.#inSolid = [];
    this.#engaged = [];
    this.#lastEnemies = -1;
    this.#lastCount = -1;
    this.#tracks = [];
    this.#flagged = [];
  }

  #pointInSolid(x: number, y: number, z: number): boolean {
    const e = HARNESS_CONFIG.SOLID_SHRINK;
    for (let i = 0; i < this.#solids.length; i++) {
      const box = this.#solids[i]?.box;
      if (box === undefined) continue;
      if (
        x > box.min.x + e && x < box.max.x - e &&
        y > box.min.y + e && y < box.max.y - e &&
        z > box.min.z + e && z < box.max.z - e
      ) {
        return true;
      }
    }
    return false;
  }

  #insideBounds(x: number, y: number, z: number, tolerance: number): boolean {
    const b = this.#map.bounds;
    return (
      x >= b.min.x - tolerance && x <= b.max.x + tolerance &&
      y >= b.min.y - tolerance && y <= b.max.y + tolerance &&
      z >= b.min.z - tolerance && z <= b.max.z + tolerance
    );
  }

  /** BR-SH-25 and BR-SH-26, at tick 0 of every round. */
  startCheck(view: GameView, expected: number): readonly Finding[] {
    this.#startChecks += 1;
    const out: Finding[] = [];
    const bots = view.bots;
    let alive = 0;
    const ids = new Set<string>();
    for (let i = 0; i < bots.length; i++) {
      const bot = bots[i];
      if (bot === undefined) continue;
      if (bot.alive === true) alive += 1;
      ids.add(bot.id);
    }
    if (
      bots.length !== expected ||
      alive !== expected ||
      view.enemiesRemaining !== expected ||
      ids.size !== bots.length
    ) {
      out.push(
        finding(
          'roster-count',
          this.#round,
          view.tick,
          'bots ' + bots.length + ' alive ' + alive + ' enemies ' + view.enemiesRemaining + ' expected ' + expected,
        ),
      );
    }
    let spacingBroken = false;
    for (let i = 0; i < bots.length && !spacingBroken; i++) {
      const a = bots[i];
      if (a === undefined) continue;
      for (let j = i + 1; j < bots.length; j++) {
        const b = bots[j];
        if (b === undefined) continue;
        const dx = a.pos.x - b.pos.x;
        const dy = a.pos.y - b.pos.y;
        const dz = a.pos.z - b.pos.z;
        if (!(dx * dx + dy * dy + dz * dz >= HARNESS_CONFIG.SPACING_SQ)) {
          spacingBroken = true;
          break;
        }
      }
    }
    if (spacingBroken) out.push(finding('roster-spacing', this.#round, view.tick, 'two bots closer than 2 m'));
    for (let i = 0; i < bots.length; i++) {
      const bot = bots[i];
      if (bot === undefined) continue;
      const { x, y, z } = bot.pos;
      if (!isFinite3(bot.pos) || !this.#insideBounds(x, y, z, HARNESS_CONFIG.BOUNDS_TOLERANCE)) {
        out.push(finding('bot-invalid', this.#round, view.tick, 'start position outside bounds, bot ' + i));
      } else if (this.#pointInSolid(x, y + HARNESS_CONFIG.BOT_MID_HEIGHT, z)) {
        out.push(finding('bot-in-solid', this.#round, view.tick, 'start position inside a solid, bot ' + i));
      }
    }
    return out;
  }

  #validity(view: GameView, out: Finding[]): void {
    const bots = view.bots;
    if (this.#lastCount >= 0 && bots.length !== this.#lastCount) {
      out.push(finding('roster-count', this.#round, view.tick, 'bot count changed'));
    }
    this.#lastCount = bots.length;
    let living = 0;
    for (let i = 0; i < bots.length; i++) {
      const bot = bots[i];
      if (bot === undefined) continue;
      if (bot.alive === true) living += 1;
      let problem: string | null = null;
      if (!isBotState(bot.state)) problem = 'state is not in the vocabulary';
      else if (!isFinite3(bot.pos) || !this.#insideBounds(bot.pos.x, bot.pos.y, bot.pos.z, HARNESS_CONFIG.BOUNDS_TOLERANCE)) {
        problem = 'position is not finite or outside bounds';
      } else if (!Number.isFinite(bot.health) || bot.health < 0) problem = 'health is not usable';
      else if ((bot.alive === true) === (bot.state === 'Dead')) problem = 'alive and Dead disagree';
      else if (this.#seenAlive[i] === false && bot.state !== 'Dead') problem = 'a Dead bot came back';
      if (bot.state === 'Dead') this.#seenAlive[i] = false;
      else if (this.#seenAlive[i] === undefined) this.#seenAlive[i] = true;
      if (problem !== null && this.#invalid[i] !== true) {
        this.#invalid[i] = true;
        out.push(finding('bot-invalid', this.#round, view.tick, problem + ', bot ' + i));
      }
    }
    if (view.enemiesRemaining !== living || (this.#lastEnemies >= 0 && view.enemiesRemaining > this.#lastEnemies)) {
      out.push(finding('roster-count', this.#round, view.tick, 'enemies remaining ' + view.enemiesRemaining + ' living ' + living));
    }
    this.#lastEnemies = view.enemiesRemaining;
  }

  #containment(view: GameView, out: Finding[]): void {
    this.#solidChecks += 1;
    const bots = view.bots;
    for (let i = 0; i < bots.length; i++) {
      const bot = bots[i];
      if (bot === undefined || bot.alive !== true || !isFinite3(bot.pos)) continue;
      if (this.#inSolid[i] === true) continue;
      if (this.#pointInSolid(bot.pos.x, bot.pos.y + HARNESS_CONFIG.BOT_MID_HEIGHT, bot.pos.z)) {
        this.#inSolid[i] = true;
        out.push(finding('bot-in-solid', this.#round, view.tick, 'bot ' + i));
      }
    }
    this.#visit(view);
  }

  #visit(view: GameView): void {
    const nodes = this.#map.navNodes;
    if (nodes === undefined) return;
    for (let i = 0; i < view.bots.length; i++) {
      const bot = view.bots[i];
      if (bot === undefined || bot.alive !== true) continue;
      let best = -1;
      let bestSq = Number.POSITIVE_INFINITY;
      for (let n = 0; n < nodes.length; n++) {
        const node = nodes[n];
        if (node === undefined) continue;
        const dx = node.pos.x - bot.pos.x;
        const dz = node.pos.z - bot.pos.z;
        const sq = dx * dx + dz * dz;
        if (sq < bestSq) {
          bestSq = sq;
          best = n;
        }
      }
      const node = nodes[best];
      if (node === undefined) continue;
      let seen = this.#regions[i];
      if (seen === undefined) {
        seen = new Set<string>();
        this.#regions[i] = seen;
      }
      seen.add(node.region);
    }
  }

  #stuck(view: GameView, out: Finding[]): void {
    let anyEligible = false;
    const bots = view.bots;
    for (let i = 0; i < bots.length; i++) {
      const bot = bots[i];
      if (bot === undefined) continue;
      const eligible = bot.alive === true && (bot.state === 'Patrol' || bot.state === 'Flank');
      let track = this.#tracks[i] ?? null;
      if (!eligible || !isFinite3(bot.pos)) {
        this.#tracks[i] = null;
        continue;
      }
      anyEligible = true;
      if (track === null || track.state !== bot.state) {
        track = {
          state: bot.state,
          sinceTick: view.tick,
          anchorTick: view.tick,
          ax: bot.pos.x,
          ay: bot.pos.y,
          az: bot.pos.z,
          evaluated: false,
        };
        this.#tracks[i] = track;
        continue;
      }
      const dx = bot.pos.x - track.ax;
      const dy = bot.pos.y - track.ay;
      const dz = bot.pos.z - track.az;
      if (dx * dx + dy * dy + dz * dz >= HARNESS_CONFIG.STUCK_DISTANCE * HARNESS_CONFIG.STUCK_DISTANCE) {
        track.ax = bot.pos.x;
        track.ay = bot.pos.y;
        track.az = bot.pos.z;
        track.anchorTick = view.tick;
      }
      if (!track.evaluated && view.tick - track.sinceTick >= HARNESS_CONFIG.STUCK_TICKS) {
        track.evaluated = true;
        this.#evaluated += 1;
      }
      if (this.#flagged[i] !== true && view.tick - track.anchorTick >= HARNESS_CONFIG.STUCK_TICKS) {
        this.#flagged[i] = true;
        out.push(finding('bot-stuck', this.#round, view.tick, 'bot ' + i));
      }
    }
    if (anyEligible) this.#stuckChecks += 1;
  }

  /** One observed step. `combat` says whether the step simulated a Combat tick. */
  observe(view: GameView, combat: boolean): readonly Finding[] {
    const out: Finding[] = [];
    this.#validity(view, out);
    if (!combat) {
      this.#span = 0;
      return out;
    }
    this.#combatSteps += 1;
    this.#combatMonitored += 1;
    this.#span += 1;
    if (this.#span > this.#longest) this.#longest = this.#span;
    if (this.#combatSteps % HARNESS_CONFIG.SOLID_SAMPLE_EVERY === 0) this.#containment(view, out);
    this.#stuck(view, out);
    for (let i = 0; i < view.bots.length; i++) {
      if (view.bots[i]?.state === 'Engage' && this.#engaged[i] !== true) {
        this.#engaged[i] = true;
        this.#botsSeenEngaged += 1;
      }
    }
    return out;
  }

  /** BR-SH-31 and BR-SH-32: counters over drained events, and the dead-shooter and unknown-shooter test. */
  countEvents(events: readonly SimEvent[], roster: readonly string[]): void {
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (event === undefined) continue;
      if (event.type === 'ShotFired' && event.shooterId !== 'player' && roster.includes(event.shooterId)) {
        this.#botShots += 1;
      } else if (event.type === 'ShotHit') {
        if (event.targetId === 'player') this.#botHitsOnPlayer += 1;
        else if (roster.includes(event.targetId)) this.#playerHitsOnBot += 1;
      }
    }
  }

  counters(): EngagementCounters {
    return Object.freeze({
      botsSeenEngaged: this.#botsSeenEngaged,
      botShots: this.#botShots,
      botHitsOnPlayer: this.#botHitsOnPlayer,
      playerHitsOnBot: this.#playerHitsOnBot,
    });
  }

  evaluation(): EvaluationCounters {
    return Object.freeze({
      startChecks: this.#startChecks,
      combatTicksMonitored: this.#combatMonitored,
      longestCombatSpan: this.#longest,
      botsEvaluatedForStuck: this.#evaluated,
      stuckChecks: this.#stuckChecks,
      solidChecks: this.#solidChecks,
    });
  }

  /** Distinct region labels visited per bot (informational, BR-SH-54). Null without nav nodes. */
  regionsVisited(): readonly number[] | null {
    if (this.#map.navNodes === undefined) return null;
    const counts: number[] = [];
    for (let i = 0; i < this.#regions.length; i++) counts.push(this.#regions[i]?.size ?? 0);
    return Object.freeze(counts);
  }
}
