# StrikeZone

An original, browser-based 3D tactical first-person shooter: one player against autonomous CPU
opponents on two maps, hosted on AWS (S3 + CloudFront) and provisioned with AWS CDK v2 (TypeScript).
Everything (maps, models, textures, sounds) is original and generated procedurally at runtime.

- **Browsers:** current desktop Chrome and Edge (WebGL 2, automated suite target). Firefox: best effort.
  Safari and mobile/touch are not targeted. Browsers without WebGL 2 get an explanatory screen.
- **Live URL / AWS account / region / stack status:** recorded by the deployment stage (see the delivery
  report). The stack's `SiteUrl` output is the public HTTPS address.

## Features

| Area                                   | What you get                                                                                                                                                                                                                                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Menus                                  | Play Game, Select Map, Configure CPU Enemies (1, 2, 3, 5, 8, 10, 15, 20), Select Difficulty (Easy/Normal/Hard), Settings, Controls, About, Match History, Reset Stats                                                                                                                                         |
| Settings (persisted in `localStorage`) | Mouse sensitivity 0.1–5.0, master & SFX volume 0–100, graphics Low/Medium/High, FOV 60–110° (horizontal), round duration 60–600 s                                                                                                                                                                             |
| Maps                                   | **Desert Compound** (outdoor: 2 enterable adobe buildings, central courtyard, 2.5 m alley, rooftop overwatch reached by stairs, 3 lanes) and **Industrial Warehouse** (indoor: 10 shipping containers, 2.6 m container canyon, storage racks, 4 m catwalk with two staircases, 18 m loading bay, site office) |
| Player                                 | WASD with acceleration, mouse look (pointer lock), sprint, jump, crouch (eye 1.7 → 1.1 m), footsteps, AABB collision with step-up                                                                                                                                                                             |
| Weapons                                | VK-7 assault rifle (auto, 30/90, 25 dmg), M9 pistol (semi, 15/45, 18 dmg), LR-50 marksman rifle (bolt, 5/15, 90 dmg, right-click scope). Recoil, bloom, movement inaccuracy, reload, switching (1/2/3, wheel), dry fire, hitscan with headshots (×3)                                                          |
| Damage                                 | Player 100 HP + 100 armor (armor takes half of each hit while it lasts); bots 100 HP; no friendly fire                                                                                                                                                                                                        |
| CPU AI                                 | Finite state machine per bot: Patrol, Investigate, Engage, TakeCover, Flank, Retreat, Dead. Vision cone 110° with line-of-sight rays, hearing (gunshots 40 m, sprinting 10 m), memory, delayed squad callouts (Normal/Hard), A* on an auto-generated nav graph, path smoothing, separation, stuck recovery    |
| Difficulty                             | Changes reaction time, aim error, burst cadence, turn rate, cover/flank probability, reposition interval, retreat threshold — never health                                                                                                                                                                    |
| Round loop                             | Loading (real progress) → 3 s countdown (frozen) → combat → Victory (all bots dead) / Defeat (you died, or _Time Expired_) → results → Play Again / Main Menu                                                                                                                                                 |
| HUD                                    | Health, armor, weapon, ammo, dynamic crosshair, enemies left, kills, timer, hit/headshot markers, directional damage, kill feed, radar (enemies only when visible or firing), scoreboard (Tab), scope overlay                                                                                                 |
| Audio                                  | Web Audio synthesis for every sound; bot sounds are positional; audio starts on the first user gesture                                                                                                                                                                                                        |

## Controls

| Action                 | Binding                                            |
| ---------------------- | -------------------------------------------------- |
| Move                   | W / A / S / D                                      |
| Look                   | Mouse (click the game to lock the pointer)         |
| Fire                   | Left mouse (hold for automatic fire)               |
| Scope (sniper)         | Right mouse                                        |
| Reload                 | R                                                  |
| Weapons                | 1 rifle · 2 pistol · 3 sniper · mouse wheel cycles |
| Jump / Sprint / Crouch | Space / Shift (hold) / C (hold, Ctrl alternative)  |
| Scoreboard             | Tab (hold)                                         |
| Pause                  | Esc (or P) — pauses on any pointer-lock loss       |

