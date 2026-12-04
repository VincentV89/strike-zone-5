// The event gate (security-design-app-flow 4.1; GT-AF-1, GT-AF-2, GT-AF-8).
//
// decodeEvent turns any value into a fresh frozen DecodedEvent or null. It never throws. The type
// is read once; each payload field of an accepted event is read once; undeclared fields are never
// read. Names are compared with === in a switch, never looked up in an object, so '__proto__',
// 'constructor' and the like are not events. The two `try` statements of the unit are here
// (readProp, isEmptyList). The only type predicates of the unit are here too.

import type { AppEvent, RoundResultView, StorageStatus } from './app-types';

/** An accepted event, or the internal BadRoundEnded that stands for a malformed RoundEnded. */
export type DecodedEvent = AppEvent | { readonly type: 'BadRoundEnded' };

const NO_MISSING: readonly string[] = Object.freeze([]);
const UNREADABLE_MISSING: readonly string[] = Object.freeze(['unreadable']);

/** Plain read of a first-party value. A non-object, and any throw, reads as undefined. */
export function readProp(o: unknown, key: string): unknown {
  try {
    return typeof o === 'object' && o !== null ? Reflect.get(o, key) : undefined;
  } catch {
    return undefined;
  }
}

/** True for a readable empty array. Array.isArray throws for a revoked proxy, hence the try. */
export function isEmptyList(v: unknown): boolean {
  try {
    return Array.isArray(v) && v.length === 0;
  } catch {
    return false;
  }
}

export function isStorageStatus(v: unknown): v is StorageStatus {
  return v === 'ok' || v === 'blocked' || v === 'corrupt-reset';
}

/** The one unchecked claim of the unit (SDD-AF-10): only the own `result` word is read. */
export function isRoundResult(v: unknown): v is RoundResultView {
  if (typeof v !== 'object' || v === null) return false;
  const word = readProp(v, 'result');
  return word === 'Victory' || word === 'Defeat';
}

/** A patch value is kept only as a string or a number; anything else present becomes null. */
function patchValue(v: unknown): string | number | null | undefined {
  if (v === undefined) return undefined;
  return typeof v === 'string' || typeof v === 'number' ? v : null;
}

export function decodeEvent(event: unknown): DecodedEvent | null {
  const type = readProp(event, 'type');
  switch (type) {
    case 'PlatformReported': {
      const supported = readProp(event, 'supported');
      const missing = readProp(event, 'missing');
      const storage = readProp(event, 'storage');
      const ok = supported === true && isEmptyList(missing);
      return Object.freeze({
        type: 'PlatformReported',
        supported: ok,
        missing: ok ? NO_MISSING : UNREADABLE_MISSING,
        storage: storage === 'blocked' ? 'blocked' : 'ok',
      } as const);
    }
    case 'StorageChanged': {
      const status = readProp(event, 'status');
      return isStorageStatus(status)
        ? Object.freeze({ type: 'StorageChanged', status } as const)
        : null;
    }
    case 'SetupChanged': {
      const patch = readProp(event, 'patch');
      const mapId = patchValue(readProp(patch, 'mapId'));
      const botCount = patchValue(readProp(patch, 'botCount'));
      const difficulty = patchValue(readProp(patch, 'difficulty'));
      return Object.freeze({
        type: 'SetupChanged',
        patch: Object.freeze({ mapId, botCount, difficulty }),
      } as const);
    }
    case 'LoadProgress': {
      const done = readProp(event, 'done');
      const total = readProp(event, 'total');
      if (typeof done !== 'number' || typeof total !== 'number') return null;
      if (!Number.isInteger(done) || !Number.isInteger(total)) return null;
      return Object.freeze({ type: 'LoadProgress', done, total } as const);
    }
    case 'EnginePhaseChanged': {
      const phase = readProp(event, 'phase');
      if (phase === 'Combat') {
        return Object.freeze({ type: 'EnginePhaseChanged', phase: 'Combat' } as const);
      }
      if (phase === 'AwaitingLock') {
        return Object.freeze({ type: 'EnginePhaseChanged', phase: 'AwaitingLock' } as const);
      }
      return null;
    }
    case 'PointerLockChanged': {
      const locked = readProp(event, 'locked');
      const cause = readProp(event, 'cause');
      if (typeof locked !== 'boolean') return null;
      if (cause === 'focus-lost') {
        return Object.freeze({ type: 'PointerLockChanged', locked, cause: 'focus-lost' } as const);
      }
      return Object.freeze({ type: 'PointerLockChanged', locked } as const);
    }
    case 'VisibilityChanged': {
      const hidden = readProp(event, 'hidden');
      return typeof hidden === 'boolean'
        ? Object.freeze({ type: 'VisibilityChanged', hidden } as const)
        : null;
    }
    case 'RoundEnded': {
      const result = readProp(event, 'result');
      return isRoundResult(result)
        ? Object.freeze({ type: 'RoundEnded', result } as const)
        : Object.freeze({ type: 'BadRoundEnded' } as const);
    }
    case 'DismissStorageNotice':
      return Object.freeze({ type: 'DismissStorageNotice' } as const);
    case 'StartGame':
      return Object.freeze({ type: 'StartGame' } as const);
    case 'OpenSettings':
      return Object.freeze({ type: 'OpenSettings' } as const);
    case 'OpenControls':
      return Object.freeze({ type: 'OpenControls' } as const);
    case 'OpenAbout':
      return Object.freeze({ type: 'OpenAbout' } as const);
    case 'Back':
      return Object.freeze({ type: 'Back' } as const);
    case 'EscPressed':
      return Object.freeze({ type: 'EscPressed' } as const);
    case 'LoadReady':
      return Object.freeze({ type: 'LoadReady' } as const);
    case 'LoadFailed':
      return Object.freeze({ type: 'LoadFailed' } as const);
    case 'LockRequestRefused':
      return Object.freeze({ type: 'LockRequestRefused' } as const);
    case 'ResumeClicked':
      return Object.freeze({ type: 'ResumeClicked' } as const);
    case 'OpenPauseMenu':
      return Object.freeze({ type: 'OpenPauseMenu' } as const);
    case 'RestartRequested':
      return Object.freeze({ type: 'RestartRequested' } as const);
    case 'ToMainMenu':
      return Object.freeze({ type: 'ToMainMenu' } as const);
    case 'ConfirmAccepted':
      return Object.freeze({ type: 'ConfirmAccepted' } as const);
    case 'Cancelled':
      return Object.freeze({ type: 'Cancelled' } as const);
    case 'PlayAgain':
      return Object.freeze({ type: 'PlayAgain' } as const);
    case 'Retry':
      return Object.freeze({ type: 'Retry' } as const);
    case 'RuntimeFault':
      return Object.freeze({ type: 'RuntimeFault' } as const);
    default:
      return null;
  }
}
