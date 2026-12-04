// Browser seam for the pointer lock (decision SDD-IP-11). Browser-bound: no logic, no branch.
// The port wraps every call in try, so this file needs none. Imported by file path, never from a
// barrel. No options are passed to the lock request.
import type { PointerLockHost } from './pointer-lock';

export function createBrowserPointerLockHost(element: HTMLElement, doc: Document): PointerLockHost {
  return {
    isLocked: () => doc.pointerLockElement === element,
    requestLock: () => Promise.resolve(element.requestPointerLock()),
    exitLock: () => doc.exitPointerLock(),
    onLockChange: (fn) => {
      doc.addEventListener('pointerlockchange', fn);
      return () => doc.removeEventListener('pointerlockchange', fn);
    },
    onLockError: (fn) => {
      doc.addEventListener('pointerlockerror', fn);
      return () => doc.removeEventListener('pointerlockerror', fn);
    },
    schedule: (fn, ms) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    },
  };
}
