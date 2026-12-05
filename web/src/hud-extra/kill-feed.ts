// Kill feed (business-logic-model-hud-extra 4.3; amendments AM-NFR-HX-4, AM-NFR-HX-5,
// AM-SDD-HX-1, AM-SDD-HX-2, AM-SDD-HX-8; decisions HX-D7, HX-D8, HX-D18; gates GT-HX-2, GT-HX-4,
// GT-HX-5, GT-HX-7).
//
// Each kill is listed once: the feed keeps a bounded list of target ids already listed or already
// expired (`seen`) and shows at most KILL_FEED_MAX_ROWS rows for KILL_FEED_TTL_TICKS each. Time is
// the tick the caller passes, so a pause (no steps) freezes every lifetime and a lower tick means
// a new round. State is held by game-runtime and replaced by the returned value. The state a
// caller passes is never trusted: it is rebuilt from guarded reads into fresh frozen copies and a
// bad part gives a fresh empty state. Nothing here throws and no argument is mutated.
//
// Statement order of reduceKillFeed (security-design-hud-extra 5.4): gate nowTick, read the state,
// rewind check, read the batch length and cap it, one counted loop over the batch, expire and keep
// the newest rows, one frozen return.

import { HUD_EXTRA_CONFIG } from './hud-extra-config';
import { HUD_EXTRA_COPY } from './hud-extra-copy';
import {
  isIdValue,
  isTickValue,
  readAt,
  readField,
  readLength,
  saturatingAdd,
} from './event-read';

export type ActorRef =
  | { readonly kind: 'player' }
  | { readonly kind: 'bot'; readonly ordinal: number }
  | { readonly kind: 'other' };

export interface KillFeedEntry {
  readonly key: string;
  readonly tick: number;
  readonly killer: ActorRef;
  readonly target: ActorRef;
  readonly headshot: boolean;
}

export interface KillFeed {
  readonly entries: readonly KillFeedEntry[];
  /** Target ids already listed or expired, oldest first, at most MAX_SEEN_KILLS. */
  readonly seen: readonly string[];
  readonly lastTick: number;
  /** Events beyond the per-call cap and unseen kills beyond the per-call limit. Saturating. */
  readonly droppedEvents: number;
}

export interface KillFeedRow {
  readonly key: string;
  readonly text: string;
  readonly headshot: boolean;
  readonly involvesPlayer: boolean;
}

const PLAYER_REF: ActorRef = Object.freeze({ kind: 'player' });
const OTHER_REF: ActorRef = Object.freeze({ kind: 'other' });
const EMPTY_ENTRIES: readonly KillFeedEntry[] = Object.freeze([]);
const EMPTY_SEEN: readonly string[] = Object.freeze([]);

/** The row of an unusable entry. The React layer skips a row whose key is empty (AM-SDD-HX-8). */
export const EMPTY_ROW: KillFeedRow = Object.freeze({
  key: '',
  text: '',
  headshot: false,
  involvesPlayer: false,
});

/** The working copy of a state: plain local arrays, never returned as they are. */
interface FeedSnapshot {
  readonly entries: KillFeedEntry[];
  readonly seen: string[];
  readonly lastTick: number;
  readonly dropped: number;
}

function emptySnapshot(): FeedSnapshot {
  return { entries: [], seen: [], lastTick: 0, dropped: 0 };
}

/** The reference of an id, by character codes: `player`, `bot-` plus 1 to 3 digits, else other. */
export function actorRef(id: string): ActorRef {
  if (id === 'player') return PLAYER_REF;
  const length = id.length;
  const isBotPrefix =
    length >= 5 &&
    length <= 7 &&
    id.charCodeAt(0) === 98 &&
    id.charCodeAt(1) === 111 &&
    id.charCodeAt(2) === 116 &&
    id.charCodeAt(3) === 45;
  if (!isBotPrefix) return OTHER_REF;
  let ordinal = 0;
  for (let i = 4; i < length; i += 1) {
    const code = id.charCodeAt(i);
    if (code < 48 || code > 57) return OTHER_REF;
    ordinal = ordinal * 10 + (code - 48);
  }
  return Object.freeze({ kind: 'bot', ordinal });
}

