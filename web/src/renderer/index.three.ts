// Public surface of the renderer's browser-bound side (contract-renderer-api).
//
// game-runtime and actor-view import `../renderer/index.three` from browser-bound files only
// (.dom.ts, .three.ts, .react.tsx); the core lint rule forbids every other file. The core
// helpers are in `../renderer/index`. A new export is a contract change: update the name list in
// barrel.test.ts in the same review.

export { createRenderer } from './renderer.three';
export type { Renderer, RendererOptions } from './renderer.three';
export type { SceneAnchors, SceneHost } from './scene-build.three';
