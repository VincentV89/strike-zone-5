// Public surface of the hud core (contract-hud-model; business-logic-model-hud section 3;
// tech-stack-decisions-hud TSD-HN-06; amendment AM-HUD-2).
//
// Other features import this unit only through this file: `../hud/index`. The bare directory form
// fails the import-graph check. A new export is a contract change: update the name lists in
// unit-boundary.test.ts in the same review. The six values and seven types below are the whole
// surface. HUD_COPY, the three copy functions, alertsOf, reduceAnnouncement, the gate, the two
// predicates and the display limits are internal and are exported from their files for the unit's
// own tests only. The React half (Hud) is imported by file path from a browser-bound file once it
// is delivered (blocker B-HUD-1); it is not part of this barrel.

export { HUD_CONFIG } from './hud-config';
export { NO_HIT_MARKER, reduceHitMarker } from './hit-marker';
export type { HitKind, HitMarkerState } from './hit-marker';
export { hudModelEquals, selectHudModel } from './hud-model';
export type { AmmoPrompt, HudModel, WeaponId } from './hud-model';
export type { AnnouncementKey } from './announcements';
export { HudPresenter } from './hud-presenter';
export type { HudFrame } from './hud-presenter';
