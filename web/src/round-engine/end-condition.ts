// resolveEndCondition (rules BR-RE-41 to BR-RE-44; decisions D-RE-4, D-RE-17; amendment AM-RE-6;
// gate GT-RE-11).
//
// Pure: the three possible results are shared frozen constants and the input is never changed. The
// order is fixed by RD-3: player death first, then no bot left, then the timer. When all three are
// true in one tick the result is Defeat with reason Eliminated (BR-RE-44). Input outside the domain
// is a first-party bug and throws one literal message (D-RE-17); extra fields are ignored.

import { fail, isBoundedNumber, isCounter, readProp } from './round-config';

export type EndReason = 'Eliminated' | 'All enemies down' | 'Time expired';

export interface EndCondition {
  readonly result: 'Victory' | 'Defeat';
  readonly reason: EndReason;
}

export interface EndConditionInput {
  readonly playerHealth: number;
  readonly botsAlive: number;
  readonly remainingTicks: number;
}

const ELIMINATED: EndCondition = Object.freeze({ result: 'Defeat', reason: 'Eliminated' });
const ALL_DOWN: EndCondition = Object.freeze({ result: 'Victory', reason: 'All enemies down' });
const EXPIRED: EndCondition = Object.freeze({ result: 'Defeat', reason: 'Time expired' });

/**
 * Defeat (Eliminated) when health is 0 or below, else Victory when no bot is alive, else Defeat
 * (Time expired) when no tick is left, else null. Throws InvariantError, literal message, for an
 * input that is not an object, a health or timer that is not finite, or a bot count that is not a
 * non-negative safe integer.
 */
export function resolveEndCondition(s: EndConditionInput): EndCondition | null {
  const playerHealth = readProp(s, 'playerHealth');
  const botsAlive = readProp(s, 'botsAlive');
  const remainingTicks = readProp(s, 'remainingTicks');
  // The typeof tests narrow the three locals for the compiler; isBoundedNumber is the accept form
  // (NaN and both infinities fail it) and isCounter the safe-integer test.
  if (
    typeof playerHealth !== 'number' ||
    typeof remainingTicks !== 'number' ||
    !isBoundedNumber(playerHealth, Number.MAX_VALUE) ||
    !isBoundedNumber(remainingTicks, Number.MAX_VALUE) ||
    !isCounter(botsAlive)
  ) {
    fail('resolveEndCondition: input is out of domain');
  }
  if (playerHealth <= 0) return ELIMINATED;
  if (botsAlive === 0) return ALL_DOWN;
  if (remainingTicks <= 0) return EXPIRED;
  return null;
}
