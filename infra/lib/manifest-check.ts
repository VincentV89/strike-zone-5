// Pure checker for infra/package.json (security-design 5.9, SEC-SI-13). It takes the parsed
// manifest, not a template. The test reads the manifest and config/version-floors.json and passes
// both in; nothing here touches the file system. Repeats parts of the `manifest-pins` and
// `lockfile` rows of `verify` on purpose: those rows are not-run until install works, while the
// test that calls this checker is part of `npm test`.

import {
  CLI_MIN_FOR_LIBRARY,
  INFRA_DEPENDENCIES,
  INFRA_DEV_DEPENDENCIES,
  LIFECYCLE_SCRIPTS,
} from './policy.js';
import { isRecord, prop } from './intrinsics.js';
import { type CheckResult, type Violation, violation } from './check-types.js';

export type Version = readonly [number, number, number];

/** Parse an exact `major.minor.patch`. Ranges, tags, prereleases and specifiers give undefined. */
export function parseExactVersion(text: unknown): Version | undefined {
  if (typeof text !== 'string') return undefined;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Numeric comparison: negative if a < b, zero if equal, positive if a > b. */
export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function entries(value: unknown): readonly (readonly [string, unknown])[] {
  return isRecord(value) ? Object.entries(value).sort(([x], [y]) => x.localeCompare(y)) : [];
}

export function checkInfraManifest(
  manifest: unknown,
  floors: Readonly<Record<string, string>>,
  cliMin: Readonly<Record<string, string>> = CLI_MIN_FOR_LIBRARY,
): CheckResult {
  const violations: Violation[] = [];
  const add = (code: string, id: string, detail: string) =>
    violations.push(violation('SEC-SI-13', code, id, detail));
  const dependencies = entries(prop(manifest, 'dependencies'));
  const devDependencies = entries(prop(manifest, 'devDependencies'));

  for (const [name] of dependencies) {
    if (!INFRA_DEPENDENCIES.includes(name)) add('DEP_NOT_ALLOWED', name, 'dependency is not in the closed set');
  }
  for (const [name] of devDependencies) {
    if (!INFRA_DEV_DEPENDENCIES.includes(name)) add('DEP_NOT_ALLOWED', name, 'devDependency is not in the closed set');
  }
  for (const name of INFRA_DEPENDENCIES) {
    if (!dependencies.some(([n]) => n === name)) add('DEP_MISSING', name, 'required dependency is missing');
  }
  for (const name of INFRA_DEV_DEPENDENCIES) {
    if (!devDependencies.some(([n]) => n === name)) add('DEP_MISSING', name, 'required devDependency is missing');
  }
  for (const [name, spec] of [...dependencies, ...devDependencies]) {
    if (parseExactVersion(spec) === undefined) add('DEP_NOT_EXACT', name, 'the version must be exact major.minor.patch');
  }
  for (const key of ['overrides', 'resolutions', 'bundledDependencies', 'bundleDependencies']) {
    if (prop(manifest, key) !== undefined) add('DEP_OVERRIDE_PRESENT', key, 'overrides and bundling are not allowed');
  }
  const scripts = prop(manifest, 'scripts');
  for (const name of LIFECYCLE_SCRIPTS) {
    if (prop(scripts, name) !== undefined) add('LIFECYCLE_SCRIPT_PRESENT', name, 'lifecycle scripts are not allowed');
  }

  const library = prop(prop(manifest, 'dependencies'), 'aws-cdk-lib');
  const cli = prop(prop(manifest, 'devDependencies'), 'aws-cdk');
  const libraryVersion = parseExactVersion(library);
  const floor = parseExactVersion(floors['aws-cdk-lib']);
  if (floor === undefined) add('FLOOR_UNREADABLE', 'aws-cdk-lib', 'config/version-floors.json has no usable aws-cdk-lib floor');
  else if (libraryVersion !== undefined && compareVersions(libraryVersion, floor) < 0) add('BELOW_FLOOR', 'aws-cdk-lib', 'the pin is below the floor');

  if (typeof library === 'string' && libraryVersion !== undefined) {
    const minimum = Object.prototype.hasOwnProperty.call(cliMin, library) ? cliMin[library] : undefined;
    const minimumVersion = parseExactVersion(minimum);
    const cliVersion = parseExactVersion(cli);
    if (minimumVersion === undefined) add('CLI_MIN_MISSING', 'aws-cdk-lib', 'CLI_MIN_FOR_LIBRARY has no entry for this library pin');
    else if (cliVersion === undefined) add('CLI_VERSION_UNREADABLE', 'aws-cdk', 'the CLI pin is missing or not exact');
    else if (compareVersions(cliVersion, minimumVersion) < 0) add('CLI_BELOW_MIN', 'aws-cdk', 'the CLI pin is below the minimum for this library pin');
  }
  return { evaluated: dependencies.length + devDependencies.length, violations };
}
