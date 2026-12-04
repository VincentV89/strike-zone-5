// Public surface of hud-extra (contract-hud-extra-api; business-logic-model-hud-extra section 5;
// amendments AM-HX-1 to AM-HX-5, AM-NFR-HX-5, AM-SDD-HX-6 to AM-SDD-HX-8).
//
// Other features import this unit only through this file: `../hud-extra/index` (and, once the
// React half lands, `../hud-extra/index.react`). The bare directory form fails the import-graph
// check. The nine functions take `unknown` for every caller-supplied parameter so that a hostile or
// hand-built value is judged by the unit's own gates and never reaches a caller's type; each one is
// still assignable to its published narrow signature (index.test.ts checks this at compile time).
// A new export is a contract change: update the name lists in public-surface.test.ts in the same
// review. The three number formatters, the read primitives, HIDDEN_RADAR, EMPTY_ROW and actorRef
// are internal and exported from their files for the unit's own tests (and, for the formatters,
// for the React half by file path) only.
//
// The unit holds no state of its own. game-runtime holds a KillFeed and an IndicatorState, creates
// them with createKillFeed and createIndicatorState at every round create and reset, and replaces
// them with the return value of the reducers once per drained batch (OB-HX-1, OB-HX-2).

export { HUD_EXTRA_CONFIG } from './hud-extra-config';
export { HUD_EXTRA_COPY } from './hud-extra-copy';
export type { HudExtraCopy } from './hud-extra-copy';
export { isHudExtraVisible } from './player-frame';
export { selectRadarModel } from './radar';
export type { RadarBlip, RadarModel } from './radar';
export { createKillFeed, formatKillRow, reduceKillFeed } from './kill-feed';
export type { ActorRef, KillFeed, KillFeedEntry, KillFeedRow } from './kill-feed';
export {
  createIndicatorState,
  damageIndicators,
  projectIndicators,
  reduceIndicators,
} from './damage-indicators';
export type { DamageIndicator, IndicatorState, IndicatorView } from './damage-indicators';