## Architecture

```
src/
  core/        math, seeded RNG, event bus
  physics/     AABB collision world (uniform-grid broadphase, DDA ray casts), kinematic character mover
  maps/        map data (box DSL), runtime (collision + nav + spawn selection)
  navigation/  nav-graph generation, A* / Dijkstra, path smoothing
  player/      first-person controller, input state + key map
  weapons/     weapon definitions and firing/reload/switch state machine
  combat/      damage/armor model, hitboxes, hitscan resolution
  ai/          difficulty parameters, perception, bot entity, AI director (FSM, tactics, navigation)
  round/       round rules (outcome order, countdown clock)
  stats/       round/session statistics, match history
  settings/    settings schema, validation, persistence
  game/        Simulation (headless game core) and App (browser shell: screens, input, loop)
  render/      Three.js renderer, procedural textures, map meshes, bot models, viewmodel, effects
  ui/          DOM menus, HUD, radar, overlays
  audio/       procedural Web Audio engine
  testing/     ?test=1 observability/test hook
infra/         AWS CDK v2 app (one stack: S3 + CloudFront OAC)
tests/         unit, integration (Vitest) and e2e (Playwright)
```

Key decisions:

- **Three.js + TypeScript + Vite**, no physics engine: every collider is an axis-aligned box, which makes
  collision, ray casts, line of sight and nav generation simple, fast and fully unit-testable in Node.
- **Headless `Simulation`** at a fixed 60 Hz step owns all game rules; rendering, UI and audio subscribe
  to its events. The same code runs in the browser, in Vitest and through the test hook's `advance()`.
- **AI budget:** perception and decisions are time-sliced (10 Hz, staggered per bot), A* re-plans are
  throttled to one per bot per 0.5 s, ray casts use the grid broadphase. Measured in Node: ≈ 0.04–0.05 ms
  average AI time per frame with 20 bots (budget: 2 ms).
- **Hosting:** private S3 bucket (all public access blocked, SSE-S3, TLS-only policy) behind CloudFront
  with Origin Access Control, HTTPS redirect, security headers (HSTS, CSP, nosniff, frame-deny),
  403/404 → `index.html`. Hashed assets are cached for a year; `index.html` is `no-cache` and every
  deploy invalidates the distribution. No servers, databases or NAT: pay-per-request only.

## Development

Prerequisites: Node.js ≥ 20, npm.

```bash
npm install            # dependencies
npm run dev            # Vite dev server on http://localhost:5173
npm run build          # type-check + production build into dist/ + credential-pattern scan
npm run scan:secrets   # re-run the bundle scan (AWS key ids, secret keys, private keys)
npm run preview        # serve dist/ on http://localhost:4173
npm run lint           # ESLint
npm run typecheck      # tsc for the game and the CDK app
npm run format:check   # Prettier
```

Append `?test=1` to the URL to expose `window.__STRIKEZONE__` (read-only snapshot + scenario setup
commands; movement/look/fire are injected as real DOM events). Without the flag nothing is exposed.

## Testing

```bash
npm test                 # unit + integration (Vitest, Node) incl. CDK template assertions
npm run test:coverage    # coverage of the logic layer (threshold 80 % lines)
npx playwright install chromium
npm run test:e2e         # browser suite (builds and serves dist/ automatically)
STRIKEZONE_BASE_URL=https://<distribution>.cloudfront.net npm run test:e2e   # against a deployment
```

The Playwright suite writes measured frame rates (with the GPU renderer string) to
`test-results/performance.json`. The 60 FPS target is only asserted on a hardware GPU; with a software
renderer the measured value is reported as such.

## Continuous integration and deployment

`.github/workflows/ci.yml` (GitHub Actions) runs on every push to `main`, every PR into `main` and on
manual dispatch. A merge is blocked unless the three gate jobs pass:

