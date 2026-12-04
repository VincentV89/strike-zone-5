// The unit's public object: createActorView (business-logic-model-actor-view section 4.2, D-AV-12;
// security-design-actor-view GT-AV-1, GT-AV-11, GT-AV-12, section 4 statement orders, AM-SDD-AV-3,
// AM-SDD-AV-12). Browser-bound adapter. It builds the pooled objects, hands every call to the core
// ActorScene, copies the returned frame onto the meshes and confirms the frame afterwards.
//
// createActorView throws only ActorViewInitError: `host-invalid` before any three object exists,
// `scene-build-failed` (after releasing whatever was built) when construction fails. After creation
// no method throws for any argument; only a failing three call can escape from `sync` or
// `prepare`, which is the one throw that may reach the game-runtime catch (BR-AV-06). `applyFrame`
// writes absolute values only, so repeating it after a partial failure equals one clean
// application, and the marks upload records its version after the copy returned (SEC-AV-13).
//
// Two of the unit's four try sites are here: createActorView and prepare (try with finally, no
// catch). The cleanup steps of `dispose` run through `attempt`, so one failing step never stops the
// rest.

import type { SceneHost } from '../renderer/index.three';
import type { GameView, SimEvent } from '../round-engine/index';
import { attempt } from './actor-config';
import type {
  ActorAssetsLike,
  ActorFrame,
  ActorQualityInput,
  ActorStats,
  ActorView,
  ActorViewOptions,
} from './actor-config';
import { buildActorParts, createRegistry } from './actor-build.three';
import type { ActorParts, Registry } from './actor-build.three';
import { ActorViewInitError } from './actor-errors';
import { ActorScene } from './actor-scene';
import { gateHost, readMapId, readReducedOption } from './view-gate';

const MAX_REGISTRY = 256;

/** Removes the unit's objects from the anchors and disposes them. Returns the failed steps. */
function releaseRegistry(registry: Registry): number {
  let faults = 0;
  const rootCount = Math.min(registry.roots.length, MAX_REGISTRY);
  for (let i = 0; i < rootCount; i += 1) {
    const root = registry.roots[i];
    if (root === undefined) continue;
    if (!attempt(() => root.anchor.remove(root.object))) faults += 1;
  }
  const itemCount = Math.min(registry.disposables.length, MAX_REGISTRY);
  for (let i = 0; i < itemCount; i += 1) {
    const item = registry.disposables[i];
    if (item === undefined) continue;
    if (!attempt(() => item.dispose())) faults += 1;
  }
  registry.roots = [];
  registry.disposables = [];
  registry.toggles = [];
  return faults;
}

class ActorViewImpl implements ActorView {
  private readonly scene: ActorScene;
  private readonly parts: ActorParts;
  private readonly registry: Registry;
  private disposed = false;
  private uploadedMarksVersion = -1;
  private lastParticleCount = 0;

  constructor(scene: ActorScene, parts: ActorParts, registry: Registry) {
    this.scene = scene;
    this.parts = parts;
    this.registry = registry;
  }

  onEvents(events: readonly SimEvent[]): void {
    if (this.disposed) return;
    this.scene.queue(events);
  }

  sync(prev: GameView, curr: GameView, alpha: number, presentationDtMs?: number): void {
    if (this.disposed) return;
    const frame = this.scene.advance(prev, curr, alpha, presentationDtMs);
    if (frame === null) return;
    this.applyFrame(frame);
    this.scene.confirm(frame.seq);
  }

  reset(): void {
    if (this.disposed) return;
    this.scene.reset();
  }

  applyQuality(profile: ActorQualityInput): void {
    if (this.disposed) return;
    this.scene.applyQuality(profile);
  }

  setReducedMotion(on: boolean): void {
    if (this.disposed) return;
    this.scene.setReducedMotion(on);
  }

  stats(): ActorStats {
    return this.scene.stats();
  }

