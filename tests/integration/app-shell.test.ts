// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * App-shell integration: runs the real App (menus, loading pipeline, map/bot/viewmodel scene
 * construction, HUD, pause, results, test hook) in a DOM emulator. Only the WebGL renderer and
 * the 2D canvas context are replaced by recording fakes, because Node has no GPU. Browser-level
 * behaviour (real rendering, pointer lock, audio output) is covered by the Playwright suite.
 */

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    domElement: HTMLCanvasElement;
    shadowMap = { enabled: false, type: 0 };
    info = { autoReset: true, render: { calls: 0, triangles: 0 }, reset: () => undefined };
    outputColorSpace = '';
    toneMapping = 0;
    toneMappingExposure = 1;
    autoClear = true;
    private pixelRatio = 1;
    renders = 0;
    constructor(opts: { canvas: HTMLCanvasElement }) {
      this.domElement = opts.canvas;
    }
    getContext() {
      return {
        getExtension: () => null,
        getParameter: () => 'FakeGL (test double)',
        RENDERER: 0x1f01,
      };
    }
    setPixelRatio(r: number) {
      this.pixelRatio = r;
    }
    getPixelRatio() {
      return this.pixelRatio;
    }
    setSize() {}
    compile() {}
    clear() {}
    clearDepth() {}
    render(scene: import('three').Object3D) {
      let meshes = 0;
      scene.traverseVisible((o) => {
        if ((o as import('three').Mesh).isMesh) meshes++;
      });
      this.info.render.calls += meshes;
      this.renders++;
    }
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

function fake2dContext(): CanvasRenderingContext2D {
  return new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, prop) => (prop in target ? target[prop] : () => undefined),
    set: (target, prop, value) => {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

type App = import('../../src/game/app').App;
let app: App;
const errors: unknown[] = [];

beforeAll(async () => {
  HTMLCanvasElement.prototype.getContext = function (type: string) {
    return type === '2d' ? fake2dContext() : null;
  } as never;
  window.requestAnimationFrame = ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(performance.now()), 0) as unknown as number) as never;
  vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args));
  document.body.innerHTML =
    '<div id="app"><canvas id="game-canvas"></canvas><div id="ui-root"></div></div>';
  const { App } = await import('../../src/game/app');
  const { installTestHooks } = await import('../../src/testing/testHooks');
  const { MemoryStorage } = await import('../../src/settings/settings');
  app = new App(
    document.getElementById('game-canvas') as HTMLCanvasElement,
    document.getElementById('ui-root') as HTMLElement,
    new MemoryStorage(),
    true,
  );
  installTestHooks(app);
  app.start();
});

afterAll(async () => {
  // Stop the app's endless frame loop and let its last queued frame drain, so no callback runs
  // after the DOM emulator is torn down (it would throw "requestAnimationFrame is not defined").
  window.requestAnimationFrame = (() => 0) as never;
  await new Promise((r) => setTimeout(r, 20));
  vi.restoreAllMocks();
});

const byTestId = (id: string) =>
  document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const api = () =>
  (window as unknown as { __STRIKEZONE__: import('../../src/testing/testHooks').StrikeZoneTestApi })
    .__STRIKEZONE__;

