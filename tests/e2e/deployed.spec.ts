import {
  aimAt,
  cmd,
  expect,
  fireOnce,
  skipCountdown,
  snap,
  stageBotInFront,
  startRound,
  test,
} from './support';

/**
 * Deployed-site verification. Run with STRIKEZONE_BASE_URL=https://<distribution>.cloudfront.net
 * (the Playwright config then skips the local preview server).
 */
test.describe('deployed site', () => {
  test.skip(!process.env.STRIKEZONE_BASE_URL, 'set STRIKEZONE_BASE_URL to verify a deployment');

  test('serves over HTTPS, survives refresh and unknown paths, and is playable', async ({
    page,
    request,
  }) => {
    const base = process.env.STRIKEZONE_BASE_URL as string;
    expect(base.startsWith('https://')).toBe(true);
    const http = await request.get(base.replace('https://', 'http://'), { maxRedirects: 0 });
    expect([301, 302, 307, 308]).toContain(http.status());
    const unknown = await request.get(`${base}/no/such/route`);
    expect(unknown.status()).toBe(200);
    expect(await unknown.text()).toContain('id="game-canvas"');
    const index = await request.get(`${base}/`);
    expect(index.headers()['strict-transport-security']).toBeTruthy();
    expect(index.headers()['cache-control']).toContain('no-cache');

    await page.goto('/?test=1');
    await expect(page.getByTestId('main-menu')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('main-menu')).toBeVisible();
    await startRound(page, { map: 'desert', bots: 3, difficulty: 'easy' });
    await skipCountdown(page);
    await cmd(page, 'setGodMode', true);
    const bot = await stageBotInFront(page);
    await aimAt(page, { x: bot.x, y: 1.0, z: bot.z });
    await fireOnce(page);
    const s = await snap(page);
    expect(s.sim.stats.damageDealt).toBeGreaterThan(0);
    await page.screenshot({ path: 'test-results/deployed-in-game.png' });
  });
});
