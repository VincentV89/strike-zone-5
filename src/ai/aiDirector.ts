import {
  angleBetween,
  approach,
  approachAngle,
  clamp,
  DEG,
  directionFromAngles,
  distance,
  distanceXZ,
  normalize,
  perturbDirection,
  sub,
  wrapAngle,
  yawTowards,
  type Vec3,
} from '../core/math';
import type { Rng } from '../core/rng';
import { resolveHitscan, type HitscanTarget, type ShotResult } from '../combat/hitscan';
import { moveCharacter } from '../physics/characterMover';
import type { CollisionWorld } from '../physics/collisionWorld';
import { smoothPath } from '../navigation/buildNavGraph';
import type { NavGraph } from '../navigation/navGraph';
import { Bot, type BotStateName } from './bot';
import {
  BOT_HEARING_GUNSHOT,
  BOT_HEARING_SPRINT,
  BOT_VISION_FOV_DEG,
  BOT_WEAPON,
  REACQUIRE_GRACE,
  type DifficultyParams,
} from './difficulty';
import { canHear, canSee } from './perception';

export interface AIPlayerView {
  feet: Vec3;
  height: number;
  eye: Vec3;
  alive: boolean;
  hitboxes: HitscanTarget['hitboxes'];
}

export interface TransitionLogEntry {
  t: number;
  botId: string;
  from: BotStateName;
  to: BotStateName;
  reason: string;
}

export type BotShotOutcome = { result: ShotResult; hitPlayer: boolean };

export interface AIHooks {
  /** Applies a resolved bot shot (damage to the player, effects). */
  onBotShot(bot: Bot, origin: Vec3, dir: Vec3, result: ShotResult): void;
  onBotReload(bot: Bot): void;
  onBotFootstep(bot: Bot): void;
}

export interface AIContext {
  world: CollisionWorld;
  nav: NavGraph;
  rng: Rng;
  sightRange: number;
  params: DifficultyParams;
  hooks: AIHooks;
}

export interface AIStats {
  updates: number;
  totalMs: number;
  maxMs: number;
  replans: number;
  perceptionChecks: number;
}

const PERCEPTION_INTERVAL = 0.1;
const THINK_INTERVAL = 0.1;
const REPLAN_INTERVAL = 0.5;
const STUCK_WINDOW = 2;
const STUCK_DISTANCE = 0.3;
const LOSE_SIGHT_TIMEOUT = 2.5;
const SPEED = { patrol: 3.0, investigate: 4.5, engage: 3.8, cover: 5.5, flank: 5.5, retreat: 5.5 };
const TRANSITION_LOG_LIMIT = 5000;

/**
 * Runs every bot's finite state machine (Patrol, Investigate, Engage, TakeCover, Flank, Retreat,
 * Dead). Perception and decisions are time-sliced (10 Hz, staggered per bot); movement, aiming
 * and firing run every tick. Path planning is throttled to one re-plan per bot per 0.5 s.
 */
export class AIDirector {
  readonly bots: Bot[] = [];
  readonly transitions: TransitionLogEntry[] = [];
  readonly stats: AIStats = { updates: 0, totalMs: 0, maxMs: 0, replans: 0, perceptionChecks: 0 };
  /** Flank sector (0–7 around the target) → bot id; one bot per route. */
  readonly flankClaims = new Map<number, string>();
  private callouts: { at: number; pos: Vec3; from: string }[] = [];
  private time = 0;
  private player: AIPlayerView | null = null;
  /** Test hook: when false bots perceive nothing (used to stage deterministic scenarios). */
  perceptionEnabled = true;
  /** Test hook: bots in this set keep perceiving, aiming and firing but do not move. */
  readonly holdPosition = new Set<string>();
  /** Counts of state entries since the last reset, per state. */
  readonly stateEntries: Record<BotStateName, number> = {
    Patrol: 0,
    Investigate: 0,
    Engage: 0,
    TakeCover: 0,
    Flank: 0,
    Retreat: 0,
    Dead: 0,
  };

  constructor(private ctx: AIContext) {}

  setContext(ctx: AIContext): void {
    this.ctx = ctx;
  }

  get params(): DifficultyParams {
    return this.ctx.params;
  }

  reset(): void {
    this.bots.length = 0;
    this.transitions.length = 0;
    this.flankClaims.clear();
    this.holdPosition.clear();
    this.callouts = [];
    this.time = 0;
    this.stats.updates = 0;
    this.stats.totalMs = 0;
    this.stats.maxMs = 0;
    this.stats.replans = 0;
    this.stats.perceptionChecks = 0;
    for (const k of Object.keys(this.stateEntries) as BotStateName[]) this.stateEntries[k] = 0;
  }

  /** Spawns exactly `count` bots on distinct spawn points (shuffled deterministically). */
  spawn(count: number, spawnPoints: readonly Vec3[], facing: Vec3, time: number): Bot[] {
    if (spawnPoints.length < count) {
      throw new Error(`Need ${count} spawn points but the map only provides ${spawnPoints.length}`);
    }
    this.time = time;
    const points = this.ctx.rng.shuffle([...spawnPoints]).slice(0, count);
    points.forEach((p, i) => {
      const bot = new Bot(i, p, yawTowards(p, facing));
      bot.stateEnteredAt = time;
      bot.stuckSampleTime = time;
      bot.lastProgressTime = time;
      bot.nextRepositionAt = time;
      bot.waitUntil = time + this.ctx.rng.range(0, 1.5);
      this.bots.push(bot);
      this.stateEntries.Patrol++;
    });
    return this.bots;
  }

