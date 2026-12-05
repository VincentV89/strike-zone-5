# StrikeZone

A single-player 3D shooter that runs in a desktop browser, plus the AWS CDK v2 app that hosts it. This file is a stub from the `workspace-foundation` unit. The `delivery-docs` unit completes it (runbook, test report, licence inventory).

All assets and names are original. No third-party game assets are used.

## Layout

| Path | Purpose |
|---|---|
| `web/` | Vite and TypeScript game. `web/src/<feature>/` holds one directory per feature. Build output is `web/dist` (`index.html` at its root, relative asset paths). |
| `infra/` | CDK v2 app. `cdk.json` runs the app with `npx --no-install tsx bin/app.ts`. The stack itself belongs to the `site-infrastructure` unit. |
| `scripts/` | `verify.mjs` (the CI-equivalent script), its helpers in `scripts/lib/`, and `cdk-build-hook.mjs`. Node built-ins only. |
| `config/` | Policy and data files read by the lint rules and by `verify`. |
| `reports/` | Written by `npm run verify`. Not committed. |

## Commands

```
npm ci                 install from the committed lockfile (never `npm install` in automation)
npm run verify         run every check and write reports/verify.json and reports/verify.md
npm run format         write Prettier formatting
npm run lint           ESLint, including the import-boundary rules
npm run typecheck      tsc --noEmit for web and infra
npm test               Vitest with v8 coverage
npm run build          build web/dist
```

Node `^22.12.0 || >=24.0.0` is required (`engine-strict` is on).

## `npm run verify`

It runs 23 checks in a fixed order and continues past a failed check. A check that could not run is reported as `not-run` with a blocker class (`environment`, `timeout`, `not-yet-delivered`, `prerequisite`). It is never reported as passed.

| Exit code | Meaning |
|---|---|
| 0 | every check passed |
| 1 | at least one gating check failed, the run hit its time limit, or `verify` hit an internal error |
| 2 | no gating check failed, but at least one check did not pass: it did not run, or a non-gating check (`licence-list`, `audit-infra`) failed |

A failed check never gives exit 0. Exit 2 may be merged only when the delivery notes list each `not-run` check with its blocker and each failed non-gating check with its finding. A `passed` result needs a recorded run. A check that evaluated zero inputs (for example coverage over zero core files) is `not-run`.

`audit-web` and `audit-infra` run `npm audit --audit-level=high` over every dependency of their workspace, build tools included (Vite, esbuild, rollup, aws-cdk, tsx). The root tooling (ESLint, Vitest, TypeScript, Prettier) is not audited by any row. `npm ci` runs with `ignore-scripts=true` (see `.npmrc`).

`verify` writes `reports/verify.json`, `reports/verify.md` and, after a successful install, `reports/licences.json`. `reports/` is not committed. The delivery docs copy those files into the repository after a run.

Time limits can be overridden with `SZ_VERIFY_TIMEOUT_<ROW>_S` (10 to 3600 seconds) and `SZ_VERIFY_TIMEOUT_TOTAL_S` (120 to 14400 seconds). Out-of-range values are ignored.

## Test-only variables for the CDK build

`verify` synthesizes the stack without building the web app through three variables: `SZ_SKIP_WEB_BUILD=1`, `SZ_SITE_ASSET_PATH=<dir>` and a per-run `SZ_SEAM_NONCE`. Do not set them yourself. `verify` removes all three from the environment of every command it runs, even when they are exported in your shell, and gives them to the one `cdk synth` command only. For the length of that row it writes the file `reports/.seam-nonce-<nonce>`, whose content is the nonce, and it removes the file when the row ends, including after a failure, a time limit, an internal error, SIGINT and SIGTERM.

The build hook (`scripts/cdk-build-hook.mjs`) skips the web build only when all three variables are set, the nonce is 32 lower-case hexadecimal characters, and that file exists and holds the nonce. Any other combination that includes one of the three is refused with exit 1, except `SZ_SKIP_WEB_BUILD` with a value other than `1` and nothing else, which builds. So a stale export in a shell cannot skip the web build of `cdk deploy --all` or publish the synth fixture, because no verify run is live for its nonce. If the hook refuses, unset all three variables. The refusal messages never print the value of a variable.

`verify` also adds the context flag `-c sz-no-publish=true` to the synth command, which only `verify` (row `cdk-synth`) passes and a deploy never does. The stack app refuses the fixture without that flag. A real `cdk deploy --all` sets none of the three variables and builds `web/dist` first.

A run that is killed hard (SIGKILL, power loss) can leave its nonce file in `reports/`. It does nothing without the matching exported nonce, and the next `verify` deletes nonce files older than four hours. The old teardown form that put the variable pair in front of `cdk destroy` is refused by the hook now: tear down with a plain `npx --no-install cdk destroy --all` from `infra/` (which builds `web/dist` first), or delete the stack in the CloudFormation console or with `aws cloudformation delete-stack`. Teardown runs the same build hook, so `cdk destroy` needs a working web build; if that is not possible, delete the stack directly.

## Adding a unit

1. Add the directory to `config/layers.json` (its layer decides which directories it may import).
2. Add one row to `config/coverage-scope.json` (`status: planned` until code lands, then `active`).
3. Inside `web/src`, import other features by relative path only. Imports may only point to the same or a lower layer.

Core files must not use `three`, `react`, DOM globals, `Math.random`, `Date.now` or `performance.now`. Put browser-bound code in `*.dom.ts`, `*.three.ts` or `*.react.tsx`.

## Entries that need a human approver

`config/audit-waivers.json`, `url-allowlist.json`, `scan-limits.json` (skip list), `forbidden-terms-exclude.json` and `registry-hosts.json` start empty. An entry needs a non-empty `approvedBy` from the approver. List every change to these files under "Approval-gated config changes" in the Bolt's delivery notes.

## Manual scripts

- `MS-VERIFY-INSTALL`: on a machine that can reach the npm registry, run `npm install` once to create `package-lock.json`, commit it, run `npm run format`, then run `npm run verify` and record the result. This is the first real test of the pinned versions. Then run `MS-SITE-PINS` (see the site-infrastructure notes) before the first merge-gate `npm run verify`: it replaces the provisional CDK pins and the seed values in `infra/lib/policy.ts` with observed ones.
- `MS-SKELETON-1`: run `npm run dev --workspace web`, open the printed address in a desktop browser with WebGL2, and confirm a dark, empty full-window canvas with no console error. Not run in the build environment (no browser or GPU).
