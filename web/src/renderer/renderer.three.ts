// createRenderer: the Three.js adapter (business-logic-model-renderer section 4.2; security-design
// -renderer GT-RN-9; frontend-components-renderer sections 3 to 5).
//
// This file wires the pure plans and the frame driver to one WebGLRenderer on a canvas the caller
// supplies. It makes no decision of its own. Order is fixed and cheap checks come first:
//   1 read the options once        2 gate the assets (init-invalid)       3 plan scene and quality
//   4 create the GL renderer       5 configure                            6 build the scene
//   7 create the driver, attach the two canvas listeners, return a frozen facade.
// Only RendererInitError leaves this function. After the GL renderer exists, a failure first runs
// the four dispose steps of AM-NFR-RN-6 (each contained) and then throws, so a failed start leaves
// no GPU resource.
//
// The renderer writes only the drawing-buffer size (`setSize` with the style flag false). It
// writes no CSS: the canvas fills its host from a linked stylesheet rule that game-runtime and
// workspace-foundation provide (AM-NFR-RN-2, OB-NFR-RN-1). No loader, no addon, no worker, no
// GPU identity read. Every `three` name is recalled for 0.171.0 and unverified (C-RN-4).

import { NoToneMapping, PCFShadowMap, SRGBColorSpace, Vector2, WebGLRenderer } from 'three';
import type { LoadedAssets } from '../assets/index';
import type { MapDefinition } from '../maps/index';
import type { QualityProfile } from '../quality-profile/index';
import { SETTINGS_SCHEMA } from '../settings/index';
import type { Settings } from '../settings/index';
import { planQuality, repairBaseFov } from './quality-plan';
import { RENDERER_CONFIG, attempt, isFiniteNumber } from './renderer-config';
import { createRendererDriver } from './renderer-driver';
import type { GpuPort, RendererCore } from './renderer-driver';
import { RendererInitError } from './renderer-errors';
import type { RendererInitReason } from './renderer-errors';
import { checkSceneInput, planScene } from './scene-plan';
import { buildScene, disposeBuilt, setShadowMapSize } from './scene-build.three';
import type { BuiltScene, Disposable, SceneHost } from './scene-build.three';

export interface RendererOptions {
  readonly map: MapDefinition;
  readonly assets: LoadedAssets<HTMLCanvasElement>;
  readonly profile: QualityProfile;
  readonly settings: Settings;
  readonly onContextLost?: () => void;
  readonly onContextRestored?: () => void;
}

export type Renderer = Omit<RendererCore<SceneHost>, 'contextLost' | 'contextRestored'>;

const CONTEXT_LOST_EVENT = 'webglcontextlost';
const CONTEXT_RESTORED_EVENT = 'webglcontextrestored';

function noop(): void {
  // Nothing was created yet, so nothing needs cleaning up.
}

/**
 * The third and last try site of the unit (AM-SDD-RN-3) and the only code where a caught value
 * becomes an init error. `cleanup` never throws (it runs only contained steps).
 */
function initStep<T>(reason: RendererInitReason, fn: () => T, cleanup: () => void): T {
  try {
    return fn();
  } catch (caught) {
    cleanup();
    throw new RendererInitError(reason, caught);
  }
}

