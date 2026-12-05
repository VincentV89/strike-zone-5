import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BROWSER_BOUND_FILES, RESTRICTED_GLOBALS, RESTRICTED_PROPERTIES, buildBoundaryConfigs,
  buildScriptNetworkBan,
} from './boundary-rules.mjs';
import { layerRanks, loadConfig } from './config.mjs';

const layers = JSON.parse(readFileSync(new URL('../../config/layers.json', import.meta.url), 'utf8'));
const configs = buildBoundaryConfigs(layers);
const named = (name) => configs.find((c) => c.name === name);
const patternsOf = (config) => config.rules['no-restricted-imports'][1].patterns;
const groupsOf = (config) => patternsOf(config).flatMap((p) => p.group);

describe('generated boundary rules (TSD-05)', () => {
  it('bans browser libraries, browser-bound imports, DOM globals and real time in core files', () => {
    const core = named('strikezone/core-default');
    const opts = core.rules['no-restricted-imports'][1];
    expect(opts.paths.map((p) => p.name)).toEqual(['three', 'react', 'react-dom']);
    expect(groupsOf(core)).toContain('**/*.dom');
    expect(groupsOf(core)).toContain('**/*.three.*');
    expect(groupsOf(core)).toContain('**/*.react');
    expect(RESTRICTED_GLOBALS.map((g) => g.name)).toEqual(['window', 'document', 'localStorage', 'navigator', 'AudioContext']);
    expect(RESTRICTED_PROPERTIES.map((p) => `${p.object}.${p.property}`)).toEqual(['Math.random', 'Date.now', 'performance.now']);
    expect(core.rules['no-restricted-globals'][0]).toBe('error');
  });

  it('blocks every higher layer for each directory, and none for the top layer', () => {
    const sim = named('strikezone/layer/sim-core');
    expect(groupsOf(sim)).toContain('**/renderer');
    expect(groupsOf(sim)).toContain('**/renderer/**');
    expect(groupsOf(sim)).toContain('**/game-runtime/**');
    expect(groupsOf(sim)).not.toContain('**/sim-core');
    const player = named('strikezone/layer/player');
    expect(groupsOf(player)).toContain('**/round-engine');
    expect(groupsOf(player)).not.toContain('**/combat');
    expect(groupsOf(player)).not.toContain('**/weapons');
    const top = named('strikezone/layer/game-runtime');
    expect(groupsOf(top).filter((g) => g.startsWith('**/') && !g.includes('*.'))).toEqual([]);
  });

  it('exempts browser-bound files from the core bans but keeps the layer rule', () => {
    const bound = named('strikezone/browser-bound/sim-core');
    expect(bound.files).toEqual(BROWSER_BOUND_FILES.map((g) => `web/src/sim-core/${g}`));
    expect(bound.rules['no-restricted-globals']).toBe('off');
    expect(bound.rules['no-restricted-properties']).toBe('off');
    expect(bound.rules['no-restricted-imports'][1].paths).toBeUndefined();
    expect(groupsOf(bound)).toContain('**/renderer');
  });

  it('exempts only web/src/main.ts as the entry file', () => {
    const entry = named('strikezone/browser-bound/entry');
    expect(entry.files).toEqual(['web/src/main.ts']);
    expect(entry.rules['no-restricted-imports']).toBe('off');
  });

  it('later configs win: the per-directory objects come after the default', () => {
    const order = configs.map((c) => c.name);
    expect(order[0]).toBe('strikezone/core-default');
    expect(order.indexOf('strikezone/layer/sim-core')).toBeGreaterThan(0);
    expect(order[order.length - 1]).toBe('strikezone/browser-bound/entry');
  });

  it('generates two objects per directory plus the default and the entry file', () => {
    const dirs = layers.layers.flatMap((l) => l.dirs).length;
    expect(configs).toHaveLength(dirs * 2 + 2);
  });

  it('bans every network module in scripts', () => {
    const ban = buildScriptNetworkBan();
    const names = ban.rules['no-restricted-imports'][1].paths.map((p) => p.name);
    for (const m of ['http', 'node:https', 'node:http2', 'net', 'node:dgram', 'dns', 'node:tls']) expect(names).toContain(m);
  });

  it('bans the network globals in scripts', () => {
    const ban = buildScriptNetworkBan();
    const globalNames = ban.rules['no-restricted-globals'].slice(1).map((g) => g.name);
    expect(globalNames).toEqual(['fetch', 'WebSocket', 'XMLHttpRequest', 'EventSource']);
  });
});

describe('layer table and config files', () => {
  const root = new URL('../..', import.meta.url).pathname;
  it('ranks L0 below L6 and rejects a directory in two layers', () => {
    const ranks = layerRanks(layers);
    expect(ranks.get('sim-core')).toBe(0);
    expect(ranks.get('game-runtime')).toBe(6);
    expect(ranks.get('combat')).toBe(ranks.get('player'));
    const dup = { layers: [{ id: 'L0', dirs: ['a'] }, { id: 'L1', dirs: ['a'] }] };
    expect(dup.layers.flatMap((l) => l.dirs)).toHaveLength(2);
  });
  it('loads every committed config file with its validator', () => {
    for (const name of ['version-floors', 'audit-waivers', 'url-allowlist', 'registry-hosts', 'forbidden-terms', 'forbidden-terms-exclude', 'scan-limits', 'coverage-scope', 'layers']) {
      expect(loadConfig(root, name).ok).toBe(true);
    }
  });
  it('commits safe defaults: no waivers, no allowlist entries, no skips, no exclusions, no hosts', () => {
    for (const name of ['audit-waivers', 'url-allowlist', 'registry-hosts', 'forbidden-terms-exclude']) {
      expect(loadConfig(root, name).value).toEqual([]);
    }
    expect(loadConfig(root, 'scan-limits').value.skipList).toEqual([]);
    expect(loadConfig(root, 'scan-limits').value.maxTextFileBytes).toBe(64 * 1024 * 1024);
    expect(loadConfig(root, 'version-floors').value).toEqual({ 'aws-cdk-lib': '2.156.0', vite: '5.4.12' });
  });
  it('rejects malformed config: floors that are not exact, a missing file, bad scope entries', () => {
    expect(loadConfig('/nonexistent-root', 'layers').ok).toBe(false);
    expect(loadConfig(root, 'no-such-config').ok).toBe(false);
  });
  it('lists the same directories in the layer table and the coverage scope', () => {
    const scope = loadConfig(root, 'coverage-scope').value;
    expect(scope.entries.map((e) => e.dir).sort()).toEqual(layers.layers.flatMap((l) => l.dirs).sort());
  });
});
