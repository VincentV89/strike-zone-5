import { expect, type Page } from '@playwright/test';

export interface GameState {
  appState: string;
  fps: number;
  maxFrameMs: number;
  settings: Record<string, unknown>;
  session: { roundsWon: number; roundsLost: number };
  round: null | {
    map: string;
    difficulty: string;
    botCount: number;
    phase: string;
    outcome: string | null;
    reason: string | null;
    timeRemaining: number;
    botsRemaining: number;
    stats: Record<string, number>;
  };
  player: null | {
    position: { x: number; y: number; z: number };
    onGround: boolean;
    yaw: number;
    pitch: number;
    health: number;
    armor: number;
    alive: boolean;
    weapon: string;
    magazine: number;
    reserve: number;
    reloading: boolean;
    scoped: boolean;
  };
  bots: Array<{ id: number; state: string; alive: boolean; health: number; position: { x: number; y: number; z: number }; visitedStates: string[]; maxStuckDuration: number; shotsFired: number; seesPlayer: boolean }>;
}

/** Collects uncaught errors and console errors for the "no critical errors" checks. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });
  return errors;
}

export async function openGame(page: Page, query = '?test=1'): Promise<void> {
  await page.goto(`/${query}`);
  await expect(page.getByTestId('main-menu')).toBeVisible();
  await page.waitForFunction(() => (window as unknown as { __strikezone?: unknown }).__strikezone !== undefined);
}

export async function state(page: Page): Promise<GameState> {
  return page.evaluate(() => (window as unknown as { __strikezone: { getState(): GameState } }).__strikezone.getState());
}

export async function action<T>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    ({ name, args }) => {
      const api = (window as unknown as { __strikezone: { actions: Record<string, (...a: unknown[]) => unknown> } }).__strikezone;
      return api.actions[name]!(...args) as T;
    },
    { name, args },
  );
}

export async function startRound(page: Page, options: { map?: string; difficulty?: string; botCount?: number; roundDuration?: number } = {}): Promise<void> {
  await action(page, 'configure', options);
  await page.getByTestId('menu-play').click();
  await expect(page.getByTestId('hud')).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(
    () => (window as unknown as { __strikezone: { getState(): GameState } }).__strikezone.getState().round?.phase === 'live',
    undefined,
    { timeout: 30_000 },
  );
}

export async function waitSeconds(page: Page, seconds: number): Promise<void> {
  await page.waitForTimeout(seconds * 1000);
}
