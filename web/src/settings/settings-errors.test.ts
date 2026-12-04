import { describe, expect, it } from 'vitest';
import { ConfigInvariantError, StorageError } from './settings-errors';
import type { ConfigErrorCode, StorageErrorCode } from './settings-errors';

const CONFIG_CODES: readonly ConfigErrorCode[] = [
  'update-before-init',
  'subscriber-failed',
  'delivery-passes-exceeded',
  'invalid-capacity',
];
const STORAGE_CODES: readonly StorageErrorCode[] = ['read-failed', 'write-failed'];

describe('unit error classes (SDD-SC-9)', () => {
  it('T-ND-14 gives every code one constant, non-empty message and a stable name', () => {
    const seen = new Set<string>();
    for (const code of CONFIG_CODES) {
      const error = new ConfigInvariantError(code);
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('ConfigInvariantError');
      expect(error.code).toBe(code);
      expect(error.message.length).toBeGreaterThan(0);
      expect(new ConfigInvariantError(code).message).toBe(error.message);
      seen.add(error.message);
    }
    for (const code of STORAGE_CODES) {
      const error = new StorageError(code);
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('StorageError');
      expect(error.code).toBe(code);
      seen.add(error.message);
    }
    expect(seen.size).toBe(CONFIG_CODES.length + STORAGE_CODES.length);
  });

  it('T-ND-14 keeps the original error in cause and never copies its text into the message', () => {
    const marker = ['SEC', 'RET', '-MARKER-', '31337'].join('');
    const original = new Error(marker);
    const wrapped = new ConfigInvariantError('subscriber-failed', { cause: original });
    const storage = new StorageError('write-failed', { cause: original });
    for (const error of [wrapped, storage]) {
      expect(error.cause).toBe(original);
      expect(error.message).not.toContain(marker);
      expect(error.stack ?? '').not.toContain(marker);
      for (const name of Object.keys(error)) {
        expect(String(Object.getOwnPropertyDescriptor(error, name)?.value)).not.toContain(marker);
      }
    }
  });

  it('works without options', () => {
    expect(new ConfigInvariantError('invalid-capacity').cause).toBeUndefined();
    expect(new StorageError('read-failed').cause).toBeUndefined();
  });
});
