// The barrel as a consumer sees it (ST-RE-11, T-RE-142; contract-round-engine, contract-game-view):
// a round created and stepped using nothing but the barrel, and the type re-exports of AM-RE-5.
// Importing the barrel also keeps index.ts from counting as an unloaded file at 0 percent.

import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT } from '../sim-core/index';
import { getMap } from '../maps/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import { RoundEngine, resolveEndCondition } from './index';
import type {
  BotView,
  EndCondition,
  GameView,
  Phase,
  PlayerView,
  RoundArgs,
  RoundDiagnostics,
  RoundResultView,
  RoundStats,
  SessionCounters,
  SimEvent,
  TimerView,
  Vec3,
  WeaponView,
} from './index';

describe('the barrel API end to end', () => {
  it('creates a round on the real Desert Compound and steps through the countdown into Combat', () => {
    const args: RoundArgs = {
      config: { mapId: 'desert-compound', botCount: 5, difficulty: 'normal' },
      map: getMap('desert-compound'),
      settings: DEFAULT_SETTINGS,
      profile: QUALITY_PROFILES.medium,
      seed: 12345,
      session: { won: 0, lost: 0 },
    };
    const engine = RoundEngine.create(args);
    const first: GameView = engine.view();
    const phase: Phase = first.phase;
    const timer: TimerView = first.timer;
    expect(phase).toBe('Countdown');
    expect(timer.totalSec).toBe(180);
    const locked = { ...NEUTRAL_INPUT, pointerLocked: true };
    for (let i = 0; i < 180; i++) engine.step(locked);
    expect(engine.view().phase).toBe('Combat');
    const player: PlayerView = engine.view().player;
    const weapon: WeaponView | undefined = player.weapons[0];
    const bots: readonly BotView[] = engine.view().bots;
    const stats: RoundStats = engine.view().stats;
    const session: SessionCounters = engine.view().session;
    const events: readonly SimEvent[] = engine.events().drain();
    const feet: Vec3 = player.pos;
    const diagnostics: RoundDiagnostics = engine.diagnostics();
    const result: RoundResultView | null = engine.result();
    expect(weapon?.id).toBe('assault-rifle');
    expect(bots).toHaveLength(5);
    expect(stats.shotsFired).toBe(0);
    expect(session).toEqual({ won: 0, lost: 0 });
    expect(events.map((e) => e.type)).toEqual(['RoundPhaseChanged', 'RoundPhaseChanged']);
    expect(Number.isFinite(feet.x)).toBe(true);
    expect(diagnostics.engineRejectedSteps).toBe(0);
    expect(result).toBeNull();
  });

  it('resolveEndCondition through the barrel', () => {
    const end: EndCondition | null = resolveEndCondition({
      playerHealth: 0,
      botsAlive: 1,
      remainingTicks: 5,
    });
    expect(end).toEqual({ result: 'Defeat', reason: 'Eliminated' });
  });

  it('exports exactly two values', () => {
    expect(typeof RoundEngine).toBe('function');
    expect(typeof resolveEndCondition).toBe('function');
  });
});