  aliveCount(): number {
    let n = 0;
    for (const b of this.bots) if (b.alive) n++;
    return n;
  }

  // ---------------------------------------------------------------------------------------
  // Stimuli
  // ---------------------------------------------------------------------------------------

  /** A player gunshot at `pos`: every bot within hearing range gets a position estimate. */
  notifyGunshot(pos: Vec3): void {
    if (!this.perceptionEnabled) return;
    for (const bot of this.bots) {
      if (!bot.alive || !canHear(bot.eye, pos, BOT_HEARING_GUNSHOT)) continue;
      this.hearStimulus(bot, pos, 'heard gunfire');
    }
  }

  notifyFootstep(pos: Vec3, sprinting: boolean): void {
    if (!this.perceptionEnabled || !sprinting) return;
    for (const bot of this.bots) {
      if (!bot.alive || !canHear(bot.pos, pos, BOT_HEARING_SPRINT)) continue;
      this.hearStimulus(bot, pos, 'heard footsteps');
    }
  }

  private hearStimulus(bot: Bot, pos: Vec3, reason: string): void {
    bot.lastStimulusTime = this.time;
    bot.suspectedPos = { ...pos };
    if (bot.state === 'Patrol') {
      this.transition(bot, 'Investigate', reason);
    } else if (bot.state === 'Investigate') {
      bot.investigateDeadline = this.time + this.ctx.rng.range(8, 12);
      this.planPath(bot, pos);
    } else if (!bot.canSee && (bot.state === 'Engage' || bot.state === 'TakeCover')) {
      bot.lastKnownPos = { ...pos };
    }
  }

  /** Called by the simulation after damage has been applied to a bot. */
  notifyBotDamaged(bot: Bot, from: Vec3): void {
    if (!bot.alive) return;
    bot.lastDamageTime = this.time;
    bot.lastDamageFrom = { ...from };
    // Being shot reveals the shooter's approximate position.
    bot.lastKnownPos = { ...from };
    bot.lastStimulusTime = this.time;
    const p = this.params;
    if (bot.health < p.retreatHealth && !bot.hasRetreated && bot.state !== 'Retreat') {
      this.transition(bot, 'Retreat', `health ${bot.health} below ${p.retreatHealth}`);
      return;
    }
    if (bot.state === 'TakeCover' || bot.state === 'Retreat') return;
    if (this.time - bot.lastCoverDecision > 3) {
      bot.lastCoverDecision = this.time;
      if (this.ctx.rng.chance(p.takeCoverChance)) {
        this.transition(bot, 'TakeCover', 'took damage');
        return;
      }
    }
    if (bot.state === 'Patrol' || bot.state === 'Investigate')
      this.transition(bot, 'Engage', 'took damage');
  }

  notifyBotKilled(bot: Bot): void {
    bot.alive = false;
    bot.health = 0;
    bot.deathTime = this.time;
    bot.deathYaw = bot.yaw;
    bot.velocity.x = bot.velocity.y = bot.velocity.z = 0;
    bot.clearPath();
    this.transition(bot, 'Dead', 'health 0');
  }

  // ---------------------------------------------------------------------------------------
  // Main update
  // ---------------------------------------------------------------------------------------

  update(dt: number, time: number, player: AIPlayerView): void {
    const t0 = performance.now();
    this.time = time;
    this.player = player;
    this.processCallouts();
    for (const bot of this.bots) {
      if (!bot.alive) continue;
      const slot = (time + bot.thinkOffset) % PERCEPTION_INTERVAL;
      if (slot < dt) this.perceive(bot);
      const thinkSlot = (time + bot.thinkOffset + 0.05) % THINK_INTERVAL;
      if (thinkSlot < dt) this.think(bot);
      this.updateWeapon(bot, dt);
      this.updateAim(bot, dt);
      this.tryFire(bot);
      if (!this.holdPosition.has(bot.id)) this.move(bot, dt);
      bot.updateHitboxes();
    }
    const elapsed = performance.now() - t0;
    this.stats.updates++;
    this.stats.totalMs += elapsed;
    if (elapsed > this.stats.maxMs) this.stats.maxMs = elapsed;
  }

  private transition(bot: Bot, to: BotStateName, reason: string): void {
    const from = bot.state;
    if (from === to || from === 'Dead') return;
    this.exitState(bot, from);
    bot.state = to;
    bot.stateEnteredAt = this.time;
    this.stateEntries[to]++;
    if (this.transitions.length >= TRANSITION_LOG_LIMIT) this.transitions.shift();
    this.transitions.push({
      t: Math.round(this.time * 1000) / 1000,
      botId: bot.id,
      from,
      to,
      reason,
    });
    this.enterState(bot, to);
  }

  private exitState(bot: Bot, from: BotStateName): void {
    if (from === 'Flank') this.releaseFlank(bot);
    if (from === 'TakeCover') bot.coverPos = null;
  }

