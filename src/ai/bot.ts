import { BOT_HEALTH } from '../config/gameConfig';
import {
  type Vec3,
  approach,
  approachAngle,
  cloneVec3,
  directionFromYawPitch,
  distanceXZ,
  pitchTowards,
  vec3,
  wrapAngle,
  yawTowards,
} from '../core/math';
import type { Rng } from '../core/rng';
import { type Damageable, applyDamage } from '../combat/damage';
import type { HitTarget } from '../combat/hitscan';
import type { NavGrid } from '../navigation/navGrid';
import { type ExtraCostFn, flankCost } from '../navigation/pathfinder';
import type { PathScheduler } from '../navigation/pathScheduler';
import type { Aabb } from '../physics/aabb';
import { type CharacterBody, moveCharacter } from '../physics/characterMotor';
import type { CollisionWorld } from '../physics/collisionWorld';
import { type BotStateName, decideState } from './brain';
import { findCover } from './coverFinder';
import type { DifficultyProfile } from './difficulty';
import { canHear, canSee } from './perception';

export const BOT_HALF_WIDTH = 0.3;
export const BOT_HEIGHT = 1.8;
export const BOT_EYE_HEIGHT = 1.62;
export const BOT_MAGAZINE = 30;
export const BOT_RESERVE = 150;
export const BOT_RELOAD_TIME = 2.4;
const BASE_SPEED: Record<Exclude<BotStateName, 'dead'>, number> = {
  patrol: 2.6,
  investigate: 4.0,
  engage: 3.2,
  takeCover: 5.2,
  flank: 4.8,
  retreat: 5.2,
};
const STUCK_WINDOW = 2;
const STUCK_DISTANCE = 0.3;
const PERCEPTION_INTERVAL = 0.12;

/** What a bot can perceive about its opponent (the player). */
export interface BotTarget {
  readonly alive: boolean;
  readonly position: Vec3;
  /** Points used for line-of-sight tests (head, chest). */
  readonly samplePoints: readonly Vec3[];
  readonly hitTarget: HitTarget;
}

/** Services the simulation provides to bots. */
export interface BotEnvironment {
  readonly world: CollisionWorld;
  readonly grid: NavGrid;
  readonly scheduler: PathScheduler;
  readonly patrolPoints: readonly Vec3[];
  readonly rng: Rng;
  readonly time: number;
  readonly bots: readonly Bot[];
  readonly target: BotTarget;
  /** Fire a bullet from `origin` along `direction`; the simulation resolves hits. */
  fireShot(bot: Bot, origin: Vec3, direction: Vec3): void;
  /** Share the target position with nearby teammates (loose coordination). */
  callout(bot: Bot, position: Vec3): void;
  onStateChange(bot: Bot, from: BotStateName, to: BotStateName): void;
}

let nextBotId = 1;

/** Reset id sequence (tests and new rounds). */
export function resetBotIds(): void {
  nextBotId = 1;
}

/**
 * One autonomous CPU opponent: own health, ammo, perception, FSM state and navigation.
 */
