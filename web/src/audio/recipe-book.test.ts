// Tests of recipe-book.ts (BR-AU-REC-01 to 04, T-AU-REC-1 to 6, T-AU-116, T-AU-174; SEC-AU-04).
// Fixture recipes are built inside this file: a non-test helper file would count as product code.

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import { AUDIO_SOUND_IDS } from './audio-config';
import { normalizeRecipes, recipeAt } from './recipe-book';

const SPATIAL = ['fire-rifle', 'fire-pistol', 'fire-sniper', 'footstep', 'enemy-death'];

function layer(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    wave: 'sine',
    startHz: 440,
    endHz: 220,
    delayS: 0,
    attackS: 0.01,
    decayS: 0.05,
    gain: 0.5,
    ...over,
  };
}

function recipe(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, durationS: 0.2, spatial: SPATIAL.includes(id), layers: [layer()], ...over };
}

function table(): Record<string, unknown>[] {
  return AUDIO_SOUND_IDS.map((id) => recipe(id));
}

function problemOf(over: Record<string, unknown>, layerOver?: Record<string, unknown>): unknown {
  const entry = recipe('reload', over);
  if (layerOver !== undefined) entry.layers = [layer(layerOver)];
  const book = normalizeRecipes([entry]);
  return book.rejected[0]?.problem ?? 'accepted';
}

describe('normalizeRecipes on a good table', () => {
  it('accepts eleven recipes, none missing, none rejected (BR-AU-REC-02)', () => {
    const book = normalizeRecipes(table());
    expect(book.missing).toEqual([]);
    expect(book.rejected).toEqual([]);
    expect(book.recipes).toHaveLength(11);
    expect(book.recipes.every((r) => r !== null)).toBe(true);
  });

  it('keeps the closed-list order whatever the table order (IV-AU-9)', () => {
    const book = normalizeRecipes(table().reverse());
    for (let i = 0; i < AUDIO_SOUND_IDS.length; i++) {
      expect(recipeAt(book, i)?.id).toBe(AUDIO_SOUND_IDS[i]);
    }
  });

  it('returns frozen copies, so a later change of the caller table changes nothing (T-AU-116)', () => {
    const source = table();
    const book = normalizeRecipes(source);
    const first = source[0] as { layers: { gain: number }[]; durationS: number };
    first.layers[0]!.gain = 0.99;
    first.durationS = 99;
    const copy = recipeAt(book, 0);
    expect(copy?.durationS).toBe(0.2);
    expect(copy?.layers[0]?.gain).toBe(0.5);
    expect(Object.isFrozen(book)).toBe(true);
    expect(Object.isFrozen(copy)).toBe(true);
    expect(Object.isFrozen(copy?.layers)).toBe(true);
    expect(Object.isFrozen(copy?.layers[0])).toBe(true);
  });
});

describe('the table itself', () => {
  it('more than 64 entries gives an empty book with all eleven missing (BR-AU-REC-01, T-AU-174)', () => {
    const big = table();
    while (big.length < 65) big.push(recipe('reload'));
    const book = normalizeRecipes(big);
    expect(book.missing).toHaveLength(11);
    expect(book.recipes.every((r) => r === null)).toBe(true);
  });

  it('exactly 64 entries are judged', () => {
    const big = table();
    while (big.length < 64) big.push(recipe('reload'));
    expect(normalizeRecipes(big).missing).toEqual([]);
  });

  it('a non-list gives an empty book', () => {
    for (const v of [undefined, null, 5, 'x', {}, { length: 3 }]) {
      expect(normalizeRecipes(v).missing).toHaveLength(11);
    }
  });

  it('a missing sound is listed in closed-list order (BR-AU-REC-03)', () => {
    const book = normalizeRecipes(table().filter((r) => r.id !== 'reload' && r.id !== 'victory'));
    expect(book.missing).toEqual(['reload', 'victory']);
    expect(recipeAt(book, 3)).toBeNull();
  });

  it('the first recipe with an id wins; a duplicate is listed as an id problem', () => {
    const first = recipe('reload', { durationS: 0.3 });
    const book = normalizeRecipes([first, recipe('reload', { durationS: 0.9 })]);
    expect(recipeAt(book, 3)?.durationS).toBe(0.3);
    expect(book.rejected).toEqual([{ id: 'reload', problem: 'id' }]);
  });

  it('an unknown id is skipped without an entry in rejected', () => {
    const book = normalizeRecipes([recipe('not-a-sound'), recipe('__proto__'), null, 5]);
    expect(book.rejected).toEqual([]);
    expect(book.missing).toHaveLength(11);
  });
});

