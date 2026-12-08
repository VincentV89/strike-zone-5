import type { App } from '../game/app';
import type { Difficulty } from '../settings/settings';
import type { MapId } from '../maps/index';

/**
 * Test & observability hook, installed ONLY when the page URL contains `test=1`.
 * Observation is read-only (snapshots). Movement, looking and firing are driven exclusively by
 * dispatching real DOM events, so they traverse the same handlers as a human's keyboard/mouse.
 * Setup commands (seed, teleport, bot placement, god mode) exist to stage deterministic
 * scenarios and are documented as test-only.
 */
export function installTestHooks(app: App): void {
  (window as unknown as { __STRIKEZONE__: StrikeZoneTestApi }).__STRIKEZONE__ = createTestApi(app);
}

export type StrikeZoneTestApi = ReturnType<typeof createTestApi>;
export type StrikeZoneHookSnapshot = ReturnType<StrikeZoneTestApi['snapshot']>;

function createTestApi(app: App) {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const fps = () => {
    const ft = [...app.frameTimes].slice(-600).sort((a, b) => a - b);
    if (ft.length === 0) return { samples: 0, medianFps: 0, p95FrameMs: 0, medianFrameMs: 0 };
    const median = ft[Math.floor(ft.length / 2)] as number;
    const p95 = ft[Math.min(ft.length - 1, Math.floor(ft.length * 0.95))] as number;
    return {
      samples: ft.length,
      medianFps: median > 0 ? 1000 / median : 0,
      p95FrameMs: p95,
      medianFrameMs: median,
    };
  };
  const api = {
    version: 1,
    snapshot: () => ({
      screen: app.screen,
      pointerLocked: app.pointerLocked,
      pointerLockErrors: app.pointerLockErrors,
      roundsStarted: app.roundsStarted,
      settings: { ...app.settings },
      sim: app.sim.snapshot(),
      render: app.renderer.info(),
      viewModel: {
        flash: app.renderer.viewModel.flashVisible,
        kick: app.renderer.viewModel.kickAmount,
      },
      effects: {
        impacts: app.renderer.effects.impactCount,
        hits: app.renderer.effects.hitEffectCount,
      },
      hud: { ...app.hud.counters, radarDrawn: [...app.hud.radar.lastDrawn] },
      audio: {
        started: app.audio.started,
        played: { ...app.audio.played },
        pannerCount: app.audio.pannerCount,
        lastPanner: app.audio.lastPanner,
        gains: app.audio.gainValues(),
        skippedBeforeGesture: app.audio.skippedBeforeGesture,
      },
      loadingHistory: [...app.loading.history],
      fps: fps(),
      historyCount: app.history.length,
    }),
    transitions: (since = 0) => app.sim.transitionLog(since),
    cmd: {
      /** Configures and starts a round through the normal menu → loading pipeline. */
      startRound: async (
        opts: {
          map?: MapId;
          bots?: number;
          difficulty?: Difficulty;
          duration?: number;
          seed?: number;
        } = {},
      ) => {
        app.updateSettings({
          map: opts.map ?? app.settings.map,
          botCount: (opts.bots ?? app.settings.botCount) as never,
          difficulty: opts.difficulty ?? app.settings.difficulty,
          roundDuration: opts.duration ?? app.settings.roundDuration,
        });
        await app.loadAndStart(app.roundConfig(), opts.seed);
      },
      /** Emulates the browser granting / revoking pointer lock (headless browsers may refuse it). */
      lockPointer: () => {
        app.virtualPointerLock = true;
        app.onPointerLockChange(true);
      },
      unlockPointer: () => {
        app.onPointerLockChange(false);
      },
      key: (code: string, down: boolean) =>
        window.dispatchEvent(
          new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true }),
        ),
      mouseMove: (dx: number, dy: number) =>
        document.dispatchEvent(
          new MouseEvent('mousemove', { movementX: dx, movementY: dy, bubbles: true }),
        ),
      mouseButton: (button: number, down: boolean) =>
        canvas.dispatchEvent(
          new MouseEvent(down ? 'mousedown' : 'mouseup', { button, bubbles: true }),
        ),
      wheel: (deltaY: number) =>
        canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true })),
      skipCountdown: () => app.sim.skipCountdown(),
      /** Fast-forwards the simulation synchronously in fixed steps (same code path as frames). */
      advance: (seconds: number) => app.sim.advance(seconds),
      teleportPlayer: (x: number, y: number, z: number, yaw?: number, pitch?: number) =>
        app.sim.teleportPlayer({ x, y, z }, yaw, pitch),
      placeBot: (id: string, x: number, y: number, z: number, yaw?: number) =>
        app.sim.placeBot(id, { x, y, z }, yaw),
      forceBotFire: (id: string, x: number, y: number, z: number) =>
        app.sim.forceBotFire(id, { x, y, z }),
      setGodMode: (on: boolean) => {
        app.sim.godMode = on;
      },
      setBotPerception: (on: boolean) => {
        app.sim.ai.perceptionEnabled = on;
      },
      holdBotPosition: (id: string, hold: boolean) => {
        if (hold) app.sim.ai.holdPosition.add(id);
        else app.sim.ai.holdPosition.delete(id);
      },
      setBotHealth: (id: string, health: number) => {
        const bot = app.sim.ai.bots.find((b) => b.id === id);
        if (bot && bot.alive) bot.health = Math.max(1, Math.min(100, health));
      },
      setSettings: (patch: Partial<typeof app.settings>) => app.updateSettings(patch),
      click: (testId: string) =>
        (document.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null)?.click(),
    },
  };
  return api;
}