export class Bot implements Damageable, HitTarget {
  readonly id: number;
  readonly name: string;
  readonly body: CharacterBody;
  readonly headBox: Aabb = { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
  readonly bodyBox: Aabb = { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
  health = BOT_HEALTH;
  armor = 0;
  alive = true;
  state: BotStateName = 'patrol';
  timeInState = 0;
  /** Body facing (movement) and aim angles. */
  yaw = 0;
  aimYaw = 0;
  aimPitch = 0;
  magazine = BOT_MAGAZINE;
  reserve = BOT_RESERVE;
  reloadTimer = 0;
  crouching = false;

  // Perception
  seesTarget = false;
  lastKnownTarget: Vec3 | null = null;
  timeSinceSeen = Infinity;
  private perceptionTimer: number;
  private reactionTimer = 0;
  private aimErrorScale = 1;
  private noise: Vec3 | null = null;
  private heardNoise = false;

  // Tactics
  private wantsCover = false;
  private wantsFlank = false;
  private holdTime = 2;
  private searchTimer = 0;
  private searchPointTimer = 0;
  private lastRetreatAt = -Infinity;
  private strafeDirection = 1;
  private strafeTimer = 0;
  private repositionTimer = 0;
  private engagePathTimer = 0;
  private patrolWait = 0;
  private lastPatrolIndex = -1;
  coverPoint: Vec3 | null = null;
  lastAttackerPosition: Vec3 | null = null;

  // Combat
  private burstRemaining = 0;
  private shotTimer = 0;
  private burstPauseTimer = 0;
  shotsFired = 0;

  // Navigation
  path: Vec3[] = [];
  pathIndex = 0;
  destination: Vec3 | null = null;
  private pathPending = false;
  private destinationFailed = false;
  private arrived = false;
  private moveIntent = false;

  // Stuck detection
  private stuckTimer = 0;
  private stuckAnchor: Vec3 = vec3();
  private progressAnchor: Vec3 = vec3();
  private progressTime = 0;
  stuckRecoveries = 0;
  /** Longest continuous period (s) without progress while trying to move. */
  maxStuckDuration = 0;
  private nudgeTimer = 0;
  private nudgeX = 0;
  private nudgeZ = 0;

  // Presentation
  walkPhase = 0;
  hitFlash = 0;
  deathTime = 0;
  muzzleFlash = 0;
  /** States visited during the round (for verification). */
  readonly visitedStates = new Set<BotStateName>();

  private readonly eyeScratch: Vec3 = vec3();

  constructor(
    readonly profile: DifficultyProfile,
    spawn: Vec3,
    yaw: number,
    perceptionOffset = 0,
  ) {
    this.id = nextBotId++;
    this.name = `Bot ${String(this.id).padStart(2, '0')}`;
    this.body = {
      position: cloneVec3(spawn),
      velocity: vec3(),
      halfWidth: BOT_HALF_WIDTH,
      height: BOT_HEIGHT,
      onGround: true,
    };
    this.yaw = yaw;
    this.aimYaw = yaw;
    this.perceptionTimer = perceptionOffset;
    this.stuckAnchor = cloneVec3(spawn);
    this.progressAnchor = cloneVec3(spawn);
    this.visitedStates.add('patrol');
    this.updateHitboxes();
  }

  get position(): Vec3 {
    return this.body.position;
  }

  eye(out: Vec3): Vec3 {
    out.x = this.body.position.x;
    out.y = this.body.position.y + (this.crouching ? 1.05 : BOT_EYE_HEIGHT);
    out.z = this.body.position.z;
    return out;
  }

  get reloading(): boolean {
    return this.reloadTimer > 0;
  }

  updateHitboxes(): void {
    const p = this.body.position;
    const height = this.crouching ? 1.25 : BOT_HEIGHT;
    const head = 0.32;
    this.bodyBox.minX = p.x - 0.28;
    this.bodyBox.maxX = p.x + 0.28;
    this.bodyBox.minZ = p.z - 0.28;
    this.bodyBox.maxZ = p.z + 0.28;
    this.bodyBox.minY = p.y;
    this.bodyBox.maxY = p.y + height - head;
    this.headBox.minX = p.x - 0.16;
    this.headBox.maxX = p.x + 0.16;
    this.headBox.minZ = p.z - 0.16;
    this.headBox.maxZ = p.z + 0.16;
    this.headBox.minY = p.y + height - head;
    this.headBox.maxY = p.y + height;
  }

  // ---------------------------------------------------------------------------------------
  // External stimuli
  // ---------------------------------------------------------------------------------------

  /** Applies incoming damage. Returns the damage result for stats. */
  takeDamage(amount: number, attackerPosition: Vec3, rng: Rng) {
    const result = applyDamage(this, amount);
    if (!result.applied) return result;
    this.hitFlash = 0.18;
    this.lastAttackerPosition = cloneVec3(attackerPosition);
    if (result.killed) {
      this.die();
      return result;
    }
    // Being shot reveals the rough direction of the attacker.
    if (!this.seesTarget) {
      this.lastKnownTarget = cloneVec3(attackerPosition);
      this.heardNoise = true;
      this.noise = cloneVec3(attackerPosition);
    }
    if (this.state !== 'takeCover' && this.state !== 'retreat' && rng.chance(this.profile.coverChance)) {
      this.wantsCover = true;
    }
    return result;
  }

  /** Hearing stimulus (gunfire, footsteps). */
  hear(world: CollisionWorld, source: Vec3, soundRadius: number): boolean {
    if (!this.alive || this.seesTarget) return false;
    if (!canHear(world, this.eye(this.eyeScratch), source, soundRadius, this.profile.hearingRadius)) return false;
    this.noise = cloneVec3(source);
    this.heardNoise = true;
    return true;
  }

  /** Teammate shared a sighting. */
  receiveCallout(position: Vec3): void {
    if (!this.alive || this.seesTarget) return;
    if (this.state === 'engage' || this.state === 'takeCover' || this.state === 'retreat') return;
    if (distanceXZ(position, this.body.position) > 30) return;
    this.noise = cloneVec3(position);
    this.heardNoise = true;
  }

  private die(): void {
    this.alive = false;
    this.health = 0;
    this.body.velocity.x = this.body.velocity.z = 0;
    this.path = [];
    this.destination = null;
    this.moveIntent = false;
    this.deathTime = 0;
  }

  // ---------------------------------------------------------------------------------------
  // Main update
  // ---------------------------------------------------------------------------------------

  update(dt: number, env: BotEnvironment): void {
    if (!this.alive) {
      if (this.state !== 'dead') this.setState('dead', env);
      this.deathTime += dt;
      this.hitFlash = Math.max(0, this.hitFlash - dt);
      // Corpse settles under gravity but has no AI control.
      this.body.velocity.x = this.body.velocity.z = 0;
      moveCharacter(env.world, this.body, dt);
      return;
    }
    this.timeInState += dt;
    this.hitFlash = Math.max(0, this.hitFlash - dt);
    this.muzzleFlash = Math.max(0, this.muzzleFlash - dt);
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        const moved = Math.min(BOT_MAGAZINE - this.magazine, this.reserve);
        this.magazine += moved;
        this.reserve -= moved;
        this.reloadTimer = 0;
      }
    }

    this.updatePerception(dt, env);
    this.think(env);
    this.act(dt, env);
    this.locomote(dt, env);
    this.updateHitboxes();
  }

