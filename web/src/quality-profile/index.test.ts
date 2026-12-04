import { describe, expect, it, vi } from 'vitest';
import * as surface from './index';

const EXPECTED_VALUES = [
  'FrameTelemetry',
  'MACHINE_MAX_CODE_POINTS',
  'QUALITY_PROFILES',
  'SAMPLE_CEILING_MS',
  'SAMPLE_FLOOR_MS',
  'TELEMETRY_DEFAULT_CAPACITY',
  'TELEMETRY_MAX_CAPACITY',
  'getQualityProfile',
  'sanitizeMachineText',
];

describe('quality-profile public surface (BR-X-04)', () => {
  it('T-X-03 exports exactly the contract-quality-profiles values', () => {
    expect(Object.keys(surface).sort()).toEqual([...EXPECTED_VALUES].sort());
  });

  it('T-ND-15 loads twice without throwing and exports the same tables', async () => {
    const first = await import('./index');
    vi.resetModules();
    const second = await import('./index');
    expect(Object.keys(second).sort()).toEqual(Object.keys(first).sort());
    expect(second.QUALITY_PROFILES).toEqual(first.QUALITY_PROFILES);
  });

  it('T-X-02 gives equal rows for equal inputs', () => {
    const run = (): unknown => {
      const telemetry = new surface.FrameTelemetry(16);
      for (const value of [16, 17, 18, 40]) telemetry.record(value);
      return telemetry.reportRow({ machine: 'GPU-A', preset: 'low', bots: 20 });
    };
    expect(run()).toEqual(run());
  });
});
