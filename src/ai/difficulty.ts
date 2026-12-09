import type { Difficulty } from '../settings/settings';

/** Difficulty only changes behaviour parameters — never bot health (SPEC §2). */
export interface DifficultyParams {
  /** Seconds from first sight to the earliest first shot. */
  reactionMin: number;
  reactionMax: number;
  /** Standard deviation of aim error per axis, degrees. */
  aimErrorDeg: number;
  burstMin: number;
  burstMax: number;
  burstPause: number;
  takeCoverChance: number;
  flankChance: number;
  repositionMin: number;
  repositionMax: number;
  /** Aim turn rate, degrees per second. */
  turnRateDeg: number;
  retreatHealth: number;
  squadCallouts: boolean;
}

export const DIFFICULTY_PARAMS: Record<Difficulty, DifficultyParams> = {
  easy: {
    reactionMin: 0.7,
    reactionMax: 0.9,
    aimErrorDeg: 6.0,
    burstMin: 2,
    burstMax: 3,
    burstPause: 1.2,
    takeCoverChance: 0.2,
    flankChance: 0,
    repositionMin: 6,
    repositionMax: 8,
    turnRateDeg: 90,
    retreatHealth: 25,
    squadCallouts: false,
  },
  normal: {
    reactionMin: 0.35,
    reactionMax: 0.5,
    aimErrorDeg: 3.0,
    burstMin: 3,
    burstMax: 5,
    burstPause: 0.7,
    takeCoverChance: 0.5,
    flankChance: 0.25,
    repositionMin: 3,
    repositionMax: 5,
    turnRateDeg: 180,
    retreatHealth: 35,
    squadCallouts: true,
  },
  hard: {
    reactionMin: 0.18,
    reactionMax: 0.26,
    aimErrorDeg: 1.5,
    burstMin: 4,
    burstMax: 6,
    burstPause: 0.4,
    takeCoverChance: 0.85,
    flankChance: 0.5,
    repositionMin: 2,
    repositionMax: 3,
    turnRateDeg: 300,
    retreatHealth: 40,
    squadCallouts: true,
  },
};

/** Bot weapon (rifle-type hitscan). */
export const BOT_WEAPON = {
  magSize: 30,
  reserve: 150,
  shotInterval: 0.12,
  reloadTime: 2.5,
  bodyDamage: 12,
  headMultiplier: 2,
  range: 120,
} as const;

export const BOT_VISION_FOV_DEG = 110;
export const BOT_HEARING_GUNSHOT = 40;
export const BOT_HEARING_SPRINT = 10;
/** Losing sight for longer than this re-arms the reaction delay. */
export const REACQUIRE_GRACE = 1.5;
export const BOT_EYE_HEIGHT = 1.62;
