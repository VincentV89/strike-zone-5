import { describe, expect, it } from 'vitest';
import {
  ACCEPTED_RUNTIME_EXCEPTIONS,
  ALLOWED_RESOURCE_TYPES,
  CLI_MIN_FOR_LIBRARY,
  CSP_DIRECTIVES,
  CSP_KNOWN_WEAKNESSES,
  DEPRECATED_RUNTIMES,
  EXPECTED_HELPER_FUNCTIONS,
  HELPER_MODE,
  MANAGED_CACHING_OPTIMIZED_ID,
  PROVENANCE,
  PRUNE_OLD_FILES,
  SEED_GAP_CODES,
  SEED_GAP_SERVICES,
  HARD_MAX_HELPER_FUNCTIONS,
  seedGapKeyOf,
  cspString,
  effectiveResourceTypes,
  seedState,
  seedStateLine,
} from './policy.js';

describe('policy constants', () => {
  it('builds the CSP of SEC-SI-05 with nine directives and no trailing semicolon', () => {
    expect(cspString()).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
        "connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'",
    );
    expect(CSP_DIRECTIVES).toHaveLength(9);
  });

  it('keeps the closed resource list at the 12 types of SEC-SI-06', () => {
    expect(ALLOWED_RESOURCE_TYPES).toHaveLength(12);
    expect(new Set(ALLOWED_RESOURCE_TYPES).size).toBe(12);
  });

  it('flips the allowlist with the helper mode (TSD-SI-15)', () => {
    const full = effectiveResourceTypes('cdk-helpers');
    const partial = effectiveResourceTypes('bucket-deployment-only');
    const none = effectiveResourceTypes('no-helpers');
    expect(full).toContain('Custom::S3AutoDeleteObjects');
    expect(partial).not.toContain('Custom::S3AutoDeleteObjects');
    expect(partial).toContain('Custom::CDKBucketDeployment');
    expect(none).not.toContain('AWS::Lambda::Function');
    expect(none).not.toContain('AWS::Logs::LogGroup');
    expect(none).toContain('AWS::S3::Bucket');
    expect(full).toContain('AWS::CDK::Metadata');
  });

  it('commits option A of ADR-012 and the P1 prune decision', () => {
    expect(HELPER_MODE).toBe('cdk-helpers');
    expect(EXPECTED_HELPER_FUNCTIONS[HELPER_MODE].min).toBeGreaterThan(0);
    expect(PRUNE_OLD_FILES).toBe(false);
  });

  it('records the managed cache policy id and a CLI minimum for the committed library pin', () => {
    expect(MANAGED_CACHING_OPTIMIZED_ID).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(CLI_MIN_FOR_LIBRARY['2.170.0']).toBe('2.170.0');
  });

  it('lists every deprecated runtime with a source and a read date field', () => {
    expect(DEPRECATED_RUNTIMES.length).toBeGreaterThan(0);
    for (const row of DEPRECATED_RUNTIMES) {
      expect(row.id).not.toBe('');
      expect(row.source.startsWith('https://')).toBe(true);
      expect(row.readOn === 'not-read' || /^\d{4}-\d{2}-\d{2}$/.test(row.readOn)).toBe(true);
    }
  });

  it('accepts a runtime exception only with a human approver (the agent never fills approvedBy)', () => {
    for (const entry of ACCEPTED_RUNTIME_EXCEPTIONS) {
      expect(entry.approvedBy.trim()).not.toBe('');
      expect(entry.reason.trim()).not.toBe('');
    }
  });
});

describe('CSP weaknesses are visible (review finding 4)', () => {
  const sourcesOf = (name: string) => CSP_DIRECTIVES.find((d) => d.name === name)?.sources;

  it("pins the exact style-src value, so any further weakening or a silent removal is a test change", () => {
    expect(sourcesOf('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it("allows 'unsafe-inline' in style-src only: script-src and every other directive stay strict", () => {
    const withInline = CSP_DIRECTIVES.filter((d) => d.sources.includes("'unsafe-inline'")).map((d) => d.name);
    expect(withInline).toEqual(['style-src']);
    expect(sourcesOf('script-src')).toEqual(["'self'"]);
    expect(sourcesOf('default-src')).toEqual(["'self'"]);
  });

  it('lists every use of unsafe-inline as a known weakness with a tracked item', () => {
    const used = CSP_DIRECTIVES.flatMap((d) => d.sources.filter((s) => s === "'unsafe-inline'").map(() => d.name));
    expect(CSP_KNOWN_WEAKNESSES.map((w) => w.directive).sort()).toEqual(used.sort());
    for (const weakness of CSP_KNOWN_WEAKNESSES) {
      expect(weakness.trackedItem).toMatch(/^TI-SI-\d+$/);
      expect(sourcesOf(weakness.directive)).toContain(weakness.token);
      expect(weakness.reason.trim()).not.toBe('');
    }
  });

  it('would catch a new unlisted weakening (crafted directive list)', () => {
    const crafted = [...CSP_DIRECTIVES, { name: 'script-src-elem', sources: ["'unsafe-inline'"] }];
    const used = crafted.flatMap((d) => d.sources.filter((s) => s === "'unsafe-inline'").map(() => d.name));
    expect(CSP_KNOWN_WEAKNESSES.map((w) => w.directive).sort()).not.toEqual(used.sort());
  });
});

describe('seed state', () => {
  it('reports seed data while any external value is a seed', () => {
    const state = seedState();
    const line = seedStateLine();
    expect(line.startsWith('SEED-STATE: ')).toBe(true);
    if (Object.values(state).includes('seed')) expect(line).toContain('are not verification');
    else expect(line).not.toContain('are not verification');
    // Printed on purpose: a green test row with seeds is "passed on seed data" (DP-5).
    console.log(line);
  });
});

describe('seed gap map (DS-SI-06, T-SDSI-12)', () => {
  it('is closed, one provenance key per code, and every key is a real PROVENANCE entry', () => {
    expect([...SEED_GAP_CODES].sort()).toEqual([
      'CACHE_POLICY_NOT_MANAGED',
      'HELPER_COUNT_OUT_OF_RANGE',
      'HELPER_ID_UNEXPECTED',
      'IAM_PARTIAL_WILDCARD_UNLISTED',
      'IAM_RESOURCE_STAR_UNLISTED',
    ]);
    for (const code of SEED_GAP_CODES) {
      const key = seedGapKeyOf(code);
      expect(key, code).toBeDefined();
      expect(Object.keys(PROVENANCE), code).toContain(key);
    }
  });

  it('never makes a deprecated runtime, an empty evaluation or an unknown code soft', () => {
    for (const code of ['RUNTIME_DEPRECATED', 'RUNTIME_UNREADABLE', 'NOTHING_EVALUATED', 'IAM_ACTION_STAR', 'IAM_VALUE_UNREADABLE', 'SOMETHING_ELSE']) {
      expect(SEED_GAP_CODES).not.toContain(code);
      expect(seedGapKeyOf(code)).toBeUndefined();
    }
  });

  it('keeps the judgement constants plausible and visible', () => {
    expect(SEED_GAP_SERVICES).toEqual(['s3']);
    expect(HARD_MAX_HELPER_FUNCTIONS).toBeGreaterThanOrEqual(EXPECTED_HELPER_FUNCTIONS['cdk-helpers'].max);
  });
});