  private enterState(bot: Bot, to: BotStateName): void {
    const rng = this.ctx.rng;
    switch (to) {
      case 'Patrol':
        bot.moveSpeed = SPEED.patrol;
        bot.clearPath();
        bot.waitUntil = this.time + rng.range(0.3, 1.2);
        break;
      case 'Investigate':
        bot.moveSpeed = SPEED.investigate;
        bot.investigateDeadline = this.time + rng.range(8, 12);
        if (bot.suspectedPos) this.planPath(bot, bot.suspectedPos);
        break;
      case 'Engage':
        bot.moveSpeed = SPEED.engage;
        bot.clearPath();
        // Entering Engage (e.g. peeking from cover) grants a fresh window to re-acquire the target.
        bot.lastStimulusTime = Math.max(bot.lastStimulusTime, this.time);
        bot.nextRepositionAt =
          this.time + rng.range(this.params.repositionMin, this.params.repositionMax) * 0.5;
        if (bot.burstRemaining <= 0)
          bot.burstRemaining = rng.int(this.params.burstMin, this.params.burstMax);
        break;
      case 'TakeCover':
        bot.moveSpeed = SPEED.cover;
        bot.lastCoverDecision = this.time;
        // No cover nearby: fight from where we stand.
        if (!this.chooseCover(bot)) this.transition(bot, 'Engage', 'no cover found');
        break;
      case 'Flank':
        bot.moveSpeed = SPEED.flank;
        break;
      case 'Retreat':
        bot.moveSpeed = SPEED.retreat;
        bot.hasRetreated = true;
        this.chooseRetreat(bot);
        if (bot.mag < BOT_WEAPON.magSize && bot.reserve > 0 && !bot.reloading)
          this.startReload(bot);
        break;
      case 'Dead':
        bot.clearPath();
        break;
    }
  }

  // ---------------------------------------------------------------------------------------
  // Perception
  // ---------------------------------------------------------------------------------------

  private perceive(bot: Bot): void {
    const player = this.player;
    if (!player) return;
    this.stats.perceptionChecks++;
    const sees =
      this.perceptionEnabled &&
      player.alive &&
      canSee(this.ctx.world, {
        eye: bot.eye,
        yaw: bot.yaw,
        fovDeg: BOT_VISION_FOV_DEG,
        range: this.ctx.sightRange,
        targetFeet: player.feet,
        targetHeight: player.height,
      });
    if (sees) {
      if (!bot.canSee) {
        const longGap = this.time - bot.lastSeenTime > REACQUIRE_GRACE;
        if (longGap) {
          bot.reactionReadyAt =
            this.time + this.ctx.rng.range(this.params.reactionMin, this.params.reactionMax);
          bot.acquiredAt = this.time;
          bot.awaitingFirstShot = true;
          if (this.params.squadCallouts) {
            this.callouts.push({
              at: this.time + 1 + this.ctx.rng.range(0, 0.5),
              pos: { ...player.feet },
              from: bot.id,
            });
          }
        }
      }
      bot.lastSeenTime = this.time;
      bot.lastSightEye = bot.eye;
      bot.lastKnownPos = { ...player.feet };
      bot.lastStimulusTime = this.time;
      if (bot.state === 'Patrol' || bot.state === 'Investigate')
        this.transition(bot, 'Engage', 'spotted player');
    }
    bot.canSee = sees;
  }

  private processCallouts(): void {
    if (this.callouts.length === 0) return;
    const due = this.callouts.filter((c) => c.at <= this.time);
    if (due.length === 0) return;
    this.callouts = this.callouts.filter((c) => c.at > this.time);
    for (const c of due) {
      const caller = this.bots.find((b) => b.id === c.from);
      if (!caller || !caller.alive) continue;
      for (const bot of this.bots) {
        if (bot === caller || !bot.alive || bot.canSee) continue;
        if (bot.state !== 'Patrol') continue;
        if (distance(bot.pos, caller.pos) > 45) continue;
        bot.suspectedPos = { ...c.pos };
        bot.lastStimulusTime = this.time;
        this.transition(bot, 'Investigate', `callout from ${caller.id}`);
      }
    }
  }

  // ---------------------------------------------------------------------------------------
  // Decisions (10 Hz)
  // ---------------------------------------------------------------------------------------

  private think(bot: Bot): void {
    if (bot.pendingDestination && this.time - bot.lastPlanTime >= REPLAN_INTERVAL) {
      this.planPath(bot, bot.pendingDestination);
    }
    switch (bot.state) {
      case 'Patrol':
        return this.thinkPatrol(bot);
      case 'Investigate':
        return this.thinkInvestigate(bot);
      case 'Engage':
        return this.thinkEngage(bot);
      case 'TakeCover':
        return this.thinkCover(bot);
      case 'Flank':
        return this.thinkFlank(bot);
      case 'Retreat':
        return this.thinkRetreat(bot);
      case 'Dead':
        return;
    }
  }

  private thinkPatrol(bot: Bot): void {
    if (bot.hasPath() || bot.pendingDestination || this.time < bot.waitUntil) return;
    const dest = this.pickPatrolDestination(bot);
    if (dest) this.planPath(bot, dest);
    bot.waitUntil = this.time + this.ctx.rng.range(0.4, 1.4);
  }

  private pickPatrolDestination(bot: Bot): Vec3 | null {
    const nav = this.ctx.nav;
    const rng = this.ctx.rng;
    for (let attempt = 0; attempt < 12; attempt++) {
      const node = nav.nodes[rng.int(0, nav.nodes.length - 1)];
      if (!node) continue;
      const d = distanceXZ(node.pos, bot.pos);
      if (d < 10 || d > 45) continue;
      if (bot.recentDestinations.some((r) => distanceXZ(r, node.pos) < 8)) continue;
      bot.recentDestinations.push({ ...node.pos });
      if (bot.recentDestinations.length > 4) bot.recentDestinations.shift();
      return node.pos;
    }
    const fallback = nav.nodes[rng.int(0, nav.nodes.length - 1)];
    return fallback ? fallback.pos : null;
  }

