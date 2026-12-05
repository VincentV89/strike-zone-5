// Effect state of the unit: the pending-event queue operations, the deterministic hash, flash
// pools, the impact-mark store and the particle pool (business-logic-model-actor-view sections
// 5.8 to 5.10; BR-AV-36, BR-AV-40 to BR-AV-48, BR-AV-53; D-AV-15, D-AV-18, D-AV-19;
// security-design-actor-view AM-SDD-AV-3, AM-SDD-AV-4, AM-SDD-AV-8, ST-AV-8, ST-AV-20).
//
// The queue lives in this file because it is the only file allowed to call `splice` (the trim of
// one `onEvents` call) and to assign `.length = 0` (`clearQueue`). Marks and particles are written
// as final instance matrices, so the three-bound adapter only copies them (PD-AV-6). Jitter is a
// pure hash of (shot id, index, salt): no Math.random, no clock (BR-AV-48). Every pool is sized
// once, and an overwrite replaces the oldest entry; a pool never grows.

import { ACTOR_CONFIG, at64 } from './actor-config';
import type { ParticlesFrame } from './actor-config';
import type { PendingEvent } from './view-gate';

/** Pure hash of (shot id, index, salt) in [0, 1). Integer arithmetic only (Math.imul). */
export function hash01(shotId: number, index: number, salt: number): number {
  const lo = shotId | 0;
  const hi = Math.floor(shotId / 4294967296) | 0;
  let h = Math.imul(lo ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15) ^ hi, 0xc2b2ae35);
  h = Math.imul(h ^ (index | 0), 0x27d4eb2f);
  h = Math.imul(h ^ (salt | 0), 0x165667b1);
  h = h ^ (h >>> 16);
  h = Math.imul(h, 0x85ebca6b);
  h = h ^ (h >>> 13);
  return (h >>> 0) / 4294967296;
}

/** Drops the oldest records above `max` with one splice (AM-NFR-AV-6). Returns how many. */
export function trimQueue(queue: PendingEvent[], max: number): number {
  const excess = queue.length - max;
  if (excess <= 0) return 0;
  queue.splice(0, excess);
  return excess;
}

/** The only place that assigns a length (ST-AV-20). */
export function clearQueue(queue: PendingEvent[]): void {
  queue.length = 0;
}

export class FlashSlot {
  live = false;
  tick = 0;
  shotId = 0;
  botIndex = -1;
  /** Part of a frame the adapter applied without a throw (AM-SDD-AV-3). */
  confirmed = false;
  /** Part of the frame the last `advance` wrote. */
  inFrame = false;
}

/** A fixed pool of flashes. A full pool reuses the oldest slot. */
export class FlashPool {
  readonly slots: FlashSlot[] = [];
  cap: number;

  constructor(size: number) {
    const n = Math.min(size, ACTOR_CONFIG.BOT_FLASH_POOL + ACTOR_CONFIG.PLAYER_FLASH_SLOTS);
    for (let i = 0; i < n; i += 1) this.slots.push(new FlashSlot());
    this.cap = n;
  }

  clear(): void {
    for (let i = 0; i < this.slots.length; i += 1) {
      const s = this.slots[i];
      if (s === undefined) continue;
      s.live = false;
      s.inFrame = false;
      s.confirmed = false;
    }
  }

  setCap(cap: number): void {
    this.cap = Math.min(cap, this.slots.length);
    for (let i = this.cap; i < this.slots.length; i += 1) {
      const s = this.slots[i];
      if (s !== undefined) s.live = false;
    }
  }

  add(tick: number, shotId: number, botIndex: number): void {
    let chosen = -1;
    let oldest = -1;
    for (let i = 0; i < this.cap; i += 1) {
      const s = this.slots[i];
      if (s === undefined) continue;
      if (!s.live) {
        chosen = i;
        break;
      }
      if (oldest < 0) oldest = i;
      const o = this.slots[oldest];
      if (o !== undefined && s.tick < o.tick) oldest = i;
    }
    const index = chosen >= 0 ? chosen : oldest;
    const slot = index >= 0 ? this.slots[index] : undefined;
    if (slot === undefined) return;
    slot.live = true;
    slot.tick = tick;
    slot.shotId = shotId;
    slot.botIndex = botIndex;
    slot.confirmed = false;
    slot.inFrame = false;
  }

