import { expect, test } from '@playwright/test';
import { openGame, startRound, state, trackErrors } from './helpers';

/** Deployment verification — run with BASE_URL=https://<distribution>.cloudfront.net. */
test.describe('deployed site', () => {
  test.skip(!process.env.BASE_URL, 'BASE_URL not set: deployment checks only run against a deployed URL');

  test('@smoke serves over HTTPS, all assets load, refresh and deep links work, a round starts', async ({ page, request }) => {
    const errors = trackErrors(page);
    const failed: string[] = [];
    page.on('response', (r) => {
      if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
    });
    const root = await request.get('/');
    expect(root.status()).toBe(200);
    expect(root.url().startsWith('https://')).toBe(true);
    const deepLink = await request.get('/some/deep/link');
    expect(deepLink.status()).toBe(200);
    await openGame(page, '?test=1');
    await page.reload();
    await expect(page.getByTestId('main-menu')).toBeVisible();
    await startRound(page, { map: 'desert', botCount: 5 });
    expect((await state(page)).bots.length).toBe(5);
    expect(failed).toEqual([]);
    expect(errors).toEqual([]);
  });
});
