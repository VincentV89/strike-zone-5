import './ui/styles.css';
import { App } from './game/app';
import { installTestHooks } from './testing/testHooks';
import { unsupportedScreen } from './ui/overlays';
import type { KeyValueStorage } from './settings/settings';
import { MemoryStorage } from './settings/settings';

function detectWebGL2(): string | null {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl)
      return 'WebGL 2 is not available in this browser (or hardware acceleration is disabled).';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return null;
  } catch {
    return 'WebGL 2 could not be initialised.';
  }
}

function pickStorage(): KeyValueStorage {
  try {
    const key = '__strikezone_probe__';
    window.localStorage.setItem(key, '1');
    window.localStorage.removeItem(key);
    return window.localStorage;
  } catch {
    console.warn('[StrikeZone] localStorage unavailable; settings will not persist');
    return new MemoryStorage();
  }
}

function boot(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');
  if (!canvas || !uiRoot) throw new Error('StrikeZone markup is missing #game-canvas or #ui-root');
  const testMode = new URLSearchParams(window.location.search).get('test') === '1';
  const unsupported = detectWebGL2();
  if (unsupported) {
    canvas.style.display = 'none';
    uiRoot.append(unsupportedScreen(unsupported));
    document.body.dataset.screen = 'unsupported';
    return;
  }
  const app = new App(canvas, uiRoot, pickStorage(), testMode);
  if (testMode) installTestHooks(app);
  app.start();
}

boot();
