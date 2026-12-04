// The audio recipe table and its validator (T-PA-28 to T-PA-31, T-PA-134; BR-PA-50 to BR-PA-54,
// SDD-PA-15, AM-NFR-PA-7, AM-SDD-PA-11).

import { describe, expect, it } from 'vitest';
import { AUDIO_RECIPES, SOUND_IDS, validateAudioRecipes } from './audio-recipes';
import type { AudioProblem } from './audio-recipes';

const PINNED_IDS = [
  'fire-rifle',
  'fire-pistol',
  'fire-sniper',
  'reload',
  'footstep',
  'hit-confirm',
  'player-damage',
  'enemy-death',
  'menu-click',
  'victory',
  'defeat',
];
const SPATIAL = ['fire-rifle', 'fire-pistol', 'fire-sniper', 'footstep', 'enemy-death'];

type Mutable = { id: string; durationS: unknown; spatial: unknown; layers: Record<string, unknown>[] };
const table = (): Mutable[] => JSON.parse(JSON.stringify(AUDIO_RECIPES)) as Mutable[];
const row = (rows: Mutable[], id: string): Mutable => {
  const found = rows.find((r) => r.id === id);
  if (found === undefined) throw new Error('missing ' + id);
  return found;
};
const layerOf = (r: Mutable, index: number): Record<string, unknown> => {
  const layer = r.layers[index];
  if (layer === undefined) throw new Error('missing layer');
  return layer;
};

describe('T-PA-28: ids and spatial flags', () => {
  it('SOUND_IDS equals the pinned list, in order, and the table follows it', () => {
    expect([...SOUND_IDS]).toEqual(PINNED_IDS);
    expect(AUDIO_RECIPES.map((r) => r.id)).toEqual(PINNED_IDS);
    expect(AUDIO_RECIPES.length).toBe(11);
  });

  it('exactly five recipes are spatial', () => {
    expect(AUDIO_RECIPES.filter((r) => r.spatial).map((r) => r.id)).toEqual(SPATIAL);
    expect(AUDIO_RECIPES.filter((r) => !r.spatial).length).toBe(6);
  });
});

describe('T-PA-29 and T-PA-31: the shipped table', () => {
  it('passes the validator with an empty problem list', () => {
    expect(validateAudioRecipes(AUDIO_RECIPES)).toEqual([]);
  });

  it('every layer ends inside its duration, the gain sum is at most 1, and nothing is silent', () => {
    for (const recipe of AUDIO_RECIPES) {
      let sum = 0;
      for (const layer of recipe.layers) {
        expect(layer.delayS + layer.attackS + layer.decayS, recipe.id).toBeLessThanOrEqual(recipe.durationS);
        sum += layer.gain;
      }
      expect(sum, recipe.id).toBeLessThanOrEqual(1);
      expect(recipe.layers.length).toBeGreaterThan(0);
    }
  });

  it('victory and defeat end at 0.905 s of 1.00 s, the latest layers of the table', () => {
    for (const id of ['victory', 'defeat']) {
      const recipe = AUDIO_RECIPES.find((r) => r.id === id);
      const last = recipe?.layers[2];
      expect((last?.delayS ?? 0) + (last?.attackS ?? 0) + (last?.decayS ?? 0)).toBeCloseTo(0.905, 9);
    }
  });

  it('the table, every recipe, every layers list and every layer are deep frozen', () => {
    expect(Object.isFrozen(AUDIO_RECIPES)).toBe(true);
    expect(Object.isFrozen(SOUND_IDS)).toBe(true);
    let layers = 0;
    for (const recipe of AUDIO_RECIPES) {
      expect(Object.isFrozen(recipe)).toBe(true);
      expect(Object.isFrozen(recipe.layers)).toBe(true);
      for (const layer of recipe.layers) {
        expect(Object.isFrozen(layer)).toBe(true);
        layers += 1;
      }
    }
    expect(layers).toBe(22);
  });

  it('noise layers have frequency 0 and tonal layers lie in the audible band', () => {
    for (const recipe of AUDIO_RECIPES) {
      for (const layer of recipe.layers) {
        if (layer.wave === 'noise') {
          expect(layer.startHz).toBe(0);
          expect(layer.endHz).toBe(0);
        } else {
          for (const hz of [layer.startHz, layer.endHz]) {
            expect(hz).toBeGreaterThanOrEqual(20);
            expect(hz).toBeLessThanOrEqual(20000);
          }
        }
      }
    }
  });
});