  private updatePerception(dt: number, env: BotEnvironment): void {
    this.perceptionTimer -= dt;
    if (!this.seesTarget) this.timeSinceSeen += dt;
    if (this.perceptionTimer > 0) return;
    this.perceptionTimer += PERCEPTION_INTERVAL;
    const target = env.target;
    const wasSeeing = this.seesTarget;
    this.seesTarget =
      target.alive &&
      canSee(
        env.world,
        {
          eye: this.eye(this.eyeScratch),
          yaw: this.seesTarget || this.state === 'engage' ? this.aimYaw : this.yaw,
          sightRange: this.profile.sightRange,
          fovDegrees: this.profile.fovDegrees,
        },
        target.samplePoints,
      );
    if (this.seesTarget) {
      this.lastKnownTarget = cloneVec3(target.position);
      this.timeSinceSeen = 0;
      this.noise = null;
      this.heardNoise = false;
      if (!wasSeeing) {
        this.reactionTimer = this.profile.reactionTime * env.rng.range(0.85, 1.2);
        this.aimErrorScale = 2.2;
        env.callout(this, target.position);
      }
    } else if (wasSeeing) {
      // Just lost sight: decide now whether to flank (more likely when teammates are engaging).
      const engaging = env.bots.filter((b) => b !== this && b.alive && b.state === 'engage').length;
      const chance = Math.min(0.95, this.profile.flankChance * (engaging > 0 ? 1.5 : 1));
      this.wantsFlank = env.rng.chance(chance);
    }
  }

  private think(env: BotEnvironment): void {
    const next = decideState({
      state: this.state,
      alive: this.alive,
      health: this.health,
      retreatHealth: this.profile.retreatHealth,
      canRetreat: env.time - this.lastRetreatAt > 15,
      canSeeTarget: this.seesTarget,
      hasLastKnown: this.lastKnownTarget !== null,
      timeSinceSeen: this.timeSinceSeen,
      heardNoise: this.heardNoise,
      wantsCover: this.wantsCover,
      wantsFlank: this.wantsFlank,
      arrived: this.arrived,
      destinationFailed: this.destinationFailed,
      timeInState: this.timeInState,
      holdTime: this.holdTime,
      searchDone: this.searchTimer >= this.profile.searchDuration,
    });
    if (next !== this.state) {
      this.setState(next, env);
    } else if (this.heardNoise && this.state === 'investigate' && this.noise) {
      // Fresh noise while investigating: retarget.
      this.searchTimer = 0;
      this.goTo(this.noise, env);
    }
    this.heardNoise = false;
  }

