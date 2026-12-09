import { describe, expect, it } from 'vitest';
import { COUNTDOWN_SECONDS, RoundClock, evaluateOutcome } from '../../src/round/roundRules';

describe('outcome order', () => {
  it('player death → defeat', () => {
    expect(evaluateOutcome({ playerHealth: 0, botsAlive: 3, timeRemaining: 50 })).toEqual({
      result: 'defeat',
      reason: 'You were eliminated',
    });
  });
  it('all bots dead → victory', () => {
    expect(evaluateOutcome({ playerHealth: 10, botsAlive: 0, timeRemaining: 50 })?.result).toBe(
      'victory',
    );
  });
  it('timer expiry → defeat (Time Expired)', () => {
    expect(evaluateOutcome({ playerHealth: 10, botsAlive: 2, timeRemaining: 0 })).toEqual({
      result: 'defeat',
      reason: 'Time Expired',
    });
  });
  it('simultaneous player death and last bot death → defeat', () => {
    expect(evaluateOutcome({ playerHealth: 0, botsAlive: 0, timeRemaining: 10 })?.result).toBe(
      'defeat',
    );
  });
  it('round continues otherwise', () => {
    expect(evaluateOutcome({ playerHealth: 50, botsAlive: 1, timeRemaining: 10 })).toBeNull();
  });
});

describe('RoundClock', () => {
  it('holds the timer during the 3 s countdown, then counts down', () => {
    const c = new RoundClock(60);
    c.reset(60);
    expect(c.phase).toBe('countdown');
    let started = false;
    for (let i = 0; i < 179; i++) started = c.tick(1 / 60) || started;
    expect(started).toBe(false);
    expect(c.timeRemaining).toBe(60);
    for (let i = 0; i < 2; i++) started = c.tick(1 / 60) || started;
    expect(started).toBe(true);
    expect(c.phase).toBe('combat');
    c.tick(1);
    expect(c.timeRemaining).toBeCloseTo(59);
    expect(COUNTDOWN_SECONDS).toBe(3);
    c.tick(100);
    expect(c.timeRemaining).toBe(0);
  });
  it('does not tick when idle or ended', () => {
    const c = new RoundClock(60);
    c.tick(5);
    expect(c.timeRemaining).toBe(60);
    c.phase = 'ended';
    c.tick(5);
    expect(c.timeRemaining).toBe(60);
  });
});
