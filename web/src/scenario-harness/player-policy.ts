// Player policies (BR-SH-09 to BR-SH-12; gate GT-SH-4). A policy is a function of the context only:
// it reads the two frozen views, the indices and its own Rng, and nothing else. The three
// built-ins are factories, because a policy may keep state (the hunter's calibration) and the
// harness makes a fresh one per round under roundInput 'repeat'.

import type { SimInput } from '../sim-core/index';
import { radToDeg } from '../sim-core/index';
import { HARNESS_CONFIG } from './harness-config';
import type { CalibrationState, PlayerPolicy, PlayerPolicyFactory, PolicyContext } from './harness-config';

const LOCKED: SimInput = Object.freeze({
  moveForward: 0,
  moveRight: 0,
  lookDeltaX: 0,
  lookDeltaY: 0,
  fireHeld: false,
  firePressed: false,
  scopeHeld: false,
  reloadPressed: false,
  jumpPressed: false,
  sprintHeld: false,
  crouchHeld: false,
  selectSlot: 0,
  pointerLocked: true,
});

const WALK_FORWARD_TICKS = 120;
const WALK_PERIOD = 240;
const STRAFE_PERIOD = 360;
const LOOK_PERIOD = 90;
const LOOK_SPAN_COUNTS = 80;
const LOOK_LIMIT = 1500;
const AIM_HEIGHT = 1.2;

function frame(
  moveForward: number,
  moveRight: number,
  lookDeltaX: number,
  lookDeltaY: number,
  fire: boolean,
  press: boolean,
): SimInput {
  return Object.freeze({
    moveForward,
    moveRight,
    lookDeltaX,
    lookDeltaY,
    fireHeld: fire,
    firePressed: press,
    scopeHeld: false,
    reloadPressed: false,
    jumpPressed: false,
    sprintHeld: false,
    crouchHeld: false,
    selectSlot: 0,
    pointerLocked: true,
  });
}

/** A frame equal to the neutral input with the pointer locked (BR-SH-10). */
export const idleLocked: PlayerPolicyFactory = () => () => LOCKED;

/**
 * Forward 120 ticks then pause 120, a strafe pattern of period 360 and a look impulse every 90
 * ticks whose size and sign come from ctx.rng. It never fires. Outside Combat it only holds the
 * lock, so the countdown and an AwaitingLock phase pass.
 */
export const walkLoop: PlayerPolicyFactory = () => (ctx: PolicyContext) => {
  if (ctx.view.phase !== 'Combat') return LOCKED;
  const t = ctx.combatTick;
  const forward = t % WALK_PERIOD < WALK_FORWARD_TICKS ? 1 : 0;
  const s = t % STRAFE_PERIOD;
  const right = s < 90 ? 0 : s < 180 ? 1 : s < 270 ? 0 : -1;
  let look = 0;
  if (t % LOOK_PERIOD === 0) look = Math.floor((ctx.rng.next() - 0.5) * LOOK_SPAN_COUNTS);
  return frame(forward, right, look, 0, false, false);
};

/** The shortest signed arc in degrees, in [-180, 180). */
export function shortestArcDeg(delta: number): number {
  return ((delta % 360) + 540) % 360 - 180;
}

function nearestLiving(ctx: PolicyContext): { dx: number; dy: number; dz: number } | null {
  const player = ctx.view.player;
  let best: { dx: number; dy: number; dz: number } | null = null;
  let bestSq = Number.POSITIVE_INFINITY;
  const bots = ctx.view.bots;
  for (let i = 0; i < bots.length; i++) {
    const bot = bots[i];
    if (bot === undefined || bot.alive !== true) continue;
    const hx = bot.pos.x - player.pos.x;
    const hz = bot.pos.z - player.pos.z;
    const sq = hx * hx + hz * hz;
    if (sq < bestSq) {
      bestSq = sq;
      best = {
        dx: bot.pos.x - player.eye.x,
        dy: bot.pos.y + AIM_HEIGHT - player.eye.y,
        dz: bot.pos.z - player.eye.z,
      };
    }
  }
  return best;
}

function clampCounts(n: number): number {
  return Math.max(-LOOK_LIMIT, Math.min(LOOK_LIMIT, n));
}

/**
 * Calibrates the look factor on its first two Combat ticks (sends a known delta, reads the yaw
 * change), then turns toward the nearest living bot and holds the trigger. It never reads
 * PLAYER_CONFIG. A factor that is not finite and non-zero leaves it at 'failed' and idle.
 */
export const hunter: PlayerPolicyFactory = () => {
  let state: CalibrationState = 'pending';
  let step = 0;
  let yawBefore = 0;
  let degPerCount = 0;
  const base = (ctx: PolicyContext): SimInput => {
    if (ctx.view.phase !== 'Combat') return LOCKED;
    if (state === 'pending') {
      if (step === 0) {
        step = 1;
        yawBefore = ctx.view.player.yawDeg;
        return frame(0, 0, HARNESS_CONFIG.CALIBRATION_COUNTS, 0, false, false);
      }
      const factor = -shortestArcDeg(ctx.view.player.yawDeg - yawBefore) / HARNESS_CONFIG.CALIBRATION_COUNTS;
      if (Number.isFinite(factor) && factor !== 0) {
        degPerCount = factor;
        state = 'ok';
      } else {
        state = 'failed';
      }
    }
    if (state !== 'ok') return LOCKED;
    const target = nearestLiving(ctx);
    if (target === null) return LOCKED;
    const yawWant = radToDeg(Math.atan2(-target.dx, -target.dz));
    const pitchWant = radToDeg(Math.atan2(target.dy, Math.sqrt(target.dx * target.dx + target.dz * target.dz)));
    const dYaw = shortestArcDeg(yawWant - ctx.view.player.yawDeg);
    const dPitch = pitchWant - ctx.view.player.pitchDeg;
    return frame(
      0,
      0,
      clampCounts(-dYaw / degPerCount),
      clampCounts(-dPitch / degPerCount),
      true,
      ctx.combatTick % 2 === 0,
    );
  };
  const policy: PlayerPolicy = Object.assign(base, { calibration: (): CalibrationState => state });
  return policy;
};
