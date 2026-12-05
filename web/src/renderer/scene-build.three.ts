// Three.js scene for the map (business-logic-model-renderer section 4.5, D-RN-3 to D-RN-5,
// D-RN-15, D-RN-16; frontend-components-renderer section 2).
//
// Only mesh, light, texture and camera construction lives here; every decision is made by the
// pure files (scene-plan, quality-plan). Every `three` name below is recalled for the pinned
// candidate 0.171.0 and was never compiled or run (no install, no GPU): the first typecheck and
// the browser script MS-RN-1 decide. Named imports only, no addon, so the build can drop what
// is unused (PD-RN-13).
//
// The renderer builds no geometry. One mesh per planned batch shares the typed arrays of
// LoadedAssets read-only. Light intensities in the plan already carry the factor pi.
//
// Everything this file creates is also pushed into the `created` registry the caller owns, so a
// failure half way through the build can still be cleaned up (D-RN-15, BR-RN-04).

import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
} from 'three';
import type { LoadedAssets } from '../assets/index';
import { solveNear } from './near-plane';
import type { QualityPlan } from './quality-plan';
import { RENDERER_CONFIG, attempt, readProp } from './renderer-config';
import type { ScenePlan } from './scene-plan';

export interface SceneAnchors {
  /** Bot meshes. Owned by actor-view. */
  readonly actors: Group;
  /** Muzzle flash, impact marks, particles. Owned by actor-view. */
  readonly effects: Group;
  /** First-person weapon. A child of the camera. Owned by actor-view. */
  readonly viewModel: Group;
}

export interface SceneHost {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly anchors: SceneAnchors;
}

export interface Disposable {
  dispose(): void;
}

export interface BuiltScene {
  readonly host: SceneHost;
  readonly sun: DirectionalLight;
  readonly textures: readonly CanvasTexture[];
}

/**
 * Builds the scene. `created` receives every geometry, material, texture and shadow the call
 * makes, as soon as it exists. `maxAnisotropy` is the hardware limit.
 */
