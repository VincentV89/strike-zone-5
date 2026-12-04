// C-4: secret-scan (SEC-WF-01). No path exclusions, no size cap, no binary skip.

import { join } from 'node:path';
import { compilePatterns } from './patterns.mjs';
import { ScanAccount, finishScan } from './scan-result.mjs';
import { scanFileBytes } from './stream-scan.mjs';

/**
 * @param {{ root: string, files: string[], skippedFromList: object[], skipList: object[],
 *           now: Date, tick?: () => void }} ctx
 */
export async function secretScan(ctx) {
  const acc = new ScanAccount();
  const matchers = compilePatterns();
  for (const s of ctx.skippedFromList) acc.skip(s.path, s.reason);
  for (const rel of ctx.files) {
    ctx.tick?.();
    try {
      const hits = await scanFileBytes(join(ctx.root, rel), matchers, { onTick: ctx.tick });
      acc.evaluate();
      for (const hit of hits) acc.find(rel, hit.id, hit.line);
    } catch (err) {
      if (err && err.code === 'DEADLINE') throw err;
      acc.skip(rel, 'unreadable');
    }
  }
  return finishScan(acc, { skipList: ctx.skipList, now: ctx.now });
}
