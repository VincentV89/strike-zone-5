import { describe, expect, it, vi } from 'vitest';
import * as surface from './index';

const EXPECTED_VALUES = [
  'BOT_COUNTS',
  'CATALOG_SCAN_LIMIT',
  'DEFAULT_MAP_ID',
  'DEFAULT_SESSION_CONFIG',
  'DIFFICULTIES',
  'isBotCount',
  'isDifficulty',
  'resolveSessionConfig',
];

describe('match-setup public surface (BR-X-04)', () => {
  it('T-X-03 exports exactly the contract-session-config values', () => {
    expect(Object.keys(surface).sort()).toEqual([...EXPECTED_VALUES].sort());
  });

  it('T-ND-15 loads twice without throwing and exports the same tables', async () => {
    const first = await import('./index');
    vi.resetModules();
    const second = await import('./index');
    expect(Object.keys(second).sort()).toEqual(Object.keys(first).sort());
    expect(second.BOT_COUNTS).toEqual(first.BOT_COUNTS);
    expect(second.DIFFICULTIES).toEqual(first.DIFFICULTIES);
    expect(second.DEFAULT_SESSION_CONFIG).toEqual(first.DEFAULT_SESSION_CONFIG);
  });

  it('T-X-02 gives equal results for equal inputs', () => {
    const catalog = [{ id: 'desert-compound', availability: { available: true } }];
    const raw = { botCount: 8, difficulty: 'hard', mapId: 'nowhere' };
    expect(surface.resolveSessionConfig(raw, catalog)).toEqual(
      surface.resolveSessionConfig(raw, catalog),
    );
  });
});