  private setState(next: BotStateName, env: BotEnvironment): void {
    const previous = this.state;
    this.state = next;
    this.timeInState = 0;
    this.visitedStates.add(next);
    this.arrived = false;
    this.destinationFailed = false;
    this.pathPending = false;
    this.crouching = false;
    env.onStateChange(this, previous, next);
    switch (next) {
      case 'patrol':
        this.lastKnownTarget = null;
        this.patrolWait = 0;
        this.pickPatrolPoint(env);
        break;
      case 'investigate': {
        this.searchTimer = 0;
        this.searchPointTimer = 0;
        const goal = this.noise ?? this.lastKnownTarget;
        this.noise = null;
        if (goal) this.goTo(goal, env);
        else this.destinationFailed = true;
        break;
      }
      case 'engage':
        this.clearPath(env);
        this.strafeTimer = 0;
        this.repositionTimer = this.profile.repositionInterval * env.rng.range(0.5, 1);
        this.engagePathTimer = 0;
        break;
      case 'takeCover':
        this.wantsCover = false;
        this.holdTime = env.rng.range(1.2, 2.8);
        this.moveToCover('cover', env);
        break;
      case 'retreat':
        this.wantsCover = false;
        this.lastRetreatAt = env.time;
        this.holdTime = env.rng.range(2.5, 4);
        this.moveToCover('retreat', env);
        break;
      case 'flank': {
        this.wantsFlank = false;
        const goal = this.lastKnownTarget;
        if (goal) this.goTo(goal, env, flankCost(this.body.position, goal));
        else this.destinationFailed = true;
        break;
      }
      case 'dead':
        this.clearPath(env);
        break;
    }
  }

  private moveToCover(mode: 'cover' | 'retreat', env: BotEnvironment): void {
    const threat = this.lastAttackerPosition ?? this.lastKnownTarget ?? env.target.position;
    const occupied = env.bots.filter((b) => b !== this && b.alive && b.coverPoint).map((b) => b.coverPoint!);
    const cover = findCover(env.world, env.grid, {
      from: this.body.position,
      threat,
      radius: mode === 'cover' ? 12 : 22,
      mode,
      occupied,
      random: () => env.rng.next(),
    });
    this.coverPoint = cover;
    if (cover) this.goTo(cover, env);
    else this.destinationFailed = true;
  }

  // ---------------------------------------------------------------------------------------
  // Behaviour per state
  // ---------------------------------------------------------------------------------------

  private act(dt: number, env: BotEnvironment): void {
    const target = env.target;
    this.moveIntent = this.path.length > 0 && this.pathIndex < this.path.length;
    switch (this.state) {
      case 'patrol':
        if (!this.destination && !this.pathPending) this.pickPatrolPoint(env);
        if (this.arrived) {
          this.patrolWait -= dt;
          // Glance around while waiting.
          this.yaw = wrapAngle(this.yaw + Math.sin(env.time * 1.3 + this.id) * dt * 0.8);
          this.aimYaw = approachAngle(this.aimYaw, this.yaw, this.profile.turnSpeed * dt);
          if (this.patrolWait <= 0) this.pickPatrolPoint(env);
        }
        break;
      case 'investigate':
        if (this.arrived) {
          this.searchTimer += dt;
          this.searchPointTimer -= dt;
          this.yaw = wrapAngle(this.yaw + dt * 1.6);
          this.aimYaw = approachAngle(this.aimYaw, this.yaw, this.profile.turnSpeed * dt);
          if (this.searchPointTimer <= 0) {
            this.searchPointTimer = env.rng.range(2, 3.5);
            this.searchNearby(env);
          }
        }
        break;
      case 'engage':
        this.engage(dt, env);
        break;
      case 'takeCover':
      case 'retreat':
        this.crouching = this.arrived && this.state === 'takeCover' && !this.seesTarget;
        if (this.arrived && this.magazine < BOT_MAGAZINE * 0.6) this.startReload();
        break;
      case 'flank':
      case 'dead':
        break;
    }

    // Aim and fire whenever the target is legitimately visible.
    if (this.seesTarget && target.alive && this.state !== 'dead') {
      this.aimAndFire(dt, env);
    } else if (this.lastKnownTarget && (this.state === 'engage' || this.state === 'flank')) {
      const eye = this.eye(this.eyeScratch);
      const desired = yawTowards(eye, this.lastKnownTarget);
      this.aimYaw = approachAngle(this.aimYaw, desired, this.profile.turnSpeed * dt);
    } else if (this.moveIntent) {
      this.aimYaw = approachAngle(this.aimYaw, this.yaw, this.profile.turnSpeed * dt);
      this.aimPitch = approach(this.aimPitch, 0, dt);
    }
  }

