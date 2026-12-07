import { type Vec3, composeMat4, mat4, pitchTowards, yawTowards } from '../core/math';
import { Material } from '../maps/mapTypes';
import type { InstanceBuffer } from '../render/instanceBuffer';

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  r: number;
  g: number;
  b: number;
  emissive: boolean;
  gravity: number;
}

interface Tracer {
  start: Vec3;
  end: Vec3;
  life: number;
}

interface Decal {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  life: number;
}

const scratch = mat4();
const DECAL_LIFETIME = 12;

/**
 * Pooled visual effects: impact dust and sparks, blood hits, tracers and bullet-hole decals.
 * Pure data + an instance writer; the renderer draws everything as instanced boxes.
 */
export class EffectsSystem {
  private particles: Particle[] = [];
  private freeParticles: Particle[] = [];
  private tracers: Tracer[] = [];
  private decals: Decal[] = [];
  maxParticles: number;

  constructor(maxParticles = 300, private readonly random: () => number = Math.random) {
    this.maxParticles = maxParticles;
  }

  get particleCount(): number {
    return this.particles.length;
  }

  get decalCount(): number {
    return this.decals.length;
  }

  clear(): void {
    this.freeParticles.push(...this.particles);
    this.particles.length = 0;
    this.tracers.length = 0;
    this.decals.length = 0;
  }

  private spawn(init: Omit<Particle, 'maxLife'>): void {
    if (this.particles.length >= this.maxParticles) return;
    const p = this.freeParticles.pop() ?? ({} as Particle);
    Object.assign(p, init, { maxLife: init.life });
    this.particles.push(p);
  }

  /** Dust puff + sparks + decal where a bullet hits the environment. */
  impact(point: Vec3, normal: Vec3): void {
    const rnd = this.random;
    for (let i = 0; i < 6; i++) {
      this.spawn({
        x: point.x + normal.x * 0.03,
        y: point.y + normal.y * 0.03,
        z: point.z + normal.z * 0.03,
        vx: normal.x * 1.5 + (rnd() - 0.5) * 1.6,
        vy: normal.y * 1.5 + rnd() * 1.4,
        vz: normal.z * 1.5 + (rnd() - 0.5) * 1.6,
        life: 0.45 + rnd() * 0.35,
        size: 0.05 + rnd() * 0.05,
        r: 0.72,
        g: 0.66,
        b: 0.55,
        emissive: false,
        gravity: 3,
      });
    }
    for (let i = 0; i < 3; i++) {
      this.spawn({
        x: point.x,
        y: point.y,
        z: point.z,
        vx: normal.x * 4 + (rnd() - 0.5) * 5,
        vy: normal.y * 4 + rnd() * 3,
        vz: normal.z * 4 + (rnd() - 0.5) * 5,
        life: 0.12 + rnd() * 0.12,
        size: 0.025,
        r: 1,
        g: 0.8,
        b: 0.35,
        emissive: true,
        gravity: 12,
      });
    }
    if (this.decals.length >= 64) this.decals.shift();
    this.decals.push({ x: point.x, y: point.y, z: point.z, nx: normal.x, ny: normal.y, nz: normal.z, life: DECAL_LIFETIME });
  }

  /** Red hit spray where a character is struck. */
  bloodHit(point: Vec3, headshot: boolean): void {
    const rnd = this.random;
    const count = headshot ? 14 : 8;
    for (let i = 0; i < count; i++) {
      this.spawn({
        x: point.x,
        y: point.y,
        z: point.z,
        vx: (rnd() - 0.5) * 3,
        vy: rnd() * 2.5,
        vz: (rnd() - 0.5) * 3,
        life: 0.35 + rnd() * 0.3,
        size: 0.04 + rnd() * 0.05,
        r: 0.62,
        g: 0.05,
        b: 0.04,
        emissive: false,
        gravity: 9,
      });
    }
  }

  tracer(start: Vec3, end: Vec3): void {
    if (this.tracers.length >= 40) this.tracers.shift();
    this.tracers.push({ start: { ...start }, end: { ...end }, life: 0.06 });
  }

  update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]!;
      p.life -= dt;
      if (p.life <= 0) {
        this.particles[i] = this.particles[this.particles.length - 1]!;
        this.particles.pop();
        this.freeParticles.push(p);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.01) {
        p.y = 0.01;
        p.vy = 0;
        p.vx *= 0.5;
        p.vz *= 0.5;
      }
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i]!;
      t.life -= dt;
      if (t.life <= 0) this.tracers.splice(i, 1);
    }
    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i]!;
      d.life -= dt;
      if (d.life <= 0) this.decals.splice(i, 1);
    }
  }

  write(buffer: InstanceBuffer): void {
    for (const p of this.particles) {
      const s = p.size * (0.4 + 0.6 * (p.life / p.maxLife));
      composeMat4(scratch, p.x, p.y, p.z, 0, 0, 0, s, s, s);
      buffer.push(scratch, p.r, p.g, p.b, p.emissive, Material.plain);
    }
    for (const t of this.tracers) {
      // Draw the far 70% of the segment so the tracer does not obscure the crosshair.
      const sx = t.start.x + (t.end.x - t.start.x) * 0.3;
      const sy = t.start.y + (t.end.y - t.start.y) * 0.3;
      const sz = t.start.z + (t.end.z - t.start.z) * 0.3;
      const len = Math.hypot(t.end.x - sx, t.end.y - sy, t.end.z - sz);
      if (len < 0.2) continue;
      const from = { x: sx, y: sy, z: sz };
      composeMat4(
        scratch,
        (sx + t.end.x) / 2,
        (sy + t.end.y) / 2,
        (sz + t.end.z) / 2,
        yawTowards(from, t.end),
        pitchTowards(from, t.end),
        0,
        0.018,
        0.018,
        len,
      );
      buffer.push(scratch, 1, 0.9, 0.6, true, Material.plain);
    }
    for (const d of this.decals) {
      const sx = d.nx !== 0 ? 0.01 : 0.09;
      const sy = d.ny !== 0 ? 0.01 : 0.09;
      const sz = d.nz !== 0 ? 0.01 : 0.09;
      composeMat4(scratch, d.x + d.nx * 0.006, d.y + d.ny * 0.006, d.z + d.nz * 0.006, 0, 0, 0, sx, sy, sz);
      const fade = Math.min(1, d.life / 2);
      buffer.push(scratch, 0.08 + (1 - fade) * 0.5, 0.07 + (1 - fade) * 0.45, 0.06 + (1 - fade) * 0.4, false, Material.plain);
    }
  }
}