  private thinkInvestigate(bot: Bot): void {
    if (this.time > bot.investigateDeadline) {
      this.transition(bot, 'Patrol', 'search timed out');
      return;
    }
    if (!bot.hasPath() && !bot.pendingDestination && this.time >= bot.waitUntil) {
      // Search around the suspected position.
      const centre = bot.suspectedPos ?? bot.pos;
      const nodes = this.ctx.nav.nodesNear(centre, 7);
      if (nodes.length > 0) {
        const pick = this.ctx.nav.node(this.ctx.rng.pick(nodes)).pos;
        this.planPath(bot, pick);
      }
      bot.waitUntil = this.time + this.ctx.rng.range(0.8, 1.6);
    }
  }

  private engagedCount(): number {
    let n = 0;
    for (const b of this.bots) if (b.alive && (b.state === 'Engage' || b.state === 'Flank')) n++;
    return n;
  }

  private thinkEngage(bot: Bot): void {
    const player = this.player;
    const p = this.params;
    if (!player || !player.alive) {
      this.transition(bot, 'Patrol', 'target gone');
      return;
    }
    const lastContact = Math.max(bot.lastSeenTime, bot.lastStimulusTime);
    if (!bot.canSee && this.time - lastContact > LOSE_SIGHT_TIMEOUT) {
      bot.suspectedPos = bot.lastKnownPos ? { ...bot.lastKnownPos } : null;
      this.transition(bot, 'Investigate', 'lost sight');
      return;
    }
    if (bot.mag === 0 && bot.reserve === 0) {
      this.transition(bot, 'Retreat', 'out of ammo');
      return;
    }
    const target = bot.lastKnownPos ?? player.feet;
    const dist = distanceXZ(bot.pos, target);
    if (!bot.canSee) {
      // Chase the last known position until sight is regained.
      if (!bot.hasPath() && !bot.pendingDestination) this.planPath(bot, target);
      return;
    }
    if (
      this.time >= bot.nextRepositionAt ||
      dist < 4 ||
      (this.time < bot.holdFireUntil && !bot.hasPath())
    ) {
      bot.nextRepositionAt = this.time + this.ctx.rng.range(p.repositionMin, p.repositionMax);
      if (this.engagedCount() >= 2 && this.ctx.rng.chance(p.flankChance) && this.tryStartFlank(bot))
        return;
      const spot = this.pickEngagePosition(bot, target, dist);
      if (spot) this.planPath(bot, spot);
    }
  }

  /** A nearby node 3–8 m away that keeps line of sight to the target at a sensible range. */
  private pickEngagePosition(bot: Bot, target: Vec3, currentDist: number): Vec3 | null {
    const nav = this.ctx.nav;
    const world = this.ctx.world;
    const candidates = nav.nodesNear(bot.pos, 8).filter((id) => {
      const pos = nav.node(id).pos;
      const d = distanceXZ(pos, bot.pos);
      return d >= 3 && Math.abs(pos.y - bot.pos.y) < 0.6;
    });
    this.ctx.rng.shuffle(candidates);
    const targetChest = { x: target.x, y: target.y + 1.2, z: target.z };
    for (const id of candidates.slice(0, 10)) {
      const pos = nav.node(id).pos;
      const dT = distanceXZ(pos, target);
      if (dT < 6 || dT > 40) continue;
      if (currentDist < 6 && dT < currentDist) continue;
      if (world.lineOfSight({ x: pos.x, y: pos.y + 1.6, z: pos.z }, targetChest)) return pos;
    }
    const any = candidates[0];
    return any !== undefined ? nav.node(any).pos : null;
  }

  // --- Take cover ---------------------------------------------------------------------------

  private threatEye(bot: Bot): Vec3 | null {
    const player = this.player;
    if (bot.canSee && player) return player.eye;
    const k = bot.lastKnownPos ?? bot.lastDamageFrom;
    return k ? { x: k.x, y: k.y + 1.7, z: k.z } : player ? player.eye : null;
  }

  private isCoveredAt(pos: Vec3, threatEye: Vec3): boolean {
    const chest = { x: pos.x, y: pos.y + 1.1, z: pos.z };
    return !this.ctx.world.lineOfSight(threatEye, chest);
  }

  /**
   * Picks the best nearby nav node that hides a standing bot (chest and head) from the threat.
   * Candidates are scored by distance, penalising spots that bring the bot closer to the threat.
   */
  private chooseCover(bot: Bot): boolean {
    const threat = this.threatEye(bot);
    if (!threat) return false;
    const nav = this.ctx.nav;
    const myThreatDist = distanceXZ(bot.pos, threat);
    const scored = nav
      .nodesNear(bot.pos, 16)
      .map((id) => nav.node(id).pos)
      .filter((p) => Math.abs(p.y - bot.pos.y) < 1 && distanceXZ(p, threat) > 5)
      .map((p) => {
        const d = distanceXZ(p, bot.pos);
        const closer = Math.max(0, myThreatDist - distanceXZ(p, threat));
        return { p, score: d + closer * 1.5 };
      })
      .sort((a, b) => a.score - b.score);
    let checks = 0;
    for (const { p: pos } of scored) {
      if (checks++ > 400) break;
      // Cover must block the threat from the chest *and* the head of a standing bot.
      if (!this.isCoveredAt(pos, threat)) continue;
      if (this.ctx.world.lineOfSight(threat, { x: pos.x, y: pos.y + 1.6, z: pos.z })) continue;
      if (
        this.bots.some(
          (o) => o !== bot && o.alive && o.coverPos && distanceXZ(o.coverPos, pos) < 1.2,
        )
      )
        continue;
      bot.coverPos = { ...pos };
      bot.coverCheckAt = this.time + 0.5;
      bot.waitUntil = Infinity;
      this.planPath(bot, pos, true);
      return true;
    }
    return false;
  }