function readRef(value: unknown): ActorRef | null {
  const kind = readField(value, 'kind');
  if (kind === 'player') return PLAYER_REF;
  if (kind === 'other') return OTHER_REF;
  if (kind !== 'bot') return null;
  const ordinal = readField(value, 'ordinal');
  if (!isTickValue(ordinal) || ordinal > HUD_EXTRA_CONFIG.MAX_BOT_ORDINAL) return null;
  return Object.freeze({ kind: 'bot', ordinal });
}

function readEntry(value: unknown): KillFeedEntry | null {
  const key = readField(value, 'key');
  const tick = readField(value, 'tick');
  const headshot = readField(value, 'headshot');
  const killer = readRef(readField(value, 'killer'));
  const target = readRef(readField(value, 'target'));
  if (!isIdValue(key) || !isTickValue(tick) || typeof headshot !== 'boolean') return null;
  if (killer === null || target === null) return null;
  return Object.freeze({ key, tick, killer, target, headshot });
}

/** A whole state rebuilt from guarded reads, or null when any part is out of its domain. */
function readFeedState(feed: unknown): FeedSnapshot | null {
  const lastTick = readField(feed, 'lastTick');
  const dropped = readField(feed, 'droppedEvents');
  const entries = readField(feed, 'entries');
  const seen = readField(feed, 'seen');
  const entryCount = readLength(entries);
  const seenCount = readLength(seen);
  if (!isTickValue(lastTick) || !isTickValue(dropped)) return null;
  if (entryCount < 0 || entryCount > HUD_EXTRA_CONFIG.KILL_FEED_MAX_ROWS) return null;
  if (seenCount < 0 || seenCount > HUD_EXTRA_CONFIG.MAX_SEEN_KILLS) return null;
  const rebuiltEntries: KillFeedEntry[] = [];
  for (let i = 0; i < entryCount; i += 1) {
    const entry = readEntry(readAt(entries, i));
    if (entry === null) return null;
    rebuiltEntries.push(entry);
  }
  const rebuiltSeen: string[] = [];
  for (let i = 0; i < seenCount; i += 1) {
    const id = readAt(seen, i);
    if (!isIdValue(id)) return null;
    rebuiltSeen.push(id);
  }
  return { entries: rebuiltEntries, seen: rebuiltSeen, lastTick, dropped };
}

interface KilledEvent {
  readonly tick: number;
  readonly targetId: string;
  readonly killerId: string;
  readonly headshot: boolean;
}

/** An EntityKilled event reduced to typed fields; `type` is read once, then each field once. */
function readKilled(event: unknown): KilledEvent | null {
  if (readField(event, 'type') !== 'EntityKilled') return null;
  const tick = readField(event, 'tick');
  const targetId = readField(event, 'targetId');
  const killerId = readField(event, 'killerId');
  const headshot = readField(event, 'headshot');
  if (!isTickValue(tick) || !isIdValue(targetId) || !isIdValue(killerId)) return null;
  if (typeof headshot !== 'boolean') return null;
  return { tick, targetId, killerId, headshot };
}

/** The one place a state leaves this file: fresh frozen arrays, from `seenStart` for `seen`. */
function sealFeed(
  entries: readonly KillFeedEntry[],
  seen: readonly string[],
  seenStart: number,
  lastTick: number,
  dropped: number,
): KillFeed {
  const outEntries: KillFeedEntry[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry === undefined) continue;
    outEntries.push(entry);
  }
  const outSeen: string[] = [];
  for (let i = seenStart; i < seen.length; i += 1) {
    const id = seen[i];
    if (id === undefined) continue;
    outSeen.push(id);
  }
  return Object.freeze({
    entries: outEntries.length === 0 ? EMPTY_ENTRIES : Object.freeze(outEntries),
    seen: outSeen.length === 0 ? EMPTY_SEEN : Object.freeze(outSeen),
    lastTick,
    droppedEvents: dropped,
  });
}

export function createKillFeed(): KillFeed {
  return sealFeed([], [], 0, 0, 0);
}

function hasSeen(seen: readonly string[], start: number, id: string): boolean {
  for (let i = start; i < seen.length; i += 1) {
    if (seen[i] === id) return true;
  }
  return false;
}

