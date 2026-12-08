import * as THREE from 'three';
import type { Vec3 } from '../core/math';

interface Particle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  color: [number, number, number];
}

/**
 * Pooled transient effects: bullet-impact decals, impact/hit particles and tracer lines.
 * Pool sizes come from the graphics quality preset.
 */
export class Effects {
  readonly group = new THREE.Group();
  private readonly decals: THREE.Mesh[] = [];
  private decalCursor = 0;
  private readonly decalGeo = new THREE.PlaneGeometry(0.12, 0.12);
  private readonly decalMat = new THREE.MeshBasicMaterial({
    color: 0x1a1612,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
  });
  private readonly particles: Particle[] = [];
  private readonly particleGeo: THREE.BufferGeometry;
  private readonly particleColors: Float32Array;
  private readonly particlePositions: Float32Array;
  private readonly points: THREE.Points;
  private readonly tracers: { line: THREE.Line; life: number }[] = [];
  private readonly tracerMat = new THREE.LineBasicMaterial({
    color: 0xffe08a,
    transparent: true,
    opacity: 0.8,
  });
  /** Count of impact effects spawned (observable by tests). */
  impactCount = 0;
  hitEffectCount = 0;

  constructor(
    private readonly maxDecals: number,
    private readonly maxParticles: number,
  ) {
    this.particlePositions = new Float32Array(maxParticles * 3);
    this.particleColors = new Float32Array(maxParticles * 3);
    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePositions, 3));
    this.particleGeo.setAttribute('color', new THREE.BufferAttribute(this.particleColors, 3));
    this.particleGeo.setDrawRange(0, 0);
    this.points = new THREE.Points(
      this.particleGeo,
      new THREE.PointsMaterial({
        size: 0.07,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.points.frustumCulled = false;
    this.group.add(this.points);
    for (let i = 0; i < 12; i++) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]);
      const line = new THREE.Line(geo, this.tracerMat);
      line.visible = false;
      line.frustumCulled = false;
      this.group.add(line);
      this.tracers.push({ line, life: 0 });
    }
  }

  /** Bullet hole + dust/spark burst where a shot hits static geometry. */
  impact(point: Vec3, normal: Vec3): void {
    this.impactCount++;
    let decal = this.decals[this.decalCursor];
    if (!decal) {
      if (this.decals.length < this.maxDecals) {
        decal = new THREE.Mesh(this.decalGeo, this.decalMat);
        this.decals.push(decal);
        this.group.add(decal);
      } else {
        decal = this.decals[0] as THREE.Mesh;
      }
    }
    this.decalCursor = (this.decalCursor + 1) % Math.max(1, this.maxDecals);
    const n = new THREE.Vector3(normal.x, normal.y, normal.z);
    decal.position.set(point.x + n.x * 0.01, point.y + n.y * 0.01, point.z + n.z * 0.01);
    decal.lookAt(decal.position.clone().add(n));
    decal.rotateZ(Math.random() * Math.PI);
    decal.visible = true;
    this.burst(point, normal, 8, [0.75, 0.68, 0.55], 2.2, 0.5);
    this.burst(point, normal, 3, [1, 0.85, 0.4], 4, 0.15);
  }

  /** Red hit burst on a character. */
  hit(point: Vec3, headshot: boolean): void {
    this.hitEffectCount++;
    this.burst(point, { x: 0, y: 1, z: 0 }, headshot ? 16 : 10, [0.75, 0.05, 0.05], 2.5, 0.45);
  }

  tracer(from: Vec3, to: Vec3): void {
    const t = this.tracers.find((x) => x.life <= 0) ?? this.tracers[0];
    if (!t) return;
    const attr = t.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.setXYZ(0, from.x, from.y, from.z);
    attr.setXYZ(1, to.x, to.y, to.z);
    attr.needsUpdate = true;
    t.line.geometry.computeBoundingSphere();
    t.line.visible = true;
    t.life = 0.06;
  }

  private burst(
    point: Vec3,
    normal: Vec3,
    count: number,
    color: [number, number, number],
    speed: number,
    life: number,
  ): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= this.maxParticles) this.particles.shift();
      const vel = new THREE.Vector3(
        normal.x + (Math.random() - 0.5) * 1.4,
        normal.y + Math.random() * 0.8,
        normal.z + (Math.random() - 0.5) * 1.4,
      )
        .normalize()
        .multiplyScalar(speed * (0.4 + Math.random() * 0.6));
      this.particles.push({
        pos: new THREE.Vector3(point.x, point.y, point.z),
        vel,
        life,
        maxLife: life,
        color,
      });
    }
  }

  clear(): void {
    this.particles.length = 0;
    for (const d of this.decals) d.visible = false;
    for (const t of this.tracers) {
      t.life = 0;
      t.line.visible = false;
    }
    this.particleGeo.setDrawRange(0, 0);
  }

  update(dt: number): void {
    let n = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i] as Particle;
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vel.y -= 9.8 * dt;
      p.pos.addScaledVector(p.vel, dt);
    }
    for (const p of this.particles) {
      const fade = Math.max(0, p.life / p.maxLife);
      this.particlePositions[n * 3] = p.pos.x;
      this.particlePositions[n * 3 + 1] = p.pos.y;
      this.particlePositions[n * 3 + 2] = p.pos.z;
      this.particleColors[n * 3] = p.color[0] * (0.5 + fade * 0.5);
      this.particleColors[n * 3 + 1] = p.color[1] * (0.5 + fade * 0.5);
      this.particleColors[n * 3 + 2] = p.color[2] * (0.5 + fade * 0.5);
      n++;
    }
    this.particleGeo.setDrawRange(0, n);
    (this.particleGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    for (const t of this.tracers) {
      if (t.life > 0) {
        t.life -= dt;
        if (t.life <= 0) t.line.visible = false;
      }
    }
  }

  dispose(): void {
    this.decalGeo.dispose();
    this.decalMat.dispose();
    this.particleGeo.dispose();
    (this.points.material as THREE.Material).dispose();
    for (const t of this.tracers) t.line.geometry.dispose();
    this.tracerMat.dispose();
  }
}
