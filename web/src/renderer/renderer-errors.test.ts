// T-RN-05 (closed reasons, literal messages, cause kept), T-RN-06 (hostile causes never reach the
// message). Status: written, run only under a Bun stand-in.

import { describe, expect, it } from 'vitest';
import { RENDERER_INIT_REASONS, RendererInitError } from './renderer-errors';
import type { RendererInitReason } from './renderer-errors';

const MESSAGES: Readonly<Record<RendererInitReason, string>> = {
  'webgl2-unavailable': 'WebGL2 is not available in this browser.',
  'context-lost-at-init': 'The WebGL context was already lost when the renderer started.',
  'init-invalid': 'The renderer start-up input is not usable.',
  'scene-build-failed': 'The map scene could not be built.',
};

describe('RendererInitError (BR-RN-05)', () => {
  it('has exactly four closed reasons', () => {
    expect([...RENDERER_INIT_REASONS].sort()).toEqual(
      ['context-lost-at-init', 'init-invalid', 'scene-build-failed', 'webgl2-unavailable'].sort(),
    );
    expect(Object.isFrozen(RENDERER_INIT_REASONS)).toBe(true);
  });

  it('is an Error with a literal message per reason', () => {
    const seen = new Set<string>();
    for (const reason of RENDERER_INIT_REASONS) {
      const error = new RendererInitError(reason);
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(RendererInitError);
      expect(error.name).toBe('RendererInitError');
      expect(error.reason).toBe(reason);
      expect(error.message).toBe(MESSAGES[reason]);
      seen.add(error.message);
    }
    expect(seen.size).toBe(4);
  });

  it('keeps the caught value only as cause, also when it is undefined', () => {
    const cause = new Error('inner');
    expect(new RendererInitError('scene-build-failed', cause).cause).toBe(cause);
    const bare = new RendererInitError('init-invalid');
    expect(Object.hasOwn(bare, 'cause')).toBe(true);
    expect(bare.cause).toBeUndefined();
  });

  it('never puts a received value into the message (T-RN-06)', () => {
    const secret = 'SECRET-TEXT-1234';
    const hostile: unknown[] = [
      new Error(secret),
      secret,
      { toString: () => secret },
      Object.create(null),
      Symbol(secret),
      5,
      null,
    ];
    for (const cause of hostile) {
      const error = new RendererInitError('webgl2-unavailable', cause);
      expect(error.message).toBe(MESSAGES['webgl2-unavailable']);
      expect(error.message.includes(secret)).toBe(false);
    }
  });

  it('turns an unknown reason into init-invalid', () => {
    for (const bad of ['', 'constructor', '__proto__', 'WEBGL2-UNAVAILABLE', null, undefined, 3, Symbol('x')]) {
      const error = new RendererInitError(bad as unknown as RendererInitReason);
      expect(error.reason).toBe('init-invalid');
      expect(error.message).toBe(MESSAGES['init-invalid']);
    }
  });
});