export function reduceKillFeed(feed: unknown, events: unknown, nowTick: unknown): KillFeed {
  const read = readFeedState(feed);
  let state = read === null ? emptySnapshot() : read;
  if (!isTickValue(nowTick)) {
    return sealFeed(state.entries, state.seen, 0, state.lastTick, state.dropped);
  }
  if (nowTick < state.lastTick) state = emptySnapshot();
  const length = readLength(events);
  const count = length < 0 ? 0 : Math.min(length, HUD_EXTRA_CONFIG.MAX_EVENTS_PER_CALL);
  let dropped = state.dropped;
  if (length > count) dropped = saturatingAdd(dropped, length - count);
  const entries = state.entries;
  const seen = state.seen;
  let seenStart = 0;
  let fresh = 0;
  for (let i = 0; i < count; i += 1) {
    const killed = readKilled(readAt(events, i));
    if (killed === null) continue;
    if (hasSeen(seen, seenStart, killed.targetId)) continue;
    if (fresh >= HUD_EXTRA_CONFIG.MAX_SEEN_KILLS) {
      dropped = saturatingAdd(dropped, 1);
      continue;
    }
    fresh += 1;
    seen.push(killed.targetId);
    if (seen.length - seenStart > HUD_EXTRA_CONFIG.MAX_SEEN_KILLS) seenStart += 1;
    // A kill older than the lifetime is marked seen here and drops out at the expiry below.
    entries.push(
      Object.freeze({
        key: killed.targetId,
        tick: killed.tick,
        killer: actorRef(killed.killerId),
        target: actorRef(killed.targetId),
        headshot: killed.headshot,
      }),
    );
  }
  const live: KillFeedEntry[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry === undefined) continue;
    if (Math.max(0, nowTick - entry.tick) < HUD_EXTRA_CONFIG.KILL_FEED_TTL_TICKS) live.push(entry);
  }
  const maxRows = HUD_EXTRA_CONFIG.KILL_FEED_MAX_ROWS;
  const first = live.length > maxRows ? live.length - maxRows : 0;
  const rows: KillFeedEntry[] = [];
  for (let i = first; i < live.length; i += 1) {
    const entry = live[i];
    if (entry === undefined) continue;
    rows.push(entry);
  }
  return sealFeed(rows, seen, seenStart, nowTick, dropped);
}

// ---- Row text -------------------------------------------------------------------------------

/** A copy word: a string of 1 to MAX_COPY_WORD_LENGTH units, else the default. */
function wordOf(word: unknown, fallback: string): string {
  const ok =
    typeof word === 'string' &&
    word.length >= 1 &&
    word.length <= HUD_EXTRA_CONFIG.MAX_COPY_WORD_LENGTH;
  return ok ? word : fallback;
}

function labelOf(ref: ActorRef, you: string, bot: string, enemy: string): string {
  if (ref.kind === 'player') return you;
  if (ref.kind === 'other') return enemy;
  return bot + ' ' + (ref.ordinal < 10 ? '0' : '') + ref.ordinal;
}

/**
 * The row of an entry: `<killer> <eliminated> <target>`, plus ` (<headshot word>)` for a headshot.
 * Total (AM-SDD-HX-8): an unusable entry gives EMPTY_ROW, an unusable copy word its default.
 */
export function formatKillRow(entry: unknown, copy: unknown): KillFeedRow {
  const read = readEntry(entry);
  if (read === null) return EMPTY_ROW;
  const you = wordOf(readField(copy, 'you'), HUD_EXTRA_COPY.you);
  const bot = wordOf(readField(copy, 'bot'), HUD_EXTRA_COPY.bot);
  const enemy = wordOf(readField(copy, 'enemy'), HUD_EXTRA_COPY.enemy);
  const eliminated = wordOf(readField(copy, 'eliminated'), HUD_EXTRA_COPY.eliminated);
  const headshot = wordOf(readField(copy, 'headshot'), HUD_EXTRA_COPY.headshot);
  const killer = labelOf(read.killer, you, bot, enemy);
  const target = labelOf(read.target, you, bot, enemy);
  const base = killer + ' ' + eliminated + ' ' + target;
  return Object.freeze({
    key: read.key,
    text: read.headshot ? base + ' (' + headshot + ')' : base,
    headshot: read.headshot,
    involvesPlayer: read.killer.kind === 'player' || read.target.kind === 'player',
  });
}
