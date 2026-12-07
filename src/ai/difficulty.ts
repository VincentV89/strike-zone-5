import type { Difficulty } from '../config/gameConfig';

/**
 * Per-difficulty bot behaviour profile. Difficulty changes perception, reaction, aim, tactics
 * and tempo — never health (asserted by tests). Orderings Easy < Normal < Hard are monotonic.
 */
export interface DifficultyProfile {
  /** Seconds between first sighting and the first shot. */
  reactionTime: number;
  /** Standard deviation of angular aim error in radians at rest. */
  aimError: number;
  /** Additional aim error while the bot is moving. */
  movingAimError: number;
  /** Radians per second the bot can turn its aim. */
  turnSpeed: number;
  /** How quickly aim error converges while tracking a target (per second). */
  trackingRate: number;
  sightRange: number;
  /** Full field-of-view cone in degrees. */
  fovDegrees: number;
  hearingRadius: number;
  /** Shots per burst and pause between bursts. */
  burstLength: number;
  burstPause: number;
  /** Seconds between shots inside a burst. */
  shotInterval: number;
  /** Probability of seeking cover when taking fire. */
  coverChance: number;
  /** Probability of flanking when line of sight is lost. */
  flankChance: number;
  /** 0..1 — preference for closing distance and pressing the attack. */
  aggression: number;
  /** Seconds between tactical repositions while engaging. */
  repositionInterval: number;
  /** Health at or below which the bot retreats. */
  retreatHealth: number;
  /** Seconds spent searching a suspected position before returning to patrol. */
  searchDuration: number;
  /** Damage per bullet against the player. */
  damage: number;
  /** Movement speed multiplier. */
  speedFactor: number;
}

export const DIFFICULTY_PROFILES: Readonly<Record<Difficulty, DifficultyProfile>> = Object.freeze({
  easy: {
    reactionTime: 0.75,
    aimError: 0.085,
    movingAimError: 0.05,
    turnSpeed: 2.4,
    trackingRate: 0.6,
    sightRange: 38,
    fovDegrees: 100,
    hearingRadius: 22,
    burstLength: 3,
    burstPause: 1.25,
    shotInterval: 0.2,
    coverChance: 0.2,
    flankChance: 0.1,
    aggression: 0.3,
    repositionInterval: 6,
    retreatHealth: 20,
    searchDuration: 5,
    damage: 12,
    speedFactor: 0.85,
  },
  normal: {
    reactionTime: 0.38,
    aimError: 0.05,
    movingAimError: 0.035,
    turnSpeed: 4,
    trackingRate: 1.1,
    sightRange: 52,
    fovDegrees: 110,
    hearingRadius: 32,
    burstLength: 4,
    burstPause: 0.75,
    shotInterval: 0.14,
    coverChance: 0.45,
    flankChance: 0.3,
    aggression: 0.6,
    repositionInterval: 4,
    retreatHealth: 30,
    searchDuration: 7,
    damage: 14,
    speedFactor: 1,
  },
  hard: {
    reactionTime: 0.22,
    aimError: 0.03,
    movingAimError: 0.022,
    turnSpeed: 6,
    trackingRate: 1.8,
    sightRange: 68,
    fovDegrees: 120,
    hearingRadius: 44,
    burstLength: 5,
    burstPause: 0.4,
    shotInterval: 0.11,
    coverChance: 0.75,
    flankChance: 0.6,
    aggression: 0.85,
    repositionInterval: 2.5,
    retreatHealth: 35,
    searchDuration: 10,
    damage: 15,
    speedFactor: 1.1,
  },
});

export function getDifficultyProfile(difficulty: Difficulty): DifficultyProfile {
  return DIFFICULTY_PROFILES[difficulty];
}
