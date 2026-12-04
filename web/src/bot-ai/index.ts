// Public surface of bot-ai (contract-bot-brain, domain-entities section 9).
//
// Other features import this unit only through this file: `../bot-ai/index`. The bare directory
// form fails the import-graph check. A new export is a contract change: update the name lists in
// public-surface.test.ts in the same review. debugCounters, willShoot, buildCommand, MutableBot
// and the helper block are internal and not exported here.

export { BOT_CONFIG, DIFFICULTY_PARAMS } from './bot-config';
export { BOT_STATES } from './bot-types';
export type {
  BotContext,
  BotInit,
  BotInstance,
  BotMode,
  BotSpawn,
  BotState,
  BotTarget,
  BotView,
  DifficultyId,
  DifficultyParams,
  DifficultyTicks,
  HeardNoise,
  NoiseEvent,
  Perception,
  PerceptionReason,
} from './bot-types';
export { botView, createBot, drainShots } from './bot-instance';
export { perceive } from './perception';
export { stepBot } from './step';
