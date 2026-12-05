// Public surface of the actor-view core side (contract-actor-view-api; business-logic-model-
// actor-view section 4.2; security-design-actor-view ST-AV-14).
//
// Core files import this unit through this file: `../actor-view/index`. Browser-bound files import
// `../actor-view/index.three`, which is not re-exported here (a core file may not import it).
// Everything else is exported from its own file for the unit's tests only. A new export is a
// contract change: update the name lists in barrel.test.ts in the same review.

export { ACTOR_CONFIG } from './actor-config';
export type {
  ActorAssetsLike,
  ActorQualityInput,
  ActorStats,
  ActorView,
  ActorViewOptions,
} from './actor-config';
export { ActorViewInitError } from './actor-errors';
export type { ActorViewInitReason } from './actor-errors';
