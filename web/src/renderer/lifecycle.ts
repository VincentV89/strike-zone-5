// Renderer lifecycle (business-logic-model-renderer section 4.1, BR-RN-01 to BR-RN-03).
//
//   ready --context-lost--> context-lost --context-restored--> ready
//   ready or context-lost --dispose--> disposed        (absorbing)
//
// Both functions are total. A state that is not one of the three is treated as `disposed`, so a
// corrupted value fails closed and nothing acts on it.

export type RendererState = 'ready' | 'context-lost' | 'disposed';
export type RendererEvent = 'context-lost' | 'context-restored' | 'dispose';
export type RendererAction = 'render' | 'warmup' | 'resize' | 'applyQuality' | 'dispose';

export const RENDERER_STATES: readonly RendererState[] = Object.freeze(['ready', 'context-lost', 'disposed'] as const);
export const RENDERER_EVENTS: readonly RendererEvent[] = Object.freeze([
  'context-lost',
  'context-restored',
  'dispose',
] as const);
export const RENDERER_ACTIONS: readonly RendererAction[] = Object.freeze([
  'render',
  'warmup',
  'resize',
  'applyQuality',
  'dispose',
] as const);

export function transition(state: unknown, event: unknown): RendererState {
  switch (state) {
    case 'ready':
      if (event === 'context-lost') return 'context-lost';
      if (event === 'dispose') return 'disposed';
      return 'ready';
    case 'context-lost':
      if (event === 'context-restored') return 'ready';
      if (event === 'dispose') return 'disposed';
      return 'context-lost';
    default:
      return 'disposed';
  }
}

export function allows(state: unknown, action: unknown): boolean {
  const known =
    action === 'render' ||
    action === 'warmup' ||
    action === 'resize' ||
    action === 'applyQuality' ||
    action === 'dispose';
  if (!known) return false;
  switch (state) {
    case 'ready':
      return true;
    case 'context-lost':
      return action === 'resize' || action === 'applyQuality' || action === 'dispose';
    default:
      return false;
  }
}
