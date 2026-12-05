// Mesh, material and texture factories of the unit (business-logic-model-actor-view sections 4.3,
// 5.5, 5.7 to 5.9; D-AV-4 to D-AV-9, D-AV-11; security-design-actor-view SD-AV-9, SEC-AV-07,
// SEC-AV-12; PD-AV-8, PD-AV-9). Browser-bound: the only file besides actor-view.three.ts that
// names `three`. Every three name below is recalled for the pinned candidate 0.171.0 and was
// never compiled or run (no install, no GPU): the first typecheck and the browser script MS-AV-1
// decide. Named imports only, from the closed list of ST-AV-11.
//
// Built once at creation, never in a frame. Pools are fixed: 20 rigs of three meshes (body
// cylinder, head sphere, gun box matched to the bot hit volumes), 6 bot flash quads, three weapon
// groups with their own flash quad, one InstancedMesh for 64 marks and one for 96 particles. Pool
// objects are never added or removed in a frame; hidden objects are `visible = false`. Everything
// this file creates is registered, so a failure half way through the build can be cleaned up and
// `dispose` can release exactly what the unit made (SEC-AV-11).
//
// Material rules: bot bodies are lit (MeshLambertMaterial) and cast shadows; everything else is
// MeshBasicMaterial and casts none. The first-person weapon is transparent with depthTest and
// depthWrite off and a render order of 1000 or more, parts back to front (BR-AV-65). Both
// instanced meshes are never culled (`frustumCulled = false` right after construction, AM-NFR-AV-5).

import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  Group,
  InstancedMesh,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  RGBAFormat,
  SphereGeometry,
  UnsignedByteType,
} from 'three';
import type { Object3D } from 'three';
import type { SceneAnchors } from '../renderer/index.three';
import { ACTOR_CONFIG } from './actor-config';
import { createFlashPixels, createMarkPixels } from './decal-pixels';

export interface Disposable {
  dispose(): void;
}

export interface Root {
  readonly anchor: Group;
  readonly object: Object3D;
}

/** Everything the unit created, in the order needed to release it. */
export interface Registry {
  roots: Root[];
  disposables: Disposable[];
  /** Pooled objects whose visibility `prepare` raises for the shader warm-up. */
  toggles: Object3D[];
}

export interface RigParts {
  readonly group: Group;
  readonly pivot: Group;
}

export interface WeaponParts {
  readonly group: Group;
  readonly flash: Mesh;
}

export interface ActorParts {
  readonly rigs: RigParts[];
  readonly botFlashes: Mesh[];
  readonly weapons: WeaponParts[];
  readonly marks: InstancedMesh;
  readonly particles: InstancedMesh;
}

export function createRegistry(): Registry {
  return { roots: [], disposables: [], toggles: [] };
}

const BODY_COLOURS: readonly number[] = [0x5b6b4a, 0x6e5a48, 0x4a5a6e, 0x6a4a5e];
const WEAPON_COLOURS: readonly number[] = [0x2a2d31, 0x1c1e21, 0x3a3d42];
const RENDER_ORDER_MARK = 10;
const RENDER_ORDER_EFFECT = 20;
const RENDER_ORDER_VIEWMODEL = 1000;

function track<T extends Disposable>(registry: Registry, item: T): T {
  registry.disposables.push(item);
  return item;
}

function mount(registry: Registry, anchor: Group, object: Object3D): void {
  anchor.add(object);
  registry.roots.push({ anchor, object });
}

