import { expect, test } from '@playwright/test';
import { action, openGame, startRound, state, trackErrors, waitSeconds } from './helpers';

test.describe('StrikeZone gameplay (spec §13 checklist)', () => {
  test('@smoke app loads, menu renders and the 3D canvas initialises without errors', async ({ page }) => {
    const errors = trackErrors(page);
    await openGame(page, '');
    for (const id of ['menu-play', 'menu-select-map', 'menu-bot-count', 'menu-difficulty', 'menu-settings', 'menu-controls', 'menu-about']) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    await page.getByTestId('menu-controls').click();
    await expect(page.getByTestId('controls-list')).toContainText('Reload');
    await page.getByTestId('panel-controls-back').click();
    await expect(page.getByTestId('menu-play')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('menus change map, bot count, difficulty and settings; settings persist across reload', async ({ page }) => {
    await openGame(page);
    await page.getByTestId('menu-select-map').click();
    await page.getByTestId('map-option-warehouse').click();
    await page.getByTestId('panel-map-back').click();
    await page.getByTestId('menu-bot-count').click();
    await page.getByTestId('bot-count-option-10').click();
    await page.getByTestId('panel-bots-back').click();
    await page.getByTestId('menu-difficulty').click();
    await page.getByTestId('difficulty-option-hard').click();
    await page.getByTestId('panel-difficulty-back').click();
    await page.getByTestId('menu-settings').click();
    await page.getByTestId('settings-fov').fill('95');
    await page.getByTestId('settings-graphicsQuality').selectOption('low');
    await page.getByTestId('panel-settings-back').click();
    await expect(page.getByTestId('summary-map')).toHaveText('Industrial Warehouse');
    await expect(page.getByTestId('summary-bots')).toHaveText('10');
    await page.reload();
    await expect(page.getByTestId('summary-difficulty')).toHaveText('Hard');
    const s = await state(page);
    expect(s.settings.fov).toBe(95);
    expect(s.settings.graphicsQuality).toBe('low');
  });

  test('WASD moves, walls block, jumping obeys gravity, mouse turns the camera', async ({ page }) => {
    const errors = trackErrors(page);
    await openGame(page);
    await startRound(page, { map: 'desert', botCount: 1, difficulty: 'easy' });
    await action(page, 'freezeBots', true);
    const before = (await state(page)).player!.position;
    await page.keyboard.down('KeyW');
    await waitSeconds(page, 1);
    await page.keyboard.up('KeyW');
    const after = (await state(page)).player!.position;
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(2);

    // Walk into the south perimeter wall.
    await action(page, 'teleport', 0, 0, 37);
    await action(page, 'setLook', Math.PI, 0);
    await page.keyboard.down('KeyW');
    await waitSeconds(page, 1.5);
    await page.keyboard.up('KeyW');
    expect((await state(page)).player!.position.z).toBeLessThanOrEqual(40 - 0.3 + 0.01);

    await page.keyboard.press('Space');
    await waitSeconds(page, 0.2);
    expect((await state(page)).player!.position.y).toBeGreaterThan(0.3);
    await waitSeconds(page, 1);
    expect((await state(page)).player!.position.y).toBeLessThan(0.01);

    const yaw0 = (await state(page)).player!.yaw;
    const canvas = page.getByTestId('game-canvas');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width / 2 + 200, box.y + box.height / 2, { steps: 10 });
    expect((await state(page)).player!.yaw).not.toBeCloseTo(yaw0, 2);
    expect(errors).toEqual([]);
  });

  test('weapons fire, consume ammo, reload and switch; shots damage and headshot bots', async ({ page }) => {
    await openGame(page);
    await startRound(page, { map: 'desert', botCount: 2, difficulty: 'easy' });
    await action(page, 'freezeBots', true);
    const s0 = await state(page);
    const [bot] = s0.bots;
    await action(page, 'moveBot', bot!.id, s0.player!.position.x, s0.player!.position.z - 8);
    await action(page, 'aimAtBot', bot!.id, 'body');
    const canvas = page.getByTestId('game-canvas');
    await canvas.click();
    await page.mouse.down();
    await waitSeconds(page, 0.05);
    await page.mouse.up();
    const s1 = await state(page);
    expect(s1.player!.magazine).toBeLessThan(30);
    expect(s1.bots.find((b) => b.id === bot!.id)!.health).toBeLessThan(100);
    await expect(page.getByTestId('hud-ammo-mag')).toHaveText(String(s1.player!.magazine));

    await action(page, 'aimAtBot', bot!.id, 'head');
    await page.mouse.down();
    await waitSeconds(page, 0.05);
    await page.mouse.up();
    expect((await state(page)).round!.stats.headshots).toBeGreaterThanOrEqual(1);

    await page.keyboard.press('KeyR');
    await waitSeconds(page, 2.8);
    expect((await state(page)).player!.magazine).toBe(30);

    await page.keyboard.press('Digit2');
    expect((await state(page)).player!.weapon).toBe('pistol');
    await page.keyboard.press('Digit3');
    expect((await state(page)).player!.weapon).toBe('sniper');
    await expect(page.getByTestId('hud-weapon')).toContainText('Sniper');
  });

  test('killing every bot shows Victory and the remaining counter updates; Play Again resets', async ({ page }) => {
    await openGame(page);
    await startRound(page, { map: 'warehouse', botCount: 1, difficulty: 'easy' });
    await action(page, 'freezeBots', true);
    const s = await state(page);
    const bot = s.bots[0]!;
    await action(page, 'moveBot', bot.id, s.player!.position.x, s.player!.position.z - 6);
    await expect(page.getByTestId('hud-enemies')).toHaveText('1/1');
    for (let i = 0; i < 10 && (await state(page)).round!.botsRemaining > 0; i++) {
      await action(page, 'aimAtBot', bot.id, 'head');
      await page.mouse.down();
      await waitSeconds(page, 0.12);
      await page.mouse.up();
    }
    await expect(page.getByTestId('hud-enemies')).toHaveText('0/1');
    await expect(page.getByTestId('end-screen')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('end-result')).toHaveText('VICTORY');
    await expect(page.getByTestId('stat-kills')).toHaveText('1');
    await page.getByTestId('end-play-again').click();
    await page.waitForFunction(() => (window as never as { __strikezone: { getState(): { round: { phase: string } | null } } }).__strikezone.getState().round?.phase === 'live');
    const fresh = await state(page);
    expect(fresh.player!.health).toBe(100);
    expect(fresh.player!.magazine).toBe(30);
    expect(fresh.round!.botsRemaining).toBe(1);
    expect(fresh.session.roundsWon).toBe(1);
  });

  test('timer expiry ends the round as Defeat (Time Expired)', async ({ page }) => {
    await openGame(page);
    await startRound(page, { map: 'desert', botCount: 3, roundDuration: 60 });
    await action(page, 'freezeBots', true);
    await action(page, 'setTimeRemaining', 1);
    await expect(page.getByTestId('end-screen')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('end-result')).toHaveText('DEFEAT');
    await expect(page.getByTestId('end-reason')).toHaveText('Time Expired');
  });

  test('pause menu freezes the simulation and resumes', async ({ page }) => {
    await openGame(page);
    await startRound(page, { map: 'desert', botCount: 2 });
    await page.keyboard.press('KeyP');
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    const t0 = (await state(page)).round!.timeRemaining;
    await waitSeconds(page, 1);
    expect((await state(page)).round!.timeRemaining).toBeCloseTo(t0, 3);
    await page.getByTestId('pause-resume').click();
    await waitSeconds(page, 1);
    expect((await state(page)).round!.timeRemaining).toBeLessThan(t0);
    await page.keyboard.press('KeyP');
    await page.getByTestId('pause-main-menu').click();
    await expect(page.getByTestId('main-menu')).toBeVisible();
  });

  for (const [map, count] of [
    ['desert', 1],
    ['desert', 5],
    ['warehouse', 10],
    ['desert', 20],
    ['warehouse', 20],
  ] as const) {
    test(`${map} with ${count} bots: exact spawn count, bots navigate and engage, no errors`, async ({ page }) => {
      const errors = trackErrors(page);
      await openGame(page);
      await startRound(page, { map, botCount: count, difficulty: 'normal', roundDuration: 300 });
      const s0 = await state(page);
      expect(s0.bots.length).toBe(count);
      await expect(page.getByTestId('hud-enemies')).toHaveText(`${count}/${count}`);
      await waitSeconds(page, 25);
      const s1 = await state(page);
      const moved = s1.bots.some((b, i) => Math.hypot(b.position.x - s0.bots[i]!.position.x, b.position.z - s0.bots[i]!.position.z) > 3);
      expect(moved).toBe(true);
      expect(Math.max(...s1.bots.map((b) => b.maxStuckDuration))).toBeLessThan(5);
      test.info().annotations.push({ type: 'fps', description: `${map}/${count} bots: median ${s1.fps} fps, max frame ${s1.maxFrameMs} ms` });
      expect(errors).toEqual([]);
    });
  }

  test('bots legitimately find and damage an idle player', async ({ page }) => {
    await openGame(page);
    await startRound(page, { map: 'warehouse', botCount: 5, difficulty: 'hard', roundDuration: 300 });
    await page.waitForFunction(
      () => ((window as never as { __strikezone: { getState(): { player: { health: number; armor: number } } } }).__strikezone.getState().player.armor < 100),
      undefined,
      { timeout: 120_000 },
    );
    const s = await state(page);
    expect(s.bots.some((b) => b.shotsFired > 0)).toBe(true);
    await expect(page.getByTestId('hud-armor')).not.toHaveText('100');
  });
});
