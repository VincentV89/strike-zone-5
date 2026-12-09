import * as THREE from 'three';

const shared = {
  geo: new Map<string, THREE.BoxGeometry>(),
  mats: null as null | Record<
    'uniform' | 'vest' | 'skin' | 'helmet' | 'visor' | 'band' | 'boot' | 'gun' | 'flash',
    THREE.Material
  >,
};

function box(w: number, h: number, d: number): THREE.BoxGeometry {
  const key = `${w}:${h}:${d}`;
  let g = shared.geo.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(w, h, d);
    shared.geo.set(key, g);
  }
  return g;
}

function materials() {
  if (!shared.mats) {
    shared.mats = {
      uniform: new THREE.MeshStandardMaterial({ color: 0x5d5a3c, roughness: 0.9 }),
      vest: new THREE.MeshStandardMaterial({ color: 0x2f3328, roughness: 0.85 }),
      skin: new THREE.MeshStandardMaterial({ color: 0x9b7653, roughness: 0.8 }),
      helmet: new THREE.MeshStandardMaterial({ color: 0x3b3f2e, roughness: 0.7 }),
      visor: new THREE.MeshStandardMaterial({ color: 0x111418, roughness: 0.3, metalness: 0.6 }),
      band: new THREE.MeshStandardMaterial({ color: 0xc42b1c, roughness: 0.6, emissive: 0x3a0804 }),
      boot: new THREE.MeshStandardMaterial({ color: 0x1f1b16, roughness: 0.9 }),
      gun: new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.5, metalness: 0.6 }),
      flash: new THREE.MeshBasicMaterial({
        color: 0xffd27a,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      }),
    };
  }
  return shared.mats;
}

function part(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  shadow: boolean,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  return m;
}

/**
 * Original low-poly humanoid soldier (faces -Z). Head/body proportions match the hitboxes.
 * The model owns pose and animation only; it is not added to the scene. {@link BotInstances}
 * draws every bot's parts with one instanced draw call per part.
 */
export class BotModel {
  readonly root = new THREE.Group();
  /** Body parts in a fixed construction order (identical for every bot). */
  readonly parts: THREE.Mesh[] = [];
  private readonly upper = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  private readonly arms = new THREE.Group();
  private readonly flash: THREE.Mesh;
  private walkPhase = 0;
  private flashTimer = 0;
  private deathT = -1;
  private deathDir = 1;

  constructor(shadows: boolean) {
    const m = materials();
    const legGeo = box(0.17, 0.82, 0.2);
    for (const [leg, x] of [
      [this.legL, -0.12],
      [this.legR, 0.12],
    ] as const) {
      leg.position.set(x, 0.95, 0);
      leg.add(part(legGeo, m.uniform, 0, -0.41, 0, shadow(shadows)));
      leg.add(part(box(0.19, 0.14, 0.28), m.boot, 0, -0.88, -0.04, false));
      this.root.add(leg);
    }
    this.upper.position.set(0, 0.95, 0);
    this.root.add(this.upper);
    this.upper.add(part(box(0.46, 0.58, 0.26), m.uniform, 0, 0.29, 0, shadow(shadows)));
    this.upper.add(part(box(0.5, 0.42, 0.32), m.vest, 0, 0.34, 0, false));
    this.upper.add(part(box(0.12, 0.08, 0.3), m.band, -0.28, 0.48, 0, false));
    this.upper.add(part(box(0.24, 0.26, 0.24), m.skin, 0, 0.71, 0, shadow(shadows)));
    this.upper.add(part(box(0.29, 0.13, 0.3), m.helmet, 0, 0.86, 0.01, false));
    this.upper.add(part(box(0.2, 0.06, 0.02), m.visor, 0, 0.74, -0.125, false));
    this.arms.position.set(0, 0.5, 0);
    this.upper.add(this.arms);
    this.arms.add(part(box(0.12, 0.12, 0.42), m.uniform, -0.26, -0.05, -0.18, false));
    this.arms.add(part(box(0.12, 0.12, 0.42), m.uniform, 0.2, -0.08, -0.22, false));
    this.arms.add(part(box(0.07, 0.11, 0.78), m.gun, 0.05, -0.02, -0.5, false));
    this.arms.add(part(box(0.05, 0.16, 0.08), m.gun, 0.05, -0.12, -0.36, false));
    this.flash = part(box(0.14, 0.14, 0.2), m.flash, 0.05, -0.02, -0.98, false);
    this.flash.visible = false;
    this.arms.add(this.flash);
    this.root.name = 'bot-model';
    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) this.parts.push(o as THREE.Mesh);
    });
  }

  /** Triggers the muzzle flash for one shot. */
  fire(): void {
    this.flashTimer = 0.05;
  }

  /** Starts the death reaction (falls over backwards or sideways over ~0.6 s). */
  die(direction: number): void {
    if (this.deathT < 0) {
      this.deathT = 0;
      this.deathDir = direction >= 0 ? 1 : -1;
    }
  }

  revive(): void {
    this.deathT = -1;
    this.root.rotation.set(0, 0, 0);
    this.upper.rotation.set(0, 0, 0);
    this.legL.rotation.set(0, 0, 0);
    this.legR.rotation.set(0, 0, 0);
  }

  update(
    dt: number,
    pos: { x: number; y: number; z: number },
    yaw: number,
    pitch: number,
    speed: number,
  ): void {
    this.root.position.set(pos.x, pos.y, pos.z);
    if (this.deathT >= 0) {
      this.deathT = Math.min(0.6, this.deathT + dt);
      const k = this.deathT / 0.6;
      const ease = 1 - (1 - k) * (1 - k);
      this.root.rotation.set(-ease * (Math.PI / 2) * 0.98, yaw, ease * 0.25 * this.deathDir, 'YXZ');
      this.flash.visible = false;
      return;
    }
    this.root.rotation.set(0, yaw, 0);
    const amp = Math.min(1, speed / 4) * 0.6;
    this.walkPhase += dt * (4 + speed * 1.6);
    const swing = Math.sin(this.walkPhase) * amp;
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;
    this.upper.rotation.x = 0;
    this.arms.rotation.x = Math.max(-0.6, Math.min(0.6, pitch));
    this.flashTimer -= dt;
    this.flash.visible = this.flashTimer > 0;
    if (this.flash.visible) this.flash.rotation.z = Math.random() * Math.PI;
  }
}

function shadow(enabled: boolean): boolean {
  return enabled;
}
