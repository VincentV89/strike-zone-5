// The frame driver (business-logic-model-renderer D-RN-19 and sections 4.6 to 4.11; security-design
// -renderer GT-RN-6 to GT-RN-8, SDD-RN-4 to SDD-RN-6; performance-design-renderer PD-RN-1, PD-RN-4).
//
// The driver holds every rule of the renderer that does not need `three`: lifecycle state, the
// desired and the applied quality plan, the last good pose, the last projection, counters, the
// ordered contained dispose. It talks to the GPU only through a GpuPort and holds the host (the
// SceneHost of the three-bound side) without looking at it, so a recording fake port can test it
// in Node. No module-level mutable state.
//
// Frame discipline (PD-RN-1, GT-RN-6): all pure work first, then the port calls in the order
// camera transform, projection (only when it changed), draw, then one commit block of plain
// assignments. A port that throws leaves every last-applied value as it was, so the next frame
// repeats the whole sequence. There is no inert flag: the driver owns no simulation state, a
// repeated frame is idempotent, and game-runtime ends the round on the first throw anyway.
// Callbacks and cleanup steps run through `attempt` and are counted in `callbackFaults`.

import type { Vec3 } from '../sim-core/index';
import { degToRad } from '../sim-core/index';
import type { GameView } from '../round-engine/index';
import type { QualityProfile } from '../quality-profile/index';
import { computeCameraPose, isUsableFrame } from './camera-pose';
import type { CameraPose } from './camera-pose';
import { allows, transition } from './lifecycle';
import type { RendererState } from './lifecycle';
import { nearIsClear, solveNear } from './near-plane';
import { diffQuality, planQuality, repairBaseFov } from './quality-plan';
import type { QualityId, QualityPlan } from './quality-plan';
import { RENDERER_CONFIG, attempt, bump, isFiniteNumber, readProp } from './renderer-config';
import type { PlanRepair, ScenePlan } from './scene-plan';

export interface GpuInfo {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly geometries: number;
  readonly textures: number;
}

/** The mechanical adapter over the GL renderer. Every method may throw. */
export interface GpuPort {
  /** Sets the drawing-buffer size and returns the size the GL renderer reports (AM-NFR-RN-5). */
  setBackingSize(width: number, height: number): { readonly width: number; readonly height: number };
  setShadowMapSize(size: number): void;
  setCameraTransform(eye: Vec3, yawRad: number, pitchRad: number): void;
  setProjection(fovDeg: number, aspect: number, near: number, far: number): void;
  draw(): void;
  /** Compiles every current material. */
  compile(): void;
  /** Uploads the map textures now, so first use does not hitch (AM-SDD-RN-8). May do nothing. */
  prepareTextures(): void;
  readInfo(): GpuInfo;
  /** Dispose steps of AM-NFR-RN-6, run in this order, each through `attempt`. */
  detach(): void;
  disposeScene(): void;
  disposeRenderer(): void;
  loseContext(): void;
}

export interface RenderStats {
  readonly state: RendererState;
  readonly framesRendered: number;
  readonly framesSkipped: number;
  readonly framesRepaired: number;
  readonly framesNearUnclear: number;
  readonly callbackFaults: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly geometries: number;
  readonly textures: number;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly backingWidth: number;
  readonly backingHeight: number;
  readonly renderScale: number;
  readonly shadowMapSize: number;
  readonly qualityId: QualityId;
  readonly repairs: readonly PlanRepair[];
}

export interface RendererCore<H> {
  render(prev: GameView, curr: GameView, alpha: number): void;
  applyQuality(profile: QualityProfile, fovDeg: number): void;
  resize(width: number, height: number): void;
  warmup(): void;
  stats(): RenderStats;
  state(): RendererState;
  readonly host: H;
  dispose(): void;
  /** Called by the adapter only. */
  contextLost(): void;
  /** Called by the adapter only. */
  contextRestored(): void;
}

