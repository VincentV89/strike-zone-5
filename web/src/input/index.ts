// Public surface of the input feature (rule BR-IP-36, contract-input-bindings).
//
// Other features import this file by relative path with the index suffix: ../input/index. The
// browser shim pointer-lock-host.dom is not exported here, because a core file may not import a
// .dom specifier. Browser-bound code imports it by its file path. A new export is a contract
// change for ui-screens and game-runtime: update the name list in unit-boundary.test.ts too.

export { BINDINGS, bindingForKeyCode, bindingForMouseButton } from './bindings';
export type { ActionId, Binding } from './bindings';

export { EMPTY_INPUT_STATE, applyKeyEvent, applyLook, applyMouseButton, takeFrame } from './input-state';
export type { InputState, KeyState, PointerState } from './input-state';

export { LOCK_REQUEST_TIMEOUT_MS, createPointerLockPort } from './pointer-lock';
export type { LockRequestResult, PointerLockHost, PointerLockPort } from './pointer-lock';

export { createSampler } from './sampler';
export type { Sampler, SamplerOptions } from './sampler';