function createTexture(registry: Registry, pixels: Uint8Array, edge: number): DataTexture {
  const texture = track(registry, new DataTexture(pixels, edge, edge, RGBAFormat, UnsignedByteType));
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function buildRig(
  registry: Registry,
  anchors: SceneAnchors,
  k: number,
  bodyGeo: CylinderGeometry,
  headGeo: SphereGeometry,
  gunGeo: BoxGeometry,
  bodyMats: readonly MeshLambertMaterial[],
  headMat: MeshLambertMaterial,
  gunMat: MeshLambertMaterial,
): RigParts {
  const group = new Group();
  group.name = 'sz-bot-' + String(k);
  group.rotation.order = 'YXZ';
  group.visible = false;
  const bodyMat = bodyMats[k % ACTOR_CONFIG.SHADES] ?? headMat;
  const body = new Mesh(bodyGeo, bodyMat);
  body.position.set(0, ACTOR_CONFIG.BODY_HEIGHT / 2, 0);
  body.castShadow = true;
  body.updateMatrix();
  body.matrixAutoUpdate = false;
  const head = new Mesh(headGeo, headMat);
  head.position.set(0, ACTOR_CONFIG.HEAD_Y, 0);
  head.castShadow = true;
  head.updateMatrix();
  head.matrixAutoUpdate = false;
  const pivot = new Group();
  pivot.position.set(ACTOR_CONFIG.GUN_POS.x, ACTOR_CONFIG.GUN_POS.y, ACTOR_CONFIG.GUN_POS.z);
  const gun = new Mesh(gunGeo, gunMat);
  gun.castShadow = true;
  gun.updateMatrix();
  gun.matrixAutoUpdate = false;
  pivot.add(gun);
  group.add(body);
  group.add(head);
  group.add(pivot);
  mount(registry, anchors.actors, group);
  registry.toggles.push(group);
  return { group, pivot };
}

function buildWeapon(
  registry: Registry,
  anchors: SceneAnchors,
  code: number,
  planeGeo: PlaneGeometry,
  flashMat: MeshBasicMaterial,
  partMats: readonly MeshBasicMaterial[],
): WeaponParts | undefined {
  const model = ACTOR_CONFIG.WEAPONS[code];
  if (model === undefined) return undefined;
  const group = new Group();
  group.name = 'sz-weapon-' + String(code);
  group.visible = false;
  for (let i = 0; i < model.parts.length; i += 1) {
    const part = model.parts[i];
    if (part === undefined) continue;
    const geometry = track(registry, new BoxGeometry(part.w, part.h, part.d));
    const material = partMats[part.shade] ?? partMats[0];
    if (material === undefined) continue;
    const mesh = new Mesh(geometry, material);
    mesh.position.set(part.x, part.y, part.z);
    mesh.renderOrder = RENDER_ORDER_VIEWMODEL;
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  const flash = new Mesh(planeGeo, flashMat);
  flash.position.set(model.muzzle.x, model.muzzle.y, model.muzzle.z);
  flash.renderOrder = RENDER_ORDER_VIEWMODEL + 1;
  flash.visible = false;
  group.add(flash);
  mount(registry, anchors.viewModel, group);
  registry.toggles.push(group);
  registry.toggles.push(flash);
  return { group, flash };
}

/** Builds every pooled object and registers it. Throws whatever three throws; the caller cleans up. */
export function buildActorParts(anchors: SceneAnchors, registry: Registry): ActorParts {
  const edge = ACTOR_CONFIG.TEXTURE_EDGE;
  const markTexture = createTexture(registry, createMarkPixels(edge), edge);
  const flashTexture = createTexture(registry, createFlashPixels(edge), edge);

  const bodyGeo = track(
    registry,
    new CylinderGeometry(ACTOR_CONFIG.BODY_RADIUS, ACTOR_CONFIG.BODY_RADIUS, ACTOR_CONFIG.BODY_HEIGHT, 14),
  );
  const headGeo = track(registry, new SphereGeometry(ACTOR_CONFIG.HEAD_RADIUS, 12, 10));
  const gunGeo = track(
    registry,
    new BoxGeometry(ACTOR_CONFIG.GUN_SIZE.x, ACTOR_CONFIG.GUN_SIZE.y, ACTOR_CONFIG.GUN_SIZE.z),
  );
  const planeGeo = track(registry, new PlaneGeometry(1, 1));

  const bodyMats: MeshLambertMaterial[] = [];
  for (let s = 0; s < ACTOR_CONFIG.SHADES; s += 1) {
    bodyMats.push(track(registry, new MeshLambertMaterial({ color: BODY_COLOURS[s] ?? 0x555555 })));
  }
  const headMat = track(registry, new MeshLambertMaterial({ color: 0xc9a27c }));
  const gunMat = track(registry, new MeshLambertMaterial({ color: 0x202226 }));

  const rigs: RigParts[] = [];
  for (let k = 0; k < ACTOR_CONFIG.MAX_BOTS; k += 1) {
    rigs.push(buildRig(registry, anchors, k, bodyGeo, headGeo, gunGeo, bodyMats, headMat, gunMat));
  }

  const botFlashMat = track(
    registry,
    new MeshBasicMaterial({
      map: flashTexture,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    }),
  );
  const botFlashes: Mesh[] = [];
  for (let j = 0; j < ACTOR_CONFIG.BOT_FLASH_POOL; j += 1) {
    const quad = new Mesh(planeGeo, botFlashMat);
    quad.rotation.order = 'YXZ';
    quad.renderOrder = RENDER_ORDER_EFFECT;
    quad.visible = false;
    mount(registry, anchors.effects, quad);
    registry.toggles.push(quad);
    botFlashes.push(quad);
  }

  const partMats: MeshBasicMaterial[] = [];
  for (let s = 0; s < WEAPON_COLOURS.length; s += 1) {
    partMats.push(
      track(
        registry,
        new MeshBasicMaterial({
          color: WEAPON_COLOURS[s] ?? 0x222222,
          transparent: true,
          depthTest: false,
          depthWrite: false,
        }),
      ),
    );
  }
  const viewFlashMat = track(
    registry,
    new MeshBasicMaterial({
      map: flashTexture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    }),
  );
  const weapons: WeaponParts[] = [];
  for (let code = 0; code < ACTOR_CONFIG.WEAPONS.length; code += 1) {
    const built = buildWeapon(registry, anchors, code, planeGeo, viewFlashMat, partMats);
    if (built !== undefined) weapons.push(built);
  }

  const markMat = track(
    registry,
    new MeshBasicMaterial({
      map: markTexture,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const marks = track(registry, new InstancedMesh(planeGeo, markMat, ACTOR_CONFIG.MARK_POOL));
  marks.frustumCulled = false;
  marks.count = 0;
  marks.renderOrder = RENDER_ORDER_MARK;
  marks.matrixAutoUpdate = false;
  mount(registry, anchors.effects, marks);
  registry.toggles.push(marks);

  const particleMat = track(
    registry,
    new MeshBasicMaterial({
      map: flashTexture,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    }),
  );
  const particles = track(registry, new InstancedMesh(planeGeo, particleMat, ACTOR_CONFIG.PARTICLE_POOL));
  particles.frustumCulled = false;
  particles.count = 0;
  particles.renderOrder = RENDER_ORDER_EFFECT;
  particles.matrixAutoUpdate = false;
  particles.setColorAt(0, new Color(1, 1, 1));
  mount(registry, anchors.effects, particles);
  registry.toggles.push(particles);

  return { rigs, botFlashes, weapons, marks, particles };
}
