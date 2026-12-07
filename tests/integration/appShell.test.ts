import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type FakeBrowser, type FakeElement, installFakeBrowser } from '../helpers/fakeBrowser';
import type { GameApp } from '../../src/game/gameApp';

/**
 * Drives the real application shell (menus, HUD, renderer glue, input, round flow) inside a
 * fake DOM/WebGL environment to catch wiring and runtime errors without a browser.
 */
describe('application shell (fake DOM + WebGL2)', () => {
  let fake: FakeBrowser;
  let app: GameApp;
  const errors: unknown[] = [];
  const originalError = console.error;
  const originalWarn = console.warn;

  const ui = (id: string): FakeElement => {
    const node = fake.uiRoot.byTestId(id);
    if (!node) throw new Error(`missing data-testid=${id}`);
    return node;
  };
  const visible = (id: string): boolean => {
    let node: FakeElement | null = ui(id);
    while (node) {
      if (node.classList.contains('hidden')) return false;
      node = node.parent;
    }
    return true;
  };
  const pump = async (frames: number): Promise<void> => {
    for (let i = 0; i < frames; i++) {
      fake.frame();
      await Promise.resolve();
      await Promise.resolve();
    }
  };

  beforeAll(async () => {
    fake = installFakeBrowser('?test=1');
    console.error = (...args: unknown[]) => errors.push(args);
    console.warn = () => undefined;
    const { GameApp } = await import('../../src/game/gameApp');
    const { installTestHooks } = await import('../../src/debug/testHooks');
    app = new GameApp(fake.canvas as unknown as HTMLCanvasElement, fake.uiRoot as unknown as HTMLElement, { testMode: true });
    installTestHooks(app);
    app.start();
    await pump(2);
  });

  afterAll(() => {
    console.error = originalError;
    console.warn = originalWarn;
    fake.restore();
  });

  it('shows the main menu with every spec option', () => {
    expect(visible('main-menu')).toBe(true);
    for (const id of ['menu-play', 'menu-select-map', 'menu-bot-count', 'menu-difficulty', 'menu-settings', 'menu-controls', 'menu-about']) {
      expect(visible(id)).toBe(true);
    }
  });

  it('sub-menus change the configuration and Back returns to the menu', () => {
    ui('menu-select-map').click();
    expect(visible('panel-map')).toBe(true);
    ui('map-option-warehouse').click();
    ui('panel-map-back').click();
    expect(ui('summary-map').textContent).toBe('Industrial Warehouse');
    ui('menu-bot-count').click();
    ui('bot-count-option-3').click();
    ui('panel-bots-back').click();
    expect(ui('summary-bots').textContent).toBe('3');
    ui('menu-difficulty').click();
    ui('difficulty-option-hard').click();
    ui('panel-difficulty-back').click();
    expect(app.settings.difficulty).toBe('hard');
    ui('menu-controls').click();
    expect(ui('controls-list').textContent).toContain('Reload');
    ui('panel-controls-back').click();
    ui('menu-history').click();
    ui('panel-history-back').click();
    expect(visible('menu-play')).toBe(true);
  });

  it('settings sliders update and persist', () => {
    ui('menu-settings').click();
    const fov = ui('settings-fov');
    fov.value = '100';
    fov.dispatch('input');
    const quality = ui('settings-graphicsQuality');
    quality.value = 'high';
    quality.dispatch('change');
    ui('panel-settings-back').click();
    expect(app.settings.fov).toBe(100);
    expect(app.settings.graphicsQuality).toBe('high');
    const stored = JSON.parse(String((globalThis as unknown as { localStorage: Storage }).localStorage.getItem('strikezone.settings.v1')));
    expect(stored.fov).toBe(100);
  });

  it('Play loads the map behind a loading screen, then the HUD reflects live state', async () => {
    ui('menu-play').click();
    expect(app.state).toBe('loading');
    await pump(12);
    expect(app.state).toBe('playing');
    expect(visible('hud')).toBe(true);
    await pump(60 * 4);
    expect(app.sim!.round.phase).toBe('live');
    expect(app.sim!.bots.length).toBe(3);
    expect(ui('hud-enemies').textContent).toBe('3/3');
    expect(ui('hud-health').textContent).toBe(String(Math.ceil(app.sim!.player.health)));
    expect(ui('hud-ammo-mag').textContent).toBe('30');
  });

  it('mouse fire consumes ammo and the HUD updates; R reloads', async () => {
    app.sim!.botsFrozen = true;
    fake.canvas.dispatch('mousedown', { button: 0 });
    await pump(20);
    fake.windowEvent('mouseup', { button: 0 });
    await pump(1);
    const mag = app.sim!.player.inventory.current.magazine;
    expect(mag).toBeLessThan(30);
    expect(ui('hud-ammo-mag').textContent).toBe(String(mag));
    fake.windowEvent('keydown', { code: 'KeyR' });
    fake.windowEvent('keyup', { code: 'KeyR' });
    await pump(60 * 3);
    expect(app.sim!.player.inventory.current.magazine).toBe(30);
  });

  it('keyboard movement and weapon switching work', async () => {
    const z0 = app.sim!.player.position.z;
    fake.windowEvent('keydown', { code: 'KeyW' });
    await pump(30);
    fake.windowEvent('keyup', { code: 'KeyW' });
    expect(Math.abs(app.sim!.player.position.z - z0)).toBeGreaterThan(1);
    fake.windowEvent('keydown', { code: 'Digit3' });
    fake.windowEvent('keyup', { code: 'Digit3' });
    await pump(2);
    expect(app.sim!.player.inventory.currentId).toBe('sniper');
    expect(ui('hud-weapon').textContent).toContain('Sniper');
  });

  it('pause freezes the round and resume continues it', async () => {
    fake.windowEvent('keydown', { code: 'KeyP' });
    expect(app.state).toBe('paused');
    expect(visible('pause-menu')).toBe(true);
    const t = app.sim!.round.timeRemaining;
    await pump(60);
    expect(app.sim!.round.timeRemaining).toBe(t);
    ui('pause-resume').click();
    await pump(60);
    expect(app.sim!.round.timeRemaining).toBeLessThan(t);
  });

  it('timer expiry shows the Defeat screen; Play Again starts a fresh round', async () => {
    app.sim!.round.setTimeRemaining(0.5);
    await pump(60 * 3);
    expect(app.state).toBe('ended');
    expect(visible('end-screen')).toBe(true);
    expect(ui('end-result').textContent).toBe('DEFEAT');
    expect(ui('end-reason').textContent).toBe('Time Expired');
    expect(app.session.roundsLost).toBe(1);
    ui('end-play-again').click();
    await pump(12);
    expect(app.state).toBe('playing');
    expect(app.sim!.player.inventory.current.magazine).toBe(30);
    expect(app.sim!.round.timeRemaining).toBe(app.settings.roundDuration);
  });

  it('ten consecutive restarts do not grow the DOM', async () => {
    const count = (): number => [...fake.uiRoot.descendants()].length;
    const restart = async (): Promise<void> => {
      fake.windowEvent('keydown', { code: 'KeyP' });
      ui('pause-restart').click();
      await pump(12);
      app.sim!.botsFrozen = true;
      fake.canvas.dispatch('mousedown', { button: 0 });
      await pump(8);
      fake.windowEvent('mouseup', { button: 0 });
    };
    await restart();
    const baseline = count();
    for (let i = 0; i < 10; i++) await restart();
    expect(app.state).toBe('playing');
    expect(count()).toBeLessThanOrEqual(baseline + 5);
  });

  it('exposes a JSON test API and returns to the main menu', async () => {
    const api = (globalThis as unknown as { window: { __strikezone: { getState(): { bots: unknown[]; round: { botCount: number } } } } }).window.__strikezone;
    const snapshot = api.getState();
    expect(snapshot.bots.length).toBe(3);
    expect(snapshot.round.botCount).toBe(3);
    expect(() => JSON.stringify(snapshot)).not.toThrow();
    fake.windowEvent('keydown', { code: 'KeyP' });
    ui('pause-main-menu').click();
    await pump(2);
    expect(app.state).toBe('menu');
    expect(app.sim).toBeNull();
    expect(visible('main-menu')).toBe(true);
  });

  it('logged no errors and issued draw calls', () => {
    const gl = (fake.canvas.getContext('webgl2') as { __calls: { draws: number } }).__calls;
    expect(gl.draws).toBeGreaterThan(100);
    expect(errors).toEqual([]);
  });
});
