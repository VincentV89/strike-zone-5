// Public surface of the match-setup module (contract-session-config). Consumers import this file
// only, by relative path.

export {
  BOT_COUNTS,
  CATALOG_SCAN_LIMIT,
  DEFAULT_MAP_ID,
  DEFAULT_SESSION_CONFIG,
  DIFFICULTIES,
  isBotCount,
  isDifficulty,
  resolveSessionConfig,
} from './session-config';
export type {
  BotCount,
  Difficulty,
  MapCatalogEntryLike,
  ResolvedSessionConfig,
  SessionConfig,
  SessionField,
} from './session-config';
