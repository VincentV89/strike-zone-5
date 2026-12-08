import { expect, test as base, type Page } from '@playwright/test';
import type { StrikeZoneHookSnapshot, StrikeZoneTestApi } from '../../src/testing/testHooks';

declare global {
  interface Window {
    __STRIKEZONE__?: StrikeZoneTestApi;
  }
}

export type Snap = StrikeZoneHookSnapshot;
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Test fixture that fails any test producing console errors or uncaught page errors. */
export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
      });
      page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
      await use(errors);
      expect(errors, 'console / page errors').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export async function openGame(page: Page, query = 'test=1'): Promise<void> {
  await page.goto(`/?${query}`);
  await expect(page.getByTestId('main-menu')).toBeVisible();
}

export async function snap(page: Page): Promise<Snap> {
  return page.evaluate(() => {
    const api = window.__STRIKEZONE__;
    if (!api) throw new Error('test hook missing (open the page with ?test=1)');
    return api.snapshot();
  });
}

export interface RoundOptions {
  map?: 'desert' | 'warehouse';
  bots?: number;
  difficulty?: 'easy' | 'normal' | 'hard';
  duration?: number;
  seed?: number;
}

/** Starts a round through the real loading pipeline, then grants (virtual) pointer lock. */
export async function startRound(page: Page, opts: RoundOptions = {}, lock = true): Promise<Snap> {
  await page.evaluate((o) => window.__STRIKEZONE__?.cmd.startRound(o), opts);
  await expect(page.getByTestId('click-to-play')).toBeVisible();
  if (lock) {
    await page.evaluate(() => window.__STRIKEZONE__?.cmd.lockPointer());
    await expect.poll(async () => (await snap(page)).screen).toBe('playing');
  }
  return snap(page);
}

export async function cmd<K extends keyof StrikeZoneTestApi['cmd']>(
  page: Page,
  name: K,
  ...args: Parameters<StrikeZoneTestApi['cmd'][K]>
): Promise<void> {
  await page.evaluate(
    ([n, a]) => {
      const api = window.__STRIKEZONE__;
      if (!api) throw new Error('test hook missing');
      const fn = api.cmd[n as keyof typeof api.cmd] as (...x: unknown[]) => unknown;
      return Promise.resolve(fn(...(a as unknown[]))).then(() => undefined);
    },
    [name, args] as const,
  );
}

export async function skipCountdown(page: Page): Promise<void> {
  await cmd(page, 'skipCountdown');
  await cmd(page, 'advance', 1 / 30);
}

/**
 * Turns the view to face `target` by dispatching real mousemove events (chunked like a real
 * mouse), then advances one simulation step so the look input is consumed.
 */
export async function aimAt(page: Page, target: Vec3): Promise<void> {
  const s = await snap(page);
  const p = s.sim.player;
  const eye = { x: p.pos.x, y: p.pos.y + p.eyeHeight, z: p.pos.z };
  const dx = target.x - eye.x;
  const dy = target.y - eye.y;
  const dz = target.z - eye.z;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.atan2(dy, Math.hypot(dx, dz));
  let dYaw = yaw - p.yaw;
  while (dYaw > Math.PI) dYaw -= 2 * Math.PI;
  while (dYaw < -Math.PI) dYaw += 2 * Math.PI;
  const k = 0.0022 * s.settings.mouseSensitivity;
  const recoil = (s.sim.weapon.recoil * Math.PI) / 180;
  const px = -dYaw / k;
  const py = -(pitch - recoil - p.pitch) / k;
  const chunks = Math.max(1, Math.ceil(Math.max(Math.abs(px), Math.abs(py)) / 400));
  for (let i = 0; i < chunks; i++) await cmd(page, 'mouseMove', px / chunks, py / chunks);
  await cmd(page, 'advance', 1 / 60);
}

export async function fireOnce(page: Page): Promise<void> {
  await cmd(page, 'mouseButton', 0, true);
  await cmd(page, 'advance', 1 / 60);
  await cmd(page, 'mouseButton', 0, false);
  await cmd(page, 'advance', 0.2);
}

export async function holdKey(page: Page, code: string, seconds: number): Promise<void> {
  await cmd(page, 'key', code, true);
  await cmd(page, 'advance', seconds);
  await cmd(page, 'key', code, false);
  await cmd(page, 'advance', 1 / 60);
}

/** Puts bot-1 10 m in front of the player on open desert ground, frozen in place. */
export async function stageBotInFront(page: Page, id = 'bot-1', distance = 10): Promise<Vec3> {
  const player = { x: 25, y: 0, z: -40 };
  const bot = { x: 25, y: 0, z: -40 + distance };
  await cmd(page, 'teleportPlayer', player.x, player.y, player.z, 0, 0);
  await cmd(page, 'placeBot', id, bot.x, bot.y, bot.z, 0);
  await cmd(page, 'holdBotPosition', id, true);
  return bot;
}
