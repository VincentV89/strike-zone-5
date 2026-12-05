// Constants and copy (T-HX-123, ST-HX-16; business-logic-model-hud-extra section 3;
// SEC-HX-14, T-HX-116 for the copy table). Tests may import the lower barrels to guard copied
// constants (interpretation IN-HX-3). MAX_RADAR_BOTS copies a bot-director number that its barrel
// does not export, so no parity test exists for it (RR-HX-7); it is pinned at 64 here only.

import { describe, expect, it } from 'vitest';
import { COMBAT_CONFIG } from '../combat/index';
import { TICK_RATE } from '../sim-core/index';
import { isIdValue } from './event-read';
import { HUD_EXTRA_CONFIG } from './hud-extra-config';
import { HUD_EXTRA_COPY } from './hud-extra-copy';

describe('HUD_EXTRA_CONFIG', () => {
  it('pins every number of the table (a change is made here and in the design in one review)', () => {
    expect({ ...HUD_EXTRA_CONFIG }).toEqual({
      PLAYER_ID: 'player',
      TICKS_PER_SECOND: 60,
      RADAR_RANGE_M: 35,
      MAX_RADAR_BOTS: 64,
      KILL_FEED_TTL_TICKS: 300,
      KILL_FEED_MAX_ROWS: 5,
      MAX_SEEN_KILLS: 64,
      INDICATOR_TTL_TICKS: 90,
      INDICATOR_FADE_TICKS: 30,
      MAX_INDICATORS: 4,
      MAX_FIRED_PER_CALL: 64,
      MIN_SOURCE_DISTANCE_M: 0.1,
      MAX_EVENTS_PER_CALL: 4096,
      MAX_ID_LENGTH: 64,
      MIN_HORIZONTAL_DIR_SQ: 1e-6,
      UNIT_TOLERANCE: 1e-12,
      MAX_BOT_ORDINAL: 999,
      MAX_COPY_WORD_LENGTH: 32,
    });
  });

  it('is frozen', () => {
    expect(Object.isFrozen(HUD_EXTRA_CONFIG)).toBe(true);
  });

  it('keeps the fade shorter than the lifetime and the caps positive integers', () => {
    expect(HUD_EXTRA_CONFIG.INDICATOR_FADE_TICKS).toBeLessThan(HUD_EXTRA_CONFIG.INDICATOR_TTL_TICKS);
    for (const key of [
      'MAX_RADAR_BOTS',
      'KILL_FEED_MAX_ROWS',
      'MAX_SEEN_KILLS',
      'MAX_INDICATORS',
      'MAX_FIRED_PER_CALL',
      'MAX_EVENTS_PER_CALL',
      'MAX_ID_LENGTH',
    ] as const) {
      expect(Number.isInteger(HUD_EXTRA_CONFIG[key]), key).toBe(true);
      expect(HUD_EXTRA_CONFIG[key], key).toBeGreaterThan(0);
    }
  });
});

describe('copied constants (T-HX-123, ST-HX-16)', () => {
  it('TICKS_PER_SECOND equals TICK_RATE of sim-core', () => {
    expect(HUD_EXTRA_CONFIG.TICKS_PER_SECOND).toBe(TICK_RATE);
  });

  it('MAX_ID_LENGTH equals COMBAT_CONFIG.MAX_ID_LENGTH', () => {
    expect(HUD_EXTRA_CONFIG.MAX_ID_LENGTH).toBe(COMBAT_CONFIG.MAX_ID_LENGTH);
  });

  it('the literal in event-read.ts follows MAX_ID_LENGTH (both sides of the boundary)', () => {
    const limit = HUD_EXTRA_CONFIG.MAX_ID_LENGTH;
    expect(isIdValue('a'.repeat(limit))).toBe(true);
    expect(isIdValue('a'.repeat(limit + 1))).toBe(false);
  });

  it('the player id is the id the combat units use for the player', () => {
    expect(HUD_EXTRA_CONFIG.PLAYER_ID).toBe('player');
  });
});

describe('HUD_EXTRA_COPY (SEC-HX-14, HX-D8)', () => {
  it('holds the eight closed words, frozen', () => {
    expect({ ...HUD_EXTRA_COPY }).toEqual({
      radar: 'Radar',
      killFeed: 'Kill feed',
      damageDirection: 'Damage direction',
      you: 'You',
      bot: 'Bot',
      enemy: 'Enemy',
      eliminated: 'eliminated',
      headshot: 'Headshot',
    });
    expect(Object.isFrozen(HUD_EXTRA_COPY)).toBe(true);
  });

  it('every word fits the accepted copy-word length and has no technical term', () => {
    const banned = ['error', 'exception', 'undefined', 'null', 'nan', 'tick', 'bot-'];
    for (const word of Object.values(HUD_EXTRA_COPY)) {
      expect(word.length).toBeGreaterThanOrEqual(1);
      expect(word.length).toBeLessThanOrEqual(HUD_EXTRA_CONFIG.MAX_COPY_WORD_LENGTH);
      for (const term of banned) expect(word.toLowerCase(), word).not.toContain(term);
    }
  });

  it('no word holds a term of the forbidden list (the terms are built from fragments)', () => {
    const terms = [['counter', '-strike'].join(''), ['cs', 'go'].join(''), ['de', '_dust2'].join('')];
    for (const word of Object.values(HUD_EXTRA_COPY)) {
      for (const term of terms) expect(word.toLowerCase(), word).not.toContain(term);
    }
  });
});