describe('T-PA-30: one fixture per problem code', () => {
  const fixtures: readonly (readonly [AudioProblem, (rows: Mutable[]) => unknown])[] = [
    ['ids-mismatch', (rows) => rows.slice(0, 10)],
    [
      'duration-range',
      (rows) => {
        row(rows, 'menu-click').durationS = 3;
        return rows;
      },
    ],
    [
      'layer-negative',
      (rows) => {
        layerOf(row(rows, 'reload'), 0).delayS = -0.1;
        return rows;
      },
    ],
    [
      'layer-overrun',
      (rows) => {
        layerOf(row(rows, 'reload'), 0).decayS = 5;
        return rows;
      },
    ],
    [
      'gain-range',
      (rows) => {
        layerOf(row(rows, 'hit-confirm'), 0).gain = 1.5;
        return rows;
      },
    ],
    [
      'gain-sum',
      (rows) => {
        layerOf(row(rows, 'fire-rifle'), 0).gain = 0.7;
        layerOf(row(rows, 'fire-rifle'), 1).gain = 0.7;
        return rows;
      },
    ],
    [
      'tonal-hz',
      (rows) => {
        layerOf(row(rows, 'menu-click'), 0).startHz = 10;
        return rows;
      },
    ],
    [
      'noise-hz',
      (rows) => {
        layerOf(row(rows, 'fire-rifle'), 0).startHz = 100;
        return rows;
      },
    ],
    [
      'wave-kind',
      (rows) => {
        layerOf(row(rows, 'menu-click'), 0).wave = 'chirp';
        return rows;
      },
    ],
    [
      'spatial-type',
      (rows) => {
        row(rows, 'menu-click').spatial = 'yes';
        return rows;
      },
    ],
  ];

  it('each fixture gives exactly its own code', () => {
    expect(fixtures.length).toBe(10);
    for (const [code, mutate] of fixtures) expect(validateAudioRecipes(mutate(table())), code).toEqual([code]);
  });

  it('the layer cap fixture: nine layers give layer-overrun and the layers are not read', () => {
    const rows = table();
    const target = row(rows, 'footstep');
    const layer = layerOf(target, 0);
    target.layers = new Array<Record<string, unknown>>(9).fill({ ...layer, gain: 0.05 });
    expect(validateAudioRecipes(rows)).toEqual(['layer-overrun']);
    const eight = table();
    row(eight, 'footstep').layers = new Array<Record<string, unknown>>(8).fill({ ...layer, gain: 0.05 });
    expect(validateAudioRecipes(eight)).toEqual([]);
  });

  it('a duplicate id and a missing id are an ids mismatch, and several problems come in list order', () => {
    const rows = table();
    row(rows, 'defeat').id = 'victory';
    expect(validateAudioRecipes(rows)).toEqual(['ids-mismatch']);
    const many = table();
    row(many, 'menu-click').spatial = 7;
    row(many, 'menu-click').durationS = 9;
    row(many, 'reload').layers = [];
    layerOf(row(many, 'hit-confirm'), 0).wave = 'x';
    expect(validateAudioRecipes(many)).toEqual(['duration-range', 'wave-kind', 'spatial-type']);
  });

  it('the result is a frozen list and each code appears once', () => {
    const rows = table();
    for (const r of rows) for (const l of r.layers) l.gain = 2;
    const result = validateAudioRecipes(rows);
    expect(Object.isFrozen(result)).toBe(true);
    expect(result).toEqual(['gain-range']);
  });
});

describe('T-PA-134: totality over a hostile corpus', () => {
  const revoked = Proxy.revocable([], {});
  revoked.revoke();
  const lengthProxy = (length: unknown): unknown =>
    new Proxy([], {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'length') return { value: length, writable: true, enumerable: false, configurable: false };
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
  const accessorLength = Object.defineProperty({}, 'length', { get: () => 11, enumerable: true });
  const throwingTrap = new Proxy([], {
    getOwnPropertyDescriptor(): never {
      throw new Error('trap');
    },
  });
  const accessorRow = (): unknown => {
    const rows = table();
    Object.defineProperty(row(rows, 'reload'), 'durationS', { get: () => 0.3, enumerable: true });
    return rows;
  };
  const twelve = (): unknown => [...table(), ...table().slice(0, 1)];
  const nineLayers = (): unknown => {
    const rows = table();
    const target = row(rows, 'reload');
    target.layers = new Array<Record<string, unknown>>(9).fill(layerOf(target, 0));
    return rows;
  };

  const cases: readonly (readonly [string, unknown])[] = [
    ['revoked proxy', revoked.proxy],
    ['string', 'recipes'],
    ['null', null],
    ['undefined', undefined],
    ['number', 11],
    ['array-like with length 2', { length: 2, 0: {}, 1: {} }],
    ['accessor length', accessorLength],
    ['proxy length 1e9', lengthProxy(1e9)],
    ['throwing trap', throwingTrap],
    ['twelve rows', twelve()],
    ['nine layers', nineLayers()],
    ['accessor field', accessorRow()],
    ['rows that are null', new Array<unknown>(11).fill(null)],
    ['rows that are strings', new Array<unknown>(11).fill('x')],
  ];

  it('never throws and always returns a defined frozen list', () => {
    expect(cases.length).toBe(14);
    for (const [name, value] of cases) {
      const result = validateAudioRecipes(value);
      expect(Array.isArray(result), name).toBe(true);
      expect(Object.isFrozen(result), name).toBe(true);
    }
  });

  it('a table whose length cannot be read gives ids-mismatch alone', () => {
    const names = ['revoked proxy', 'string', 'null', 'undefined', 'number', 'accessor length', 'proxy length 1e9', 'throwing trap'];
    const unreadable = cases.filter(([name]) => names.includes(name));
    expect(unreadable.length).toBe(8);
    for (const [name, value] of unreadable) expect(validateAudioRecipes(value), name).toEqual(['ids-mismatch']);
  });

  it('twelve rows, nine layers and an accessor field are reported', () => {
    expect(validateAudioRecipes(twelve())).toContain('ids-mismatch');
    expect(validateAudioRecipes(nineLayers())).toEqual(['layer-overrun']);
    expect(validateAudioRecipes(accessorRow())).toEqual(['duration-range']);
  });
});
