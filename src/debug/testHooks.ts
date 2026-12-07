import { BOT_COUNT_OPTIONS, isBotCount, isDifficulty, isMapId } from '../config/gameConfig';
import { pitchTowards, yawTowards } from '../core/math';
import type { GameApp } from '../game/gameApp';

/** JSON-safe snapshot of the running game, used by browser automation and debugging. */
export function snapshotState(app: GameApp): Record<string, unknown> {
  const sim = app.sim;
  return {
    appState: app.state,
    settings: { ...app.settings },
    pointerLocked: app.input.pointerLocked,
    fps: Math.round(app.medianFps),
    maxFrameMs: Math.round(app.maxFrameTimeMs),
    session: { roundsWon: app.session.roundsWon, roundsLost: app.session.roundsLost },
    round: sim
      ? {
          map: sim.map.id,
          difficulty: sim.difficulty,
          botCount: sim.botCount,
          phase: sim.round.phase,
          outcome: sim.round.outcome,
          reason: sim.round.reason,
          timeRemaining: sim.round.timeRemaining,
          countdown: sim.round.countdownRemaining,
          botsRemaining: sim.botsRemaining,
          stats: sim.stats.toJSON(),
        }
      : null,
    player: sim
      ? {
          position: { ...sim.player.position },
          velocity: { ...sim.player.body.velocity },
          onGround: sim.player.body.onGround,
          yaw: sim.player.yaw,
          pitch: sim.player.pitch,
          health: sim.player.health,
          armor: sim.player.armor,
          alive: sim.player.alive,
          crouching: sim.player.crouching,
          scoped: sim.player.scoped,
          weapon: sim.player.inventory.currentId,
          magazine: sim.player.inventory.current.magazine,
          reserve: sim.player.inventory.current.reserve,
          reloading: sim.player.inventory.current.reloading,
        }
      : null,
    bots: sim
      ? sim.bots.map((b) => ({
          id: b.id,
          name: b.name,
          state: b.state,
          alive: b.alive,
          health: b.health,
          position: { ...b.position },
          seesPlayer: b.seesTarget,
          magazine: b.magazine,
          visitedStates: [...b.visitedStates],
          maxStuckDuration: b.maxStuckDuration,
          shotsFired: b.shotsFired,
        }))
      : [],
  };
}

/**
 * Installs `window.__strikezone`. Read-only state is always available; mutating debug actions
 * are only enabled in test mode (`?test=1`) so normal play is unaffected.
 */
export function installTestHooks(app: GameApp): void {
  const actions = app.testMode
    ? {
        configure(options: { map?: string; difficulty?: string; botCount?: number; roundDuration?: number }) {
          const next = { ...app.settings };
          if (isMapId(options.map)) next.map = options.map;
          if (isDifficulty(options.difficulty)) next.difficulty = options.difficulty;
          if (isBotCount(options.botCount)) next.botCount = options.botCount;
          if (typeof options.roundDuration === 'number') next.roundDuration = Math.max(60, Math.min(600, options.roundDuration));
          app.applySettings(next);
          app.menus.setSettings(next);
          return { ...next };
        },
        setLook(yaw: number, pitch: number) {
          if (!app.sim) return false;
          app.sim.player.yaw = yaw;
          app.sim.player.pitch = pitch;
          return true;
        },
        teleport(x: number, y: number, z: number) {
          if (!app.sim) return false;
          const p = app.sim.player.body.position;
          p.x = x;
          p.y = y;
          p.z = z;
          app.sim.player.body.velocity.x = app.sim.player.body.velocity.z = 0;
          app.sim.player.updateHitboxes();
          return true;
        },
        /** Points the camera at a bot's head or chest. */
        aimAtBot(id: number, part: 'head' | 'body' = 'body') {
          const sim = app.sim;
          const bot = sim?.botManager.byId(id);
          if (!sim || !bot) return false;
          const eye = sim.player.eyePosition({ x: 0, y: 0, z: 0 });
          const target = {
            x: bot.position.x,
            y: part === 'head' ? (bot.headBox.minY + bot.headBox.maxY) / 2 : (bot.bodyBox.minY + bot.bodyBox.maxY) / 2,
            z: bot.position.z,
          };
          sim.player.yaw = yawTowards(eye, target);
          sim.player.pitch = pitchTowards(eye, target);
          sim.player.recoilOffset = 0;
          return true;
        },
        moveBot(id: number, x: number, z: number) {
          const bot = app.sim?.botManager.byId(id);
          if (!bot) return false;
          bot.body.position.x = x;
          bot.body.position.z = z;
          bot.updateHitboxes();
          return true;
        },
        freezeBots(frozen: boolean) {
          if (app.sim) app.sim.botsFrozen = frozen;
          return Boolean(app.sim);
        },
        setTimeRemaining(seconds: number) {
          app.sim?.round.setTimeRemaining(seconds);
          return Boolean(app.sim);
        },
        lineOfSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
          return app.sim ? app.sim.world.segmentClear(ax, ay, az, bx, by, bz) : null;
        },
        botCountOptions: [...BOT_COUNT_OPTIONS],
      }
    : null;
  (window as unknown as { __strikezone: unknown }).__strikezone = {
    version: '0.1.0',
    testMode: app.testMode,
    getState: () => snapshotState(app),
    actions,
  };
}
