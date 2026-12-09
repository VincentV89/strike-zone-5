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

test.describe('CPU opponents', () => {
  for (const map of ['desert', 'warehouse'] as const) {
    for (const bots of [1, 5, 10, 20]) {
      test(`${map}: exactly ${bots} bot(s) spawn and the HUD shows ${bots}`, async ({ page }) => {
        await openGame(page);
        const s = await startRound(page, { map, bots });
        expect(s.sim.bots).toHaveLength(bots);
        expect(s.sim.aliveBots).toBe(bots);
        await expect(page.getByTestId('hud-enemies')).toHaveText(String(bots));
        for (const a of s.sim.bots) {
          for (const b of s.sim.bots) {
            if (a.id !== b.id)
              expect(Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z)).toBeGreaterThanOrEqual(2);
          }
        }
        // Bots navigate and fight: within 20 s of combat they leave their spawn and move.
        // Track each bot's furthest distance from spawn, sampled every second: a patrolling bot
        // can walk out and back, so its position at the 20 s mark alone may sit near the spawn.
        await skipCountdown(page);
        await cmd(page, 'setGodMode', true);
        const furthest = new Map<string, number>();
        for (let t = 0; t < 20; t++) {
          await cmd(page, 'advance', 1);
          const later = await snap(page);
          for (const b of later.sim.bots) {
            const p0 = s.sim.bots.find((x) => x.id === b.id)?.pos;
            if (!p0) continue;
            const d = Math.hypot(b.pos.x - p0.x, b.pos.z - p0.z);
            furthest.set(b.id, Math.max(furthest.get(b.id) ?? 0, d));
          }
        }
        const moved = [...furthest.values()].filter((d) => d > 3);
        expect(moved.length, JSON.stringify(Object.fromEntries(furthest))).toBeGreaterThanOrEqual(
          Math.ceil(bots / 2),
        );
      });
    }
  }

  test('bots never detect a silent player through a wall', async ({ page }) => {
    await openGame(page);
    await startRound(page, { bots: 1, difficulty: 'hard' });
    await skipCountdown(page);
    await cmd(page, 'teleportPlayer', -25, 0, -13, 0, 0);
    await cmd(page, 'placeBot', 'bot-1', -25, 0, -8, Math.PI);
    await cmd(page, 'holdBotPosition', 'bot-1', true);
    await cmd(page, 'advance', 10);
    const s = await snap(page);
    expect(s.sim.bots[0]?.state).not.toBe('Engage');
    expect(s.sim.bots[0]?.shotsFired).toBe(0);
    expect(s.sim.player.health).toBe(100);
  });

  test('all seven AI states occur in a fought Hard round and transitions are logged', async ({
    page,
  }) => {
    await openGame(page);
    await startRound(page, { bots: 8, difficulty: 'hard', map: 'desert', seed: 3 });
    await skipCountdown(page);
    await cmd(page, 'setGodMode', true);
    // Let the squad converge before shooting back: Flank needs two or more bots engaged at once,
    // which rarely happens if the player kills each bot as soon as it comes into view.
    for (let i = 0; i < 15; i++) await cmd(page, 'advance', 1);
    for (let i = 0; i < 90; i++) {
      const s = await snap(page);
      const target = s.sim.bots.find((b) => b.alive && b.visibleToPlayer);
      if (target) {
        await aimAt(page, { x: target.pos.x, y: target.pos.y + 1.2, z: target.pos.z });
        await fireOnce(page);
      } else {
        await cmd(page, 'advance', 1);
      }
      if (s.sim.phase === 'ended') break;
    }
    const s = await snap(page);
    const log = await page.evaluate(() => window.__STRIKEZONE__?.transitions() ?? []);
    expect(log.length).toBeGreaterThan(10);
    const entered = new Set(log.map((t) => t.to));
    for (const state of ['Investigate', 'Engage', 'TakeCover', 'Flank', 'Retreat', 'Dead']) {
      expect.soft(entered.has(state as never), state).toBe(true);
    }
    expect(s.sim.ai.stateEntries.Patrol).toBeGreaterThan(0);
  });
});
