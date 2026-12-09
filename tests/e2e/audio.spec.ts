import {
  aimAt,
  cmd,
  expect,
  fireOnce,
  openGame,
  skipCountdown,
  snap,
  startRound,
  test,
} from './support';

test.describe('audio', () => {
  test('no AudioContext before the first gesture; volumes and positional bot audio after', async ({
    page,
  }) => {
    await openGame(page);
    let s = await snap(page);
    expect(s.audio.started).toBe(false);
    await page.getByTestId('menu-settings').click(); // first user gesture
    s = await snap(page);
    expect(s.audio.started).toBe(true);
    await page.getByTestId('setting-masterVolume').fill('0');
    expect((await snap(page)).audio.gains.master).toBe(0);
    await page.getByTestId('setting-masterVolume').fill('80');
    await page.getByTestId('panel-back').click();
    await startRound(page, { bots: 1, difficulty: 'hard' });
    await skipCountdown(page);
    await cmd(page, 'setGodMode', true);
    // Bot to the player's left.
    await cmd(page, 'teleportPlayer', 25, 0, -40, 0, 0);
    await cmd(page, 'placeBot', 'bot-1', 13, 0, -40, -Math.PI / 2);
    await cmd(page, 'holdBotPosition', 'bot-1', true);
    await expect
      .poll(async () => (await snap(page)).audio.played['bot-fire'] ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(0);
    s = await snap(page);
    expect(s.audio.pannerCount).toBeGreaterThan(0);
    expect(s.audio.lastPanner?.x).toBeLessThan(25);
    await aimAt(page, { x: 25, y: 1.6, z: -50 });
    await fireOnce(page);
    expect((await snap(page)).audio.played['fire-rifle']).toBeGreaterThan(0);
  });
});