  private thinkCover(bot: Bot): void {
    const threat = this.threatEye(bot);
    if (!bot.coverPos || !threat) {
      this.transition(bot, 'Engage', 'cover lost');
      return;
    }
    const arrived = distanceXZ(bot.pos, bot.coverPos) < 0.8 && !bot.hasPath();
    if (arrived && bot.waitUntil === Infinity) {
      bot.waitUntil = this.time + this.ctx.rng.range(1.5, 3);
      if (bot.mag < BOT_WEAPON.magSize * 0.6 && bot.reserve > 0) this.startReload(bot);
    }
    if (this.time >= bot.coverCheckAt) {
      bot.coverCheckAt = this.time + 0.5;
      const exposed = arrived
        ? !this.isCoveredAt(bot.pos, threat)
        : !this.isCoveredAt(bot.coverPos, threat);
      if (exposed) {
        // Re-evaluate: find a new cover point, or fight back if none.
        if (!this.chooseCover(bot)) this.transition(bot, 'Engage', 'cover compromised');
        return;
      }
    }
    if (arrived && this.time >= bot.waitUntil && !bot.reloading) {
      if (bot.canSee || this.time - bot.lastSeenTime < 6)
        this.transition(bot, 'Engage', 'peeking from cover');
      else {
        bot.suspectedPos = bot.lastKnownPos ? { ...bot.lastKnownPos } : null;
        this.transition(bot, 'Investigate', 'threat not visible');
      }
    }
    // Safety net: never sit in cover forever.
    if (this.time - bot.stateEnteredAt > 15) this.transition(bot, 'Engage', 'cover timeout');
  }

  // --- Flank --------------------------------------------------------------------------------

  private releaseFlank(bot: Bot): void {
    if (bot.flankSector !== null && this.flankClaims.get(bot.flankSector) === bot.id) {
      this.flankClaims.delete(bot.flankSector);
    }
    bot.flankSector = null;
  }

  /**
   * Plans a flanking route: a goal 90° around the target from the bot's current bearing, reached
   * by a path that avoids the direct route's nodes. Only one bot may claim each of the 8 sectors.
   */
  tryStartFlank(bot: Bot): boolean {
    const target = bot.lastKnownPos;
    if (!target) return false;
    const nav = this.ctx.nav;
    const startNode = nav.nearest(bot.pos);
    const targetNode = nav.nearest(target);
    const direct = nav.findPath(startNode, targetNode);
    if (!direct || direct.length < 3) return false;
    const directSet = new Set(direct);
    const bearing = yawTowards(target, bot.pos);
    const dist = distanceXZ(bot.pos, target);
    const radius = clamp(dist * 0.7, 8, 20);
    const sides = this.ctx.rng.chance(0.5) ? [1, -1] : [-1, 1];
    for (const side of sides) {
      for (const swing of [90, 70, 110]) {
        const angle = bearing + side * swing * DEG;
        const dir = directionFromAngles(angle, 0);
        const goalPoint = {
          x: target.x + dir.x * radius,
          y: target.y,
          z: target.z + dir.z * radius,
        };
        const goalNode = nav.nearest(
          goalPoint,
          (id) => Math.abs(nav.node(id).pos.y - target.y) < 1,
        );
        if (goalNode < 0) continue;
        const goal = nav.node(goalNode).pos;
        // Approach bearing must differ from the direct one by ≥ 45°.
        const approachDiff = angleBetween(sub(target, goal), sub(target, bot.pos));
        if (approachDiff < 45 * DEG) continue;
        const sector =
          ((Math.round(wrapAngle(yawTowards(target, goal)) / (Math.PI / 4)) % 8) + 8) % 8;
        const claimant = this.flankClaims.get(sector);
        if (
          claimant &&
          claimant !== bot.id &&
          this.bots.some((b) => b.id === claimant && b.alive && b.state === 'Flank')
        )
          continue;
        const path = nav.findPath(startNode, goalNode, {
          nodeCostMultiplier: (id) => (directSet.has(id) ? 8 : 1),
          maxExpansions: 6000,
        });
        if (!path || path.length < 2) continue;
        const shared = path.filter((id) => directSet.has(id)).length / path.length;
        if (shared > 0.5) continue;
        this.flankClaims.set(sector, bot.id);
        bot.flankSector = sector;
        bot.flankPathNodes = path;
        bot.flankDirectNodes = direct;
        this.transition(bot, 'Flank', `flanking via sector ${sector}`);
        this.applyNodePath(bot, path, goal);
        this.stats.replans++;
        return true;
      }
    }
    return false;
  }

