import { mkdirSync, writeFileSync } from 'node:fs';
import { cmd, expect, openGame, skipCountdown, snap, startRound, test } from './support';

/**
 * Performance sampling (nfr-fps-5-bots, nfr-fps-20-bots, nfr-ai-cpu-budget). Results are
 * written to test-results/performance.json and reported as measured. The 60 FPS target is
 * only asserted on a hardware GPU; software renderers (SwiftShader/llvmpipe) record the value.
 */
const results: Record<string, unknown>[] = [];

// On CI the trace stays on for failure evidence (DOM snapshots + failure screenshot), but without
// its continuous screencast: on SwiftShader every screencast frame is a CPU readback + JPEG encode
// competing with the software rasteriser, which would distort the very frame times measured here.
test.use({
  viewport: { width: 1920, height: 1080 },
  trace: process.env.CI ? { mode: 'retain-on-failure', screenshots: false } : 'off',
});

test.afterAll(() => {
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/performance.json', JSON.stringify(results, null, 2));
});

for (const map of ['desert', 'warehouse'] as const) {
  test(`${map}: 5 bots, Medium, 30 s of combat`, async ({ page }) => {
    test.setTimeout(240_000);
    await openGame(page);
    await cmd(page, 'setSettings', { graphicsQuality: 'medium' });
    await startRound(page, { map, bots: 5, duration: 300 });
    await skipCountdown(page);
    await cmd(page, 'setGodMode', true);
    await page.waitForTimeout(30_000);
    const s = await snap(page);
    const software = /swiftshader|llvmpipe|software/i.test(s.render.gpu);
    results.push({
      map,
      bots: 5,
      quality: 'medium',
      resolution: `${s.render.width}x${s.render.height}`,
      gpu: s.render.gpu,
      software,
      fps: s.fps,
      aiAvgMs: s.sim.ai.avgMs,
    });
    expect(s.fps.samples).toBeGreaterThan(30);
    expect(s.sim.ai.avgMs).toBeLessThanOrEqual(2);
    if (!software) expect(s.fps.medianFps).toBeGreaterThanOrEqual(60);
  });
}

test('20 bots for 120 s stay stable (no errors, bounded frame-time tail)', async ({ page }) => {
  test.setTimeout(400_000);
  await openGame(page);
  await cmd(page, 'setSettings', { graphicsQuality: 'low' });
  await startRound(page, { map: 'warehouse', bots: 5, duration: 600 });
  await skipCountdown(page);
  await cmd(page, 'setGodMode', true);
  await page.waitForTimeout(20_000);
  const base = await snap(page);
  // Release the lock first (as a player would via Esc): while the lock is held the app skips the
  // click-to-play overlay and goes straight to 'playing', which startRound() does not expect.
  await cmd(page, 'unlockPointer');
  await expect.poll(async () => (await snap(page)).screen).toBe('paused');
  await startRound(page, { map: 'warehouse', bots: 20, duration: 600 });
  await skipCountdown(page);
  await cmd(page, 'setGodMode', true);
  await page.waitForTimeout(120_000);
  const s = await snap(page);
  const measured = {
    map: 'warehouse',
    bots: 20,
    quality: 'low',
    gpu: s.render.gpu,
    fps: s.fps,
    baseline5: base.fps,
    aiAvgMs: s.sim.ai.avgMs,
    aiMaxMs: s.sim.ai.maxMs,
  };
  results.push(measured);
  // Every assertion carries the measurements so a CI failure says which bound broke and by how much.
  const detail = JSON.stringify(measured);
  expect(s.sim.phase, detail).toBe('combat');
  expect(s.sim.aliveBots, detail).toBeGreaterThan(0);
  expect(s.sim.ai.avgMs, detail).toBeLessThanOrEqual(2);
  expect(s.fps.p95FrameMs, detail).toBeLessThanOrEqual(base.fps.medianFrameMs * 2.5);
});

test('graphics presets: Low vs High differ in shadows, pixel ratio and effect budget', async ({
  page,
}) => {
  await openGame(page);
  await cmd(page, 'setSettings', { graphicsQuality: 'high' });
  await startRound(page, { map: 'desert', bots: 3 });
  await page.waitForTimeout(800);
  const high = await snap(page);
  await cmd(page, 'setSettings', { graphicsQuality: 'low' });
  await page.waitForTimeout(800);
  const low = await snap(page);
  expect(high.render.shadowsEnabled).toBe(true);
  expect(high.render.shadowMapSize).toBe(2048);
  expect(low.render.shadowsEnabled).toBe(false);
  expect(low.render.pixelRatio).toBeLessThan(high.render.pixelRatio);
  expect(low.render.drawCalls).toBeLessThanOrEqual(high.render.drawCalls);
});

test('ten consecutive restarts show no heap growth trend', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'performance.memory is Chromium-only');
  test.setTimeout(240_000);
  await openGame(page);
  await startRound(page, { bots: 10 });
  const heap = async () =>
    page.evaluate(
      () =>
        (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
          ?.usedJSHeapSize ?? 0,
    );
  const samples: number[] = [];
  for (let i = 0; i < 10; i++) {
    await skipCountdown(page);
    await cmd(page, 'advance', 3);
    await cmd(page, 'key', 'Escape', true);
    await cmd(page, 'key', 'Escape', false);
    await page.getByTestId('pause-restart').click();
    await page.evaluate(() => window.__STRIKEZONE__?.cmd.lockPointer());
    await page.waitForTimeout(300);
    samples.push(await heap());
  }
  results.push({ heapSamples: samples });
  const first = samples[0] as number;
  const last = samples[samples.length - 1] as number;
  if (first > 0) expect(last).toBeLessThanOrEqual(first * 1.2);
});
