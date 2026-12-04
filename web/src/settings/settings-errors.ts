// Unit-local error classes (FD-SC-18, SDD-SC-9). A message comes from a closed code and never
// contains a received value, so no input can reach a log through an error message. The original
// error, when there is one, travels in `cause`.

export type ConfigErrorCode =
  | 'update-before-init'
  | 'subscriber-failed'
  | 'delivery-passes-exceeded'
  | 'invalid-capacity';

export type StorageErrorCode = 'read-failed' | 'write-failed';

function configMessage(code: ConfigErrorCode): string {
  switch (code) {
    case 'update-before-init':
      return 'SettingsService.update was called before init.';
    case 'subscriber-failed':
      return 'A settings subscriber threw during delivery.';
    case 'delivery-passes-exceeded':
      return 'Settings delivery was stopped after the pass limit.';
    case 'invalid-capacity':
      return 'FrameTelemetry capacity must be an integer from 1 to the maximum.';
  }
}

function storageMessage(code: StorageErrorCode): string {
  switch (code) {
    case 'read-failed':
      return 'Reading the saved settings failed.';
    case 'write-failed':
      return 'Saving the settings failed.';
  }
}

/** Programmer errors of this unit. sim-core is not a dependency, so this class is unit-local. */
export class ConfigInvariantError extends Error {
  readonly code: ConfigErrorCode;

  constructor(code: ConfigErrorCode, options?: { readonly cause?: unknown }) {
    super(configMessage(code), options);
    this.name = 'ConfigInvariantError';
    this.code = code;
  }
}

/** A failed read or write on the settings store. */
export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, options?: { readonly cause?: unknown }) {
    super(storageMessage(code), options);
    this.name = 'StorageError';
    this.code = code;
  }
}