  private engage(dt: number, env: BotEnvironment): void {
    const target = env.target;
    const toTarget = this.lastKnownTarget ?? target.position;
    const distance = distanceXZ(this.body.position, toTarget);
    const preferred = 26 - this.profile.aggression * 14; // 22m (easy) .. 14m (hard)
    this.repositionTimer -= dt;
    this.engagePathTimer -= dt;

    if (distance > preferred + 4 || !this.seesTarget) {
      // Close in along the navigation graph.
      if (this.engagePathTimer <= 0) {
        this.engagePathTimer = 1.5;
        this.goTo(toTarget, env);
      }
      return;
    }
    // In range: strafe laterally, back off when too close, occasionally reposition.
    this.clearPathKeepState();
    this.strafeTimer -= dt;
    if (this.strafeTimer <= 0) {
      this.strafeTimer = env.rng.range(0.7, 1.8);
      this.strafeDirection = env.rng.chance(0.5) ? 1 : -1;
    }
    if (this.repositionTimer <= 0) {
      this.repositionTimer = this.profile.repositionInterval * env.rng.range(0.8, 1.3);
      this.strafeDirection *= -1;
    }
    const yaw = yawTowards(this.body.position, toTarget);
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    let mx = -fz * this.strafeDirection;
    let mz = fx * this.strafeDirection;
    if (distance < 6) {
      mx -= fx;
      mz -= fz;
    } else if (distance > preferred) {
      mx += fx * 0.5;
      mz += fz * 0.5;
    }
    const len = Math.hypot(mx, mz) || 1;
    mx /= len;
    mz /= len;
    // Do not strafe off the walkable area.
    const probeX = this.body.position.x + mx * 1.2;
    const probeZ = this.body.position.z + mz * 1.2;
    if (!env.grid.isWalkable(probeX, probeZ)) {
      this.strafeDirection *= -1;
      this.strafeTimer = 0.6;
      return;
    }
    this.steer(mx, mz, BASE_SPEED.engage * 0.85 * this.profile.speedFactor, dt);
  }

  private aimAndFire(dt: number, env: BotEnvironment): void {
    const eye = this.eye(this.eyeScratch);
    const aimPoint = env.target.samplePoints[1] ?? env.target.position;
    const desiredYaw = yawTowards(eye, aimPoint);
    const desiredPitch = pitchTowards(eye, aimPoint);
    this.aimYaw = approachAngle(this.aimYaw, desiredYaw, this.profile.turnSpeed * dt);
    this.aimPitch = approach(this.aimPitch, desiredPitch, this.profile.turnSpeed * dt);
    this.aimErrorScale = Math.max(1, this.aimErrorScale - this.profile.trackingRate * dt);
    if (!this.moveIntent || this.state === 'engage') this.yaw = approachAngle(this.yaw, this.aimYaw, this.profile.turnSpeed * dt);

    if (this.reactionTimer > 0) {
      this.reactionTimer -= dt;
      return;
    }
    if (this.reloading) return;
    if (this.magazine <= 0) {
      this.startReload();
      return;
    }
    if (Math.abs(wrapAngle(desiredYaw - this.aimYaw)) > 0.2) return;

    this.shotTimer -= dt;
    if (this.burstRemaining <= 0) {
      this.burstPauseTimer -= dt;
      if (this.burstPauseTimer > 0) return;
      this.burstRemaining = this.profile.burstLength;
      this.shotTimer = 0;
    }
    if (this.shotTimer > 0) return;

    // Fire one bullet with difficulty- and movement-dependent aim error.
    const moving = Math.hypot(this.body.velocity.x, this.body.velocity.z) > 0.5;
    const sigma = this.profile.aimError * this.aimErrorScale + (moving ? this.profile.movingAimError : 0);
    const yawError = env.rng.gaussian() * sigma;
    const pitchError = env.rng.gaussian() * sigma * 0.7;
    const direction = directionFromYawPitch(vec3(), this.aimYaw + yawError, this.aimPitch + pitchError);
    this.magazine--;
    this.shotsFired++;
    this.muzzleFlash = 0.06;
    this.burstRemaining--;
    this.shotTimer = this.profile.shotInterval;
    if (this.burstRemaining <= 0) this.burstPauseTimer = this.profile.burstPause * env.rng.range(0.8, 1.3);
    env.fireShot(this, cloneVec3(eye), direction);
  }

