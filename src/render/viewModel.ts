import * as THREE from 'three';
import type { WeaponId } from '../weapons/weaponDefs';

function mesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}

/**
 * First-person weapon models rendered in their own scene/camera on top of the world, so they
 * never clip into walls. Animates draw, recoil kick, reload, movement bob and muzzle flash.
 */
export class ViewModel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(65, 1, 0.01, 10);
  private readonly holder = new THREE.Group();
  private readonly models: Record<WeaponId, THREE.Group>;
  private readonly flashes: Record<WeaponId, THREE.Mesh>;
  private current: WeaponId = 'rifle';
  private kick = 0;
  private flashTimer = 0;
  private drawT = 1;
  private drawDuration = 0.4;
  private reloadT = -1;
  private reloadDuration = 1;
  private bobPhase = 0;
  private hidden = false;

  constructor() {
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.4));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, 2, 1);
    this.scene.add(key);
    this.scene.add(this.holder);
    const dark = new THREE.MeshStandardMaterial({
      color: 0x23252a,
      roughness: 0.45,
      metalness: 0.7,
    });
    const mid = new THREE.MeshStandardMaterial({ color: 0x4a4e55, roughness: 0.5, metalness: 0.6 });
    const tan = new THREE.MeshStandardMaterial({ color: 0x8b7553, roughness: 0.8 });
    const glove = new THREE.MeshStandardMaterial({ color: 0x2c2a24, roughness: 0.9 });
    const lens = new THREE.MeshStandardMaterial({
      color: 0x0f2c3a,
      roughness: 0.1,
      metalness: 0.9,
    });
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffcf6a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flashGeo = new THREE.OctahedronGeometry(0.06, 0);
    const B = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
    const C = (r: number, l: number) =>
      new THREE.CylinderGeometry(r, r, l, 10).rotateX(Math.PI / 2);

    const rifle = new THREE.Group();
    rifle.add(mesh(B(0.07, 0.09, 0.5), dark, 0, 0, -0.1));
    rifle.add(mesh(C(0.014, 0.32), mid, 0, 0.01, -0.5));
    rifle.add(mesh(B(0.06, 0.16, 0.07), dark, 0, -0.11, -0.05));
    rifle.add(mesh(B(0.055, 0.07, 0.2), tan, 0, -0.02, 0.22));
    rifle.add(mesh(B(0.075, 0.06, 0.22), tan, 0, -0.01, -0.3));
    rifle.add(mesh(B(0.03, 0.04, 0.1), mid, 0, 0.07, -0.08));
    rifle.add(mesh(B(0.08, 0.08, 0.12), glove, 0.0, -0.08, -0.32));
    rifle.add(mesh(B(0.08, 0.09, 0.1), glove, 0.01, -0.09, 0.04));
    const rifleFlash = mesh(flashGeo, flashMat, 0, 0.01, -0.69);

    const pistol = new THREE.Group();
    pistol.add(mesh(B(0.05, 0.06, 0.22), mid, 0, 0.02, -0.08));
    pistol.add(mesh(B(0.045, 0.13, 0.06), dark, 0, -0.07, 0.0));
    pistol.add(mesh(B(0.07, 0.09, 0.09), glove, 0, -0.08, 0.02));
    const pistolFlash = mesh(flashGeo, flashMat, 0, 0.025, -0.23);

    const sniper = new THREE.Group();
    sniper.add(
      mesh(
        B(0.065, 0.085, 0.62),
        new THREE.MeshStandardMaterial({ color: 0x3d4a35, roughness: 0.7 }),
        0,
        0,
        -0.1,
      ),
    );
    sniper.add(mesh(C(0.013, 0.45), dark, 0, 0.01, -0.62));
    sniper.add(mesh(C(0.03, 0.26), dark, 0, 0.085, -0.12));
    sniper.add(mesh(C(0.026, 0.01), lens, 0, 0.085, -0.255));
    sniper.add(mesh(B(0.06, 0.12, 0.08), dark, 0, -0.1, -0.02));
    sniper.add(mesh(B(0.08, 0.08, 0.12), glove, 0, -0.07, -0.34));
    sniper.add(mesh(B(0.08, 0.09, 0.1), glove, 0.01, -0.09, 0.05));
    const sniperFlash = mesh(flashGeo, flashMat, 0, 0.01, -0.86);

    this.models = { rifle, pistol, sniper };
    this.flashes = { rifle: rifleFlash, pistol: pistolFlash, sniper: sniperFlash };
    for (const id of ['rifle', 'pistol', 'sniper'] as const) {
      const g = this.models[id];
      const f = this.flashes[id];
      f.visible = false;
      g.add(f);
      g.visible = id === 'rifle';
      this.holder.add(g);
    }
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  setWeapon(id: WeaponId, drawTime: number): void {
    this.current = id;
    for (const k of Object.keys(this.models) as WeaponId[]) this.models[k].visible = k === id;
    this.drawT = 0;
    this.drawDuration = Math.max(0.05, drawTime);
    this.reloadT = -1;
  }

  fire(): void {
    this.kick = this.current === 'sniper' ? 1.6 : this.current === 'pistol' ? 1.1 : 0.8;
    this.flashTimer = 0.045;
  }

  startReload(duration: number): void {
    this.reloadT = 0;
    this.reloadDuration = duration;
  }

  cancelReload(): void {
    this.reloadT = -1;
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
  }

  /** True while the muzzle flash is showing (observable by tests). */
  get flashVisible(): boolean {
    return this.flashTimer > 0;
  }

  get kickAmount(): number {
    return this.kick;
  }

  update(dt: number, moveSpeed: number, grounded: boolean): void {
    this.holder.visible = !this.hidden;
    this.kick = Math.max(0, this.kick - dt * 7);
    this.flashTimer -= dt;
    const flash = this.flashes[this.current];
    flash.visible = this.flashTimer > 0;
    if (flash.visible) flash.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    if (this.drawT < this.drawDuration) this.drawT += dt;
    let reloadDip = 0;
    let reloadRoll = 0;
    if (this.reloadT >= 0) {
      this.reloadT += dt;
      const p = Math.min(1, this.reloadT / this.reloadDuration);
      reloadDip = Math.sin(p * Math.PI) * 0.18;
      reloadRoll = Math.sin(p * Math.PI) * 0.7;
      if (p >= 1) this.reloadT = -1;
    }
    const drawK = Math.min(1, this.drawT / this.drawDuration);
    const drawDrop = (1 - drawK) * 0.35;
    const bobAmt = grounded ? Math.min(1, moveSpeed / 6) : 0;
    this.bobPhase += dt * (6 + moveSpeed * 1.2);
    const bobX = Math.sin(this.bobPhase) * 0.012 * bobAmt;
    const bobY = Math.abs(Math.cos(this.bobPhase)) * 0.014 * bobAmt;
    const g = this.models[this.current];
    const baseX = this.current === 'pistol' ? 0.16 : 0.2;
    g.position.set(baseX + bobX, -0.2 - bobY - drawDrop - reloadDip, -0.42 + this.kick * 0.05);
    g.rotation.set(this.kick * 0.07 - drawDrop * 1.2, 0, reloadRoll);
  }
}
