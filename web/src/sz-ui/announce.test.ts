import { describe, expect, it } from 'vitest';
import { countdownText, nextProgressAnnouncement, progressPercent } from './format';

const say = (percent: number): string => `Loading ${percent}`;

describe('countdownText (TC-SZ-07)', () => {
  it('gives the number, the go text at 0, and empty otherwise', () => {
    expect(countdownText(3, 'Go')).toBe('3');
    expect(countdownText(1, 'Go')).toBe('1');
    expect(countdownText(0, 'Go')).toBe('Go');
    expect(countdownText(null, 'Go')).toBe('');
    expect(countdownText(-1, 'Go')).toBe('');
    expect(countdownText(Number.NaN, 'Go')).toBe('');
    expect(countdownText(Number.POSITIVE_INFINITY, 'Go')).toBe('');
    expect(countdownText(2.9, 'Go')).toBe('2');
  });

  it('is total for a bad go text', () => {
    expect(countdownText(0, undefined as unknown as string)).toBe('');
  });
});

describe('progressPercent', () => {
  it('clamps and floors', () => {
    expect(progressPercent(0)).toBe(0);
    expect(progressPercent(0.376)).toBe(37);
    expect(progressPercent(1)).toBe(100);
    expect(progressPercent(7)).toBe(100);
    expect(progressPercent(-3)).toBe(0);
  });

  it('gives 0 for NaN and infinity', () => {
    expect(progressPercent(Number.NaN)).toBe(0);
    expect(progressPercent(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('does not lose a point to float noise', () => {
    expect(progressPercent(0.29)).toBe(29);
    expect(progressPercent(0.57)).toBe(57);
  });
});

describe('nextProgressAnnouncement', () => {
  it('announces only when a new 10-point bucket is reached', () => {
    expect(nextProgressAnnouncement(0, 0.05, say)).toEqual({ bucket: 0, text: null });
    expect(nextProgressAnnouncement(0, 0.1, say)).toEqual({ bucket: 1, text: 'Loading 10' });
    expect(nextProgressAnnouncement(1, 0.19, say)).toEqual({ bucket: 1, text: null });
  });

  it('announces once for a jump over several buckets', () => {
    expect(nextProgressAnnouncement(1, 0.65, say)).toEqual({ bucket: 6, text: 'Loading 65' });
  });

  it('is silent for a decrease and still moves the bucket', () => {
    expect(nextProgressAnnouncement(6, 0.2, say)).toEqual({ bucket: 2, text: null });
  });

  it('reaches bucket 10 at 100 percent', () => {
    expect(nextProgressAnnouncement(9, 1, say)).toEqual({ bucket: 10, text: 'Loading 100' });
  });

  it('gives null text when the message function throws or returns a non-string, and advances (AM-SZ-S1)', () => {
    const boom = (): string => {
      return JSON.parse('{') as string;
    };
    expect(nextProgressAnnouncement(0, 0.5, boom)).toEqual({ bucket: 5, text: null });
    const notText = (): string => 7 as unknown as string;
    expect(nextProgressAnnouncement(0, 0.5, notText)).toEqual({ bucket: 5, text: null });
  });

  it('treats a bad previous bucket as 0', () => {
    expect(nextProgressAnnouncement(Number.NaN, 0.3, say)).toEqual({ bucket: 3, text: 'Loading 30' });
  });
});
