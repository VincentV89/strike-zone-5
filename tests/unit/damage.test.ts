import { describe, expect, it } from 'vitest';
import { applyDamage, computeDamageSplit } from '../../src/combat/damage';

const fresh = (health = 100, armor = 100) => ({ health, armor, alive: true });

describe('armor rule', () => {
  it('25 damage at 100/100 → health 87, armor 88', () => {
    const p = fresh();
    applyDamage(p, 25);
    expect(p).toMatchObject({ health: 87, armor: 88 });
  });

  it('90 damage at 100 armor → health −45, armor −45', () => {
    expect(computeDamageSplit(90, 100)).toEqual({ health: 45, armor: 45 });
  });

  it('20 damage at 4 armor → health 84, armor 0', () => {
    const p = fresh(100, 4);
    applyDamage(p, 20);
    expect(p).toMatchObject({ health: 84, armor: 0 });
  });

  it('no armor → full damage to health', () => {
    const p = fresh(100, 0);
    applyDamage(p, 12);
    expect(p.health).toBe(88);
  });

  it('never applies negative damage', () => {
    const p = fresh();
    const r = applyDamage(p, -40);
    expect(r).toEqual({ healthLoss: 0, armorLoss: 0, killed: false });
    expect(p).toMatchObject({ health: 100, armor: 100 });
  });
});

describe('death', () => {
  it('clamps health at 0 and reports the kill exactly once', () => {
    const bot = fresh(30, 0);
    const first = applyDamage(bot, 80);
    expect(first.killed).toBe(true);
    expect(first.healthLoss).toBe(30); // overkill excluded
    expect(bot.health).toBe(0);
    const second = applyDamage(bot, 80);
    expect(second.killed).toBe(false);
    expect(second.healthLoss).toBe(0);
  });
});
