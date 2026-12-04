// C-12: the closed catalogue of 23 checks (TSD-07). The check ID is the key used in
// reports/verify.json. IDs are stable: adding one needs a row here and a schema rule (TSD-14).
//
// `timeout.onExpiry` says what a deadline means (security-design 5.8): a network row that times
// out is an environment condition (not-run), a local tool that times out is a defect (failed).

import { parseTimeoutEnv } from './config.mjs';
import { assertSafeArgs } from './runner.mjs';

const net = (name, seconds) => ({ variable: name, seconds, onExpiry: 'not-run' });
const local = (name, seconds) => ({ variable: name, seconds, onExpiry: 'failed' });
const scan = local('SZ_VERIFY_TIMEOUT_SCAN_S', 120);

const NO_UPDATE = ['--no-install'];

export const CATALOGUE = Object.freeze([
  { id: 'node-engine', item: 'TSD-11', gating: true, prerequisites: [], kind: 'in-process', timeout: scan },
  { id: 'ignore-rules', item: 'SEC-WF-02', gating: true, prerequisites: [], kind: 'in-process', timeout: scan },
  { id: 'manifest-pins', item: 'SEC-WF-04', gating: true, prerequisites: [], kind: 'in-process', timeout: scan },
  { id: 'manifest-specifiers', item: 'SEC-WF-06', gating: true, prerequisites: [], kind: 'in-process', timeout: scan },
  { id: 'config-scan', item: 'SEC-WF-09, SEC-WF-10', gating: true, prerequisites: [], kind: 'in-process', timeout: scan },
  { id: 'secret-scan', item: 'SEC-WF-01', gating: true, prerequisites: [], kind: 'in-process', timeout: scan },
  { id: 'forbidden-terms', item: 'SEC-WF-11', gating: true, prerequisites: [], kind: 'in-process', timeout: scan },
  { id: 'bundle-scan-source', item: 'SEC-WF-08', gating: true, prerequisites: [], kind: 'in-process', timeout: scan },
  { id: 'import-graph', item: 'TSD-05', gating: true, prerequisites: [], kind: 'in-process', timeout: scan },
  { id: 'scope-consistency', item: 'TSD-08', gating: true, prerequisites: [], kind: 'in-process', timeout: scan },
  {
    id: 'install',
    item: 'SEC-WF-04, TSD-01',
    gating: true,
    prerequisites: ['node-engine'],
    kind: 'command',
    commands: [{ file: 'npm', args: ['ci'], cwd: '.' }],
    timeout: net('SZ_VERIFY_TIMEOUT_INSTALL_S', 600),
  },
  { id: 'lockfile', item: 'SEC-WF-04', gating: true, prerequisites: ['manifest-pins'], kind: 'in-process', timeout: scan },
  {
    id: 'format',
    item: 'TSD-06',
    gating: true,
    prerequisites: ['install'],
    kind: 'command',
    commands: [{ file: 'npx', args: [...NO_UPDATE, 'prettier', '--check', '.'], cwd: '.' }],
    timeout: local('SZ_VERIFY_TIMEOUT_FORMAT_S', 600),
  },
  {
    id: 'lint',
    item: 'TSD-05',
    gating: true,
    prerequisites: ['install'],
    kind: 'command',
    commands: [{ file: 'npx', args: [...NO_UPDATE, 'eslint', '.'], cwd: '.' }],
    timeout: local('SZ_VERIFY_TIMEOUT_LINT_S', 600),
  },
  {
    id: 'typecheck',
    item: 'TSD-02',
    gating: true,
    prerequisites: ['install'],
    kind: 'command',
    commands: [
      { file: 'npx', args: [...NO_UPDATE, 'tsc', '--noEmit', '-p', 'web/tsconfig.json'], cwd: '.' },
      { file: 'npx', args: [...NO_UPDATE, 'tsc', '--noEmit', '-p', 'infra/tsconfig.json'], cwd: '.' },
    ],
    timeout: local('SZ_VERIFY_TIMEOUT_TYPECHECK_S', 600),
  },
  {
    id: 'test',
    item: 'TSD-04',
    gating: true,
    prerequisites: ['install'],
    kind: 'command',
    commands: [{ file: 'npx', args: [...NO_UPDATE, 'vitest', 'run', '--coverage'], cwd: '.' }],
    timeout: local('SZ_VERIFY_TIMEOUT_TEST_S', 600),
  },
  { id: 'coverage', item: 'TSD-04, TSD-08', gating: true, prerequisites: ['test'], kind: 'in-process', timeout: scan },
  {
    id: 'build-web',
    item: 'TSD-03',
    gating: true,
    prerequisites: ['install'],
    kind: 'command',
    commands: [{ file: 'npm', args: ['run', 'build', '--workspace', 'web'], cwd: '.' }],
    timeout: local('SZ_VERIFY_TIMEOUT_BUILD_WEB_S', 600),
  },
  { id: 'bundle-scan-dist', item: 'SEC-WF-08, SEC-WF-09', gating: true, prerequisites: ['build-web'], kind: 'in-process', timeout: scan },
  {
    id: 'cdk-synth',
    item: 'TSD-10',
    gating: true,
    prerequisites: ['install'],
    kind: 'command',
    // -c sz-no-publish=true tells the app that this run publishes nothing, which is the only way it
    // accepts the synth fixture (infra/lib/site-asset-path.ts, DA-SI-15). A deploy never sets it.
    commands: [{ file: 'npx', args: [...NO_UPDATE, 'cdk', 'synth', '--quiet', '-c', 'sz-no-publish=true'], cwd: 'infra' }],
    timeout: local('SZ_VERIFY_TIMEOUT_CDK_SYNTH_S', 300),
  },
  { id: 'licence-list', item: 'SEC-WF-07', gating: false, prerequisites: ['install', 'lockfile'], kind: 'in-process', timeout: scan },
  {
    id: 'audit-web',
    item: 'SEC-WF-05',
    gating: true,
    prerequisites: ['lockfile'],
    kind: 'command',
    audit: 'web',
    commands: [{ file: 'npm', args: ['audit', '--omit=dev', '--audit-level=high', '--json', '--workspace', 'web'], cwd: '.' }],
    timeout: net('SZ_VERIFY_TIMEOUT_AUDIT_S', 120),
  },
  {
    id: 'audit-infra',
    item: 'SEC-WF-05',
    gating: false,
    prerequisites: ['lockfile'],
    kind: 'command',
    audit: 'infra',
    commands: [{ file: 'npm', args: ['audit', '--omit=dev', '--audit-level=high', '--json', '--workspace', 'infra'], cwd: '.' }],
    timeout: net('SZ_VERIFY_TIMEOUT_AUDIT_S', 120),
  },
]);

export const catalogueIds = () => CATALOGUE.map((r) => r.id);

/** The command text recorded in the report (a catalogue string, never built from the environment). */
export function commandText(row) {
  if (row.kind !== 'command') return `in-process:${row.id}`;
  return row.commands.map((c) => [c.file, ...c.args].join(' ')).join(' && ');
}

/** Resolve the deadline for a row. Returns { seconds, note }. */
export function timeoutFor(row, env) {
  return parseTimeoutEnv(env, row.timeout.variable, row.timeout.seconds);
}

/** Every static argument must be free of shell metacharacters (checked by a unit test too). */
export function assertCatalogueSafe() {
  for (const row of CATALOGUE) {
    for (const c of row.commands ?? []) assertSafeArgs(c.args);
    for (const p of row.prerequisites) {
      if (!CATALOGUE.some((r) => r.id === p)) throw new Error(`unknown prerequisite ${p} on ${row.id}`);
    }
  }
}