  /** Shown while 0 <= age < 3, and, until it was part of a confirmed frame, until age 12. */
  eligible(slot: FlashSlot, display: number): boolean {
    if (!slot.live) return false;
    const age = display - slot.tick;
    if (!(age >= 0)) return false;
    return age < ACTOR_CONFIG.FLASH_TICKS || (!slot.confirmed && age < ACTOR_CONFIG.FLASH_CAP_AGE_TICKS);
  }

  /** Ends flashes that are past their life (BR-AV-53). */
  expire(display: number): void {
    for (let i = 0; i < this.slots.length; i += 1) {
      const s = this.slots[i];
      if (s === undefined || !s.live) continue;
      const age = display - s.tick;
      const done =
        age >= ACTOR_CONFIG.FLASH_CAP_AGE_TICKS ||
        (age >= ACTOR_CONFIG.FLASH_TICKS && s.confirmed);
      if (done) s.live = false;
    }
  }

  beginFrame(): void {
    for (let i = 0; i < this.slots.length; i += 1) {
      const s = this.slots[i];
      if (s !== undefined) s.inFrame = false;
    }
  }

  /** The newest eligible slot; older eligible ones are superseded (counted as confirmed). */
  newest(display: number): FlashSlot | undefined {
    let best: FlashSlot | undefined;
    for (let i = 0; i < this.slots.length; i += 1) {
      const s = this.slots[i];
      if (s === undefined || !this.eligible(s, display)) continue;
      if (best === undefined || s.tick >= best.tick) best = s;
    }
    if (best === undefined) return undefined;
    for (let i = 0; i < this.slots.length; i += 1) {
      const s = this.slots[i];
      if (s !== undefined && s !== best && this.eligible(s, display) && s.tick <= best.tick) {
        s.confirmed = true;
      }
    }
    return best;
  }

  /** The adapter applied the frame: everything in it is now confirmed. */
  confirmFrame(): void {
    for (let i = 0; i < this.slots.length; i += 1) {
      const s = this.slots[i];
      if (s !== undefined && s.inFrame) {
        s.confirmed = true;
        s.inFrame = false;
      }
    }
  }

  liveCount(): number {
    let n = 0;
    for (let i = 0; i < this.slots.length; i += 1) {
      const s = this.slots[i];
      if (s !== undefined && s.live) n += 1;
    }
    return n;
  }
}

/** Camera axes from yaw and pitch (radians), same convention as the player: yaw 0 faces -Z. */
export class CameraBasis {
  rx = 1;
  ry = 0;
  rz = 0;
  ux = 0;
  uy = 1;
  uz = 0;
  bx = 0;
  by = 0;
  bz = 1;

  set(yawRad: number, pitchRad: number): void {
    const cy = Math.cos(yawRad);
    const sy = Math.sin(yawRad);
    const cp = Math.cos(pitchRad);
    const sp = Math.sin(pitchRad);
    this.rx = cy;
    this.ry = 0;
    this.rz = -sy;
    // back = -forward, forward = (-sin yaw cos pitch, sin pitch, -cos yaw cos pitch)
    this.bx = sy * cp;
    this.by = -sp;
    this.bz = cy * cp;
    // up = back x right
    this.ux = this.by * this.rz - this.bz * this.ry;
    this.uy = this.bz * this.rx - this.bx * this.rz;
    this.uz = this.bx * this.ry - this.by * this.rx;
  }
}