  private startReload(): void {
    if (this.reloading || this.reserve <= 0 || this.magazine >= BOT_MAGAZINE) return;
    this.reloadTimer = BOT_RELOAD_TIME;
  }

  // ---------------------------------------------------------------------------------------
  // Navigation helpers
  // ---------------------------------------------------------------------------------------

  private pickPatrolPoint(env: BotEnvironment): void {
    const points = env.patrolPoints;
    if (points.length === 0) {
      this.destinationFailed = true;
      return;
    }
    // Prefer points within a reasonable distance so patrols feel local and purposeful.
    let index = env.rng.int(0, points.length);
    for (let attempt = 0; attempt < 4; attempt++) {
      const candidate = env.rng.int(0, points.length);
      const d = distanceXZ(points[candidate]!, this.body.position);
      if (candidate !== this.lastPatrolIndex && d > 6 && d < 40) {
        index = candidate;
        break;
      }
    }
    this.lastPatrolIndex = index;
    this.patrolWait = env.rng.range(0.8, 3);
    this.goTo(points[index]!, env);
  }

  private searchNearby(env: BotEnvironment): void {
    for (let attempt = 0; attempt < 6; attempt++) {
      const a = env.rng.range(0, Math.PI * 2);
      const r = env.rng.range(3, 8);
      const x = this.body.position.x + Math.cos(a) * r;
      const z = this.body.position.z + Math.sin(a) * r;
      if (env.grid.isWalkable(x, z) && env.grid.lineWalkable(this.body.position.x, this.body.position.z, x, z)) {
        this.path = [{ x, y: 0, z }];
        this.pathIndex = 0;
        this.destination = { x, y: 0, z };
        return;
      }
    }
  }

  private goTo(goal: Vec3, env: BotEnvironment, extraCost: ExtraCostFn | null = null): void {
    this.destination = cloneVec3(goal);
    this.arrived = false;
    this.pathPending = true;
    const requestedState = this.state;
    env.scheduler.request({
      requesterId: this.id,
      start: cloneVec3(this.body.position),
      goal: cloneVec3(goal),
      extraCost,
      onComplete: (path) => {
        if (!this.alive || this.state !== requestedState) return;
        this.pathPending = false;
        if (!path || path.length === 0) {
          this.path = [];
          this.destinationFailed = true;
          return;
        }
        this.path = path;
        this.pathIndex = 0;
        this.resetProgress(env.time);
      },
    });
  }

  private clearPath(env: BotEnvironment): void {
    env.scheduler.cancel(this.id);
    this.pathPending = false;
    this.clearPathKeepState();
  }

  private clearPathKeepState(): void {
    this.path = [];
    this.pathIndex = 0;
  }

  private steer(dirX: number, dirZ: number, speed: number, dt: number): void {
    const v = this.body.velocity;
    v.x = approach(v.x, dirX * speed, 22 * dt);
    v.z = approach(v.z, dirZ * speed, 22 * dt);
    this.moveIntent = true;
  }

