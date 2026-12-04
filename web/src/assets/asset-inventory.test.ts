/// <reference types="node" />
// The asset inventory (T-PA-33; BR-PA-55, SEC-PA-15, IV-PA-12).

import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MATERIAL_IDS } from '../maps/index';
import { ASSET_INVENTORY } from './asset-inventory';
import { SOUND_IDS } from './audio-recipes';

const FORMAT_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.wav', '.ogg', '.mp3', '.woff', '.woff2', '.ttf', '.mp4'];

describe('T-PA-33: ASSET_INVENTORY', () => {
  it('has one texture row per material, one geometry row and one audio row per sound (27)', () => {
    expect(ASSET_INVENTORY.length).toBe(MATERIAL_IDS.length + 1 + SOUND_IDS.length);
    expect(ASSET_INVENTORY.length).toBe(27);
    expect(ASSET_INVENTORY.filter((r) => r.kind === 'texture').map((r) => r.id)).toEqual([...MATERIAL_IDS]);
    expect(ASSET_INVENTORY.filter((r) => r.kind === 'geometry').map((r) => r.id)).toEqual(['geometry:boxes']);
    expect(ASSET_INVENTORY.filter((r) => r.kind === 'audio').map((r) => r.id)).toEqual([...SOUND_IDS]);
  });

  it('every row is procedural and frozen, with a source file that exists in the unit', () => {
    const dir = process.cwd().replaceAll('\\', '/') + '/web/src/assets/';
    expect(Object.isFrozen(ASSET_INVENTORY)).toBe(true);
    let checked = 0;
    for (const row of ASSET_INVENTORY) {
      expect(row.origin).toBe('procedural');
      expect(Object.isFrozen(row)).toBe(true);
      expect(existsSync(dir + row.source), row.id + ' source ' + row.source).toBe(true);
      checked += 1;
    }
    expect(checked).toBe(27);
  });

  it('no row names an image, audio or font file, and the ids are unique', () => {
    for (const row of ASSET_INVENTORY) {
      for (const extension of FORMAT_EXTENSIONS) {
        expect(row.id.toLowerCase().endsWith(extension)).toBe(false);
        expect(row.source.toLowerCase().endsWith(extension)).toBe(false);
      }
    }
    const keys = ASSET_INVENTORY.map((r) => r.kind + ':' + r.id);
    expect(new Set(keys).size).toBe(27);
  });
});
