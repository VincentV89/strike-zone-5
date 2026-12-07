import type { Bot } from '../ai/bot';
import { type Mat4, type Vec3, composeMat4, fpsWorldMat4, mat4, multiplyMat4 } from '../core/math';
import { Material } from '../maps/mapTypes';
import type { WeaponId } from '../weapons/weaponDefs';
import type { InstanceBuffer } from './instanceBuffer';

const PLAIN = Material.plain;
const root = mat4();
const local = mat4();
const pivot = mat4();
const offset = mat4();
const out = mat4();

type Rgb = readonly [number, number, number];

const UNIFORM: Rgb = [0.56, 0.47, 0.33];
const VEST: Rgb = [0.3, 0.33, 0.24];
const TROUSERS: Rgb = [0.3, 0.29, 0.24];
const SKIN: Rgb = [0.78, 0.6, 0.46];
const HELMET: Rgb = [0.26, 0.3, 0.22];
const GUNMETAL: Rgb = [0.16, 0.16, 0.17];
const FLASH: Rgb = [1, 0.82, 0.4];

function tinted(c: Rgb, flash: number): [number, number, number] {
  return [c[0] + (1 - c[0]) * flash, c[1] + (0.25 - c[1]) * flash, c[2] + (0.2 - c[2]) * flash];
}

/** Writes root * T(p) * Rx(pitch) * T(o) * S(s) for one box part. */
function part(
  buffer: InstanceBuffer,
  parent: Mat4,
  px: number,
  py: number,
  pz: number,
  pitch: number,
  ox: number,
  oy: number,
  oz: number,
  sx: number,
  sy: number,
  sz: number,
  color: readonly number[],
  emissive = false,
): void {
  composeMat4(pivot, px, py, pz, 0, pitch, 0, 1, 1, 1);
  composeMat4(offset, ox, oy, oz, 0, 0, 0, sx, sy, sz);
  multiplyMat4(local, pivot, offset);
  multiplyMat4(out, parent, local);
  buffer.push(out, color[0]!, color[1]!, color[2]!, emissive, PLAIN);
}

/**
 * Appends the box-built soldier model for a bot: walk cycle, aim pose, hit flash, crouch and
 * a backward fall on death. Distant bots use a simplified 4-part model.
 */
export function writeBotModel(buffer: InstanceBuffer, bot: Bot, cameraPos: Vec3, detailDistance: number): void {
  const p = bot.position;
  const fall = bot.alive ? 0 : Math.min(1, bot.deathTime / 0.55) ** 2 * (Math.PI / 2) * 0.96;
  const crouch = bot.crouching ? 0.72 : 1;
  composeMat4(root, p.x, p.y, p.z, bot.alive ? bot.aimYaw * 0.5 + bot.yaw * 0.5 : bot.yaw, fall, 0, 1, crouch, 1);
  const flash = Math.min(1, bot.hitFlash / 0.18);
  const dist = Math.hypot(p.x - cameraPos.x, p.z - cameraPos.z);
  const detailed = dist < detailDistance;
  const speed = Math.hypot(bot.body.velocity.x, bot.body.velocity.z);
  const swing = bot.alive && detailed ? Math.sin(bot.walkPhase) * Math.min(1, speed / 3) * 0.6 : 0;
  const aimPitch = bot.alive ? bot.aimPitch : 0;

  // Legs swing from the hips.
  part(buffer, root, -0.12, 0.9, 0, swing, 0, -0.45, 0, 0.19, 0.9, 0.22, tinted(TROUSERS, flash));
  part(buffer, root, 0.12, 0.9, 0, -swing, 0, -0.45, 0, 0.19, 0.9, 0.22, tinted(TROUSERS, flash));
  // Torso + vest.
  part(buffer, root, 0, 0.9, 0, 0, 0, 0.3, 0, 0.5, 0.6, 0.28, tinted(UNIFORM, flash));
  // Head.
  part(buffer, root, 0, 1.48, 0, 0, 0, 0.15, 0, 0.27, 0.3, 0.27, tinted(SKIN, flash));
  if (!detailed) return;
  part(buffer, root, 0, 0.95, 0, 0, 0, 0.26, -0.02, 0.54, 0.42, 0.34, tinted(VEST, flash));
  part(buffer, root, 0, 1.7, 0, 0, 0, 0.05, 0, 0.32, 0.12, 0.32, tinted(HELMET, flash));
  // Arms reach forward to hold the rifle, following aim pitch.
  const armPitch = 1.3 + aimPitch;
  part(buffer, root, 0.3, 1.42, 0, armPitch, 0, -0.26, 0, 0.12, 0.52, 0.13, tinted(UNIFORM, flash));
  part(buffer, root, -0.28, 1.42, 0, armPitch + 0.1, 0.14, -0.26, -0.05, 0.12, 0.52, 0.13, tinted(UNIFORM, flash));
  // Rifle.
  part(buffer, root, 0.12, 1.3, -0.1, aimPitch, 0, 0, -0.35, 0.07, 0.11, 0.75, GUNMETAL);
  if (bot.alive && bot.muzzleFlash > 0) {
    part(buffer, root, 0.12, 1.3, -0.1, aimPitch, 0, 0, -0.82, 0.16, 0.16, 0.16, FLASH, true);
  }
}

