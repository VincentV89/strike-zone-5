import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
interface Job {
  needs?: string | string[];
  if?: string;
  permissions?: Record<string, string>;
  concurrency?: { group: string; 'cancel-in-progress': boolean };
  environment?: { name: string; url?: string };
  steps: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
}

const workflow = parse(
  readFileSync(resolve(__dirname, '../../.github/workflows/ci.yml'), 'utf8'),
) as Workflow;
const deploy = workflow.jobs.deploy;

/**
 * Evaluates the deploy job's `if:` for a given event/ref. Only the two context fields the condition
 * may reference are supported; anything else fails the test rather than silently passing.
 */
function deployRuns(eventName: string, ref: string): boolean {
  const expr = (deploy.if ?? '')
    .replace(/github\.event_name/g, JSON.stringify(eventName))
    .replace(/github\.ref/g, JSON.stringify(ref));
  if (/github\.|\$\{\{/.test(expr))
    throw new Error(`unsupported context in deploy.if: ${deploy.if}`);
  return Boolean(new Function(`return (${expr});`)());
}

describe('CI workflow', () => {
  it('runs the quality gate on PRs and pushes to main', () => {
    expect(Object.keys(workflow.on)).toEqual(
      expect.arrayContaining(['push', 'pull_request', 'workflow_dispatch']),
    );
    expect(Object.keys(workflow.jobs)).toEqual(
      expect.arrayContaining(['verify', 'cdk-synth', 'e2e', 'deploy']),
    );
    expect(workflow.permissions).toEqual({ contents: 'read' });
  });

  it('deploys only on main after every quality gate passed', () => {
    expect(deploy.needs).toEqual(['verify', 'cdk-synth', 'e2e']);
    expect(deployRuns('push', 'refs/heads/main')).toBe(true);
    expect(deployRuns('workflow_dispatch', 'refs/heads/main')).toBe(true);
  });

  it('skips the deploy for pull requests and other branches', () => {
    expect(deployRuns('pull_request', 'refs/pull/42/merge')).toBe(false);
    // Even a hypothetical PR event carrying the main ref must not deploy.
    expect(deployRuns('pull_request', 'refs/heads/main')).toBe(false);
    expect(deployRuns('push', 'refs/heads/feature/x')).toBe(false);
    expect(deployRuns('workflow_dispatch', 'refs/heads/feature/x')).toBe(false);
  });

  it('authenticates with OIDC and never with static keys', () => {
    expect(deploy.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
    const creds = deploy.steps.find((s) =>
      s.uses?.startsWith('aws-actions/configure-aws-credentials'),
    );
    expect(creds?.with?.['role-to-assume']).toBe('${{ vars.AWS_DEPLOY_ROLE_ARN }}');
    const raw = readFileSync(resolve(__dirname, '../../.github/workflows/ci.yml'), 'utf8');
    expect(raw).not.toMatch(/aws-access-key-id|aws-secret-access-key|AWS_SECRET_ACCESS_KEY/);
  });

  it('deploys the verified bundle without rebuilding, serialised, then smoke-tests it', () => {
    expect(deploy.concurrency).toEqual({ group: 'deploy-aws-main', 'cancel-in-progress': false });
    const names = deploy.steps.map((s) => s.uses ?? s.name ?? s.run ?? '');
    const download = names.findIndex((n) => n.startsWith('actions/download-artifact'));
    const cdkDeploy = deploy.steps.findIndex((s) => s.run?.includes('cdk deploy'));
    const smoke = deploy.steps.findIndex((s) => s.run?.includes('deployed.spec.ts'));
    expect(download).toBeGreaterThanOrEqual(0);
    expect(download).toBeLessThan(cdkDeploy);
    expect(cdkDeploy).toBeLessThan(smoke);
    expect(deploy.steps[cdkDeploy].env?.STRIKEZONE_SKIP_BUILD).toBe('1');
    expect(deploy.steps[cdkDeploy].run).toContain('--require-approval never');
  });

  it('gates on format, lint, typecheck, coverage, audits, build and browser e2e', () => {
    const runs = (job: string) => workflow.jobs[job].steps.map((s) => s.run ?? '');
    expect(runs('verify')).toEqual(
      expect.arrayContaining([
        'npm run format:check',
        'npm run lint',
        'npm run typecheck',
        'npm run test:coverage',
        'npm audit --omit=dev --audit-level=low',
        'npm audit --audit-level=high',
        'npm run build',
      ]),
    );
    expect(runs('e2e')).toEqual(
      expect.arrayContaining(['npx playwright install --with-deps chromium', 'npm run test:e2e']),
    );
    expect(workflow.jobs.e2e.needs).toBe('verify');
    expect(workflow.jobs['cdk-synth'].needs).toBe('verify');
    const upload = workflow.jobs.e2e.steps.find((s) =>
      s.uses?.startsWith('actions/upload-artifact'),
    );
    expect(upload?.with?.path).toBe('test-results/');
  });
});