export interface DriverOptions<H> {
  readonly gpu: GpuPort;
  readonly host: H;
  readonly scene: ScenePlan;
  /** The plan the adapter has already applied to the GPU. */
  readonly quality: QualityPlan;
  /** The settings field of view, already repaired. */
  readonly baseFovDeg: number;
  readonly onContextLost?: () => void;
  readonly onContextRestored?: () => void;
}

function sizeOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : fallback;
}

function sameProjection(a: CameraPose | null, b: CameraPose): boolean {
  return a !== null && a.fovDeg === b.fovDeg && a.aspect === b.aspect && a.near === b.near && a.far === b.far;
}

function nonNegative(value: unknown): number {
  return isFiniteNumber(value) && value >= 0 ? value : 0;
}

/** The same eye and angles with the projection numbers of the current window. */
function reproject(base: CameraPose, aspect: number, far: number): CameraPose {
  return Object.freeze({
    eye: base.eye,
    yawDeg: base.yawDeg,
    pitchDeg: base.pitchDeg,
    fovDeg: base.fovDeg,
    near: solveNear(base.fovDeg, aspect),
    far,
    aspect,
  });
}

export function createRendererDriver<H>(options: DriverOptions<H>): RendererCore<H> {
  const gpu = options.gpu;
  const scene = options.scene;
  let current: RendererState = 'ready';
  let desired: QualityPlan = options.quality;
  let applied: QualityPlan = options.quality;
  let actualWidth = options.quality.backingWidth;
  let actualHeight = options.quality.backingHeight;
  let baseFov = options.baseFovDeg;
  let lastGood: CameraPose | null = null;
  let lastProjection: CameraPose | null = null;
  let framesRendered = 0;
  let framesSkipped = 0;
  let framesRepaired = 0;
  let framesNearUnclear = 0;
  let callbackFaults = 0;

  function contain(fn: () => void): void {
    if (!attempt(fn)) callbackFaults = bump(callbackFaults);
  }

  function aspectNow(): number {
    return actualWidth / actualHeight;
  }

  function fallbackPose(aspect: number): CameraPose {
    return Object.freeze({
      eye: scene.initialEye,
      yawDeg: 0,
      pitchDeg: 0,
      fovDeg: baseFov,
      near: solveNear(baseFov, aspect),
      far: scene.cameraFar,
      aspect,
    });
  }

  function render(prev: GameView, curr: GameView, alpha: number): void {
    if (!allows(current, 'render')) {
      if (current === 'context-lost') framesSkipped = bump(framesSkipped);
      return;
    }
    if (!isUsableFrame(curr)) {
      framesSkipped = bump(framesSkipped);
      return;
    }
    const aspect = aspectNow();
    const computed = computeCameraPose(prev, curr, alpha, baseFov, aspect, scene.cameraFar);
    const pose = computed ?? reproject(lastGood ?? fallbackPose(aspect), aspect, scene.cameraFar);
    const projectionChanged = !sameProjection(lastProjection, pose);
    const outOfDomain = !(aspect >= RENDERER_CONFIG.ASPECT_MIN && aspect <= RENDERER_CONFIG.ASPECT_MAX);
    const nextUnclear =
      outOfDomain || !nearIsClear(pose.near, pose.fovDeg, pose.aspect) ? bump(framesNearUnclear) : framesNearUnclear;
    const nextRepaired = computed === null ? bump(framesRepaired) : framesRepaired;
    const nextRendered = bump(framesRendered);
    const nextGood = computed ?? lastGood;
    const nextProjection = projectionChanged ? pose : lastProjection;
    gpu.setCameraTransform(pose.eye, degToRad(pose.yawDeg), degToRad(pose.pitchDeg));
    if (projectionChanged) gpu.setProjection(pose.fovDeg, pose.aspect, pose.near, pose.far);
    gpu.draw();
    // >>> commit begin
    lastGood = nextGood;
    lastProjection = nextProjection;
    framesRendered = nextRendered;
    framesRepaired = nextRepaired;
    framesNearUnclear = nextUnclear;
    // <<< commit end
  }

  /** Applies a plan: port calls first, then one commit block. Stores only while the context is lost. */
  function applyPlan(plan: QualityPlan, nextBase: number): void {
    if (current !== 'ready') {
      desired = plan;
      baseFov = nextBase;
      return;
    }
    const diff = diffQuality(applied, plan);
    let width = actualWidth;
    let height = actualHeight;
    if (diff.resizeBacking) {
      const got = gpu.setBackingSize(plan.backingWidth, plan.backingHeight);
      width = sizeOr(readProp(got, 'width'), plan.backingWidth);
      height = sizeOr(readProp(got, 'height'), plan.backingHeight);
    }
    if (diff.reallocateShadow) gpu.setShadowMapSize(plan.shadowMapSize);
    // >>> commit begin
    applied = plan;
    desired = plan;
    baseFov = nextBase;
    actualWidth = width;
    actualHeight = height;
    // <<< commit end
  }

  function applyQuality(profile: QualityProfile, fovDeg: number): void {
    if (!allows(current, 'applyQuality')) return;
    const plan = planQuality(profile, desired.cssWidth, desired.cssHeight);
    if (plan === null) return;
    applyPlan(plan, repairBaseFov(baseFov, fovDeg));
  }

  function resize(width: number, height: number): void {
    if (!allows(current, 'resize')) return;
    const plan = planQuality(desired, width, height);
    if (plan === null) return;
    applyPlan(plan, baseFov);
  }

  function warmup(): void {
    if (!allows(current, 'warmup')) return;
    gpu.compile();
    gpu.prepareTextures();
  }

  function contextLost(): void {
    const next = transition(current, 'context-lost');
    if (next === current) return;
    current = next;
    const hook = options.onContextLost;
    if (hook !== undefined) contain(hook);
  }

  function contextRestored(): void {
    const next = transition(current, 'context-restored');
    if (next === current) return;
    current = next;
    lastProjection = null;
    const plan = desired;
    let width = actualWidth;
    let height = actualHeight;
    contain(() => {
      const got = gpu.setBackingSize(plan.backingWidth, plan.backingHeight);
      width = sizeOr(readProp(got, 'width'), plan.backingWidth);
      height = sizeOr(readProp(got, 'height'), plan.backingHeight);
    });
    contain(() => {
      gpu.setShadowMapSize(plan.shadowMapSize);
    });
    applied = plan;
    actualWidth = width;
    actualHeight = height;
    const hook = options.onContextRestored;
    if (hook !== undefined) contain(hook);
  }

  function stats(): RenderStats {
    let info: GpuInfo = { drawCalls: 0, triangles: 0, geometries: 0, textures: 0 };
    if (current !== 'disposed') {
      attempt(() => {
        info = gpu.readInfo();
      });
    }
    return Object.freeze({
      state: current,
      framesRendered,
      framesSkipped,
      framesRepaired,
      framesNearUnclear,
      callbackFaults,
      drawCalls: nonNegative(readProp(info, 'drawCalls')),
      triangles: nonNegative(readProp(info, 'triangles')),
      geometries: nonNegative(readProp(info, 'geometries')),
      textures: nonNegative(readProp(info, 'textures')),
      cssWidth: applied.cssWidth,
      cssHeight: applied.cssHeight,
      backingWidth: actualWidth,
      backingHeight: actualHeight,
      renderScale: applied.renderScale,
      shadowMapSize: applied.shadowMapSize,
      qualityId: applied.id,
      repairs: Object.freeze(scene.repairs.slice()),
    });
  }

  function dispose(): void {
    if (!allows(current, 'dispose')) return;
    current = 'disposed';
    contain(() => {
      gpu.detach();
    });
    contain(() => {
      gpu.disposeScene();
    });
    contain(() => {
      gpu.disposeRenderer();
    });
    contain(() => {
      gpu.loseContext();
    });
  }

  return Object.freeze({
    render,
    applyQuality,
    resize,
    warmup,
    stats,
    state: (): RendererState => current,
    host: options.host,
    dispose,
    contextLost,
    contextRestored,
  });
}