describe('App shell (DOM emulation)', () => {
  it('boots to a main menu exposing every option', () => {
    expect(app.screen).toBe('menu');
    for (const id of [
      'menu-play',
      'menu-select-map',
      'menu-bots',
      'menu-difficulty',
      'menu-settings',
      'menu-controls',
      'menu-about',
      'menu-history',
    ]) {
      expect(byTestId(id), id).not.toBeNull();
    }
    byTestId('menu-controls')?.click();
    expect(byTestId('controls-list')?.textContent).toContain('W / A / S / D');
    byTestId('panel-back')?.click();
    byTestId('menu-bots')?.click();
    byTestId('bots-option-3')?.click();
    expect(app.settings.botCount).toBe(3);
    byTestId('panel-back')?.click();
    expect(byTestId('summary-bots')?.textContent).toBe('3');
    byTestId('menu-settings')?.click();
    const fov = byTestId('setting-fov') as HTMLInputElement;
    fov.value = '100';
    fov.dispatchEvent(new Event('input'));
    expect(app.settings.fov).toBe(100);
    byTestId('panel-back')?.click();
  });

  it('runs the loading pipeline with monotonic progress, then waits for pointer lock', async () => {
    const t0 = performance.now();
    const loading = api().cmd.startRound({
      map: 'warehouse',
      bots: 5,
      difficulty: 'normal',
      duration: 120,
    });
    // The loading screen is shown synchronously and held for a minimum time, so it cannot flash
    // past before a player (or a browser test) sees it, even when the map loads in a few frames.
    expect(app.screen).toBe('loading');
    expect(byTestId('loading-screen')?.classList.contains('visible')).toBe(true);
    await loading;
    expect(performance.now() - t0).toBeGreaterThanOrEqual(790);
    expect(byTestId('loading-screen')?.classList.contains('visible')).toBe(false);
    const s = api().snapshot();
    expect(s.screen).toBe('ready');
    expect(s.loadingHistory[s.loadingHistory.length - 1]).toBe(100);
    for (let i = 1; i < s.loadingHistory.length; i++)
      expect(s.loadingHistory[i]).toBeGreaterThanOrEqual(s.loadingHistory[i - 1] as number);
    expect(s.sim.aliveBots).toBe(5);
    expect(s.sim.paused).toBe(true);
    expect(byTestId('click-to-play')?.classList.contains('visible')).toBe(true);
  });

  it('plays through real DOM input: lock, countdown, move, shoot, HUD updates', async () => {
    api().cmd.lockPointer();
    expect(app.screen).toBe('playing');
    api().cmd.skipCountdown();
    api().cmd.setGodMode(true);
    api().cmd.advance(0.1);
    api().cmd.teleportPlayer(0, 0, -20, 0, 0);
    const before = api().snapshot().sim.player.pos;
    api().cmd.key('KeyW', true);
    api().cmd.advance(1);
    api().cmd.key('KeyW', false);
    const after = api().snapshot().sim.player.pos;
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(4);
    api().cmd.mouseButton(0, true);
    api().cmd.advance(0.5);
    api().cmd.mouseButton(0, false);
    api().cmd.advance(0.1);
    await new Promise((r) => setTimeout(r, 30)); // let a frame render + HUD update
    const s = api().snapshot();
    expect(s.sim.stats.shotsFired).toBeGreaterThanOrEqual(4);
    expect(byTestId('hud-ammo-mag')?.textContent).toBe(String(s.sim.weapon.ammo.rifle.mag));
    expect(byTestId('hud-timer')?.textContent).toMatch(/^0[12]:[0-9]{2}$/);
    expect(s.render.drawCalls).toBeGreaterThan(5);
    expect(s.effects.impacts).toBeGreaterThan(0);
  });

  it('Escape pauses (virtual lock), Resume continues, settings apply', async () => {
    api().cmd.key('Escape', true);
    api().cmd.key('Escape', false);
    expect(app.screen).toBe('paused');
    const t = api().snapshot().sim.timeRemaining;
    await new Promise((r) => setTimeout(r, 50));
    expect(api().snapshot().sim.timeRemaining).toBe(t);
    byTestId('pause-settings')?.click();
    expect(byTestId('settings-panel')).not.toBeNull();
    byTestId('pause-settings-back')?.click();
    byTestId('pause-resume')?.click();
    expect(app.screen).toBe('playing');
  });

  it('a timed-out round shows the results screen, records history and returns to the menu', async () => {
    api().cmd.setBotPerception(false);
    api().cmd.advance(130);
    await new Promise((r) => setTimeout(r, 400));
    expect(app.screen).toBe('results');
    expect(byTestId('results-title')?.textContent).toBe('Defeat');
    expect(byTestId('results-reason')?.textContent).toBe('Time Expired');
    expect(app.history).toHaveLength(1);
    byTestId('results-main-menu')?.click();
    expect(app.screen).toBe('menu');
    byTestId('menu-history')?.click();
    expect(document.querySelectorAll('[data-testid="history-entry"]')).toHaveLength(1);
  });

  it('restarting via Play Again reuses the loaded map and resets the round', async () => {
    await api().cmd.startRound({ map: 'desert', bots: 2, duration: 60 });
    api().cmd.lockPointer();
    api().cmd.skipCountdown();
    api().cmd.setBotPerception(false);
    api().cmd.advance(61);
    await new Promise((r) => setTimeout(r, 400));
    expect(app.screen).toBe('results');
    const samplesBefore = api().snapshot().fps.samples;
    expect(samplesBefore).toBeGreaterThan(0);
    byTestId('results-play-again')?.click();
    // Frame-time sampling restarts with the round, so FPS stats never mix two rounds.
    expect(api().snapshot().fps.samples).toBe(0);
    await new Promise((r) => setTimeout(r, 20));
    const s = api().snapshot();
    expect(s.sim.phase).toBe('countdown');
    expect(s.sim.aliveBots).toBe(2);
    expect(s.sim.stats.shotsFired).toBe(0);
    expect(s.roundsStarted).toBe(3);
  });

  it('logged no console errors', () => {
    expect(errors).toEqual([]);
  });
});
