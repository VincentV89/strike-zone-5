// Public surface of round-engine (contract-round-engine, contract-game-view; domain-entities-
// round-engine section 8; amendments AM-RE-2 to AM-RE-5, AM-SDD-RE-10).
//
// Other features import this unit only through this file: `../round-engine/index`. The bare
// directory form fails the import-graph check. A new export is a contract change: update the
// name lists in public-surface.test.ts in the same review. ROUND_CONFIG, PHASE_MOVES, nextPhase,
// the builders, the gates and every function of the pipeline are internal and exported from their
// files for the unit's own tests only. The type re-exports at the end exist because actor-view and
// hud-extra have no edge to sim-core, player or bot-director (AM-RE-5).

export { RoundEngine } from './round-engine';
export type { RoundArgs, RoundDiagnostics } from './round-engine';
export { resolveEndCondition } from './end-condition';
export type { EndCondition } from './end-condition';
export type { GameView, RoundResultView, TimerView } from './game-view';
export type { Phase } from './round-config';
export type { SimEvent, Vec3 } from '../sim-core/index';
export type { BotView } from '../bot-director/index';
export type { PlayerView, WeaponView } from '../player/index';
export type { RoundStats, SessionCounters } from '../match-stats/index';