export interface ViewModelState {
  weapon: WeaponId;
  /** 0..1 recoil kick (decays to 0). */
  kick: number;
  /** 0..1 reload progress (0 when not reloading). */
  reload: number;
  /** 0..1 remaining draw animation. */
  draw: number;
  bobPhase: number;
  bobAmount: number;
  muzzleFlash: number;
  crouchBlend: number;
}

const camWorld = mat4();
const weaponRoot = mat4();

const DARK: Rgb = [0.13, 0.13, 0.14];
const STEEL: Rgb = [0.27, 0.28, 0.3];
const TAN: Rgb = [0.6, 0.5, 0.34];
const GLOVE: Rgb = [0.18, 0.17, 0.15];
const LENS: Rgb = [0.25, 0.45, 0.6];

type PartSpec = readonly [number, number, number, number, number, number, Rgb, number?];

// [x, y, z, sx, sy, sz, color, pitch] in weapon space (x right, y up, -z forward).
const WEAPON_PARTS: Record<WeaponId, readonly PartSpec[]> = {
  rifle: [
    [0, 0, -0.2, 0.075, 0.1, 0.46, DARK],
    [0, 0.012, -0.55, 0.035, 0.035, 0.3, STEEL],
    [0, -0.02, -0.44, 0.07, 0.07, 0.2, TAN],
    [0, -0.12, -0.24, 0.05, 0.15, 0.075, DARK, 0.25],
    [0, -0.09, -0.06, 0.05, 0.12, 0.06, TAN, -0.3],
    [0, -0.02, 0.12, 0.06, 0.09, 0.2, TAN],
    [0, 0.07, -0.2, 0.025, 0.03, 0.16, STEEL],
    [0.0, -0.1, -0.06, 0.08, 0.08, 0.1, GLOVE],
    [-0.02, -0.06, -0.42, 0.08, 0.07, 0.1, GLOVE],
  ],
  pistol: [
    [0, 0.01, -0.12, 0.045, 0.055, 0.21, STEEL],
    [0, -0.07, -0.05, 0.04, 0.12, 0.055, DARK, -0.25],
    [0, -0.08, -0.04, 0.075, 0.09, 0.09, GLOVE, -0.25],
  ],
  sniper: [
    [0, 0, -0.25, 0.07, 0.09, 0.6, DARK],
    [0, 0.012, -0.78, 0.028, 0.028, 0.45, STEEL],
    [0, 0.085, -0.25, 0.05, 0.05, 0.3, DARK],
    [0, 0.085, -0.41, 0.06, 0.06, 0.03, LENS],
    [0, -0.1, -0.1, 0.05, 0.13, 0.06, DARK, -0.3],
    [0, -0.02, 0.13, 0.065, 0.11, 0.24, [0.34, 0.27, 0.18]],
    [0, -0.1, -0.08, 0.08, 0.08, 0.1, GLOVE],
    [-0.02, -0.06, -0.45, 0.08, 0.07, 0.1, GLOVE],
  ],
};

const MUZZLE_Z: Record<WeaponId, number> = { rifle: -0.72, pistol: -0.25, sniper: -1.03 };

/**
 * Appends the first-person weapon in world space: positioned relative to the camera with
 * bob, recoil kick, reload dip and draw animations.
 */
export function writeViewModel(
  buffer: InstanceBuffer,
  state: ViewModelState,
  eye: Vec3,
  yaw: number,
  pitch: number,
): void {
  fpsWorldMat4(camWorld, eye, yaw, pitch);
  const reloadDip = Math.sin(state.reload * Math.PI);
  const bobX = Math.sin(state.bobPhase) * 0.012 * state.bobAmount;
  const bobY = Math.abs(Math.cos(state.bobPhase)) * 0.012 * state.bobAmount;
  const x = (state.weapon === 'pistol' ? 0.15 : 0.17) + bobX;
  const y = -0.19 - bobY - reloadDip * 0.12 - state.draw * 0.3 + state.crouchBlend * 0.01;
  const z = -0.28 + state.kick * 0.06;
  const weaponPitch = state.kick * 0.14 - reloadDip * 0.5 - state.draw * 0.6;
  const roll = reloadDip * 0.35;
  composeMat4(local, x, y, z, 0, weaponPitch, roll, 1, 1, 1);
  multiplyMat4(weaponRoot, camWorld, local);
  for (const spec of WEAPON_PARTS[state.weapon]) {
    const [px, py, pz, sx, sy, sz, color, tilt] = spec;
    composeMat4(offset, px, py, pz, 0, tilt ?? 0, 0, sx, sy, sz);
    multiplyMat4(out, weaponRoot, offset);
    buffer.push(out, color[0], color[1], color[2], false, PLAIN);
  }
  // Magazine drops out of view during reload for the rifle.
  if (state.weapon === 'rifle' && state.reload > 0.15 && state.reload < 0.55) {
    composeMat4(offset, 0, -0.3 - (state.reload - 0.15) * 0.8, -0.24, 0, 0.25, 0, 0.05, 0.15, 0.075);
    multiplyMat4(out, weaponRoot, offset);
    buffer.push(out, DARK[0], DARK[1], DARK[2], false, PLAIN);
  }
  if (state.muzzleFlash > 0) {
    const s = 0.08 + state.muzzleFlash * 1.2;
    composeMat4(offset, 0, 0.012, MUZZLE_Z[state.weapon], 0, 0, state.muzzleFlash * 40, s, s, s * 1.6);
    multiplyMat4(out, weaponRoot, offset);
    buffer.push(out, FLASH[0], FLASH[1], FLASH[2], true, PLAIN);
  }
}
