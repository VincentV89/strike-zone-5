// Platform capability report (rules BR-IP-32 to BR-IP-34, decisions FD-IP-8, FD-IP-14, SDD-IP-12).
//
// detectPlatform is total. It asks four probes, each inside try, and a probe that throws or does
// not answer exactly true (or exactly 'ok') counts as missing (or blocked). Detection is by
// feature, never by browser name. The report is a fresh unfrozen object because the app-flow
// mirror payload has a mutable array. This file imports nothing.

export type MissingCapability = 'webgl2' | 'pointer-lock' | 'fine-pointer';
export type StorageProbe = 'ok' | 'blocked';

export interface PlatformEnv {
  webgl2(): boolean;
  pointerLock(): boolean;
  finePointer(): boolean;
  storage(): StorageProbe;
}

export interface PlatformReport {
  readonly supported: boolean;
  /** A mutable array on purpose (BR-IP-32). Fixed order: webgl2, pointer-lock, fine-pointer. */
  readonly missing: MissingCapability[];
  readonly storage: StorageProbe;
}

// The property read and the call both sit inside the try, so a getter that throws is caught too.
function probe(ask: () => unknown): unknown {
  try {
    return ask();
  } catch {
    return undefined;
  }
}

/** Never throws. Blocked storage does not make the platform unsupported. */
export function detectPlatform(env: PlatformEnv): PlatformReport {
  const missing: MissingCapability[] = [];
  if (probe(() => env.webgl2()) !== true) missing.push('webgl2');
  if (probe(() => env.pointerLock()) !== true) missing.push('pointer-lock');
  if (probe(() => env.finePointer()) !== true) missing.push('fine-pointer');
  const storage: StorageProbe = probe(() => env.storage()) === 'ok' ? 'ok' : 'blocked';
  return { supported: missing.length === 0, missing, storage };
}