  private thinkFlank(bot: Bot): void {
    const elapsed = this.time - bot.stateEnteredAt;
    const player = this.player;
    if (bot.canSee && player && (distanceXZ(bot.pos, player.feet) < 22 || elapsed > 4)) {
      this.transition(bot, 'Engage', 'flank complete: target in sight');
      return;
    }
    if (!bot.hasPath() || elapsed > 18) {
      if (bot.canSee) this.transition(bot, 'Engage', 'flank arrived');
      else {
        bot.suspectedPos = bot.lastKnownPos ? { ...bot.lastKnownPos } : null;
        this.transition(bot, 'Investigate', 'flank arrived, searching');
      }
    }
  }

  // --- Retreat ------------------------------------------------------------------------------

  private chooseRetreat(bot: Bot): void {
    const threat = this.threatEye(bot);
    const nav = this.ctx.nav;
    if (!threat) return;
    const myDist = distanceXZ(bot.pos, threat);
    const candidates = nav
      .nodesNear(bot.pos, 26)
      .map((id) => nav.node(id).pos)
      .filter((p) => {
        const d = distanceXZ(p, bot.pos);
        return d > 8 && distanceXZ(p, threat) > myDist + 6 && Math.abs(p.y - bot.pos.y) < 1;
      });
    this.ctx.rng.shuffle(candidates);
    let best: Vec3 | null = null;
    for (const pos of candidates.slice(0, 30)) {
      if (this.isCoveredAt(pos, threat)) {
        best = pos;
        break;
      }
      if (!best) best = pos;
    }
    if (best) {
      bot.coverPos = { ...best };
      this.planPath(bot, best, true);
    } else {
      // Nowhere better: back straight away from the threat.
      const away = normalize({ x: bot.pos.x - threat.x, y: 0, z: bot.pos.z - threat.z });
      this.planPath(
        bot,
        { x: bot.pos.x + away.x * 10, y: bot.pos.y, z: bot.pos.z + away.z * 10 },
        true,
      );
    }
    bot.waitUntil = Infinity;
  }

  private thinkRetreat(bot: Bot): void {
    const arrived = !bot.hasPath() && !bot.pendingDestination;
    if (arrived && bot.waitUntil === Infinity) bot.waitUntil = this.time + this.ctx.rng.range(2, 3);
    const done =
      (arrived && this.time >= bot.waitUntil && !bot.reloading) ||
      this.time - bot.stateEnteredAt > 12;
    if (!done) return;
    if (bot.mag === 0 && bot.reserve === 0) {
      // Regrouping restocks a dry bot (a spare-magazine pouch) so it never becomes harmless.
      bot.reserve = BOT_WEAPON.magSize * 3;
      this.startReload(bot);
    }
    if (bot.canSee) this.transition(bot, 'Engage', 'regrouped, target visible');
    else if (this.time - bot.lastDamageTime < 3)
      this.transition(bot, 'TakeCover', 'still under fire');
    else {
      bot.suspectedPos = bot.lastKnownPos ? { ...bot.lastKnownPos } : null;
      this.transition(bot, 'Investigate', 'regrouped, hunting');
    }
  }

  // ---------------------------------------------------------------------------------------
  // Weapon, aim, fire
  // ---------------------------------------------------------------------------------------

  private startReload(bot: Bot): void {
    if (bot.reloading || bot.reserve <= 0 || bot.mag >= BOT_WEAPON.magSize) return;
    bot.reloadUntil = this.time + BOT_WEAPON.reloadTime;
    this.ctx.hooks.onBotReload(bot);
  }

  private updateWeapon(bot: Bot, dt: number): void {
    if (bot.cooldown > 0) bot.cooldown -= dt;
    if (bot.reloading && this.time >= bot.reloadUntil) {
      const moved = Math.min(BOT_WEAPON.magSize - bot.mag, bot.reserve);
      bot.mag += moved;
      bot.reserve -= moved;
      bot.reloadUntil = 0;
    }
  }

  private aimTarget(bot: Bot): Vec3 | null {
    const player = this.player;
    if (
      bot.state === 'Engage' ||
      bot.state === 'TakeCover' ||
      bot.state === 'Flank' ||
      bot.state === 'Retreat'
    ) {
      if (bot.canSee && player)
        return { x: player.feet.x, y: player.feet.y + player.height * 0.6, z: player.feet.z };
      if (bot.state === 'Engage' && bot.lastKnownPos && !bot.hasPath()) {
        return { x: bot.lastKnownPos.x, y: bot.lastKnownPos.y + 1.1, z: bot.lastKnownPos.z };
      }
    }
    return null;
  }

  private updateAim(bot: Bot, dt: number): void {
    const turn = this.params.turnRateDeg * DEG * dt;
    const target = this.aimTarget(bot);
    if (target) {
      const eye = bot.eye;
      const desiredYaw = yawTowards(eye, target);
      const desiredPitch = Math.atan2(
        target.y - eye.y,
        Math.hypot(target.x - eye.x, target.z - eye.z),
      );
      bot.yaw = approachAngle(bot.yaw, desiredYaw, turn);
      bot.pitch = approach(bot.pitch, desiredPitch, turn);
      return;
    }
    // Look where we are going (or scan while waiting).
    const speed = Math.hypot(bot.velocity.x, bot.velocity.z);
    if (speed > 0.5) {
      bot.yaw = approachAngle(bot.yaw, Math.atan2(-bot.velocity.x, -bot.velocity.z), turn * 1.5);
    } else if (bot.state === 'Investigate' || bot.state === 'Patrol') {
      bot.yaw = wrapAngle(bot.yaw + Math.sin(this.time * 0.9 + bot.index) * turn * 0.4);
    }
    bot.pitch = approach(bot.pitch, 0, turn);
  }

