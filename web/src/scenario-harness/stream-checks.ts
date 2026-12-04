// Event-stream invariants ES-1 to ES-8, field sanity, and the result and statistics cross-checks
// (BR-SH-32, BR-SH-34 to BR-SH-38). All functions are pure and total over SimEvent lists: they
// read each event once and return findings with closed details. A finding holds a code, the tick
// and a literal detail, never a received value.

import type { RoundResultView, RoundStats, SimEvent } from '../round-engine/index';

export type StreamCode = 'stream-violation' | 'stats-mismatch' | 'bad-event';
export interface StreamFinding {
  readonly code: StreamCode;
  readonly tick: number;
  readonly detail: string;
}

/** A local copy of the four moves a round makes (OI-SH-5); a behavioural test guards the drift. */
export const PHASE_MOVE_TABLE: readonly string[] = Object.freeze([
  'Countdown>Combat',
  'Countdown>AwaitingLock',
  'AwaitingLock>Combat',
  'Combat>Ended',
]);

const MAX_STREAM_FINDINGS = 20;

class Sink {
  readonly items: StreamFinding[] = [];

  add(code: StreamCode, tick: number, detail: string): void {
    if (this.items.length < MAX_STREAM_FINDINGS) this.items.push({ code, tick, detail });
  }
}

/** Sanity of the numbers of an event that isSimEvent accepts (BR-SH-36). Null when fine. */
export function fieldProblem(event: SimEvent): string | null {
  if (event.type === 'ShotHit') {
    const { damage, absorbed } = event;
    if (!Number.isFinite(damage) || damage < 0) return 'ShotHit damage';
    if (!Number.isFinite(absorbed) || absorbed < 0 || absorbed > damage) return 'ShotHit absorbed';
    if (event.zone !== 'head' && event.zone !== 'body') return 'ShotHit zone';
  }
  if (event.type === 'RoundEnded' && event.result !== 'Victory' && event.result !== 'Defeat') {
    return 'RoundEnded result';
  }
  return null;
}

/** ES-1 to ES-8 over the events of one round segment. `roster` holds the bot ids of the round. */
export function checkStream(
  events: readonly SimEvent[],
  roster: readonly string[],
): readonly StreamFinding[] {
  const sink = new Sink();
  const rosterIds = new Set(roster);
  const shots = new Set<number>();
  const playerShotTicks = new Set<number>();
  const hits = new Set<string>();
  const killed = new Map<string, number>();
  let lastTick = -1;
  let phase = '';
  let endedTick = -1;
  let ended = false;
  let roundEnded = 0;
  let roundEndedTick = -1;

  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event === undefined) continue;
    const tick = event.tick;
    if (i === 0 && !(event.type === 'RoundPhaseChanged' && event.phase === 'Countdown' && tick === 0)) {
      sink.add('stream-violation', tick, 'ES-2 first event');
    }
    if (tick < lastTick) sink.add('stream-violation', tick, 'ES-1 tick decreased');
    lastTick = tick;
    if (ended && !(event.type === 'RoundEnded' && tick === endedTick)) {
      sink.add('stream-violation', tick, 'ES-4 event after Ended');
    }
    switch (event.type) {
      case 'RoundPhaseChanged': {
        if (phase === '') {
          phase = event.phase;
        } else {
          const move = phase + '>' + event.phase;
          if (!PHASE_MOVE_TABLE.includes(move)) sink.add('stream-violation', tick, 'ES-3 phase move');
          phase = event.phase;
        }
        if (event.phase === 'Ended') {
          ended = true;
          endedTick = tick;
        }
        break;
      }
      case 'RoundEnded':
        roundEnded += 1;
        roundEndedTick = tick;
        break;
      case 'ShotFired': {
        shots.add(event.shotId);
        if (event.shooterId === 'player') {
          playerShotTicks.add(tick);
        } else if (!rosterIds.has(event.shooterId)) {
          sink.add('stream-violation', tick, 'ES-7 unknown shooter');
        } else {
          const diedAt = killed.get(event.shooterId);
          if (diedAt !== undefined && diedAt < tick) sink.add('stream-violation', tick, 'ES-7 dead shooter');
        }
        break;
      }
      case 'ShotHit': {
        if (!shots.has(event.shotId)) sink.add('stream-violation', tick, 'ES-6 hit without shot');
        hits.add(String(tick) + ':' + event.targetId);
        break;
      }
      case 'ShotImpact':
        if (!shots.has(event.shotId)) sink.add('stream-violation', tick, 'ES-6 impact without shot');
        break;
      case 'EntityKilled': {
        if (!hits.has(String(tick) + ':' + event.targetId)) {
          sink.add('stream-violation', tick, 'ES-5 kill without hit');
        }
        if (killed.has(event.targetId)) sink.add('stream-violation', tick, 'ES-5 killed twice');
        killed.set(event.targetId, tick);
        break;
      }
      case 'NoiseEmitted':
        if (!playerShotTicks.has(tick)) sink.add('stream-violation', tick, 'ES-8 noise without shot');
        break;
      default:
        break;
    }
  }
  if (ended && roundEnded !== 1) sink.add('stream-violation', endedTick, 'ES-4 RoundEnded count');
  if (!ended && roundEnded > 0) sink.add('stream-violation', roundEndedTick, 'ES-4 RoundEnded without Ended');
  if (ended && roundEnded === 1 && roundEndedTick !== endedTick) {
    sink.add('stream-violation', roundEndedTick, 'ES-4 RoundEnded tick');
  }
  return Object.freeze(sink.items);
}