- **verify**: `format:check`, `lint`, `typecheck`, `test:coverage` (≥ 80 % lines), `npm audit` (no
  runtime findings, no high/critical dev findings) and `build` (incl. the bundle secret scan). It uploads
  `dist/` as `strikezone-dist-<sha>`.
- **cdk-synth**: runs `cdk synth` offline against that same bundle and uploads `infra/cdk.out/`.
- **e2e**: runs the Playwright suite in Chromium on an x86-64 runner and uploads `test-results/`
  (incl. `performance.json`). The runner uses a software renderer, so the 60 FPS assertion is skipped
  there. That target still needs one headed run on a GPU machine.

A fourth job, **deploy**, runs only for a push to `main` (a merged PR) or a manual run on `main`, and
only after all three gates passed; on pull requests and other branches it shows as _skipped_. It
assumes an AWS role through GitHub OIDC (no static keys), runs `cdk deploy --all` with the verified
`dist/` artifact (`STRIKEZONE_SKIP_BUILD=1`, no rebuild) into the `staging` GitHub environment, then
smoke-tests the live `SiteUrl` (HTTP 200 + `tests/e2e/deployed.spec.ts`). Deploys are serialised
(`deploy-aws-main`, never cancelled mid-flight). A failed stack update is rolled back by
CloudFormation; to roll back a bad release, revert the commit on `main` and the pipeline redeploys.

One-time setup in the GitHub repository settings:

- Variable `AWS_DEPLOY_ROLE_ARN`: an IAM role whose trust policy allows
  `token.actions.githubusercontent.com` for this repository (`sub` =
  `repo:<owner>/<repo>:environment:staging`) and which may assume the CDK bootstrap roles
  (`cdk-*-deploy-role-*`, `cdk-*-file-publishing-role-*`, `cdk-*-lookup-role-*`).
- Optional variables `AWS_REGION` (default `us-east-1`) and `STRIKEZONE_STACK_NAME` (default
  `StrikeZoneWeb`).
- Environment `staging`: restrict deployment branches to `main` (and add reviewers if wanted).
- The account/region must be CDK-bootstrapped once (`npx cdk bootstrap`, see below).

## Deploy

Prerequisites: AWS credentials in the standard SDK chain (env vars, profile, SSO or container role) and a
CDK-bootstrapped account/region. Docker and the AWS CLI are **not** required.

```bash
npm install
cd infra
npx cdk bootstrap          # once per account/region, only if not bootstrapped yet
npx cdk deploy --all       # builds the game (npm run build), uploads it, invalidates CloudFront
```

The stack (`StrikeZoneWeb`; override with `-c stackName=...`) prints `SiteUrl`, `DistributionId`
and `BucketName`. Region: `CDK_DEFAULT_REGION` / `AWS_REGION`, else `us-east-1`.

## Cleanup

```bash
cd infra
STRIKEZONE_SKIP_BUILD=1 npx cdk destroy --all   # skip the rebuild; destroy needs only the synthesized app
```

This removes every application resource (bucket and objects — emptied by the S3 auto-delete custom
resource, whose Lambda logs to the stack-owned log group — distribution, OAC, headers policy, deployment
Lambda, its log group, IAM role). Nothing is retained. The shared **CDKToolkit** bootstrap stack (staging
bucket, ECR repository, roles) is account infrastructure and is intentionally left in place.

## Known limitations

- The headless verification environment may not grant real pointer lock; the test hook can emulate the
  lock grant (`cmd.lockPointer`), while input still flows through the real DOM handlers. Real-mouse pointer
  lock is a manual check.
- With the default `*.cloudfront.net` certificate CloudFront fixes the viewer TLS policy; enforcing TLS 1.2+
  requires a custom domain and ACM certificate (out of scope).
- Bots never run out of fight: a bot that empties all of its ammunition restocks after retreating.
- No key rebinding, gamepad, mobile/touch or multiplayer support (out of scope).