  private tryFire(bot: Bot): void {
    const player = this.player;
    if (!player || !player.alive || !bot.canSee) return;
    if (bot.state !== 'Engage' && bot.state !== 'TakeCover' && bot.state !== 'Flank') return;
    if (this.time < bot.reactionReadyAt || bot.reloading || bot.cooldown > 0) return;
    if (this.time < bot.burstPauseUntil || this.time < bot.holdFireUntil) return;
    if (bot.mag <= 0) {
      this.startReload(bot);
      return;
    }
    const eye = bot.eye;
    const chest = { x: player.feet.x, y: player.feet.y + player.height * 0.6, z: player.feet.z };
    const perfect = normalize(sub(chest, eye));
    const aimDir = directionFromAngles(bot.yaw, bot.pitch);
    if (angleBetween(aimDir, perfect) > 6 * DEG) return; // still turning onto the target
    // Friendly-fire discipline: hold fire when another bot is the first thing along the aim ray.
    const others = this.bots.filter((b) => b !== bot && b.alive);
    const check = resolveHitscan(this.ctx.world, eye, perfect, BOT_WEAPON.range, [
      ...others.map((b) => ({ id: b.id, alive: true, hitboxes: b.hitboxes })),
      { id: 'player', alive: true, hitboxes: player.hitboxes },
    ]);
    if (check.kind === 'target' && check.targetId !== 'player') {
      bot.holdFireUntil = this.time + 0.4;
      bot.nextRepositionAt = this.time;
      return;
    }
    const rng = this.ctx.rng;
    const moving = Math.hypot(bot.velocity.x, bot.velocity.z) > 0.5;
    const sigma = this.params.aimErrorDeg * DEG * (moving ? 1.3 : 1);
    const dir = perturbDirection(aimDir, rng.gaussian() * sigma, rng.gaussian() * sigma);
    bot.mag--;
    bot.shotsFired++;
    bot.cooldown = BOT_WEAPON.shotInterval;
    if (bot.awaitingFirstShot) {
      bot.reactionSamples.push(this.time - bot.acquiredAt);
      bot.awaitingFirstShot = false;
    }
    if (bot.burstRemaining <= 0)
      bot.burstRemaining = rng.int(this.params.burstMin, this.params.burstMax);
    bot.burstRemaining--;
    if (bot.burstRemaining <= 0) {
      bot.burstPauseUntil = this.time + this.params.burstPause * rng.range(0.85, 1.15);
      bot.burstRemaining = rng.int(this.params.burstMin, this.params.burstMax);
    }
    // Other bots block bullets (no damage — there is no friendly fire).
    const result = resolveHitscan(this.ctx.world, eye, dir, BOT_WEAPON.range, [
      ...others.map((b) => ({ id: b.id, alive: true, hitboxes: b.hitboxes })),
      { id: 'player', alive: true, hitboxes: player.hitboxes },
    ]);
    if (result.kind === 'target' && result.targetId === 'player') bot.shotsHit++;
    this.ctx.hooks.onBotShot(bot, eye, dir, result);
    if (bot.mag === 0) this.startReload(bot);
  }

  /**
   * Forces a bot to fire one shot along an explicit direction (test hook for the occlusion
   * check). Goes through the same hitscan resolution and damage hooks as normal fire.
   */
  forceFire(bot: Bot, dir: Vec3): ShotResult | null {
    const player = this.player;
    if (!player || !bot.alive) return null;
    const eye = bot.eye;
    const others = this.bots.filter((b) => b !== bot && b.alive);
    const result = resolveHitscan(this.ctx.world, eye, normalize(dir), BOT_WEAPON.range, [
      ...others.map((b) => ({ id: b.id, alive: true, hitboxes: b.hitboxes })),
      { id: 'player', alive: player.alive, hitboxes: player.hitboxes },
    ]);
    bot.shotsFired++;
    if (result.kind === 'target' && result.targetId === 'player') bot.shotsHit++;
    this.ctx.hooks.onBotShot(bot, eye, normalize(dir), result);
    return result;
  }

  // ---------------------------------------------------------------------------------------
  // Navigation & movement
  // ---------------------------------------------------------------------------------------

  /** Plans a path to `dest`, honouring the 0.5 s re-plan throttle (deferred when throttled). */
  planPath(bot: Bot, dest: Vec3, urgent = false): boolean {
    if (!urgent && this.time - bot.lastPlanTime < REPLAN_INTERVAL) {
      bot.pendingDestination = { ...dest };
      return false;
    }
    if (urgent && this.time - bot.lastPlanTime < REPLAN_INTERVAL) {
      // Urgent requests still respect the budget but run at the next allowed slot.
      bot.pendingDestination = { ...dest };
      bot.path = [];
      bot.pathIndex = 0;
      return false;
    }
    const nav = this.ctx.nav;
    bot.lastPlanTime = this.time;
    bot.pendingDestination = null;
    this.stats.replans++;
    const start = nav.nearest(bot.pos);
    const goal = nav.nearest(dest);
    const nodes = nav.findPath(start, goal, { maxExpansions: 8000 });
    if (!nodes) {
      bot.clearPath();
      return false;
    }
    this.applyNodePath(bot, nodes, nav.node(goal).pos);
    return true;
  }