/** Writes a camera-facing quad of side `size` at (px, py, pz) into 16 floats from offset `o`. */
function writeBillboard(
  m: Float32Array,
  o: number,
  basis: CameraBasis,
  px: number,
  py: number,
  pz: number,
  size: number,
): void {
  m[o] = basis.rx * size;
  m[o + 1] = basis.ry * size;
  m[o + 2] = basis.rz * size;
  m[o + 3] = 0;
  m[o + 4] = basis.ux * size;
  m[o + 5] = basis.uy * size;
  m[o + 6] = basis.uz * size;
  m[o + 7] = 0;
  m[o + 8] = basis.bx;
  m[o + 9] = basis.by;
  m[o + 10] = basis.bz;
  m[o + 11] = 0;
  m[o + 12] = px;
  m[o + 13] = py;
  m[o + 14] = pz;
  m[o + 15] = 1;
}

/** Ring of impact marks, oldest first. Marks persist until a reset (BR-AV-44). */
export class MarkStore {
  readonly matrices = new Float32Array(ACTOR_CONFIG.MARK_POOL * 16);
  count = 0;
  /** Saturating; rises whenever the marks change (AM-NFR-AV-4). */
  version = 0;
  cap = ACTOR_CONFIG.MARK_POOL;

  clear(): void {
    if (this.count > 0) this.version = this.nextVersion();
    this.count = 0;
  }

  private nextVersion(): number {
    return this.version >= ACTOR_CONFIG.COUNTER_SATURATION ? ACTOR_CONFIG.COUNTER_SATURATION : this.version + 1;
  }

  /** Shrinks to a new cap, keeping the newest marks (BR-AV-46). */
  setCap(cap: number): void {
    this.cap = Math.min(Math.max(cap, 0), ACTOR_CONFIG.MARK_POOL);
    if (this.count > this.cap) {
      const drop = this.count - this.cap;
      this.matrices.copyWithin(0, drop * 16, this.count * 16);
      this.count = this.cap;
      this.version = this.nextVersion();
    }
  }

  /**
   * Adds a mark for a gate-accepted point and a normal of length 0.9 to 1.1 (BR-AV-42). The mark
   * is a 0.12 m quad at point + 0.012 normal with a spin from the hash of the shot id.
   */
  add(e: PendingEvent): void {
    if (this.cap <= 0) return;
    if (this.count >= this.cap) {
      this.matrices.copyWithin(0, 16, this.count * 16);
      this.count -= 1;
    }
    const len = Math.sqrt(e.nx * e.nx + e.ny * e.ny + e.nz * e.nz);
    const nx = e.nx / len;
    const ny = e.ny / len;
    const nz = e.nz / len;
    const useY = Math.abs(ny) < 0.9;
    const ax = useY ? 0 : 1;
    const ay = useY ? 1 : 0;
    let tx = ay * nz;
    let ty = -ax * nz;
    let tz = ax * ny - ay * nx;
    const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
    tx /= tl;
    ty /= tl;
    tz /= tl;
    const bx = ny * tz - nz * ty;
    const by = nz * tx - nx * tz;
    const bz = nx * ty - ny * tx;
    const theta = 2 * Math.PI * hash01(e.shotId, 0, ACTOR_CONFIG.SALT_MARK);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const size = ACTOR_CONFIG.MARK_SIZE_M;
    const o = this.count * 16;
    const m = this.matrices;
    m[o] = (tx * c + bx * s) * size;
    m[o + 1] = (ty * c + by * s) * size;
    m[o + 2] = (tz * c + bz * s) * size;
    m[o + 3] = 0;
    m[o + 4] = (-tx * s + bx * c) * size;
    m[o + 5] = (-ty * s + by * c) * size;
    m[o + 6] = (-tz * s + bz * c) * size;
    m[o + 7] = 0;
    m[o + 8] = nx;
    m[o + 9] = ny;
    m[o + 10] = nz;
    m[o + 11] = 0;
    m[o + 12] = e.px + nx * ACTOR_CONFIG.MARK_OFFSET_M;
    m[o + 13] = e.py + ny * ACTOR_CONFIG.MARK_OFFSET_M;
    m[o + 14] = e.pz + nz * ACTOR_CONFIG.MARK_OFFSET_M;
    m[o + 15] = 1;
    this.count += 1;
    this.version = this.nextVersion();
  }
}

