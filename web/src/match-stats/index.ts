// Public surface of match-stats (domain-entities-round-engine section 8; amendment AM-RE-1).
//
// Other features import this unit only through this file: `../match-stats/index`. The bare
// directory form fails the import-graph check. A new export is a contract change: update the name
// lists in index.test.ts in the same review. computeAccuracy, STATS_CONFIG, the counter helpers
// and the helper block are internal and exported from their files for the unit's own tests only.

export { StatsTracker } from './stats-tracker';
export type { RoundStats, SessionCounters } from './round-stats';
