import {
  aimAt,
  cmd,
  expect,
  fireOnce,
  holdKey,
  openGame,
  skipCountdown,
  snap,
  stageBotInFront,
  startRound,
  test,
} from './support';

test.describe('core gameplay (SPEC §13)', () => {
  test.beforeEach(async ({ page }) => {
    await openGame(page);
  });

  test('loading shows real, monotonic progress and combat waits for it', async ({ page }) => {
    await page.getByTestId('menu-play').click();
    await expect(page.getByTestId('loading-screen')).toBeVisible();
    await expect(page.getByTestId('click-to-play')).toBeVisible({ timeout: 60_000 });
    const s = await snap(page);
    const h = s.loadingHistory;
    expect(h[h.length - 1]).toBe(100);
    for (let i = 1; i < h.length; i++)
      expect(h[i] as number).toBeGreaterThanOrEqual(h[i - 1] as number);
    expect(s.sim.phase).toBe('countdown');
    expect(s.sim.paused).toBe(true); // nothing runs until the player clicks in
  });

  test('scene renders a lit, shadowed map with the viewmodel and bots', async ({ page }) => {
    await startRound(page, { map: 'desert', bots: 5 });
    await page.waitForTimeout(1500);
    const s = await snap(page);
    expect(s.render.drawCalls).toBeGreaterThan(10);
    expect(s.render.shadowsEnabled).toBe(true);
    await page.screenshot({ path: 'test-results/desert-in-game.png' });
  });

  test('countdown freezes everything for 3 s, then the timer starts at the configured duration', async ({
    page,
  }) => {
    await startRound(page, { bots: 3, duration: 60 });
    const a = await snap(page);
    await cmd(page, 'key', 'KeyW', true);
    await cmd(page, 'mouseButton', 0, true);
    await cmd(page, 'advance', 2);
    const b = await snap(page);
    expect(b.sim.phase).toBe('countdown');
    expect(b.sim.timeRemaining).toBe(60);
    expect(b.sim.player.pos).toEqual(a.sim.player.pos);
    expect(b.sim.stats.shotsFired).toBe(0);
    expect(b.sim.bots.map((x) => x.pos)).toEqual(a.sim.bots.map((x) => x.pos));
    await cmd(page, 'key', 'KeyW', false);
    await cmd(page, 'mouseButton', 0, false);
    await cmd(page, 'advance', 1.2);
    const c = await snap(page);
    expect(c.sim.phase).toBe('combat');
    await expect(page.getByTestId('hud-timer')).toHaveText(/^0[01]:[0-9]{2}$/);
    expect(c.sim.timeRemaining).toBeLessThanOrEqual(60);
    expect(c.sim.timeRemaining).toBeGreaterThan(58);
  });

  test('WASD, sprint, jump, crouch and mouse look through real input events', async ({ page }) => {
    await startRound(page, { bots: 1 });
    await skipCountdown(page);
    await cmd(page, 'setBotPerception', false);
    await cmd(page, 'teleportPlayer', 25, 0, -40, 0, 0);
    const before = (await snap(page)).sim.player.pos;
    await holdKey(page, 'KeyW', 1);
    const after = (await snap(page)).sim.player.pos;
    const walked = Math.hypot(after.x - before.x, after.z - before.z);
    expect(walked).toBeGreaterThan(4);
    expect(walked).toBeLessThan(5.6);

    await cmd(page, 'key', 'ShiftLeft', true);
    await cmd(page, 'key', 'KeyW', true);
    await cmd(page, 'advance', 0.5);
    const sprint = (await snap(page)).sim.player;
    expect(Math.hypot(sprint.velocity.x, sprint.velocity.z)).toBeGreaterThanOrEqual(7);
    await cmd(page, 'key', 'KeyW', false);
    await cmd(page, 'key', 'ShiftLeft', false);
    await cmd(page, 'advance', 0.5);

    await cmd(page, 'key', 'Space', true);
    let apex = 0;
    for (let i = 0; i < 12; i++) {
      await cmd(page, 'advance', 0.05);
      apex = Math.max(apex, (await snap(page)).sim.player.pos.y);
    }
    await cmd(page, 'key', 'Space', false);
    expect(apex).toBeGreaterThanOrEqual(1.0);
    expect(apex).toBeLessThanOrEqual(1.3);
    await cmd(page, 'advance', 1);

    await cmd(page, 'key', 'KeyC', true);
    await cmd(page, 'advance', 0.5);
    expect((await snap(page)).sim.player.eyeHeight).toBeCloseTo(1.1, 1);
    await cmd(page, 'key', 'KeyC', false);
    await cmd(page, 'advance', 0.5);

    const yaw0 = (await snap(page)).sim.player.yaw;
    await cmd(page, 'mouseMove', 100, 0);
    await cmd(page, 'advance', 1 / 60);
    const yaw1 = (await snap(page)).sim.player.yaw;
    await cmd(page, 'setSettings', { mouseSensitivity: 2 });
    await cmd(page, 'mouseMove', 100, 0);
    await cmd(page, 'advance', 1 / 60);
    const yaw2 = (await snap(page)).sim.player.yaw;
    expect((yaw2 - yaw1) / (yaw1 - yaw0)).toBeCloseTo(2, 1);
  });

  test('cannot walk through walls', async ({ page }) => {
    await startRound(page, { bots: 1 });
    await skipCountdown(page);
    await cmd(page, 'setBotPerception', false);
    // Facing the Adobe House's solid south wall (z ≈ -11) from 3 m away.
    await cmd(page, 'teleportPlayer', -25, 0, -14, Math.PI, 0);
    await holdKey(page, 'KeyW', 3);
    const p = (await snap(page)).sim.player.pos;
    expect(p.z).toBeLessThan(-11 - 0.3);
  });

  test('rifle: full auto, reload, recoil, muzzle flash, impact, HUD ammo', async ({ page }) => {
    await startRound(page, { bots: 1 });
    await skipCountdown(page);
    await cmd(page, 'setBotPerception', false);
    await cmd(page, 'teleportPlayer', -25, 0, -14, Math.PI, 0); // looking at a wall
    await cmd(page, 'mouseButton', 0, true);
    await cmd(page, 'advance', 0.3);
    const firing = await snap(page);
    expect(firing.sim.weapon.recoil).toBeGreaterThan(0.5);
    await cmd(page, 'advance', 0.7);
    await cmd(page, 'mouseButton', 0, false);
    await cmd(page, 'advance', 1 / 60);
    const s = await snap(page);
    expect(s.sim.weapon.ammo.rifle.mag).toBeGreaterThanOrEqual(19);
    expect(s.sim.weapon.ammo.rifle.mag).toBeLessThanOrEqual(21);
    expect(s.effects.impacts).toBeGreaterThan(5);
    await expect(page.getByTestId('hud-ammo-mag')).toHaveText(String(s.sim.weapon.ammo.rifle.mag));
    await cmd(page, 'advance', 2);
    expect((await snap(page)).sim.weapon.recoil).toBeLessThan(0.2);
    await holdKey(page, 'KeyR', 0.1);
    await cmd(page, 'advance', 2.6);
    const r = await snap(page);
    expect(r.sim.weapon.ammo.rifle.mag).toBe(30);
    await expect(page.getByTestId('hud-ammo-reserve')).toHaveText(
      String(r.sim.weapon.ammo.rifle.reserve),
    );
  });

  test('weapon switching (1/2/3, wheel), pistol semi-auto, sniper scope FOV', async ({ page }) => {
    await startRound(page, { bots: 1 });
    await skipCountdown(page);
    await cmd(page, 'setBotPerception', false);
    await cmd(page, 'teleportPlayer', -25, 0, -14, Math.PI, 0);
    await holdKey(page, 'Digit2', 0.35);
    expect((await snap(page)).sim.weapon).toMatchObject({ current: 'pistol', state: 'ready' });
    await cmd(page, 'mouseButton', 0, true);
    await cmd(page, 'advance', 2);
    await cmd(page, 'mouseButton', 0, false);
    await cmd(page, 'advance', 1 / 60);
    expect((await snap(page)).sim.weapon.ammo.pistol.mag).toBe(14);
    await cmd(page, 'wheel', 100);
    await cmd(page, 'advance', 1);
    expect((await snap(page)).sim.weapon.current).toBe('sniper');
    await cmd(page, 'mouseButton', 2, true);
    await cmd(page, 'advance', 0.1);
    await page.waitForTimeout(200);
    const scoped = await snap(page);
    expect(scoped.sim.weapon.scoped).toBe(true);
    expect(scoped.render.horizontalFov).toBeLessThanOrEqual(30);
    await expect(page.getByTestId('hud-scope')).toBeVisible();
    await cmd(page, 'mouseButton', 2, false);
    await cmd(page, 'advance', 0.1);
    await page.waitForTimeout(200);
    expect((await snap(page)).render.horizontalFov).toBeGreaterThan(80);
    await holdKey(page, 'Digit1', 0.5);
    expect((await snap(page)).sim.weapon.current).toBe('rifle');
  });

  test('hitting a bot: hit marker, headshot marker, damage, kill feed, remaining enemies', async ({
    page,
  }) => {
    await startRound(page, { bots: 2, difficulty: 'easy' });
    await skipCountdown(page);
    await cmd(page, 'setGodMode', true);
    const bot = await stageBotInFront(page);
    await aimAt(page, { x: bot.x, y: 1.0, z: bot.z });
    await fireOnce(page);
    let s = await snap(page);
    expect(s.hud.hitMarkers).toBe(1);
    expect(s.sim.bots[0]?.health).toBe(75);
    expect(s.effects.hits).toBeGreaterThan(0);
    await aimAt(page, { x: bot.x, y: 1.64, z: bot.z });
    await fireOnce(page);
    s = await snap(page);
    expect(s.hud.headshotMarkers).toBe(1);
    expect(s.sim.bots[0]?.alive).toBe(false);
    expect(s.sim.stats.headshots).toBe(1);
    await expect(page.getByTestId('killfeed-entry')).toHaveCount(1);
    await expect(page.getByTestId('hud-enemies')).toHaveText('1');
    await expect(page.getByTestId('hud-kills')).toHaveText('1');
  });

  test('bot fire damages the player through the armor rule and shows a damage indicator', async ({
    page,
  }) => {
    await startRound(page, { bots: 1, difficulty: 'hard' });
    await skipCountdown(page);
    await cmd(page, 'teleportPlayer', 25, 0, -40, Math.PI, 0); // facing away from the bot
    await cmd(page, 'placeBot', 'bot-1', 25, 0, -28, 0);
    await cmd(page, 'holdBotPosition', 'bot-1', true);
    await expect
      .poll(async () => (await snap(page)).sim.player.health, { timeout: 30_000 })
      .toBeLessThan(100);
    const s = await snap(page);
    expect(100 - s.sim.player.health).toBeGreaterThanOrEqual(100 - s.sim.player.armor);
    expect(s.hud.damageIndicators).toBeGreaterThan(0);
  });

  test('pause (Esc) freezes timer and bots; resume, settings from pause and restart work', async ({
    page,
  }) => {
    await startRound(page, { bots: 3 });
    await skipCountdown(page);
    await cmd(page, 'advance', 1);
    await cmd(page, 'key', 'Escape', true);
    await cmd(page, 'key', 'Escape', false);
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    const a = await snap(page);
    expect(a.screen).toBe('paused');
    expect(a.pointerLocked).toBe(false);
    await page.waitForTimeout(2000);
    await cmd(page, 'advance', 5);
    const b = await snap(page);
    expect(b.sim.timeRemaining).toBe(a.sim.timeRemaining);
    expect(b.sim.bots.map((x) => x.pos)).toEqual(a.sim.bots.map((x) => x.pos));
    await page.getByTestId('pause-settings').click();
    await page.getByTestId('setting-fov').fill('100');
    await page.getByTestId('pause-settings-back').click();
    await page.getByTestId('pause-resume').click();
    await expect.poll(async () => (await snap(page)).screen).toBe('playing');
    await page.waitForTimeout(300);
    expect((await snap(page)).render.horizontalFov).toBeCloseTo(100, 0);
    // Restart round resets everything.
    await cmd(page, 'key', 'Escape', true);
    await cmd(page, 'key', 'Escape', false);
    await page.getByTestId('pause-restart').click();
    await expect.poll(async () => (await snap(page)).sim.phase).toBe('countdown');
    const r = await snap(page);
    expect(r.sim.aliveBots).toBe(3);
    expect(r.sim.player.health).toBe(100);
    expect(r.sim.stats.shotsFired).toBe(0);
  });

  test('victory, defeat and timeout each reach the matching end-of-round screen', async ({
    page,
  }) => {
    // Victory.
    await startRound(page, { bots: 1, difficulty: 'easy' });
    await skipCountdown(page);
    await cmd(page, 'setGodMode', true);
    const bot = await stageBotInFront(page);
    for (let i = 0; i < 3; i++) {
      await aimAt(page, { x: bot.x, y: 1.64, z: bot.z });
      await fireOnce(page);
    }
    await expect(page.getByTestId('results-screen')).toBeVisible();
    await expect(page.getByTestId('results-title')).toHaveText('Victory');
    const v = await snap(page);
    await expect(page.getByTestId('results-kills')).toHaveText(String(v.sim.stats.kills));
    await expect(page.getByTestId('results-headshots')).toHaveText(String(v.sim.stats.headshots));
    expect(v.sim.session.roundsWon).toBe(1);

    // Play Again (now on Hard) → Defeat by elimination.
    await cmd(page, 'setSettings', { difficulty: 'hard' });
    await page.getByTestId('results-play-again').click();
    await page.evaluate(() => window.__STRIKEZONE__?.cmd.lockPointer());
    await skipCountdown(page);
    await cmd(page, 'setGodMode', false);
    await cmd(page, 'teleportPlayer', 25, 0, -40, Math.PI, 0);
    await cmd(page, 'placeBot', 'bot-1', 25, 0, -28, 0);
    await cmd(page, 'holdBotPosition', 'bot-1', true);
    await expect(page.getByTestId('results-title')).toHaveText('Defeat', { timeout: 120_000 });
    await expect(page.getByTestId('results-reason')).toHaveText('You were eliminated');
    const d = await snap(page);
    expect(d.sim.session.roundsLost).toBe(1);
    expect(d.sim.stats.deaths).toBe(1);

    // Main menu → timeout.
    await page.getByTestId('results-main-menu').click();
    await startRound(page, { bots: 2, duration: 60 });
    await skipCountdown(page);
    await cmd(page, 'setBotPerception', false);
    await cmd(page, 'advance', 61);
    await expect(page.getByTestId('results-title')).toHaveText('Defeat');
    await expect(page.getByTestId('results-reason')).toHaveText('Time Expired');
    expect((await snap(page)).historyCount).toBe(3);
    await page.getByTestId('results-main-menu').click();
    await page.getByTestId('menu-history').click();
    await expect(page.getByTestId('history-entry')).toHaveCount(3);
  });

  test('radar only shows enemies that are visible or recently fired', async ({ page }) => {
    await startRound(page, { bots: 1 });
    await skipCountdown(page);
    await cmd(page, 'setBotPerception', false);
    await cmd(page, 'teleportPlayer', -5, 0, -10, Math.PI, 0);
    await cmd(page, 'placeBot', 'bot-1', -5, 0, -3, 0); // behind the courtyard wall
    await cmd(page, 'holdBotPosition', 'bot-1', true);
    await cmd(page, 'advance', 2.5);
    await page.waitForTimeout(200);
    expect((await snap(page)).sim.radar).toEqual([]);
    // Yaw π faces +Z, so the bot 10 m away at z = -30 is in front of the player and in view.
    await cmd(page, 'teleportPlayer', 25, 0, -40, Math.PI, 0);
    await cmd(page, 'placeBot', 'bot-1', 25, 0, -30, 0);
    await cmd(page, 'advance', 0.3);
    await page.waitForTimeout(200);
    expect((await snap(page)).sim.radar).toEqual(['bot-1']);
  });
});
