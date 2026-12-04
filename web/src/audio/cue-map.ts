// Event to cue mapping (BR-AU-CUE-01 to 12, gates GT-AU-2 and GT-AU-3, decision SDD-AU-5).
//
// snapshotEvent turns one entry of the caller's batch into a frozen literal that holds only the
// fields the mapping uses. isSimEvent runs first, but its verdict is never trusted for a second
// read: every used field is read once more through readProp and judged by an accept form
// (a getter can answer differently on a later read). mapEvent is a pure function of the snapshot
// and the roster. It reads no clock, no volume and no engine state.

import { isSimEvent } from '../sim-core/index';
import {
  AUDIO_CONFIG,
  isId,
  isTick,
  priorityFor,
  readIndex,
  readList,
  readProp,
  readVec3,
} from './audio-config';
import type {
  CueDraft,
  EventSnap,
  ListenerPose,
  MapResult,
  RosterEntry,
  SoundId,
  ViewMemo,
} from './audio-types';
import { listenerFrom } from './spatial';

const IGNORED: EventSnap = Object.freeze({ type: 'ignored' } as const);
const NONE: MapResult = Object.freeze({ kind: 'none' } as const);
const UNKNOWN_WEAPON: MapResult = Object.freeze({ kind: 'unknown-weapon' } as const);

/** One validated event as a frozen literal, or null when it fails the guard or a field is bad. */
export function snapshotEvent(entry: unknown): EventSnap | null {
  if (!isSimEvent(entry)) return null;
  const type = readProp(entry, 'type');
  const tick = readProp(entry, 'tick');
  switch (type) {
    case 'ShotImpact':
    case 'NoiseEmitted':
    case 'BotStateChanged':
    case 'RoundPhaseChanged':
      return IGNORED;
    case 'ShotFired': {
      const shooterId = readProp(entry, 'shooterId');
      const weaponId = readProp(entry, 'weaponId');
      const origin = readVec3(readProp(entry, 'origin'));
      if (!isTick(tick) || !isId(shooterId) || !isId(weaponId) || origin === null) return null;
      return Object.freeze({ type, tick, shooterId, weaponId, origin });
    }
    case 'ShotHit': {
      const targetId = readProp(entry, 'targetId');
      if (!isTick(tick) || !isId(targetId)) return null;
      return Object.freeze({ type, tick, targetId });
    }
    case 'EntityKilled': {
      const targetId = readProp(entry, 'targetId');
      if (!isTick(tick) || !isId(targetId)) return null;
      return Object.freeze({ type, tick, targetId });
    }
    case 'Footstep': {
      const entityId = readProp(entry, 'entityId');
      const pos = readVec3(readProp(entry, 'pos'));
      if (!isTick(tick) || !isId(entityId) || pos === null) return null;
      return Object.freeze({ type, tick, entityId, pos });
    }
    case 'WeaponEvent': {
      const entityId = readProp(entry, 'entityId');
      const kind = readProp(entry, 'kind');
      if (!isTick(tick) || !isId(entityId) || typeof kind !== 'string') return null;
      return Object.freeze({ type, tick, entityId, reload: kind === 'reload-start' });
    }
    case 'RoundEnded': {
      const result = readProp(entry, 'result');
      if (!isTick(tick) || (result !== 'Victory' && result !== 'Defeat')) return null;
      return Object.freeze({ type, tick, victory: result === 'Victory' });
    }
    default:
      return null;
  }
}

/** Sound of a weapon id (closed list, compared with ===), or null for an unknown weapon. */
function fireSoundFor(weaponId: string): SoundId | null {
  switch (weaponId) {
    case 'assault-rifle':
      return 'fire-rifle';
    case 'pistol':
      return 'fire-pistol';
    case 'sniper':
      return 'fire-sniper';
    default:
      return null;
  }
}

function cue(sound: SoundId, own: boolean, source: CueDraft['source'], tick: number): MapResult {
  const draft: CueDraft = Object.freeze({ sound, priority: priorityFor(sound, own), source, tick });
  return Object.freeze({ kind: 'cue', cue: draft } as const);
}

/** Finds a bot in the roster. A counted loop, at most MAX_ROSTER_SCAN entries. */
function findBot(roster: readonly RosterEntry[], id: string): RosterEntry | null {
  const limit = Math.min(roster.length, AUDIO_CONFIG.MAX_ROSTER_SCAN);
  for (let i = 0; i < limit; i++) {
    const entry = roster[i];
    if (entry !== undefined && entry.id === id) return entry;
  }
  return null;
}

/**
 * The cue of one event, 'none' for a silent event, or 'unknown-weapon'. The roster is a function
 * so that the view is read only when an EntityKilled event needs it.
 */
export function mapEvent(snap: EventSnap, getRoster: () => readonly RosterEntry[]): MapResult {
  switch (snap.type) {
    case 'ShotFired': {
      const sound = fireSoundFor(snap.weaponId);
      if (sound === null) return UNKNOWN_WEAPON;
      const own = snap.shooterId === 'player';
      return cue(sound, own, own ? null : snap.origin, snap.tick);
    }
    case 'ShotHit':
      return cue(
        snap.targetId === 'player' ? 'player-damage' : 'hit-confirm',
        true,
        null,
        snap.tick,
      );
    case 'EntityKilled': {
      const bot = findBot(getRoster(), snap.targetId);
      return bot === null ? NONE : cue('enemy-death', false, bot.pos, snap.tick);
    }
    case 'Footstep': {
      const own = snap.entityId === 'player';
      return cue('footstep', own, own ? null : snap.pos, snap.tick);
    }
    case 'WeaponEvent':
      return snap.reload && snap.entityId === 'player'
        ? cue('reload', true, null, snap.tick)
        : NONE;
    case 'RoundEnded':
      return cue(snap.victory ? 'victory' : 'defeat', true, null, snap.tick);
    case 'ignored':
      return NONE;
  }
}

/** The bots of the view as a roster: id and position, read once. Dead bots stay. */
export function rosterFrom(view: unknown): readonly RosterEntry[] {
  const bots = readProp(view, 'bots');
  const list = readList(bots, AUDIO_CONFIG.MAX_ROSTER_SCAN);
  if (list.kind === 'bad') return Object.freeze([]);
  const roster: RosterEntry[] = [];
  for (let i = 0; i < list.count; i++) {
    const bot = readIndex(bots, i);
    const id = readProp(bot, 'id');
    const pos = readVec3(readProp(bot, 'pos'));
    if (isId(id) && pos !== null) roster.push(Object.freeze({ id, pos }));
  }
  return Object.freeze(roster);
}

/** Per-call memo: the roster and the listener are built at most once, when first needed. */
export function createViewMemo(view: unknown): ViewMemo {
  let roster: readonly RosterEntry[] | null = null;
  let listener: ListenerPose | null | undefined;
  return {
    roster: () => {
      if (roster === null) roster = rosterFrom(view);
      return roster;
    },
    listener: () => {
      if (listener === undefined) listener = listenerFrom(view);
      return listener;
    },
  };
}
