// The one error the renderer throws (BR-RN-05, AM-RN-5; security-design-renderer GT-RN-9).
//
// `reason` is one of four closed values. The message is a literal per reason and never contains a
// received value; the caught value is kept only as `cause`. The constructor builds an Error and
// does not throw, so no core file holds a `throw` statement.

export type RendererInitReason =
  | 'webgl2-unavailable'
  | 'context-lost-at-init'
  | 'init-invalid'
  | 'scene-build-failed';

export const RENDERER_INIT_REASONS: readonly RendererInitReason[] = Object.freeze([
  'webgl2-unavailable',
  'context-lost-at-init',
  'init-invalid',
  'scene-build-failed',
] as const);

function normaliseReason(reason: unknown): RendererInitReason {
  switch (reason) {
    case 'webgl2-unavailable':
      return 'webgl2-unavailable';
    case 'context-lost-at-init':
      return 'context-lost-at-init';
    case 'scene-build-failed':
      return 'scene-build-failed';
    default:
      return 'init-invalid';
  }
}

function messageFor(reason: RendererInitReason): string {
  switch (reason) {
    case 'webgl2-unavailable':
      return 'WebGL2 is not available in this browser.';
    case 'context-lost-at-init':
      return 'The WebGL context was already lost when the renderer started.';
    case 'scene-build-failed':
      return 'The map scene could not be built.';
    default:
      return 'The renderer start-up input is not usable.';
  }
}

export class RendererInitError extends Error {
  readonly reason: RendererInitReason;

  constructor(reason: RendererInitReason, cause?: unknown) {
    const safe = normaliseReason(reason);
    super(messageFor(safe), { cause });
    this.name = 'RendererInitError';
    this.reason = safe;
  }
}