export function buildScene(
  plan: ScenePlan,
  assets: LoadedAssets<HTMLCanvasElement>,
  quality: QualityPlan,
  baseFovDeg: number,
  aspect: number,
  maxAnisotropy: number,
  created: Disposable[],
): BuiltScene {
  const scene = new Scene();
  scene.background = new Color(plan.background);
  scene.fog = plan.fog === null ? null : new Fog(plan.fog.colour, plan.fog.near, plan.fog.far);

  const hemisphere = new HemisphereLight(plan.hemisphere.sky, plan.hemisphere.ground, plan.hemisphere.intensity);
  hemisphere.name = 'sz-ambient';
  scene.add(hemisphere);

  const sun = new DirectionalLight(plan.sun.colour, plan.sun.intensity);
  sun.name = 'sz-sun';
  sun.position.set(plan.sun.position.x, plan.sun.position.y, plan.sun.position.z);
  sun.target.position.set(plan.sun.target.x, plan.sun.target.y, plan.sun.target.z);
  scene.add(sun);
  scene.add(sun.target);
  sun.castShadow = true;
  created.push(sun.shadow);
  const fit = plan.sun.shadow;
  sun.shadow.camera.up.set(fit.reference.x, fit.reference.y, fit.reference.z);
  sun.shadow.camera.left = fit.left;
  sun.shadow.camera.right = fit.right;
  sun.shadow.camera.bottom = fit.bottom;
  sun.shadow.camera.top = fit.top;
  sun.shadow.camera.near = fit.near;
  sun.shadow.camera.far = fit.far;
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
  sun.shadow.bias = RENDERER_CONFIG.SHADOW_BIAS;
  sun.shadow.normalBias = RENDERER_CONFIG.SHADOW_NORMAL_BIAS;

  const mapGroup = new Group();
  mapGroup.name = 'sz-map';
  const textures: CanvasTexture[] = [];
  const planned = plan.batches.length;
  for (let k = 0; k < planned; k += 1) {
    const entry = plan.batches[k];
    const batch = entry === undefined ? undefined : assets.geometry.at(entry.index);
    const textureAsset = entry === undefined ? undefined : assets.textures.at(entry.index);
    if (entry === undefined || batch === undefined || textureAsset === undefined) continue;

    const geometry = new BufferGeometry();
    created.push(geometry);
    geometry.setAttribute('position', new BufferAttribute(batch.positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(batch.normals, 3));
    geometry.setAttribute('uv', new BufferAttribute(batch.uvs, 2));
    geometry.setIndex(new BufferAttribute(batch.indices, 1));
    geometry.computeBoundingSphere();

    const texture = new CanvasTexture(textureAsset.surface);
    created.push(texture);
    texture.colorSpace = SRGBColorSpace;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    texture.anisotropy = Math.max(1, Math.min(RENDERER_CONFIG.ANISOTROPY_MAX, maxAnisotropy));
    textures.push(texture);

    const material = new MeshLambertMaterial({ map: texture });
    created.push(material);
    material.name = 'sz-material-' + entry.materialId;

    const mesh = new Mesh(geometry, material);
    mesh.name = 'sz-batch-' + entry.materialId;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mapGroup.add(mesh);
  }
  mapGroup.matrixAutoUpdate = false;
  mapGroup.updateMatrix();
  scene.add(mapGroup);

  const camera = new PerspectiveCamera(baseFovDeg, aspect, solveNear(baseFovDeg, aspect), plan.cameraFar);
  camera.name = 'sz-camera';
  camera.rotation.order = 'YXZ';
  camera.position.set(plan.initialEye.x, plan.initialEye.y, plan.initialEye.z);
  scene.add(camera);

  const actors = new Group();
  actors.name = 'sz-actors';
  const effects = new Group();
  effects.name = 'sz-effects';
  const viewModel = new Group();
  viewModel.name = 'sz-viewmodel';
  scene.add(actors);
  scene.add(effects);
  camera.add(viewModel);

  const anchors: SceneAnchors = Object.freeze({ actors, effects, viewModel });
  const host: SceneHost = Object.freeze({ scene, camera, anchors });
  return Object.freeze({ host, sun, textures: Object.freeze(textures) });
}

/** Reallocates the shadow map at a new edge. Only called when the size changed. */
export function setShadowMapSize(sun: DirectionalLight, size: number): void {
  const shadow = sun.shadow;
  if (shadow.map !== null) shadow.map.dispose();
  shadow.map = null;
  shadow.mapSize.set(size, size);
}

function disposeOne(value: unknown): void {
  const dispose = readProp(value, 'dispose');
  if (typeof dispose === 'function') dispose.call(value);
}

// Every texture slot a lit or sprite material may hold. The keys are literal so a scan can read them.
function disposeMaterial(material: unknown): void {
  const slots = [
    readProp(material, 'map'),
    readProp(material, 'lightMap'),
    readProp(material, 'aoMap'),
    readProp(material, 'emissiveMap'),
    readProp(material, 'bumpMap'),
    readProp(material, 'normalMap'),
    readProp(material, 'displacementMap'),
    readProp(material, 'roughnessMap'),
    readProp(material, 'metalnessMap'),
    readProp(material, 'alphaMap'),
    readProp(material, 'envMap'),
    readProp(material, 'specularMap'),
    readProp(material, 'gradientMap'),
  ];
  for (let i = 0; i < slots.length; i += 1) disposeOne(slots[i]);
  disposeOne(material);
}

function disposeObject(object: unknown): void {
  disposeOne(readProp(object, 'geometry'));
  const material = readProp(object, 'material');
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i += 1) disposeMaterial(material[i]);
  } else {
    disposeMaterial(material);
  }
  disposeOne(readProp(object, 'shadow'));
}

/**
 * Disposes everything under the scene, one object at a time through `attempt` (a throwing
 * dispose never stops the rest), then everything in `created`, then empties the anchors and the
 * scene. Idempotent in Three.js. This is the last resort for what actor-view forgot (D-RN-15).
 */
export function disposeBuilt(built: BuiltScene | null, created: readonly Disposable[]): void {
  if (built !== null) {
    const objects: unknown[] = [];
    attempt(() => {
      built.host.scene.traverse((object) => {
        objects.push(object);
      });
    });
    for (let i = 0; i < objects.length; i += 1) {
      const object = objects[i];
      attempt(() => {
        disposeObject(object);
      });
    }
  }
  for (let i = 0; i < created.length; i += 1) {
    const item = created[i];
    attempt(() => {
      if (item !== undefined) item.dispose();
    });
  }
  if (built !== null) {
    attempt(() => {
      built.host.anchors.actors.clear();
      built.host.anchors.effects.clear();
      built.host.anchors.viewModel.clear();
      built.host.scene.clear();
    });
  }
}
