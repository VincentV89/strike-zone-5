import { describe, expect, it } from 'vitest';
import notes from './accessibility-notes.md?raw';

describe('accessibility notes (TC-SZ-09)', () => {
  const text = notes.toLowerCase().split('\n').join(' ');

  it('states that the 3D combat view is outside the AA claim', () => {
    expect(text).toContain('3d combat view is outside the aa claim');
  });

  it('states that browser and screen-reader checks are not run unless a test report says otherwise', () => {
    expect(text).toContain('not run');
    expect(text).toContain('screen reader');
    expect(text).toContain('unless a test report lists that run');
  });

  it('names the WCAG level and does not call the 44 px target part of the AA claim', () => {
    expect(text).toContain('wcag 2.1 level aa');
    expect(text).toContain('not part of the aa claim');
  });
});
