import type { Vec3 } from '../core/math';
import { computeHitboxes, STAND_HEIGHT, type CharacterHitboxes } from '../combat/hitboxes';
import type { CharacterBody } from '../physics/characterMover';
import { BOT_EYE_HEIGHT, BOT_WEAPON } from './difficulty';

export const BOT_STATES = [
  'Patrol',
  'Investigate',
  'Engage',
  'TakeCover',
  'Flank',
  'Retreat',
  'Dead',
] as const;
export type BotStateName = (typeof BOT_STATES)[number];

export const BOT_HALF_WIDTH = 0.35;

export const BOT_NAMES = [
  'Viper',
  'Rook',
  'Talon',
  'Mako',
  'Onyx',
  'Saber',
  'Jackal',
  'Cinder',
  'Raptor',
  'Ghost',
  'Bishop',
  'Kestrel',
  'Nomad',
  'Havoc',
  'Sparrow',
  'Brick',
  'Echo',
  'Wraith',
  'Flint',
  'Lynx',
];

/** One CPU opponent: independent body, health, ammo, perception memory, path and FSM state. */
export class Bot {
  readonly id: string;
  readonly name: string;
  readonly index: number;
  readonly body: CharacterBody;
  readonly velocity: Vec3 = { x: 0, y: 0, z: 0 };
  yaw: number;
  pitch = 0;
  health = 100;
  armor = 0;
  alive = true;
  state: BotStateName = 'Patrol';
  stateEnteredAt = 0;

  // Weapon.
  mag: number = BOT_WEAPON.magSize;
  reserve: number = BOT_WEAPON.reserve;
  reloadUntil = 0;
  cooldown = 0;
  burstRemaining = 0;
  burstPauseUntil = 0;

  // Perception & memory.
  canSee = false;
  lastSeenTime = -Infinity;
  acquiredAt = -Infinity;
  reactionReadyAt = Infinity;
  awaitingFirstShot = false;
  lastKnownPos: Vec3 | null = null;
  /** Eye position at the most recent positive sighting (diagnostics for fairness tests). */
  lastSightEye: Vec3 | null = null;
  suspectedPos: Vec3 | null = null;
  lastStimulusTime = -Infinity;
  investigateDeadline = 0;
  lastDamageTime = -Infinity;
  lastDamageFrom: Vec3 | null = null;
  lastCoverDecision = -Infinity;
  hasRetreated = false;

  // Movement / navigation.
  path: Vec3[] = [];
  pathIndex = 0;
  destination: Vec3 | null = null;
  lastPlanTime = -Infinity;
  pendingDestination: Vec3 | null = null;
  moveSpeed = 3;
  waitUntil = 0;
  recentDestinations: Vec3[] = [];
  stuckSampleTime = 0;
  stuckSamplePos: Vec3;
  stuckLevel = 0;
  lastProgressTime = 0;
  /** Longest time (s) spent stationary while trying to move (diagnostics for the soak test). */
  maxStuckSeconds = 0;
  recoveries = 0;
  stride = 0;

  // Tactics.
  coverPos: Vec3 | null = null;
  coverCheckAt = 0;
  nextRepositionAt = 0;
  flankSector: number | null = null;
  flankPathNodes: number[] = [];
  flankDirectNodes: number[] = [];
  holdFireUntil = 0;

  // Death.
  deathTime = -Infinity;
  deathYaw = 0;

  // Diagnostics.
  shotsFired = 0;
  shotsHit = 0;
  reactionSamples: number[] = [];
  thinkOffset: number;
  readonly hitboxes: CharacterHitboxes;

  constructor(index: number, spawn: Vec3, yaw: number) {
    this.index = index;
    this.id = `bot-${index + 1}`;
    this.name = BOT_NAMES[index % BOT_NAMES.length] as string;
    this.body = {
      pos: { ...spawn },
      halfWidth: BOT_HALF_WIDTH,
      height: STAND_HEIGHT,
      grounded: true,
    };
    this.yaw = yaw;
    this.stuckSamplePos = { ...spawn };
    this.thinkOffset = (index * 0.037) % 0.1;
    this.hitboxes = computeHitboxes(this.body.pos, STAND_HEIGHT);
  }

  get pos(): Vec3 {
    return this.body.pos;
  }

  get eye(): Vec3 {
    return { x: this.body.pos.x, y: this.body.pos.y + BOT_EYE_HEIGHT, z: this.body.pos.z };
  }

  get reloading(): boolean {
    return this.reloadUntil > 0;
  }

  updateHitboxes(): void {
    computeHitboxes(this.body.pos, this.body.height, this.hitboxes);
  }

  clearPath(): void {
    this.path = [];
    this.pathIndex = 0;
    this.destination = null;
    this.pendingDestination = null;
  }

  hasPath(): boolean {
    return this.pathIndex < this.path.length;
  }
}
