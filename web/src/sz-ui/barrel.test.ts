import { describe, expect, it } from 'vitest';
import barrelText from './index.ts?raw';
import * as barrel from './index';

function exportedModules(text: string): string[] {
  const modules: string[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('export ') && trimmed.indexOf(" from '") > 0) {
      const from = trimmed.indexOf(" from '") + 7;
      modules.push(trimmed.slice(from, trimmed.indexOf("'", from)));
    }
  }
  return modules;
}

describe('barrels (TC-SZ-12)', () => {
  it('re-exports only the two pure runtime modules from index.ts', () => {
    expect(exportedModules(barrelText)).toEqual(['./format', './choice']);
  });

  it('does not export a tooling module', () => {
    for (const forbidden of ['./tokens', './contrast', './css-rules', './errors', './dialog-logic']) {
      expect(barrelText.indexOf(forbidden)).toBe(-1);
    }
  });

  it('exposes the runtime helpers and nothing from the tooling modules', () => {
    const names = Object.keys(barrel).sort();
    expect(names).toContain('snapToStep');
    expect(names).toContain('resolveChoice');
    expect(names).not.toContain('REQUIRED_PAIRS');
    expect(names).not.toContain('parseTokenCss');
    expect(names).not.toContain('checkComponentCss');
    expect(names).not.toContain('SzUiInvariantError');
  });
});
