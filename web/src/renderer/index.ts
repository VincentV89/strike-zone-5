// Public surface of the renderer's core side (contract-renderer-api, business-logic-model-renderer
// section 8.1).
//
// Core files import this unit through this file: `../renderer/index`. Browser-bound files import
// `../renderer/index.three`, which is not re-exported here (a core file may not import it). The
// three helpers are exported so actor-view interpolates bots with the same rules as the camera.
// Everything else is exported from its own file for the unit's tests only. A new export is a
// contract change: update the name lists in barrel.test.ts in the same review.

export { RENDERER_CONFIG } from './renderer-config';
export { RendererInitError } from './renderer-errors';
export type { RendererInitReason } from './renderer-errors';
export { lerpVec3, sanitiseAlpha, shortestArcDeg } from './camera-pose';
export type { RendererState } from './lifecycle';
export type { RenderStats } from './renderer-driver';