  private locomote(dt: number, env: BotEnvironment): void {
    let wantX = 0;
    let wantZ = 0;
    let speed = 0;
    const p = this.body.position;
    const following = this.path.length > 0 && this.pathIndex < this.path.length;
    if (following) {
      let wp = this.path[this.pathIndex]!;
      while (distanceXZ(p, wp) < 0.45 && this.pathIndex < this.path.length) {
        this.pathIndex++;
        if (this.pathIndex >= this.path.length) break;
        wp = this.path[this.pathIndex]!;
      }
      if (this.pathIndex >= this.path.length) {
        this.arrived = true;
        this.path = [];
      } else {
        const dx = wp.x - p.x;
        const dz = wp.z - p.z;
        const len = Math.hypot(dx, dz) || 1;
        wantX = dx / len;
        wantZ = dz / len;
        const stateSpeed = this.state === 'dead' ? 0 : BASE_SPEED[this.state];
        speed = stateSpeed * this.profile.speedFactor;
        if (this.seesTarget && this.state !== 'retreat' && this.state !== 'takeCover') speed *= 0.8;
      }
    } else if (!this.pathPending && this.destination && this.state !== 'engage') {
      this.arrived = true;
    }

    const engagingStrafe = this.state === 'engage' && !following && this.moveIntent;
    if (!engagingStrafe) {
      // Separation from nearby bots (obstacle avoidance between agents).
      for (const other of env.bots) {
        if (other === this || !other.alive) continue;
        const dx = p.x - other.body.position.x;
        const dz = p.z - other.body.position.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.001 && d < 1.1) {
          wantX += (dx / d) * (1.1 - d) * 1.5;
          wantZ += (dz / d) * (1.1 - d) * 1.5;
        }
      }
      if (this.nudgeTimer > 0) {
        this.nudgeTimer -= dt;
        wantX = this.nudgeX;
        wantZ = this.nudgeZ;
        speed = Math.max(speed, 2.5);
      }
      const v = this.body.velocity;
      const len = Math.hypot(wantX, wantZ);
      if (len > 0.001 && speed > 0) {
        v.x = approach(v.x, (wantX / Math.max(1, len)) * speed, 20 * dt);
        v.z = approach(v.z, (wantZ / Math.max(1, len)) * speed, 20 * dt);
        this.yaw = approachAngle(this.yaw, Math.atan2(-wantX, -wantZ), 7 * dt);
      } else {
        v.x = approach(v.x, 0, 25 * dt);
        v.z = approach(v.z, 0, 25 * dt);
      }
      this.moveIntent = following || this.nudgeTimer > 0;
    }

    const result = moveCharacter(env.world, this.body, dt);
    const horizontalSpeed = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    this.walkPhase += horizontalSpeed * dt * 2.4;
    if (result.hitWall && engagingStrafe) this.strafeDirection *= -1;
    this.detectStuck(dt, env);
  }

  private resetProgress(time: number): void {
    this.progressAnchor.x = this.body.position.x;
    this.progressAnchor.z = this.body.position.z;
    this.progressTime = time;
    this.stuckTimer = 0;
    this.stuckAnchor.x = this.body.position.x;
    this.stuckAnchor.z = this.body.position.z;
  }

  private detectStuck(dt: number, env: BotEnvironment): void {
    const p = this.body.position;
    if (!this.moveIntent) {
      this.resetProgress(env.time);
      return;
    }
    if (distanceXZ(p, this.progressAnchor) > 0.5) {
      this.progressAnchor.x = p.x;
      this.progressAnchor.z = p.z;
      this.progressTime = env.time;
    }
    this.maxStuckDuration = Math.max(this.maxStuckDuration, env.time - this.progressTime);

    this.stuckTimer += dt;
    if (this.stuckTimer < STUCK_WINDOW) return;
    const moved = distanceXZ(p, this.stuckAnchor);
    this.stuckTimer = 0;
    this.stuckAnchor.x = p.x;
    this.stuckAnchor.z = p.z;
    if (moved >= STUCK_DISTANCE) return;

    // Stuck: nudge toward the nearest open cell and re-plan; repeated failures pick a new goal.
    this.stuckRecoveries++;
    const cell = env.grid.nearestWalkable(p.x + env.rng.range(-1, 1), p.z + env.rng.range(-1, 1), 6);
    if (cell >= 0) {
      const dx = env.grid.centerX(cell) - p.x;
      const dz = env.grid.centerZ(cell) - p.z;
      const len = Math.hypot(dx, dz);
      const a = env.rng.range(0, Math.PI * 2);
      this.nudgeX = len > 0.1 ? dx / len : Math.cos(a);
      this.nudgeZ = len > 0.1 ? dz / len : Math.sin(a);
      this.nudgeTimer = 0.5;
    }
    if (this.stuckRecoveries % 3 === 0 || !this.destination) {
      if (this.state === 'patrol' || this.state === 'investigate') this.pickPatrolPoint(env);
      else this.destinationFailed = true;
    } else {
      this.goTo(this.destination, env);
    }
  }
}