/** BR-SH-37: the last RoundEnded equals result(). */
export function checkResult(
  events: readonly SimEvent[],
  result: RoundResultView | null,
  enemiesRemaining: number,
): readonly StreamFinding[] {
  const sink = new Sink();
  let ended: SimEvent | null = null;
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event !== undefined && event.type === 'RoundEnded') ended = event;
  }
  if (result === null || ended === null || ended.type !== 'RoundEnded') {
    sink.add('stream-violation', ended === null ? 0 : ended.tick, 'result and RoundEnded disagree');
    return Object.freeze(sink.items);
  }
  if (ended.result !== result.result || ended.reason !== result.reason) {
    sink.add('stream-violation', ended.tick, 'result differs from RoundEnded');
  }
  if (ended.tick !== result.endedAtTick) sink.add('stream-violation', ended.tick, 'endedAtTick differs');
  if (result.enemiesRemaining !== enemiesRemaining) {
    sink.add('stream-violation', ended.tick, 'enemies remaining differs');
  }
  return Object.freeze(sink.items);
}

/** BR-SH-38: statistics recounted from the events of the round. Damage figures are not recounted. */
export function checkStats(events: readonly SimEvent[], stats: RoundStats): readonly StreamFinding[] {
  const sink = new Sink();
  let kills = 0;
  let deaths = 0;
  let headshots = 0;
  let fired = 0;
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event === undefined) continue;
    if (event.type === 'EntityKilled') {
      if (event.killerId === 'player') {
        kills += 1;
        if (event.headshot) headshots += 1;
      }
      if (event.targetId === 'player') deaths += 1;
    } else if (event.type === 'ShotFired' && event.shooterId === 'player') {
      fired += 1;
    }
  }
  const bad = (name: string): void => sink.add('stats-mismatch', 0, name);
  if (stats.kills !== kills) bad('kills');
  if (stats.deaths !== deaths) bad('deaths');
  if (stats.headshots !== headshots) bad('headshots');
  if (stats.shotsFired !== fired) bad('shotsFired');
  if (stats.shotsHit > stats.shotsFired) bad('shotsHit');
  const accuracyOk =
    fired === 0 ? stats.accuracy === 0 : stats.accuracy >= 0 && stats.accuracy <= 100;
  if (!accuracyOk) bad('accuracy');
  return Object.freeze(sink.items);
}

/** The cap of findings one check can return, for tests. */
export const STREAM_FINDING_CAP = MAX_STREAM_FINDINGS;
