// Public surface of the settings module (contract-settings). Consumers import this file only,
// by relative path. createLocalStorageStore is NOT re-exported here: it lives in the
// browser-bound settings-store.dom.ts, and the core lint rule forbids a core file (this one) from
// importing a .dom module. game-runtime imports it directly from the settings-store.dom module.

export {
  DEFAULT_SETTINGS,
  SETTINGS_KEYS,
  SETTINGS_SCHEMA,
  SETTINGS_STORAGE_KEY,
  STORED_VALUE_MAX_UNITS,
  isGraphicsQuality,
} from './settings-schema';
export type {
  EnumSpec,
  GraphicsQuality,
  NumberSpec,
  Settings,
  SettingsKey,
  SettingsSchema,
} from './settings-schema';
export { ConfigInvariantError, StorageError } from './settings-errors';
export type { ConfigErrorCode, StorageErrorCode } from './settings-errors';
export { inspectSettings, normalizeSettings, serializeSettings } from './settings-normalize';
export type { SettingsInspection, SettingsIssue, SettingsIssueReason } from './settings-normalize';
export { createStorageStore } from './settings-store';
export type { SettingsStore, StorageLike } from './settings-store';
export { MAX_DELIVERY_PASSES, SettingsService } from './settings-service';
export type {
  InitResult,
  SettingsListener,
  SettingsServiceOptions,
  StorageListener,
  StorageStatus,
} from './settings-service';
