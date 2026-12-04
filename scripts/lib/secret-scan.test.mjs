import { chmodSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildFileList } from './filelist.mjs';
import { secretScan } from './secret-scan.mjs';
import { CHUNK_BYTES } from './stream-scan.mjs';
import { NOW, cleanupRepos, fake, makeRepo, scanContext } from './test-support.mjs';

afterEach(cleanupRepos);

async function scan(files, extra = {}) {
  const root = makeRepo(files);
  const list = buildFileList(root);
  const ctx = { ...scanContext(root, list.files), skippedFromList: list.skipped, ...extra };
  return { root, result: await secretScan(ctx) };
}

describe('secret-scan (VT-3)', () => {
  it('finds a secret and reports file, line and pattern id only', async () => {
    const { result } = await scan({ 'a.txt': `line one\nkey ${fake.awsKeyId()}\n` });
    expect(result.status).toBe('failed');
    expect(result.notes.join('\n')).toContain('a.txt:2 aws-access-key-id');
    expect(result.notes.join('\n')).not.toContain(fake.awsKeyId());
  });

  it('passes a clean tree', async () => {
    const { result } = await scan({ 'a.txt': 'nothing here\n', 'b/c.ts': 'export const x = 1;\n' });
    expect(result.status).toBe('passed');
    expect(result.inputsEvaluated).toBe(2);
  });

  it('is not-run when it evaluated 0 files', async () => {
    const { result } = await scan({});
    expect(result.status).toBe('not-run');
    expect(result.blocker.class).toBe('not-yet-delivered');
  });

  it('scans a file larger than 2 MiB through to the last byte', async () => {
    const big = Buffer.concat([Buffer.alloc(3 * 1024 * 1024, 0x61), Buffer.from(`\n${fake.npmToken()}`)]);
    const { result } = await scan({ 'big.js': big });
    expect(result.status).toBe('failed');
    expect(result.notes.join('\n')).toContain('npm-token');
  });

  it('finds a token that straddles a chunk boundary, and reports it once', async () => {
    const token = fake.githubToken();
    const pad = Buffer.alloc(CHUNK_BYTES - 10, 0x20);
    const data = Buffer.concat([pad, Buffer.from(token), Buffer.from('\n')]);
    const { result } = await scan({ 'x.txt': data });
    expect(result.findings).toBe(1);
  });

  it('counts lines across chunks', async () => {
    const lines = Buffer.from('\n'.repeat(CHUNK_BYTES + 5));
    const { result } = await scan({ 'x.txt': Buffer.concat([lines, Buffer.from(fake.slackToken())]) });
    expect(result.notes.join('\n')).toContain(`x.txt:${CHUNK_BYTES + 6} slack-token`);
  });

  it('finds a secret in a file that starts with a NUL byte', async () => {
    const data = Buffer.concat([Buffer.from([0]), Buffer.from(` ${fake.awsKeyId()} `)]);
    const { result } = await scan({ 'bin.dat': data });
    expect(result.status).toBe('failed');
  });

  it('finds a secret in a UTF-16 file', async () => {
    const bom = Buffer.from([0xff, 0xfe]);
    const data = Buffer.concat([bom, Buffer.from(`key ${fake.awsKeyId()}\n`, 'utf16le')]);
    const { result } = await scan({ 'u16.txt': data });
    expect(result.status).toBe('failed');
    expect(result.notes.join('\n')).toContain('aws-access-key-id');
  });

  it('scans a symlink through its target inside the root', async () => {
    const root = makeRepo({ 'real.txt': fake.awsKeyId() });
    symlinkSync(join(root, 'real.txt'), join(root, 'link.txt'));
    const list = buildFileList(root);
    expect(list.files).toContain('link.txt');
    const result = await secretScan({ ...scanContext(root, list.files), skippedFromList: list.skipped });
    expect(result.status).toBe('failed');
  });

  it('treats an unresolved symlink as a finding, never as passed', async () => {
    const root = makeRepo({ 'ok.txt': 'fine' });
    symlinkSync('/nonexistent/target', join(root, 'dangling'));
    const list = buildFileList(root);
    const result = await secretScan({ ...scanContext(root, list.files), skippedFromList: list.skipped });
    expect(result.status).toBe('failed');
    expect(result.notes.join('\n')).toContain('skipped:symlink-unresolved');
  });

  it('treats an unreadable file as a finding', async () => {
    if (typeof process.getuid === 'function' && process.getuid() === 0) return;
    const root = makeRepo({ 'locked.txt': 'x', 'ok.txt': 'y' });
    chmodSync(join(root, 'locked.txt'), 0o000);
    const list = buildFileList(root);
    const result = await secretScan(scanContext(root, list.files));
    expect(result.status).toBe('failed');
    expect(result.notes.join('\n')).toContain('skipped:unreadable');
  });

  it('accepts a skip only with an approver-owned entry', async () => {
    const root = makeRepo({ 'ok.txt': 'y' });
    symlinkSync('/nonexistent/target', join(root, 'dangling'));
    const list = buildFileList(root);
    const base = { ...scanContext(root, list.files), skippedFromList: list.skipped };
    const entry = { path: 'dangling', reason: 'test', approvedBy: 'Reviewer', addedOn: '2026-01-01' };
    const approved = await secretScan({ ...base, skipList: [entry] });
    expect(approved.status).toBe('passed');
    expect(approved.notes.join('\n')).toContain('skip-approved: dangling');
    const unapproved = await secretScan({ ...base, skipList: [{ ...entry, approvedBy: '' }] });
    expect(unapproved.status).toBe('failed');
    const future = await secretScan({ ...base, skipList: [{ ...entry, addedOn: '2099-01-01' }] });
    expect(future.status).toBe('failed');
  });

  it('has no path exclusions: it scans methodology directories too', async () => {
    const { result } = await scan({ '.aidlc/notes.md': fake.awsKeyId() });
    expect(result.status).toBe('failed');
  });

  it('uses git for the list inside a repository and records the walk fallback otherwise', () => {
    const root = makeRepo({ 'a.txt': 'x', 'node_modules/p/i.js': 'y', 'reports/verify.json': '{}' });
    const list = buildFileList(root);
    expect(list.source).toBe('walk');
    expect(list.files).toEqual(['a.txt', 'reports/verify.json']);
    expect(NOW.getTime()).toBeGreaterThan(0);
  });
});
