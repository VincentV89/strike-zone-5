import { describe, expect, it } from 'vitest';
import { evaluateAudit, evaluateWaivers } from './audit.mjs';

const NOW = new Date('2026-12-04T00:00:00Z');
const waiver = (over = {}) => ({
  advisoryId: 'GHSA-aaaa-bbbb-cccc',
  package: 'left-pad',
  workspace: 'web',
  approvedBy: 'Reviewer',
  addedOn: '2026-12-01',
  expires: '2027-01-15',
  reason: 'no exploit path',
  ...over,
});
const vulns = (severity = 'high') =>
  JSON.stringify({
    vulnerabilities: {
      'left-pad': {
        name: 'left-pad',
        severity,
        via: [{ source: 1234, name: 'left-pad', url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc' }],
      },
    },
  });
const audit = (over) => evaluateAudit({ stdout: vulns(), stderr: '', waivers: [], workspace: 'web', now: NOW, ...over });

describe('audit decision table (VT-7)', () => {
  it('maps every npm error code to not-run (environment), never failed or passed', () => {
    for (const code of ['E401', 'E403', 'E404', 'ENOAUDIT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT']) {
      const r = audit({ stdout: JSON.stringify({ error: { code, summary: 'x' } }) });
      expect(r.status).toBe('not-run');
      expect(r.blocker).toEqual({ class: 'environment', detail: code });
    }
  });
  it('maps EAUDITNOLOCK to not-yet-delivered', () => {
    const r = audit({ stdout: JSON.stringify({ error: { code: 'EAUDITNOLOCK' } }) });
    expect(r.blocker.class).toBe('not-yet-delivered');
  });
  it('reads JSON from stderr when stdout is not JSON', () => {
    const r = audit({ stdout: '', stderr: JSON.stringify({ error: { code: 'E403' } }) });
    expect(r.status).toBe('not-run');
  });
  it('fails on non-JSON output or an unrecognised shape', () => {
    expect(audit({ stdout: 'boom', stderr: 'boom' }).status).toBe('failed');
    expect(audit({ stdout: '{"hello":1}' }).status).toBe('failed');
    expect(audit({ stdout: '{"error":{"summary":"no code"}}' }).status).toBe('failed');
  });
  it('passes with no high or critical advisory and fails with one', () => {
    expect(audit({ stdout: vulns('moderate') }).status).toBe('passed');
    const r = audit({});
    expect(r.status).toBe('failed');
    expect(r.findings).toBe(1);
  });
  it('applies a valid waiver and lists it', () => {
    const r = audit({ waivers: [waiver()] });
    expect(r.status).toBe('passed');
    expect(r.notes).toContain('waiver-applied: GHSA-aaaa-bbbb-cccc');
  });
  it('matches a waiver by numeric advisory id and requires the same workspace and package', () => {
    expect(audit({ waivers: [waiver({ advisoryId: '1234' })] }).status).toBe('passed');
    expect(audit({ waivers: [waiver({ workspace: 'infra' })] }).status).toBe('failed');
    expect(audit({ waivers: [waiver({ package: 'other' })] }).status).toBe('failed');
  });
  it('fails closed on a malformed waiver file', () => {
    const r = audit({ waiverFileError: 'config/audit-waivers.json: parse-error' });
    expect(r.status).toBe('failed');
    expect(r.notes).toContain('waiver-file-invalid');
  });
  it('waives a transitive vulnerability only when its root advisory is waived', () => {
    const out = JSON.stringify({
      vulnerabilities: {
        'left-pad': { name: 'left-pad', severity: 'high', via: [{ source: 1234, name: 'left-pad' }] },
        wrapper: { name: 'wrapper', severity: 'high', via: ['left-pad'] },
      },
    });
    expect(audit({ stdout: out, waivers: [waiver({ advisoryId: '1234' })] }).status).toBe('passed');
    expect(audit({ stdout: out }).findings).toBe(2);
  });
});

describe('waiver rules (VT-7)', () => {
  const rejected = (over) => evaluateWaivers([waiver(over)], NOW).ignored[0]?.reason;
  it('accepts a complete, current waiver', () => {
    expect(evaluateWaivers([waiver()], NOW).valid).toHaveLength(1);
  });
  it('ignores a waiver with an empty approvedBy', () => {
    expect(rejected({ approvedBy: '' })).toBe('approvedBy is empty');
  });
  it('ignores an expired waiver', () => {
    expect(rejected({ expires: '2026-12-03' })).toBe('expired');
  });
  it('ignores a waiver longer than 90 days after addedOn', () => {
    expect(rejected({ addedOn: '2026-01-01', expires: '2027-01-15' })).toBe('expires more than 90 days after addedOn');
  });
  it('ignores a waiver whose addedOn is in the future', () => {
    expect(rejected({ addedOn: '2027-06-01', expires: '2027-07-01' })).toBe('addedOn is in the future');
  });
  it('ignores a waiver that expires more than 90 days from now', () => {
    // With addedOn never in the future, the addedOn rule always fires first; the from-now rule is a backstop.
    expect(rejected({ addedOn: '2026-12-03', expires: '2027-06-01' })).toBe('expires more than 90 days after addedOn');
  });
  it('ignores a waiver with a bad date or a missing field', () => {
    expect(rejected({ expires: 'soon' })).toBe('expires is not a valid date');
    expect(rejected({ advisoryId: '' })).toBe('advisoryId is empty');
    expect(rejected({ addedOn: 'yesterday' })).toBe('addedOn is not a valid date (YYYY-MM-DD)');
  });
});
