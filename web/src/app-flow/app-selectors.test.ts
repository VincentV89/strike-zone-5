// The four selectors (business-rules-app-flow BR-AF-18, 31, 39, 67; security-requirements-app-flow
// T-AF-115). The grid over the whole AppState type space is in explore.test.ts (T-AF-102).

import { describe, expect, it } from 'vitest';
import { initialAppState } from './app-reducer';
import {
  focusTargetFor,
  isSimulationRunning,
  loadingPercent,
  storageNoticeVisible,
} from './app-selectors';
import { PAUSE_VIEWS, SCREENS } from './app-types';
import type { AppState, PauseView, Screen, StorageStatus } from './app-types';

const INIT = initialAppState();
const make = (over: Partial<AppState>): AppState => Object.freeze({ ...INIT, ...over });
const paused = (view: PauseView, resuming = false): AppState =>
  make({
    screen: 'Paused',
    returnTo: 'Playing',
    pause: Object.freeze({ reason: 'lock-released', view, resuming }),
  });

describe('isSimulationRunning (T-AF-39)', () => {
  it('is true exactly for Countdown and Playing, whatever the other fields are', () => {
    const running = new Set<Screen>(['Countdown', 'Playing']);
    let cells = 0;
    for (const screen of SCREENS) {
      for (const view of [null, ...PAUSE_VIEWS]) {
        for (const resuming of [false, true]) {
          const pause = view === null ? null : Object.freeze({ reason: 'hidden' as const, view, resuming });
          const state = make({ screen, pause });
          expect(isSimulationRunning(state), screen + String(view)).toBe(running.has(screen));
          cells += 1;
        }
      }
    }
    expect(cells).toBe(13 * 5 * 2);
  });
});

describe('loadingPercent (T-AF-31, T-AF-115)', () => {
  const percent = (done: number, total: number): number =>
    loadingPercent(make({ screen: 'Loading', loading: { done, total } }));

  it('is 0 without progress and 0 for an unknown total', () => {
    expect(loadingPercent(INIT)).toBe(0);
    expect(percent(0, 0)).toBe(0);
  });

  it('matches an integer-division oracle for every total up to 1,000', () => {
    let cells = 0;
    for (let total = 1; total <= 1000; total += 1) {
      for (let done = 0; done <= total; done += 1) {
        const value = percent(done, total);
        let expected = 0;
        if (total <= 40) {
          // repeated subtraction: how many whole totals fit in done * 100
          let rest = done * 100;
          while (rest >= total) {
            rest -= total;
            expected += 1;
          }
          expect(value, done + '/' + total).toBe(expected);
        }
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(100);
        if (done === total) expect(value).toBe(100);
        cells += 1;
      }
    }
    expect(cells).toBe(501500);
    const table: Array<[number, number, number]> = [
      [0, 10, 0],
      [1, 10, 10],
      [3, 10, 30],
      [1, 3, 33],
      [2, 3, 66],
      [7, 8, 87],
      [10, 10, 100],
      [1, 1000, 0],
      [999, 1000, 99],
      [1000, 1000, 100],
    ];
    for (const [done, total, expected] of table) expect(percent(done, total), done + '/' + total).toBe(expected);
  });

  it('gives 0 for values that are not a sensible progress', () => {
    const bad: Array<[unknown, unknown]> = [
      [0.5, 10],
      [1, 2.5],
      [-1, 10],
      [11, 10],
      [Number.NaN, 10],
      [1, Number.NaN],
      [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
      ['5', 10],
      [5, '10'],
      [5, -10],
      [1, 0],
    ];
    for (const [done, total] of bad) {
      expect(loadingPercent(make({ screen: 'Loading', loading: { done, total } as never })), String(done) + '/' + String(total)).toBe(0);
    }
  });
});

describe('storageNoticeVisible (T-AF-18)', () => {
  it('is true exactly for blocked, not dismissed, on a menu screen or the pause settings view', () => {
    const statuses: StorageStatus[] = ['ok', 'blocked', 'corrupt-reset'];
    let cells = 0;
    for (const screen of SCREENS) {
      for (const view of PAUSE_VIEWS) {
        for (const storage of statuses) {
          for (const storageNoticeDismissed of [false, true]) {
            const pause = screen === 'Paused' ? Object.freeze({ reason: 'hidden' as const, view, resuming: false }) : null;
            const state = make({ screen, pause, storage, storageNoticeDismissed });
            const onMenu = screen === 'MainMenu' || screen === 'Settings' || screen === 'Controls' || screen === 'About';
            const onPauseSettings = screen === 'Paused' && view === 'settings';
            const expected = storage === 'blocked' && !storageNoticeDismissed && (onMenu || onPauseSettings);
            expect(storageNoticeVisible(state), [screen, view, storage, storageNoticeDismissed].join()).toBe(expected);
            cells += 1;
          }
        }
      }
    }
    expect(cells).toBe(13 * 4 * 3 * 2);
  });
});

describe('focusTargetFor (T-AF-67)', () => {
  it('follows the table of interaction-spec section 2', () => {
    const rows: Array<[AppState, string | null]> = [
      [make({ screen: 'Boot' }), null],
      [make({ screen: 'Loading', loading: { done: 0, total: 0 } }), null],
      [make({ screen: 'Countdown' }), null],
      [make({ screen: 'ErrorUnsupported' }), 'heading'],
      [make({ screen: 'MainMenu' }), 'play-game'],
      [make({ screen: 'Settings', returnTo: 'MainMenu' }), 'settings-first'],
      [make({ screen: 'Controls', returnTo: 'MainMenu' }), 'back'],
      [make({ screen: 'About', returnTo: 'MainMenu' }), 'back'],
      [make({ screen: 'Playing' }), 'canvas'],
      [paused('menu'), 'resume'],
      [paused('settings'), 'settings-first'],
      [paused('confirm-restart'), 'cancel'],
      [paused('confirm-menu'), 'cancel'],
      [make({ screen: 'Ended' }), 'play-again'],
      [make({ screen: 'ErrorLockLost', returnTo: 'Playing' }), 'click-to-resume'],
      [make({ screen: 'ErrorMapLoad' }), 'retry'],
    ];
    expect(rows.length).toBe(16);
    for (const [state, expected] of rows) {
      expect(focusTargetFor(state), state.screen + (state.pause?.view ?? '')).toBe(expected);
    }
  });

  it('gives null for a Paused state without pause details (T-AF-102 type-space case)', () => {
    expect(focusTargetFor(make({ screen: 'Paused', pause: null }))).toBeNull();
    expect(storageNoticeVisible(make({ screen: 'Paused', pause: null, storage: 'blocked' }))).toBe(false);
  });
});