  private applyNodePath(bot: Bot, nodes: number[], goal: Vec3): void {
    bot.path = smoothPath(this.ctx.world, this.ctx.nav, nodes);
    if (bot.path.length === 0) bot.path = [{ ...goal }];
    bot.pathIndex = 0;
    bot.destination = { ...goal };
    bot.lastPlanTime = this.time;
    bot.stuckSampleTime = this.time;
    bot.stuckSamplePos = { ...bot.pos };
  }

  private move(bot: Bot, dt: number): void {
    let desiredX = 0;
    let desiredZ = 0;
    const wantsToMove = bot.hasPath();
    if (wantsToMove) {
      const wp = bot.path[bot.pathIndex] as Vec3;
      const dx = wp.x - bot.pos.x;
      const dz = wp.z - bot.pos.z;
      const d = Math.hypot(dx, dz);
      const last = bot.pathIndex === bot.path.length - 1;
      if (d < (last ? 0.4 : 0.6) && Math.abs(wp.y - bot.pos.y) < 1.2) {
        bot.pathIndex++;
        if (!bot.hasPath()) bot.destination = null;
      } else {
        const speed = last ? Math.min(bot.moveSpeed, d * 4 + 0.6) : bot.moveSpeed;
        desiredX = (dx / d) * speed;
        desiredZ = (dz / d) * speed;
      }
    }
    // Bot-to-bot separation.
    for (const other of this.bots) {
      if (other === bot || !other.alive) continue;
      const sx = bot.pos.x - other.pos.x;
      const sz = bot.pos.z - other.pos.z;
      const d2 = sx * sx + sz * sz;
      if (d2 < 1.44 && d2 > 1e-6 && Math.abs(bot.pos.y - other.pos.y) < 1.5) {
        const d = Math.sqrt(d2);
        const push = ((1.2 - d) / 1.2) * 3;
        desiredX += (sx / d) * push;
        desiredZ += (sz / d) * push;
      }
    }
    const accel = 18 * dt;
    bot.velocity.x = approach(bot.velocity.x, desiredX, accel);
    bot.velocity.z = approach(bot.velocity.z, desiredZ, accel);
    bot.velocity.y -= 12 * dt;
    const before = { ...bot.pos };
    const res = moveCharacter(this.ctx.world, bot.body, {
      x: bot.velocity.x * dt,
      y: bot.velocity.y * dt,
      z: bot.velocity.z * dt,
    });
    if (bot.body.grounded && bot.velocity.y < 0) bot.velocity.y = 0;
    if (res.blockedX) bot.velocity.x *= 0.3;
    if (res.blockedZ) bot.velocity.z *= 0.3;
    // Footsteps for audio (every ~2.2 m of travel).
    bot.stride += distanceXZ(before, bot.pos);
    if (bot.stride > 2.2) {
      bot.stride = 0;
      this.ctx.hooks.onBotFootstep(bot);
    }
    this.checkStuck(bot, wantsToMove);
  }

  /**
   * Stuck recovery ladder: < 0.3 m progress in 2 s while trying to move → re-plan; still stuck →
   * step back to the nearest nav node; still stuck → pick a brand new destination.
   */
  private checkStuck(bot: Bot, wantsToMove: boolean): void {
    if (!wantsToMove) {
      bot.stuckSampleTime = this.time;
      bot.stuckSamplePos = { ...bot.pos };
      bot.lastProgressTime = this.time;
      bot.stuckLevel = 0;
      return;
    }
    const moved = distanceXZ(bot.pos, bot.stuckSamplePos);
    if (moved >= STUCK_DISTANCE) {
      bot.stuckSampleTime = this.time;
      bot.stuckSamplePos = { ...bot.pos };
      bot.lastProgressTime = this.time;
      bot.stuckLevel = 0;
      return;
    }
    const stuckFor = this.time - bot.lastProgressTime;
    if (stuckFor > bot.maxStuckSeconds) bot.maxStuckSeconds = stuckFor;
    if (this.time - bot.stuckSampleTime < STUCK_WINDOW) return;
    bot.stuckSampleTime = this.time;
    bot.stuckLevel++;
    bot.recoveries++;
    const nav = this.ctx.nav;
    const dest = bot.destination ?? bot.path[bot.path.length - 1] ?? null;
    if (bot.stuckLevel === 1 && dest) {
      bot.lastPlanTime = -Infinity;
      this.planPath(bot, dest);
    } else if (bot.stuckLevel === 2) {
      const near = nav.nearest(bot.pos);
      if (near >= 0) {
        bot.path = [{ ...nav.node(near).pos }];
        bot.pathIndex = 0;
        if (distanceXZ(nav.node(near).pos, bot.pos) < 0.3) {
          const around = nav.node(near).neighbors;
          if (around.length) bot.path = [{ ...nav.node(this.ctx.rng.pick(around)).pos }];
        }
      }
    } else {
      bot.stuckLevel = 0;
      const nodes = nav.nodesNear(bot.pos, 10);
      const pick = nodes.length ? nav.node(this.ctx.rng.pick(nodes)).pos : null;
      bot.lastPlanTime = -Infinity;
      if (pick) this.planPath(bot, pick);
      else bot.clearPath();
    }
  }
}