describe('one recipe, first failing problem only (BR-AU-REC-02, REC-03)', () => {
  it('duration', () => {
    for (const durationS of [0, -1, 2.0001, NaN, Infinity, '0.2', 1e300]) {
      expect(problemOf({ durationS })).toBe('duration');
    }
    expect(problemOf({ durationS: 2 }, { decayS: 0.05 })).toBe('accepted');
  });

  it('spatial must be a boolean', () => {
    for (const spatial of [1, 'true', null, undefined]) expect(problemOf({ spatial })).toBe('spatial');
  });

  it('layers: none, more than 8, not a list', () => {
    expect(problemOf({ layers: [] })).toBe('layers');
    expect(problemOf({ layers: Array.from({ length: 9 }, () => layer()) })).toBe('layers');
    expect(problemOf({ layers: Array.from({ length: 8 }, () => layer()) })).toBe('accepted');
    for (const layers of [null, 5, 'x', { length: 1 }]) expect(problemOf({ layers })).toBe('layers');
  });

  it('wave', () => {
    for (const wave of ['sawtooth', 'SINE', 1, null]) expect(problemOf({}, { wave })).toBe('wave');
    for (const wave of ['sine', 'square', 'saw', 'triangle']) expect(problemOf({}, { wave })).toBe('accepted');
  });

  it('hz: tonal layers need 20 to 20000, noise layers need 0', () => {
    expect(problemOf({}, { startHz: 0 })).toBe('hz');
    expect(problemOf({}, { endHz: 20001 })).toBe('hz');
    expect(problemOf({}, { startHz: 19.99 })).toBe('hz');
    expect(problemOf({}, { startHz: NaN })).toBe('hz');
    expect(problemOf({}, { startHz: 20, endHz: 20000 })).toBe('accepted');
    expect(problemOf({}, { wave: 'noise', startHz: 0, endHz: 0 })).toBe('accepted');
    expect(problemOf({}, { wave: 'noise', startHz: 100, endHz: 0 })).toBe('hz');
  });

  it('timing: finite, not negative, sum at most the duration', () => {
    expect(problemOf({}, { delayS: -0.001 })).toBe('timing');
    expect(problemOf({}, { attackS: Infinity })).toBe('timing');
    expect(problemOf({}, { decayS: '0.1' })).toBe('timing');
    expect(problemOf({ durationS: 0.1 }, { delayS: 0.05, attackS: 0.03, decayS: 0.03 })).toBe('timing');
    expect(problemOf({ durationS: 0.1 }, { delayS: 0.05, attackS: 0.02, decayS: 0.03 })).toBe('accepted');
  });

  it('gain in 0 to 1', () => {
    for (const gain of [-0.1, 1.0001, NaN, '0.5']) expect(problemOf({}, { gain })).toBe('gain');
    expect(problemOf({}, { gain: 0 })).toBe('accepted');
    expect(problemOf({}, { gain: 1 })).toBe('accepted');
  });

  it('a rejected recipe becomes a null slot and is listed once', () => {
    const book = normalizeRecipes([recipe('reload', { durationS: -1 }), recipe('footstep')]);
    expect(recipeAt(book, 3)).toBeNull();
    expect(recipeAt(book, 4)?.id).toBe('footstep');
    expect(book.rejected).toEqual([{ id: 'reload', problem: 'duration' }]);
    expect(book.missing).toContain('reload');
  });
});

describe('the guard is total and reads once (BR-AU-REC-04, T-AU-116)', () => {
  it('hostile entries never throw', () => {
    const thrower = {
      get id(): string {
        throw new Error('no');
      },
    };
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    for (const entry of [thrower, proxy, null, undefined, 5, 'x', [], () => 1]) {
      expect(() => normalizeRecipes([entry])).not.toThrow();
    }
  });

  it('a getter that answers differently on a second read is read once', () => {
    let reads = 0;
    const flipping = {
      id: 'reload',
      spatial: false,
      layers: [layer()],
      get durationS(): number {
        reads += 1;
        return reads === 1 ? 0.2 : 99;
      },
    };
    const book = normalizeRecipes([flipping]);
    expect(reads).toBe(1);
    expect(recipeAt(book, 3)?.durationS).toBe(0.2);
  });

  it('a proxy over layers with length 1e9 gives a layers problem without a long loop', () => {
    const huge = new Proxy([] as unknown[], {
      get(target, key, receiver) {
        return key === 'length' ? 1e9 : Reflect.get(target, key, receiver);
      },
    });
    expect(problemOf({ layers: huge })).toBe('layers');
  });

  it('a layer with an accessor property reads through the accessor once and judges the value', () => {
    let reads = 0;
    const entry = layer();
    Object.defineProperty(entry, 'gain', {
      get() {
        reads += 1;
        return reads === 1 ? 0.5 : 7;
      },
    });
    const book = normalizeRecipes([recipe('reload', { layers: [entry] })]);
    expect(reads).toBe(1);
    expect(recipeAt(book, 3)?.layers[0]?.gain).toBe(0.5);
  });

  it('a seeded corpus: every accepted recipe satisfies BR-AU-REC-02 (T-AU-REC-6)', () => {
    const rng = createRng(0x52454331);
    const waves = ['sine', 'square', 'saw', 'triangle', 'noise', 'bad', 3];
    for (let n = 0; n < 400; n++) {
      const layers = [];
      const count = rng.nextInt(10);
      for (let i = 0; i < count; i++) {
        layers.push({
          wave: waves[rng.nextInt(waves.length)],
          startHz: rng.next() < 0.2 ? 0 : rng.next() * 24000,
          endHz: rng.next() < 0.2 ? 0 : rng.next() * 24000,
          delayS: rng.next() * 0.3 - 0.05,
          attackS: rng.next() * 0.2,
          decayS: rng.next() * 0.3,
          gain: rng.next() * 1.4 - 0.2,
        });
      }
      const book = normalizeRecipes([
        { id: 'reload', durationS: rng.next() * 2.5, spatial: rng.next() < 0.5, layers },
      ]);
      const accepted = recipeAt(book, 3);
      if (accepted === null) continue;
      expect(accepted.durationS).toBeGreaterThan(0);
      expect(accepted.durationS).toBeLessThanOrEqual(2);
      expect(accepted.layers.length).toBeGreaterThanOrEqual(1);
      expect(accepted.layers.length).toBeLessThanOrEqual(8);
      for (const l of accepted.layers) {
        expect(l.gain).toBeGreaterThanOrEqual(0);
        expect(l.gain).toBeLessThanOrEqual(1);
        expect(l.delayS + l.attackS + l.decayS).toBeLessThanOrEqual(accepted.durationS + 1e-9);
        if (l.wave === 'noise') expect([l.startHz, l.endHz]).toEqual([0, 0]);
        else for (const hz of [l.startHz, l.endHz]) expect(hz >= 20 && hz <= 20000).toBe(true);
      }
    }
  });
});