export const KIND_DUST = 0;
export const KIND_SPARK = 1;
export const KIND_DEATH = 2;

const STRIDE = 10;

/** Particle pool. A particle is a closed form of its age, never an integrated state (BR-AV-69). */
export class ParticleStore {
  /** x0, y0, z0, vx, vy, vz, spawn tick, life (0 = dead), size, kind. */
  private readonly state = new Float64Array(ACTOR_CONFIG.PARTICLE_POOL * STRIDE);
  cap = ACTOR_CONFIG.PARTICLE_POOL;
  private next = 0;

  clear(): void {
    for (let i = 0; i < ACTOR_CONFIG.PARTICLE_POOL; i += 1) this.state[i * STRIDE + 7] = 0;
    this.next = 0;
  }

  setCap(cap: number): void {
    this.cap = Math.min(Math.max(cap, 0), ACTOR_CONFIG.PARTICLE_POOL);
    for (let i = this.cap; i < ACTOR_CONFIG.PARTICLE_POOL; i += 1) this.state[i * STRIDE + 7] = 0;
    if (this.next >= this.cap) this.next = 0;
  }

  private put(
    kind: number,
    tick: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
  ): void {
    if (this.cap <= 0) return;
    const o = this.next * STRIDE;
    const s = this.state;
    s[o] = x;
    s[o + 1] = y;
    s[o + 2] = z;
    s[o + 3] = vx;
    s[o + 4] = vy;
    s[o + 5] = vz;
    s[o + 6] = tick;
    s[o + 7] = life;
    s[o + 8] = size;
    s[o + 9] = kind;
    this.next = this.next + 1 >= this.cap ? 0 : this.next + 1;
  }

  private lifeFor(key: number, j: number, salt: number): number {
    const span = ACTOR_CONFIG.PARTICLE_LIFE_MAX - ACTOR_CONFIG.PARTICLE_LIFE_MIN;
    return ACTOR_CONFIG.PARTICLE_LIFE_MIN + span * hash01(key, 100 + j, salt);
  }

  private sizeFor(key: number, j: number, salt: number): number {
    const span = ACTOR_CONFIG.PARTICLE_SIZE_MAX - ACTOR_CONFIG.PARTICLE_SIZE_MIN;
    return ACTOR_CONFIG.PARTICLE_SIZE_MIN + span * hash01(key, 200 + j, salt);
  }

  /** Four dust particles from a mark, along the (unit) normal. */
  dust(key: number, tick: number, x: number, y: number, z: number, nx: number, ny: number, nz: number): void {
    const salt = ACTOR_CONFIG.SALT_PARTICLE + KIND_DUST;
    for (let j = 0; j < ACTOR_CONFIG.DUST_COUNT; j += 1) {
      const speed = 0.02 + 0.03 * hash01(key, j * 4, salt);
      const jx = (hash01(key, j * 4 + 1, salt) - 0.5) * 0.02;
      const jy = (hash01(key, j * 4 + 2, salt) - 0.5) * 0.02;
      const jz = (hash01(key, j * 4 + 3, salt) - 0.5) * 0.02;
      this.put(KIND_DUST, tick, x, y, z, nx * speed + jx, ny * speed + jy, nz * speed + jz, this.lifeFor(key, j, salt), this.sizeFor(key, j, salt));
    }
  }

  /** Three sparks, upward with jitter. */
  sparks(key: number, tick: number, x: number, y: number, z: number): void {
    const salt = ACTOR_CONFIG.SALT_PARTICLE + KIND_SPARK;
    for (let j = 0; j < ACTOR_CONFIG.SPARK_COUNT; j += 1) {
      const up = 0.02 + 0.02 * hash01(key, j * 4, salt);
      const jx = (hash01(key, j * 4 + 1, salt) - 0.5) * 0.02;
      const jz = (hash01(key, j * 4 + 2, salt) - 0.5) * 0.02;
      this.put(KIND_SPARK, tick, x, y, z, jx, up, jz, this.lifeFor(key, j, salt), this.sizeFor(key, j, salt));
    }
  }

