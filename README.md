# StrikeZone

StrikeZone is a single-player 3D tactical first-person shooter that runs in a desktop browser. You fight up to 20 autonomous CPU operatives across two original maps, Desert Compound and Industrial Warehouse. It uses three weapons, round-based rules, a full HUD and synthesised audio. All geometry, textures and sounds are generated procedurally at runtime, and the repository contains no third-party or copyrighted game assets.

The game is served as static files from a private S3 bucket through CloudFront (Origin Access Control, HTTPS only). Hosting is provisioned by a single AWS CDK v2 TypeScript app.

> **Live URL:** not yet deployed. See [Verification status](#verification-status). After `npx cdk deploy --all`, the URL is printed as the `StrikeZoneHosting.GameUrl` stack output.

## Controls

| Action | Keys |
|---|---|
| Move | W A S D |
| Jump / Sprint / Crouch | Space / Shift / C or Ctrl |
| Fire / Scope (sniper) | Left mouse / Right mouse |
| Reload | R |
| Assault rifle / Pistol / Sniper | 1 / 2 / 3, or the mouse wheel |
| Pause and release the mouse | Esc (P also toggles pause) |

Click the game view to lock the mouse. Press Esc to open the pause menu (Resume, Restart Round, Settings, Return to Main Menu).

## Features

- **Main menu:** Play, Select Map, Configure CPU Enemies (1, 2, 3, 5, 8, 10, 15 or 20), Select Difficulty (Easy, Normal, Hard), Settings, Controls, Match History and About. Settings cover sensitivity, master volume, SFX volume, graphics quality, FOV and round duration. Settings and the last selection persist in `localStorage`, and every stored value is validated when loaded.
- **Player:** accelerating WASD movement with sprint, crouch (with a headroom check), jump and gravity. Collision uses step-up for stairs, and footsteps play as you move. Mouse look uses pointer lock, with pitch clamped to ±89°.
- **Weapons:**
  - AR-7 rifle: automatic, 30/90 rounds, 600 rpm.
  - P-15 pistol: semi-automatic, 15/60 rounds, fastest reload.
  - LR-50 sniper: 5/20 rounds, scoped, heavy recoil.

  All three use hitscan rays that stop at the first solid surface, so you cannot shoot through walls. Each weapon has headshot multipliers (2.5× or more), damage falloff, recoil, spread bloom, muzzle flash and light, tracers, impact particles, bullet decals and an animated first-person model. Fire, reload and draw are all animated.
- **Damage model:** the player starts each round with 100 health, 100 armor and all three weapons. Armor absorbs 50% of incoming damage until it is depleted. A single shot applies damage exactly once.
- **CPU AI:** each bot runs an independent finite-state machine with seven states: Patrol, Investigate, Engage, Take Cover, Flank, Retreat and Dead.
  - *Perception:* bots see only within their FOV cone and sight range, and only with line of sight. They hear gunfire and footsteps, which are muffled through walls. They track your *last known* position, and teammates share sightings with each other.
  - *Navigation:* A* on a 0.5 m navigation grid built from the collision geometry, with string-pulled paths. The scheduler runs at most 3 path searches per frame and caches paths. Bots keep apart from each other, and they detect and recover when stuck.
  - *Tactics:* cover search hides the bot from the threat. Flank routes are biased away from the direct line. Bots retreat when health is low and strafe while engaging.
  - *Difficulty:* changes reaction time, aim error, turn rate, tracking, sight and hearing range, burst cadence, cover and flank probability, aggression and tempo. Health stays the same at every difficulty.
- **Round loop:** loading screen, then a 3 s countdown with input and AI frozen, then combat. A round ends with **Victory** when all bots are eliminated. It ends in **Defeat** if you die, or if the timer expires; the timer case is reported as "Time Expired". The end screen shows kills, headshots, accuracy, shots, damage dealt and received, duration, and rounds won and lost. Play Again or Main Menu work without a page reload, and match history is stored locally.
- **HUD:** health and armor, weapon, magazine and reserve, a dynamic crosshair, remaining enemies, kills and round timer. It also shows hit, headshot and kill markers, directional damage indicators, a kill feed, and a rotating radar. Bots appear on the radar only while you can see them or just after they fire. The sniper has a scope overlay.
- **Graphics:** a purpose-built WebGL2 renderer. All static map geometry is drawn in one call, and dynamic objects (bots, effects, weapon) in one instanced call. It has a directional shadow map with PCF, a procedural sky and fog, and a texture array of 12 procedural materials. Quality presets: Low has no shadows and a 0.75× pixel ratio, Medium uses 1024 shadows, High uses 2048 PCF shadows.
- **Audio:** WebAudio synthesis for every sound: weapons, reload, footsteps, hit and headshot confirmation, damage, deaths, menu, countdown, victory and defeat. Bot sounds use HRTF spatial panning, and audio starts only after a user gesture.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[ui/ menus + HUD + radar] --> App[game/gameApp.ts]
    Input[player/inputManager] --> App
    App --> Sim[game/simulation.ts]
    App --> Render[render/ WebGL2 renderer]
    App --> Audio[audio/ WebAudio synth]
    App --> FX[effects/]
    Sim --> Physics[physics/ AABB world + motor]
    Sim --> Combat[combat/ damage + hitscan]
    Sim --> Weapons[weapons/]
    Sim --> AI[ai/ FSM bots]
    AI --> Nav[navigation/ grid + A* + scheduler]
    Sim --> Maps[maps/ map data]
  end
  subgraph AWS["AWS (CDK app: StrikeZoneHosting)"]
    CF[CloudFront + OAC, HTTPS] --> S3[(Private S3 bucket)]
    Deploy[BucketDeployment] --> S3
  end
  Browser -- HTTPS GET --> CF
```

`GameSimulation` has no DOM, WebGL or audio dependencies, so complete rounds run headless in tests. The browser shell (`GameApp`) renders it and wires the UI.

| Directory | Concern |
|---|---|
| `src/core` | math (vectors and matrices), seeded RNG, event bus |
| `src/config` | game constants, settings model and validation |
| `src/physics` | AABB primitives, grid-partitioned collision world and raycasts, character motor |
| `src/maps` | Desert Compound and Industrial Warehouse as data, plus a map builder |
| `src/navigation` | nav grid, A* pathfinder, flank cost, time-sliced path scheduler |
| `src/combat` | armor and damage model, hitscan resolution, spread |
| `src/weapons` | weapon definitions, weapon state machine, inventory |
| `src/player` | player entity, movement controller, input sampling and pointer lock |
| `src/ai` | difficulty profiles, perception, FSM brain, cover finder, bot, bot manager |
| `src/game` | round rules, stats, match history, simulation, browser app shell |
| `src/render` | WebGL2 renderer, shaders, procedural textures, mesh builder, models, quality |
| `src/effects` | pooled particles, tracers, decals |
| `src/audio` | procedural sound engine |
| `src/ui` | DOM menus, HUD, radar |
| `src/debug` | `window.__strikezone` test API (mutating actions only with `?test=1`) |
| `infra` | AWS CDK v2 app (`bin/`, `lib/`, `test/`) |

## Development

Prerequisites: Node.js 20 or later with npm, and network access to the npm registry.

```bash
npm install          # creates package-lock.json on first run
npm run dev          # Vite dev server on http://localhost:5173
npm run build        # type-check + production build into dist/
npm run preview      # serve dist/ on http://localhost:4173
npm run lint         # ESLint
npm run typecheck    # tsc for the game and the CDK app
npm test             # Vitest: unit + integration + CDK assertion tests
npm run test:e2e     # Playwright browser suite (builds + previews automatically)
```

**Offline fallback (Bun):** without registry access, `bun test` runs the game's unit and integration suites, and `npm run build:offline` (`bun build`) produces a working bundle in `dist/`. The game has **zero runtime dependencies**.

Append `?test=1` to the URL to enable the automation API (`window.__strikezone.actions`). Use it to aim at bots, teleport, freeze the AI or set the timer. `window.__strikezone.getState()` works in every mode and returns the live state of the player, the bots (including each bot's FSM state) and the round.

## Continuous integration

`.github/workflows/ci.yml` (GitHub Actions) runs on every pull request into `main`, every push to `main` and on manual dispatch. Jobs:

| Job | Gate (blocks merge) |
| --- | --- |
| `format` | `prettier --check` |
| `quality` | `tsc` (game + infra), ESLint with zero warnings |
| `test` | Vitest unit, integration and CDK tests; line coverage at least 80% (`vitest.config.ts` thresholds) |
| `perf` | headless benchmark: p99 `GameSimulation.step()` at most 4 ms in every scenario |
| `security` | gitleaks secret scan; `npm audit` with no High/Critical in runtime deps and no Critical in dev deps |
| `build` | `npm run build`; uploads `strikezone-web-<sha>` (`dist/`), plus `package-lock-<sha>` while no lockfile is committed |
| `synth` | `cdk synth --all`; uploads `cdk-out-<sha>`; Checkov IaC scan (advisory only) |
| `e2e` | Playwright in Chromium plus the Firefox `@smoke` run against `vite preview`; uploads the report |
| `ci-gate` | fails unless every job above succeeded. Make this the single required status check on `main` |

CI needs no AWS credentials. Deployment is handled separately.

## Deploy to AWS

Prerequisites: AWS credentials for the target account (for example via `aws configure` or SSO), and permission to create CloudFormation, S3, CloudFront, IAM and Lambda resources. Default region: `us-east-1` (override with `CDK_DEFAULT_REGION`).

```bash
npm install
npx cdk bootstrap            # once per account/region (creates the shared CDKToolkit stack)
npx cdk deploy --all         # builds the game, uploads it, creates/updates the stack, invalidates CloudFront
```

`cdk deploy --all` runs the Vite build itself through CDK asset bundling: locally if possible, otherwise in Docker. It then publishes `dist/` with `aws-s3-deployment` and prints `GameUrl`.

### Resources created (stack `StrikeZoneHosting`)

| Resource | Notes |
|---|---|
| S3 bucket | Block Public Access on all four settings, SSE-S3, TLS-only bucket policy, `RemovalPolicy.DESTROY` + `autoDeleteObjects` |
| CloudFront distribution | Origin Access Control, HTTP→HTTPS redirect, TLS 1.2+, HTTP/2+3, SPA fallback to `/index.html`, PriceClass 100 |
| CloudFront response headers policy | CSP (`default-src 'self'`), HSTS, nosniff, frame DENY, referrer policy |
| BucketDeployment custom resource (+ Lambda, IAM role) | Uploads the build and invalidates the CDN; its log group has a 1-week retention and `RemovalPolicy.DESTROY` |
| Auto-delete-objects custom resource (+ Lambda, IAM role) | Empties the bucket so stack deletion succeeds |

There is no EC2, ECS, EKS, NAT gateway, load balancer, database or always-on compute. The cost is pay-per-use: S3 storage and requests, CloudFront traffic, and Lambda invocations only during deployments.

## Clean up

```bash
npx cdk destroy --all
```

This removes every StrikeZone resource. The bucket is emptied automatically, and the distribution, policies, Lambdas, roles and the deployment log group are all deleted. `cdk destroy` skips the frontend build, so teardown never depends on build tooling.

**Shared bootstrap resources are not removed:** the `CDKToolkit` stack (its staging S3 bucket, ECR repository and IAM roles) is shared by every CDK app in the account and region. To remove it as well, delete the `CDKToolkit` stack manually after emptying its staging bucket. Lambda runtimes can also create `/aws/lambda/StrikeZoneHosting-CustomS3AutoDeleteObjects…` log groups outside CloudFormation; delete them manually if you need a fully clean account.

## Testing

| Suite | Location | What it covers |
|---|---|---|
| Unit | `tests/unit` | math, settings validation, AABB/raycast/DDA vs brute force, character motor (walls, gravity, jump, step-up, ceilings), player controller, damage and armor, hitscan (walls block, head vs body, nearest target only), weapons (fire rate, semi-auto, reload, cancel on switch, bloom), navigation (A*, flank, scheduler cap and cache), maps (21+ spawns, patrol reachability, three disjoint routes, climbable vantage point), AI brain transitions, difficulty orderings, perception (FOV, LOS, hearing), cover finder, round rules, stats, match history, textures, meshes, quality presets, models, effects |
| Integration | `tests/integration` | headless rounds on both maps with 1, 5, 10 and 20 bots (navigation, stuck under 5 s, at most 3 searches per frame, all seven states exercised); bots can kill the player; bots never fire at a hidden player; gunfire triggers investigation; Hard reacts faster and hits more than Easy; exact spawn counts for all 8 options on both maps; countdown freeze; victory, defeat and timeout; the full app shell (menus, HUD, input, pause, end screen, Play Again) in a fake DOM and WebGL environment; mutating test hooks exist only with `?test=1` |
| CDK | `infra/test` | private bucket and auto-delete, OAC and HTTPS redirect, bucket-policy principals, CSP, BucketDeployment and log-group removal, no compute, NAT, LB or database resources |
| Simulation benchmark | `tests/perf` | `npm run bench` (or `bun tests/perf/simulationBench.ts`): p50/p95/p99 of `GameSimulation.step()` for 1 to 20 bots on both maps; exits 1 when any scenario's p99 exceeds `--budget-ms` (default 4 ms). Not part of `npm test`, because timings depend on the host |
| Browser E2E | `e2e/` | spec §13 checklist in real Chromium: menus and persistence, WASD, walls, jump, mouse look, fire, ammo, reload, switch, damage, headshot, victory and Play Again reset, timeout defeat, pause, 1/5/10/20-bot sessions with FPS annotations, bots damaging the player, zero console errors, plus a Firefox `@smoke` run. `e2e/deployed.spec.ts` checks the CloudFront URL when `BASE_URL` is set |

### Manual checks (cannot be automated reliably)

1. **Pointer-lock feel:** click the canvas, confirm the cursor disappears and mouse movement turns the view smoothly. Press Esc and confirm the cursor returns and the pause menu opens.
2. **Visual quality and performance:** at 1080p in desktop Chrome on Medium with 5 bots, the in-game FPS reported by `__strikezone.getState().fps` should be at least 60. With 20 bots on Low it should be at least 30.
3. **Audio:** sounds start after the first click; master volume at 0 is silent; bot gunfire is positioned left or right.

## Verification status

The code was generated in a sandbox whose network egress allow-list blocked the npm registry and every AWS endpoint, and which had no browser. As a result:

- **Verified in the sandbox:** `bun test` (178 unit and integration tests, including the fake-DOM app-shell run and the test-hook gating check, 93.8% line coverage under `bun test --coverage`), `bun build` (production bundle) and the headless simulation benchmark (p99 step time at most 0.4 ms with 20 bots).
- **Not yet run:** `npm install`, `tsc`, ESLint, Vitest under Node, CDK synth/deploy, Playwright, and any real-browser or WebGL rendering check. No live URL exists yet. These are the next steps: build-and-test, then deployment.

## License and assets

Original work. Every texture, model and sound is generated procedurally in code, and no external assets are used.
