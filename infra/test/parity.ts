// Helpers of the template parity test (DA-SI-9, OI-ID-4). Not a test file, and pure: no CDK import.
//
// Why the test exists: the `cdk-synth` row of `verify` synthesizes the stack from the one-file
// synth fixture, while a real deploy publishes web/dist. The row is evidence about the real deploy
// only if the template does not depend on which folder is published, apart from the content hash
// of the asset. The parity test builds the stack from two different folders, masks every asset
// hash, and requires the two templates to be deep-equal.

type Json = unknown;

/** A CDK asset hash: 64 lower-case hexadecimal characters (recalled, confirmed at first synth). */
const ASSET_HASH = /[0-9a-f]{64}/g;
export const HASH_MASK = '<asset-hash>';

export function countAssetHashes(value: Json): number {
  return (JSON.stringify(value ?? null).match(ASSET_HASH) ?? []).length;
}

/** Replace every asset hash in every string value and every key. */
export function maskAssetHashes<T extends Json>(value: T): T {
  return mask(value) as T;
}

function mask(value: Json): Json {
  if (typeof value === 'string') return value.replace(ASSET_HASH, HASH_MASK);
  if (Array.isArray(value)) return value.map((item) => mask(item));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, Json> = {};
    for (const [key, item] of Object.entries(value)) out[key.replace(ASSET_HASH, HASH_MASK)] = mask(item);
    return out;
  }
  return value;
}

/** Paths at which two JSON values differ. An empty list means deep-equal. Sorted and bounded. */
export function diffPaths(a: Json, b: Json, limit = 50): readonly string[] {
  const found: string[] = [];
  walk(a, b, '$', found, limit);
  return found.sort();
}

function walk(a: Json, b: Json, path: string, found: string[], limit: number): void {
  if (found.length >= limit) return;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) found.push(`${path}.length`);
    const shared = Math.min(a.length, b.length);
    for (let i = 0; i < shared; i += 1) walk(a[i], b[i], `${path}[${i}]`, found, limit);
    return;
  }
  const aIsObject = typeof a === 'object' && a !== null && !Array.isArray(a);
  const bIsObject = typeof b === 'object' && b !== null && !Array.isArray(b);
  if (aIsObject && bIsObject) {
    const left = a as Record<string, Json>;
    const right = b as Record<string, Json>;
    for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
      if (!(key in left) || !(key in right)) found.push(`${path}.${key}`);
      else walk(left[key], right[key], `${path}.${key}`, found, limit);
    }
    return;
  }
  if (!Object.is(a, b)) found.push(path);
}

/** Differences between two templates after masking asset hashes. Empty means parity. */
export function parityDifferences(a: Json, b: Json): readonly string[] {
  return diffPaths(maskAssetHashes(a), maskAssetHashes(b));
}