  /** Six death-dust particles on a ring of radius 0.3 at the feet, outward. */
  death(key: number, tick: number, x: number, y: number, z: number): void {
    const salt = ACTOR_CONFIG.SALT_PARTICLE + KIND_DEATH;
    const turn = 2 * Math.PI;
    for (let j = 0; j < ACTOR_CONFIG.DEATH_DUST_COUNT; j += 1) {
      const phi = (turn * (j + hash01(key, j * 4, salt))) / ACTOR_CONFIG.DEATH_DUST_COUNT;
      const cx = Math.cos(phi);
      const cz = Math.sin(phi);
      const speed = 0.01 + 0.02 * hash01(key, j * 4 + 1, salt);
      this.put(KIND_DEATH, tick, x + cx * ACTOR_CONFIG.DEATH_RING_M, y, z + cz * ACTOR_CONFIG.DEATH_RING_M, cx * speed, 0.01, cz * speed, this.lifeFor(key, j, salt), this.sizeFor(key, j, salt));
    }
  }

  /**
   * Writes every particle with 0 <= age < life into the frame (billboards, colour by kind) and ends
   * the ones past their life. Returns the live count. Position: p0 + v age - g age^2 / 2.
   */
  write(display: number, basis: CameraBasis, frame: ParticlesFrame): number {
    let n = 0;
    for (let i = 0; i < ACTOR_CONFIG.PARTICLE_POOL; i += 1) {
      const o = i * STRIDE;
      const life = at64(this.state, o + 7);
      if (!(life > 0)) continue;
      const age = display - at64(this.state, o + 6);
      if (age >= life) {
        this.state[o + 7] = 0;
        continue;
      }
      if (!(age >= 0)) continue;
      const g = (ACTOR_CONFIG.PARTICLE_GRAVITY * age * age) / 2;
      const x = at64(this.state, o) + at64(this.state, o + 3) * age;
      const y = at64(this.state, o + 1) + at64(this.state, o + 4) * age - g;
      const z = at64(this.state, o + 2) + at64(this.state, o + 5) * age;
      const size = at64(this.state, o + 8) * (1 - (0.5 * age) / life);
      writeBillboard(frame.matrices, n * 16, basis, x, y, z, size);
      const kind = at64(this.state, o + 9);
      const c = n * 3;
      frame.colors[c] = kind === KIND_SPARK ? 1 : kind === KIND_DEATH ? 0.5 : 0.62;
      frame.colors[c + 1] = kind === KIND_SPARK ? 0.82 : kind === KIND_DEATH ? 0.45 : 0.55;
      frame.colors[c + 2] = kind === KIND_SPARK ? 0.35 : kind === KIND_DEATH ? 0.4 : 0.45;
      n += 1;
    }
    frame.count = n;
    return n;
  }
}

/** Ring of the newest ShotHit ids of one consume (PD-AV-5, AM-SDD-AV-7). */
export class HitRing {
  private readonly ids = new Float64Array(ACTOR_CONFIG.HIT_RING);
  private next = 0;

  constructor() {
    this.clear();
  }

  clear(): void {
    for (let i = 0; i < ACTOR_CONFIG.HIT_RING; i += 1) this.ids[i] = -1;
    this.next = 0;
  }

  write(shotId: number): void {
    this.ids[this.next] = shotId;
    this.next = this.next + 1 >= ACTOR_CONFIG.HIT_RING ? 0 : this.next + 1;
  }

  has(shotId: number): boolean {
    for (let i = 0; i < ACTOR_CONFIG.HIT_RING; i += 1) {
      if (at64(this.ids, i) === shotId) return true;
    }
    return false;
  }
}
