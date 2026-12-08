import { cmd, expect, openGame, snap, startRound, test } from './support';

test.describe('main menu and settings', () => {
  test('shows every SPEC option and each one works', async ({ page }) => {
    await openGame(page);
    for (const id of [
      'menu-play',
      'menu-select-map',
      'menu-bots',
      'menu-difficulty',
      'menu-settings',
      'menu-controls',
      'menu-about',
    ]) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    await page.getByTestId('menu-select-map').click();
    await page.getByTestId('map-option-warehouse').click();
    await expect(page.getByTestId('map-option-warehouse')).toHaveClass(/selected/);
    await page.getByTestId('panel-back').click();
    await expect(page.getByTestId('summary-map')).toHaveText('Industrial Warehouse');

    await page.getByTestId('menu-bots').click();
    for (const n of [1, 2, 3, 5, 8, 10, 15, 20])
      await expect(page.getByTestId(`bots-option-${n}`)).toBeVisible();
    await page.getByTestId('bots-option-8').click();
    await page.getByTestId('panel-back').click();
    await expect(page.getByTestId('summary-bots')).toHaveText('8');

    await page.getByTestId('menu-difficulty').click();
    await page.getByTestId('difficulty-option-hard').click();
    await page.getByTestId('panel-back').click();
    await expect(page.getByTestId('summary-difficulty')).toHaveText('Hard');

    await page.getByTestId('menu-controls').click();
    const controls = page.getByTestId('controls-list');
    for (const text of [
      'W / A / S / D',
      'Right mouse',
      'Shift',
      'Space',
      'Tab',
      'Esc',
      'mouse wheel',
    ])
      await expect(controls).toContainText(text);
    await page.getByTestId('panel-back').click();

    await page.getByTestId('menu-about').click();
    await expect(page.getByTestId('about-text')).toContainText('StrikeZone');
    await expect(page.getByTestId('about-text')).toContainText('version');
    await expect(page.getByTestId('about-text')).toContainText('original');
    await page.getByTestId('panel-back').click();

    await page.getByTestId('menu-play').click();
    await expect(page.getByTestId('loading-screen')).toBeVisible();
    await expect(page.getByTestId('click-to-play')).toBeVisible({ timeout: 60_000 });
    const s = await snap(page);
    expect(s.sim.config).toMatchObject({ map: 'warehouse', botCount: 8, difficulty: 'hard' });
    expect(s.sim.aliveBots).toBe(8);
  });

  test('settings persist across a reload', async ({ page }) => {
    await openGame(page);
    await page.getByTestId('menu-settings').click();
    await page.getByTestId('setting-mouseSensitivity').fill('2.5');
    await page.getByTestId('setting-masterVolume').fill('35');
    await page.getByTestId('setting-sfxVolume').fill('60');
    await page.getByTestId('setting-fov').fill('100');
    await page.getByTestId('setting-roundDuration').fill('60');
    await page.getByTestId('setting-graphicsQuality').selectOption('low');
    await page.reload();
    const s = await snap(page);
    expect(s.settings).toMatchObject({
      mouseSensitivity: 2.5,
      masterVolume: 35,
      sfxVolume: 60,
      fov: 100,
      roundDuration: 60,
      graphicsQuality: 'low',
    });
  });

  test('malformed or invalid stored settings fall back to defaults without errors', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem('strikezone.settings.v1', '{"botCount": 7, "fov": "wide"');
        sessionStorage.setItem('seeded', '1');
      }
    });
    await openGame(page);
    expect((await snap(page)).settings).toMatchObject({
      botCount: 5,
      fov: 90,
      difficulty: 'normal',
      map: 'desert',
    });
    await page.evaluate(() =>
      localStorage.setItem('strikezone.settings.v1', JSON.stringify({ botCount: 7 })),
    );
    await page.reload();
    expect((await snap(page)).settings.botCount).toBe(5);
  });

  test('configuration changes between rounds need no page reload', async ({ page }) => {
    await openGame(page);
    const navs = await page.evaluate(() => performance.getEntriesByType('navigation').length);
    await startRound(page, { map: 'desert', bots: 1, difficulty: 'easy', duration: 60 });
    await cmd(page, 'skipCountdown');
    await cmd(page, 'setBotPerception', false);
    await cmd(page, 'advance', 61);
    await expect(page.getByTestId('results-screen')).toBeVisible();
    await page.getByTestId('results-main-menu').click();
    await page.getByTestId('menu-select-map').click();
    await page.getByTestId('map-option-warehouse').click();
    await page.getByTestId('panel-back').click();
    await page.getByTestId('menu-bots').click();
    await page.getByTestId('bots-option-3').click();
    await page.getByTestId('panel-back').click();
    await page.getByTestId('menu-difficulty').click();
    await page.getByTestId('difficulty-option-hard').click();
    await page.getByTestId('panel-back').click();
    await page.getByTestId('menu-play').click();
    await expect(page.getByTestId('click-to-play')).toBeVisible({ timeout: 60_000 });
    const s = await snap(page);
    expect(s.sim.config).toMatchObject({ map: 'warehouse', botCount: 3, difficulty: 'hard' });
    expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(navs);
  });

  test('without ?test=1 the test hook is not exposed', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('main-menu')).toBeVisible();
    expect(await page.evaluate(() => typeof window.__STRIKEZONE__)).toBe('undefined');
  });

  test('a browser without WebGL 2 gets a clear message instead of a blank page', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...rest: unknown[]
      ) {
        if (type === 'webgl2') return null;
        return (original as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof HTMLCanvasElement.prototype.getContext;
    });
    await page.goto('/');
    await expect(page.getByTestId('unsupported-browser')).toBeVisible();
    await expect(page.getByTestId('unsupported-browser')).toContainText('WebGL 2');
  });
});
