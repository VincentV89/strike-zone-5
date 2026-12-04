// The HUD presenter: the only stateful entity of the unit (WF-5; rules BR-HUD-40 to BR-HUD-49;
// decisions D-HUD-4, SDD-HN-1, SDD-HN-5; amendments AM-NFR-HN-4, AM-SDD-HN-9; invariants
// IV-HUD-6 to IV-HUD-11; requirement SEC-HN-07).
//
// game-runtime calls present(view, events, nowMs) once per animation frame with the batch drained
// in that frame and a monotonic millisecond value from its Clock, and renders only a non-null
// frame. hud supplies the 30 Hz gate and game-runtime executes it; there is no second throttle.
//
// present has two phases. Phase 1 computes everything into locals and writes nothing to the
// object: marker, model, announcement, dirty flag, due flag, the frame and the two values that
// would be stored. Every call that can throw (reduceHitMarker, selectHudModel) is in Phase 1, so a
// missing object leaves the presenter unchanged (the TypeError is the only permitted throw and
// reaches the game-runtime loop catch; this unit has no try or catch). Phase 2 is one marked block
// of four assignments with no call, no new and no conditional. The marker and the announcement
// state are committed on EVERY call, also when the gate withholds the frame, so a hit that arrives
// during the wait is never lost. The gate stamp and the last frame are committed only when a frame
// is returned.
//
// Everything held is replaced, never mutated: the marker, the announcement record and the frame
// are frozen values, and no reference to an argument survives a call.

import type { GameView, SimEvent } from '../round-engine/index';
import { NO_ANNOUNCEMENTS, alertsOf, reduceAnnouncement } from './announcements';
import type { AnnouncementKey, AnnouncementState } from './announcements';
import { NO_HIT_MARKER, reduceHitMarker } from './hit-marker';
import type { HitMarkerState } from './hit-marker';
import { isDue, stampOf } from './hud-gate';
import { hudModelEquals, selectHudModel } from './hud-model';
import type { HudModel } from './hud-model';

export interface HudFrame {
  readonly model: HudModel;
  readonly announcement: {
    readonly seq: number;
    readonly key: AnnouncementKey | null;
  };
}

function makeFrame(model: HudModel, ann: AnnouncementState): HudFrame {
  return Object.freeze({
    model,
    announcement: Object.freeze({ seq: ann.seq, key: ann.key }),
  });
}

export class HudPresenter {
  #marker: HitMarkerState = NO_HIT_MARKER;
  #ann: AnnouncementState = NO_ANNOUNCEMENTS;
  #lastMs: number | null = null;
  #last: HudFrame | null = null;

  /** The frame to render, or null when nothing changed or the gate waits. */
  present(view: GameView, events: readonly SimEvent[], nowMs: number): HudFrame | null {
    const tick = view.tick;
    const marker = reduceHitMarker(this.#marker, events, tick);
    const model = selectHudModel(view, marker);
    const ann = reduceAnnouncement(this.#ann, alertsOf(model), tick);
    const last = this.#last;
    const dirty =
      last === null || ann.seq !== last.announcement.seq || !hudModelEquals(model, last.model);
    // A tick that went backwards is a new round (BR-HUD-49): the gate is treated as cleared, so
    // the first frame of the new round is not withheld by the interval of the old one.
    const restarted = tick < this.#ann.lastTick;
    const emit = dirty && isDue(restarted ? null : this.#lastMs, nowMs);
    const frame = emit ? makeFrame(model, ann) : null;
    const nextMs = emit ? stampOf(nowMs) : this.#lastMs;
    const nextLast = emit ? frame : last;
    // >>> commit begin
    this.#marker = marker;
    this.#ann = ann;
    this.#lastMs = nextMs;
    this.#last = nextLast;
    // <<< commit end
    return frame;
  }

  /**
   * Back to empty. The next call returns a frame. The announcement counter keeps going, so a
   * React key is never reused (IV-HUD-7).
   */
  reset(): void {
    const ann: AnnouncementState = Object.freeze({
      prev: null,
      seq: this.#ann.seq,
      key: null,
      lastTick: 0,
    });
    // >>> commit begin
    this.#marker = NO_HIT_MARKER;
    this.#ann = ann;
    this.#lastMs = null;
    this.#last = null;
    // <<< commit end
  }
}
