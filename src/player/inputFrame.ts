/** One frame of sampled player intent. Produced by InputManager (browser) or tests/bots. */
export interface PlayerInputFrame {
  /** Strafe: -1 left .. 1 right. */
  moveX: number;
  /** Forward: -1 back .. 1 forward. */
  moveZ: number;
  jump: boolean;
  sprint: boolean;
  crouch: boolean;
  fire: boolean;
  scope: boolean;
  reload: boolean;
  /** Requested weapon slot index (0-2) or -1. */
  selectWeapon: number;
  /** Mouse-wheel cycle request: -1, 0 or 1. */
  cycleWeapon: number;
  /** Look deltas in radians (already scaled by sensitivity). */
  lookYaw: number;
  lookPitch: number;
}

export function emptyInputFrame(): PlayerInputFrame {
  return {
    moveX: 0,
    moveZ: 0,
    jump: false,
    sprint: false,
    crouch: false,
    fire: false,
    scope: false,
    reload: false,
    selectWeapon: -1,
    cycleWeapon: 0,
    lookYaw: 0,
    lookPitch: 0,
  };
}
