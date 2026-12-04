// Public surface of world-collision (contract-collision-world, domain-entities section 8).
//
// Other features import this unit only through this file: `../world-collision/index`. The bare
// directory form fails the import-graph check. A new export is a contract change: update the
// name lists in arguments.test.ts in the same review. The helper block of collision-config.ts and
// the internal files (gather, overlap, ground internals, limitDisplacement) are not exported here.

export { COLLISION_CONFIG } from './collision-config';
export { createCollisionWorld } from './world';
export type { CollisionWorld, MoveOptions, MoveResult, RayHit, SweepHit } from './world';
export { moveCapsule } from './move';
export { hasLineOfSight, raycast } from './raycast';
export { isCapsuleClear, sweepCapsule } from './sweep';
export { groundHeight } from './ground';