  prepare(compile: () => void): void {
    if (this.disposed || typeof compile !== 'function') return;
    const toggles = this.registry.toggles;
    const count = Math.min(toggles.length, MAX_REGISTRY);
    const saved: boolean[] = [];
    try {
      for (let i = 0; i < count; i += 1) {
        const object = toggles[i];
        saved.push(object === undefined ? false : object.visible);
        if (object !== undefined) object.visible = true;
      }
      compile();
    } finally {
      for (let i = 0; i < count; i += 1) {
        const object = toggles[i];
        const was = saved[i];
        if (object !== undefined && was !== undefined) object.visible = was;
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const faults = releaseRegistry(this.registry);
    if (faults > 0) this.scene.noteDisposeFaults(faults);
    this.scene.dispose();
  }

  /** Copies one frame onto the objects. Absolute values only (AM-SDD-AV-12). */
  private applyFrame(frame: ActorFrame): void {
    const parts = this.parts;
    for (let k = 0; k < parts.rigs.length; k += 1) {
      const rig = parts.rigs[k];
      const rec = frame.bots[k];
      if (rig === undefined || rec === undefined) continue;
      rig.group.visible = rec.visible;
      if (!rec.visible) continue;
      rig.group.position.set(rec.x, rec.y + rec.bobM, rec.z);
      rig.group.rotation.set(rec.fallRad, rec.yawRad, rec.rollRad);
      rig.pivot.rotation.x = rec.gunPitchRad;
    }

    for (let j = 0; j < parts.botFlashes.length; j += 1) {
      const quad = parts.botFlashes[j];
      const rec = frame.botFlashes[j];
      if (quad === undefined || rec === undefined) continue;
      quad.visible = rec.visible;
      if (!rec.visible) continue;
      quad.position.set(rec.x, rec.y, rec.z);
      quad.scale.set(rec.scale, rec.scale, 1);
      quad.rotation.set(frame.camera.pitchRad, frame.camera.yawRad, rec.spinRad);
    }

    const vm = frame.viewModel;
    for (let code = 0; code < parts.weapons.length; code += 1) {
      const weapon = parts.weapons[code];
      if (weapon === undefined) continue;
      const shown = vm.visible && vm.slot === code;
      weapon.group.visible = shown;
      weapon.flash.visible = shown && vm.flash.visible;
      if (!shown) continue;
      weapon.group.position.set(vm.x, vm.y, vm.z);
      weapon.group.rotation.set(vm.pitchRad, 0, vm.rollRad);
      if (vm.flash.visible) {
        weapon.flash.scale.set(vm.flash.scale, vm.flash.scale, 1);
        weapon.flash.rotation.z = vm.flash.spinRad;
      }
    }

    if (frame.marks.version !== this.uploadedMarksVersion) {
      const marks = parts.marks;
      marks.instanceMatrix.array.set(frame.marks.matrices);
      marks.instanceMatrix.needsUpdate = true;
      marks.count = frame.marks.count;
      this.uploadedMarksVersion = frame.marks.version;
    }

    const particleCount = frame.particles.count;
    if (particleCount > 0 || this.lastParticleCount > 0) {
      const particles = parts.particles;
      particles.instanceMatrix.array.set(frame.particles.matrices);
      particles.instanceMatrix.needsUpdate = true;
      const colour = particles.instanceColor;
      if (colour !== null) {
        colour.array.set(frame.particles.colors);
        colour.needsUpdate = true;
      }
      particles.count = particleCount;
    }
    this.lastParticleCount = particleCount;
  }
}

/**
 * Builds the unit on a renderer scene host. Throws only ActorViewInitError. `profile` supplies the
 * effect density and the advanced-effects flag; `options.reducedMotion` is read once.
 */
export function createActorView(
  host: SceneHost,
  assets: ActorAssetsLike,
  profile: ActorQualityInput,
  options?: ActorViewOptions,
): ActorView {
  const mapId = readMapId(assets);
  if (!gateHost(host) || mapId === '' || typeof profile !== 'object' || profile === null) {
    throw new ActorViewInitError('host-invalid');
  }
  const registry = createRegistry();
  try {
    const parts = buildActorParts(host.anchors, registry);
    const scene = new ActorScene(mapId, profile, readReducedOption(options));
    return new ActorViewImpl(scene, parts, registry);
  } catch {
    releaseRegistry(registry);
    throw new ActorViewInitError('scene-build-failed');
  }
}
