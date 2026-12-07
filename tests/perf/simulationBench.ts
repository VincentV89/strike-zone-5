/**
 * Headless CPU benchmark for GameSimulation.step(). It measures the simulation share of the
 * frame budget (AI, perception, pathfinding, physics, combat) without rendering.
 *
 * Usage: bun tests/perf/simulationBench.ts [--seconds 60] [--budget-ms 4] [--json]
 * Exits 1 when any scenario's p99 step time exceeds the budget.
 *
 * The file is not named *.test.ts, so `bun test` and Vitest do not pick it up: timings depend on
 * the host and must not gate the functional suite.
 */
import type { Difficulty, MapId } from '../../src/config/gameConfig';
import { GameSimulation } from '../../src/game/simulation';
import { getMapDefinition } from '../../src/maps';
import { ScriptedPlayer } from '../helpers/scriptedPlayer';

const DT = 1 / 60;

// tsconfig limits global types to vite/client, so reach Node/Bun's process without @types/node.
const proc = (globalThis as unknown as { process: { argv: string[]; exit(code: number): never } }).process;

interface Scenario {
  map: MapId;
  bots: number;
  difficulty: Difficulty;
}

interface Result extends Scenario {
  frames: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  maxSearchesPerFrame: number;
  outcome: string | null;
}

const SCENARIOS: Scenario[] = [
  { map: 'desert', bots: 1, difficulty: 'normal' },
  { map: 'desert', bots: 5, difficulty: 'normal' },
  { map: 'warehouse', bots: 10, difficulty: 'normal' },
  { map: 'desert', bots: 20, difficulty: 'hard' },
  { map: 'warehouse', bots: 20, difficulty: 'hard' },
];

function argValue(name: string, fallback: number): number {
  const i = proc.argv.indexOf(name);
  if (i < 0) return fallback;
  const value = Number(proc.argv[i + 1]);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} expects a positive number`);
  return value;
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

function run(scenario: Scenario, seconds: number): Result {
  const sim = new GameSimulation({
    map: getMapDefinition(scenario.map),
    difficulty: scenario.difficulty,
    botCount: scenario.bots,
    roundDuration: seconds + 10,
    seed: 4242 + scenario.bots,
    countdown: 0.05,
  });
  const player = new ScriptedPlayer(sim);
  player.strafe = true;
  // Keep the player alive so every scenario runs for the full duration with all bots active.
  sim.events.on('playerDamaged', () => {
    sim.player.health = 100;
  });
  const samples: number[] = [];
  let maxSearches = 0;
  try {
    for (let t = 0; t < seconds && sim.round.phase !== 'ended'; t += DT) {
      const frame = player.frame(DT);
      const start = performance.now();
      sim.step(DT, frame);
      samples.push(performance.now() - start);
      maxSearches = Math.max(maxSearches, sim.scheduler.searchesLastFrame);
    }
  } finally {
    sim.dispose();
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((s, v) => s + v, 0) / samples.length;
  return {
    ...scenario,
    frames: samples.length,
    meanMs: mean,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted[sorted.length - 1]!,
    maxSearchesPerFrame: maxSearches,
    outcome: sim.round.outcome,
  };
}

const seconds = argValue('--seconds', 60);
const budgetMs = argValue('--budget-ms', 4);
const results = SCENARIOS.map((s) => run(s, seconds));
const failures = results.filter((r) => r.p99Ms > budgetMs);

if (proc.argv.includes('--json')) {
  console.info(JSON.stringify({ seconds, budgetMs, results }, null, 2));
} else {
  const f = (v: number): string => v.toFixed(3).padStart(7);
  console.info(`GameSimulation.step() — ${seconds}s simulated per scenario, p99 budget ${budgetMs} ms`);
  console.info('map        bots diff    frames   mean     p50     p95     p99     max  searches/frame');
  for (const r of results) {
    console.info(
      `${r.map.padEnd(10)} ${String(r.bots).padStart(4)} ${r.difficulty.padEnd(7)} ${String(r.frames).padStart(6)} ` +
        `${f(r.meanMs)} ${f(r.p50Ms)} ${f(r.p95Ms)} ${f(r.p99Ms)} ${f(r.maxMs)} ${String(r.maxSearchesPerFrame).padStart(6)}`,
    );
  }
}

if (failures.length > 0) {
  console.error(`FAIL: ${failures.length} scenario(s) exceeded the ${budgetMs} ms p99 budget`);
  proc.exit(1);
}