export function createRenderer(canvas: HTMLCanvasElement, init: RendererOptions): Renderer {
  const opts = initStep(
    'init-invalid',
    () => ({
      map: init.map,
      assets: init.assets,
      profile: init.profile,
      settings: init.settings,
      onContextLost: init.onContextLost,
      onContextRestored: init.onContextRestored,
      cssWidth: canvas.clientWidth,
      cssHeight: canvas.clientHeight,
      fieldOfView: init.settings.fieldOfView,
    }),
    noop,
  );
  if (checkSceneInput(opts.map, opts.assets) !== 'ok') throw new RendererInitError('init-invalid');

  const dflt = RENDERER_CONFIG.DEFAULT_CSS_SIZE;
  const cssWidth = isFiniteNumber(opts.cssWidth) && opts.cssWidth >= 1 ? opts.cssWidth : dflt.WIDTH;
  const cssHeight = isFiniteNumber(opts.cssHeight) && opts.cssHeight >= 1 ? opts.cssHeight : dflt.HEIGHT;
  const quality = planQuality(opts.profile, cssWidth, cssHeight);
  if (quality === null) throw new RendererInitError('init-invalid');
  const scenePlan = planScene(opts.map, opts.assets);
  const baseFov = repairBaseFov(SETTINGS_SCHEMA.fieldOfView.default, opts.fieldOfView);

  const webgl = initStep(
    'webgl2-unavailable',
    () =>
      new WebGLRenderer({
        canvas,
        antialias: RENDERER_CONFIG.ANTIALIAS,
        powerPreference: 'high-performance',
        stencil: false,
        alpha: false,
      }),
    noop,
  );

  const created: Disposable[] = [];
  let built: BuiltScene | null = null;
  const sizeProbe = new Vector2();

  // The four dispose steps of AM-NFR-RN-6. The driver runs them in this order after `disposed`.
  const detach = (): void => {
    canvas.removeEventListener(CONTEXT_LOST_EVENT, onLost);
    canvas.removeEventListener(CONTEXT_RESTORED_EVENT, onRestored);
  };
  const disposeSceneStep = (): void => {
    disposeBuilt(built, created);
  };
  const disposeRendererStep = (): void => {
    webgl.dispose();
  };
  const loseContextStep = (): void => {
    webgl.forceContextLoss();
  };
  const cleanup = (): void => {
    attempt(detach);
    attempt(disposeSceneStep);
    attempt(disposeRendererStep);
    attempt(loseContextStep);
  };

  let lost = false;
  attempt(() => {
    lost = webgl.getContext().isContextLost();
  });
  if (lost) {
    cleanup();
    throw new RendererInitError('context-lost-at-init');
  }

  initStep(
    'webgl2-unavailable',
    () => {
      webgl.outputColorSpace = SRGBColorSpace;
      webgl.toneMapping = NoToneMapping;
      webgl.setPixelRatio(RENDERER_CONFIG.MAX_PIXEL_RATIO);
      webgl.shadowMap.enabled = true;
      webgl.shadowMap.type = PCFShadowMap;
      webgl.autoClear = true;
      webgl.setSize(quality.backingWidth, quality.backingHeight, false);
    },
    cleanup,
  );

  built = initStep(
    'scene-build-failed',
    () =>
      buildScene(
        scenePlan,
        opts.assets,
        quality,
        baseFov,
        quality.backingWidth / quality.backingHeight,
        webgl.capabilities.getMaxAnisotropy(),
        created,
      ),
    cleanup,
  );
  const scene = built;

  const gpu: GpuPort = {
    setBackingSize(width, height) {
      webgl.setSize(width, height, false);
      webgl.getDrawingBufferSize(sizeProbe);
      return { width: sizeProbe.x, height: sizeProbe.y };
    },
    setShadowMapSize(size) {
      setShadowMapSize(scene.sun, size);
    },
    setCameraTransform(eye, yawRad, pitchRad) {
      scene.host.camera.position.set(eye.x, eye.y, eye.z);
      scene.host.camera.rotation.set(pitchRad, yawRad, 0, 'YXZ');
    },
    setProjection(fovDeg, aspect, near, far) {
      scene.host.camera.fov = fovDeg;
      scene.host.camera.aspect = aspect;
      scene.host.camera.near = near;
      scene.host.camera.far = far;
      scene.host.camera.updateProjectionMatrix();
    },
    draw() {
      webgl.render(scene.host.scene, scene.host.camera);
    },
    compile() {
      webgl.compile(scene.host.scene, scene.host.camera);
    },
    prepareTextures() {
      // initTexture is recalled and unverified: skipped when this build of three lacks it.
      if (typeof webgl.initTexture !== 'function') return;
      for (let i = 0; i < scene.textures.length; i += 1) {
        const texture = scene.textures[i];
        if (texture !== undefined) webgl.initTexture(texture);
      }
    },
    readInfo() {
      return {
        drawCalls: webgl.info.render.calls,
        triangles: webgl.info.render.triangles,
        geometries: webgl.info.memory.geometries,
        textures: webgl.info.memory.textures,
      };
    },
    detach,
    disposeScene: disposeSceneStep,
    disposeRenderer: disposeRendererStep,
    loseContext: loseContextStep,
  };

  const driver = createRendererDriver({
    gpu,
    host: scene.host,
    scene: scenePlan,
    quality,
    baseFovDeg: baseFov,
    onContextLost: opts.onContextLost,
    onContextRestored: opts.onContextRestored,
  });

  // preventDefault lets the browser restore the context later (recalled).
  const onLost = (event: Event): void => {
    event.preventDefault();
    driver.contextLost();
  };
  const onRestored = (): void => {
    driver.contextRestored();
  };
  canvas.addEventListener(CONTEXT_LOST_EVENT, onLost);
  canvas.addEventListener(CONTEXT_RESTORED_EVENT, onRestored);

  return Object.freeze({
    render: driver.render,
    applyQuality: driver.applyQuality,
    resize: driver.resize,
    warmup: driver.warmup,
    stats: driver.stats,
    state: driver.state,
    host: driver.host,
    dispose: driver.dispose,
  });
}
