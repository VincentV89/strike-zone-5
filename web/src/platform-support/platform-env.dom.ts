// Browser capability probes (decision SDD-IP-11). Browser-bound: closures only, no branch other
// than try, &&, ?. and void. It reads no browser identity or hardware data and never writes to
// storage. detectPlatform wraps every probe in try, so a throwing probe counts as missing.
import type { PlatformEnv } from './detect';

export function createBrowserPlatformEnv(win: Window): PlatformEnv {
  return {
    webgl2: () => {
      const canvas = win.document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext('webgl2');
      context?.getExtension('WEBGL_lose_context')?.loseContext();
      return context !== null;
    },
    pointerLock: () => typeof win.document.documentElement.requestPointerLock === 'function',
    finePointer: () =>
      typeof win.matchMedia === 'function' && win.matchMedia('(any-pointer: fine)').matches,
    storage: () => {
      try {
        void win.localStorage.length;
        return 'ok';
      } catch {
        return 'blocked';
      }
    },
  };
}
