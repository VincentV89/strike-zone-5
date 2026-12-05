// Public surface of bot-director (contract-bot-roster, domain-entities-bot-director section 8,
// amendments AM-BD-1 to AM-BD-5, AM-NFR-BD-4, AM-DSN-BD-9).
//
// Other features import this unit only through this file: `../bot-director/index`. The bare
// directory form fails the import-graph check. A new export is a contract change: update the name
// lists in public-surface.test.ts in the same review. DIRECTOR_CONFIG, planSpawns, modeFor,
// resolvePeriods, resolveSchedule, snapshotCandidates, periodOf, buildOthers and the helper block
// are internal and not exported here.

export { BotDirector } from './bot-director';
export type { DirectorCounters } from './bot-director';
export { scheduleFor } from './schedule';
export type { Schedule } from './schedule';
export { spawnBots } from './spawn-bots';
export type { SpawnBotsArgs } from './spawn-bots';
export type { BotContext, BotInstance, BotTarget, BotView } from '../bot-ai/index';
export type { ShotRequest } from '../weapons/index';
