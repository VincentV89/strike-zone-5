// Lints fixture text through the real ESLint Node API to prove each boundary rule fires
// (TSD-05 verification, including the relative upward import ../../renderer/x).
// Needs `npm ci` (eslint, typescript-eslint, eslint-plugin-jsx-a11y). Not run while the npm
// registry is unreachable.

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const eslint = new ESLint({ cwd: ROOT, overrideConfigFile: join(ROOT, 'eslint.config.js') });

async function rules(file, code) {
  const [result] = await eslint.lintText(code, { filePath: join(ROOT, file) });
  return result.messages.map((m) => m.ruleId);
}

describe('eslint import boundaries', () => {
  it('bans three, react and react-dom in core files', async () => {
    for (const mod of ['three', 'react', 'react-dom']) {
      expect(await rules('web/src/sim-core/a.ts', `import x from '${mod}';\nexport { x };\n`)).toContain('no-restricted-imports');
    }
  });
  it('bans importing a browser-bound file from a core file', async () => {
    expect(await rules('web/src/sim-core/a.ts', "import { s } from './store.dom';\nexport { s };\n")).toContain('no-restricted-imports');
  });
  it('bans Math.random, Date.now and performance.now in core files', async () => {
    for (const call of ['Math.random()', 'Date.now()', 'performance.now()']) {
      expect(await rules('web/src/sim-core/a.ts', `export const t = ${call};\n`)).toContain('no-restricted-properties');
    }
  });
  it('bans DOM globals in core files', async () => {
    for (const name of ['window', 'document', 'localStorage', 'navigator', 'AudioContext']) {
      expect(await rules('web/src/sim-core/a.ts', `export const g = ${name};\n`)).toContain('no-restricted-globals');
    }
  });
  it('allows the same code in .dom.ts, .three.ts files and in web/src/main.ts', async () => {
    const code = "import * as T from 'three';\nexport const g = [window, Math.random(), Date.now(), T];\n";
    for (const file of ['web/src/renderer/a.three.ts', 'web/src/settings/store.dom.ts', 'web/src/main.ts']) {
      const found = await rules(file, code);
      expect(found).not.toContain('no-restricted-imports');
      expect(found).not.toContain('no-restricted-globals');
      expect(found).not.toContain('no-restricted-properties');
    }
  });
  it('bans an upward relative import, from a nested file too', async () => {
    expect(await rules('web/src/sim-core/a.ts', "import { x } from '../renderer/x';\nexport { x };\n")).toContain('no-restricted-imports');
    expect(await rules('web/src/sim-core/deep/a.ts', "import { x } from '../../renderer/x';\nexport { x };\n")).toContain('no-restricted-imports');
  });
  it('keeps the layer rule for browser-bound files', async () => {
    expect(await rules('web/src/sim-core/a.dom.ts', "import { x } from '../renderer/x';\nexport { x };\n")).toContain('no-restricted-imports');
  });
  it('allows a downward relative import', async () => {
    expect(await rules('web/src/renderer/a.ts', "import { x } from '../sim-core/x';\nexport { x };\n")).not.toContain('no-restricted-imports');
  });
  it('applies jsx-a11y to .react.tsx files', async () => {
    expect(await rules('web/src/ui-screens/a.react.tsx', 'export const A = () => <img src="a.png" />;\n')).toContain('jsx-a11y/alt-text');
  });
  it('bans network modules in scripts', async () => {
    expect(await rules('scripts/lib/x.mjs', "import https from 'node:https';\nexport { https };\n")).toContain('no-restricted-imports');
  });
});
