// The one table of numbers of the hud-extra unit (business-logic-model-hud-extra section 3;
// amendments AM-NFR-HX-2, AM-SDD-HX-2, AM-SDD-HX-8). Tests import it and the other files read it, so
// a number is changed in one place and its boundary test moves with it. Judgement constants are
// open for the approver (OI-HX-1, OI-HX-2, OI-NFR-HX-1); none of them is measured with a player.
//
// Copies of other units' numbers (no import edge exists, so a parity test guards each one where it
// can): TICKS_PER_SECOND copies TICK_RATE of sim-core, MAX_ID_LENGTH copies COMBAT_CONFIG.MAX_ID_LENGTH
// (and the literal in event-read.ts), MAX_RADAR_BOTS copies the roster maximum of bot-director,
// which its barrel does not export, so no parity test is possible for it (RR-HX-7).

import type { PlayerView } from '../round-engine/index';

/** A rename of the player id in the player unit fails type-check here (HX-D11). */
const PLAYER_ID: PlayerView['id'] = 'player';

export const HUD_EXTRA_CONFIG = Object.freeze({
  PLAYER_ID,
  /** Copy of TICK_RATE (sim-core). */
  TICKS_PER_SECOND: 60,
  /** Judgement: the noise radius that bot hearing already uses (HX-D4). */
  RADAR_RANGE_M: 35,
  /** Copy of the bot-director roster maximum. The real roster has at most 20 bots. */
  MAX_RADAR_BOTS: 64,
  /** Judgement: 5 s. */
  KILL_FEED_TTL_TICKS: 300,
  /** Judgement. Oldest dropped first. */
  KILL_FEED_MAX_ROWS: 5,
  /** Judgement. Also the number of unseen kills one call records (AM-SDD-HX-2). */
  MAX_SEEN_KILLS: 64,
  /** Judgement: 1.5 s. */
  INDICATOR_TTL_TICKS: 90,
  /** Judgement: the last 0.5 s fade. */
  INDICATOR_FADE_TICKS: 30,
  MAX_INDICATORS: 4,
  /** Judgement. Newest ShotFired entries kept for the join. */
  MAX_FIRED_PER_CALL: 64,
  /** Judgement. Bots cannot get closer than about 0.7 m (two capsule radii of 0.35 m). */
  MIN_SOURCE_DISTANCE_M: 0.1,
  /** Judgement. The derived real bound is 755 events per frame. */
  MAX_EVENTS_PER_CALL: 4096,
  /** Copy of COMBAT_CONFIG.MAX_ID_LENGTH. */
  MAX_ID_LENGTH: 64,
  /** Judgement. Pitch is clamped to 89 degrees, so the real minimum is about 3.0e-4. */
  MIN_HORIZONTAL_DIR_SQ: 1e-6,
  /** AM-NFR-HX-2: the documented excess of a blip over the unit disk at exactly the range. */
  UNIT_TOLERANCE: 1e-12,
  /** Bot ordinals above this are not trusted when a state is re-read (GT-HX-5). */
  MAX_BOT_ORDINAL: 999,
  /** AM-SDD-HX-8: a copy word is accepted only when it has 1 to this many UTF-16 units. */
  MAX_COPY_WORD_LENGTH: 32,
});
