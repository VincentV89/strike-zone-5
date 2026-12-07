import { afterEach, describe, expect, it } from 'vitest';
import { type FakeBrowser, installFakeBrowser } from '../helpers/fakeBrowser';

interface HookApi {
  testMode: boolean;
  getState(): { state: string };
  actions: Record<string, unknown> | null;
}

/**
 * Security regression (SEC-6): the mutating debug actions on `window.__strikezone` must only exist
 * when the app runs in test mode (`?test=1`). Read-only state stays available in both modes.
 */
describe('test hook gating', () => {
  let fake: FakeBrowser | null = null;
  const originalWarn = console.warn;

  afterEach(() => {
    console.warn = originalWarn;
    fake?.restore();
    fake = null;
  });

  async function boot(testMode: boolean | undefined): Promise<HookApi> {
    fake = installFakeBrowser(testMode ? '?test=1' : '');
    console.warn = () => undefined;
    const { GameApp } = await import('../../src/game/gameApp');
    const { installTestHooks } = await import('../../src/debug/testHooks');
    const options = testMode === undefined ? {} : { testMode };
    const app = new GameApp(fake.canvas as unknown as HTMLCanvasElement, fake.uiRoot as unknown as HTMLElement, options);
    installTestHooks(app);
    return (globalThis as unknown as { window: { __strikezone: HookApi } }).window.__strikezone;
  }

  it('exposes no mutating actions in normal play, but state stays readable', async () => {
    const api = await boot(false);
    expect(api.testMode).toBe(false);
    expect(api.actions).toBeNull();
    expect(() => JSON.stringify(api.getState())).not.toThrow();
  });

  it('defaults to normal play when no test-mode option is given', async () => {
    const api = await boot(undefined);
    expect(api.testMode).toBe(false);
    expect(api.actions).toBeNull();
  });

  it('enables the mutating actions only in test mode', async () => {
    const api = await boot(true);
    expect(api.testMode).toBe(true);
    expect(api.actions).not.toBeNull();
    for (const name of ['configure', 'teleport', 'aimAtBot', 'freezeBots', 'setTimeRemaining']) {
      expect(typeof api.actions?.[name]).toBe('function');
    }
  });
});
