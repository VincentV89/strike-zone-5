// Public surface of the player directory (contract-player-api, domain-entities section 8,
// AM-NFR-PL-7).
//
// Other features import this unit only through this file: `../player/index`. The bare directory
// form fails the import-graph check. A new export is a contract change: update the name lists in
// public-surface.test.ts in the same review. The helper block, the orientation helpers, the stance
// and motion functions, the vitals functions, the event builders and the mutable alias are
// internal and not exported here.

export { applyPlayerSettings, createPlayer } from './player-state';
export type { PlayerState, SpawnLike } from './player-state';
export { stepPlayer } from './step-player';
export type { PlayerStepResult } from './step-player';
export { playerView } from './player-view';
export type { PlayerView, WeaponView } from './player-view';
export { nearPlaneClears } from './orientation';
export { PLAYER_CONFIG } from './player-config';
