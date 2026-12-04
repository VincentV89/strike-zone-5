// Public surface of the actor-view browser-bound side (contract-actor-view-api).
//
// game-runtime imports `../actor-view/index.three` from browser-bound files only (.dom.ts,
// .three.ts, .react.tsx); the core lint rule forbids every other file. The core helpers are in
// `../actor-view/index`. A new export is a contract change: update the name list in
// barrel.test.ts in the same review.

export { createActorView } from './actor-view.three';
