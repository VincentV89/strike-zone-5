/**
 * Minimal fake browser environment (DOM subset, WebGL2, 2D canvas, rAF, storage) so the
 * application shell can be exercised headlessly. It validates wiring and runtime behaviour of
 * UI/render glue code — not pixels. Real rendering is verified in the Playwright suite.
 */

type Listener = (event: Record<string, unknown>) => void;

class FakeClassList {
  private readonly set = new Set<string>();
  constructor(private readonly owner: FakeElement) {}
  add(...names: string[]): void {
    names.forEach((n) => this.set.add(n));
    this.sync();
  }
  remove(...names: string[]): void {
    names.forEach((n) => this.set.delete(n));
    this.sync();
  }
  toggle(name: string, force?: boolean): boolean {
    const on = force ?? !this.set.has(name);
    if (on) this.set.add(name);
    else this.set.delete(name);
    this.sync();
    return on;
  }
  contains(name: string): boolean {
    return this.set.has(name);
  }
  setFromString(value: string): void {
    this.set.clear();
    value.split(/\s+/).filter(Boolean).forEach((n) => this.set.add(n));
  }
  toString(): string {
    return [...this.set].join(' ');
  }
  private sync(): void {
    this.owner.attributes.set('class', this.toString());
  }
}

class FakeStyle {
  [key: string]: unknown;
  setProperty(name: string, value: string): void {
    this[name] = value;
  }
}

export class FakeElement {
  readonly tagName: string;
  readonly children: FakeElement[] = [];
  parent: FakeElement | null = null;
  readonly attributes = new Map<string, string>();
  readonly classList = new FakeClassList(this);
  readonly style = new FakeStyle();
  readonly dataset: Record<string, string> = {};
  private readonly listeners = new Map<string, Listener[]>();
  private text = '';
  value = '';
  width = 300;
  height = 150;
  clientWidth = 1280;
  clientHeight = 720;
  private context: unknown = null;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get className(): string {
    return this.classList.toString();
  }
  set className(v: string) {
    this.classList.setFromString(v);
    this.attributes.set('class', v);
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this.children.length = 0;
    this.text = v;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'class') this.classList.setFromString(value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  append(...nodes: Array<FakeElement | string>): void {
    for (const n of nodes) {
      if (typeof n === 'string') {
        this.text += n;
        continue;
      }
      n.parent?.removeChild(n);
      n.parent = this;
      this.children.push(n);
    }
  }
  prepend(node: FakeElement): void {
    node.parent?.removeChild(node);
    node.parent = this;
    this.children.unshift(node);
  }
  removeChild(node: FakeElement): void {
    const i = this.children.indexOf(node);
    if (i >= 0) this.children.splice(i, 1);
    node.parent = null;
  }
  remove(): void {
    this.parent?.removeChild(this);
  }
  replaceChildren(...nodes: FakeElement[]): void {
    this.children.slice().forEach((c) => this.removeChild(c));
    this.text = '';
    this.append(...nodes);
  }
  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((l) => l !== listener));
  }
  dispatch(type: string, event: Record<string, unknown> = {}): void {
    const full = { target: this, preventDefault: () => undefined, ...event };
    let node: FakeElement | null = this;
    while (node) {
      for (const l of node.listeners.get(type) ?? []) l(full);
      node = node.parent;
    }
  }
  click(): void {
    this.dispatch('click');
  }
  closest(selector: string): FakeElement | null {
    const tag = selector.toUpperCase();
    let node: FakeElement | null = this;
    while (node) {
      if (node.tagName === tag) return node;
      node = node.parent;
    }
    return null;
  }
  *descendants(): Generator<FakeElement> {
    for (const c of this.children) {
      yield c;
      yield* c.descendants();
    }
  }
  querySelectorAll(selector: string): FakeElement[] {
    const m = /^\[data-testid\^="([^"]+)"\]$/.exec(selector);
    if (!m) return [];
    return [...this.descendants()].filter((d) => (d.getAttribute('data-testid') ?? '').startsWith(m[1]!));
  }
  byTestId(id: string): FakeElement | undefined {
    return [...this.descendants()].find((d) => d.getAttribute('data-testid') === id);
  }
  getContext(kind: string): unknown {
    if (!this.context) this.context = kind === 'webgl2' ? createFakeWebGl2() : createFake2d();
    return this.context;
  }
  requestPointerLock(): Promise<void> {
    return Promise.resolve();
  }
}

function createFakeWebGl2(): unknown {
  let id = 0;
  const calls = { draws: 0 };
  const special: Record<string, unknown> = {
    getShaderParameter: () => true,
    getProgramParameter: (_p: unknown, pname: string) => (pname === 'ACTIVE_UNIFORMS' ? 0 : true),
    checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE',
    getExtension: () => null,
    getParameter: () => 16,
    getUniformLocation: () => ({ id: ++id }),
    drawElements: () => void calls.draws++,
    drawElementsInstanced: () => void calls.draws++,
    drawArrays: () => void calls.draws++,
    __calls: calls,
  };
  return new Proxy(special, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      // WebGL constants are UPPER_CASE: return their own name as a unique token.
      if (/^[A-Z0-9_]+$/.test(prop)) return prop;
      return () => ({ id: ++id });
    },
  });
}

function createFake2d(): unknown {
  return new Proxy(
    {},
    {
      get: () => () => undefined,
      set: () => true,
    },
  );
}

/** The fake `document`: a root element plus the document-only members the app shell touches. */
export type FakeDocument = FakeElement & {
  body: FakeElement;
  pointerLockElement: unknown;
  hidden: boolean;
  createElement(tag: string): FakeElement;
  createTextNode(text: string): string;
  getElementById(id: string): FakeElement | null;
  exitPointerLock(): void;
};

const BROWSER_GLOBALS = [
  'document',
  'window',
  'requestAnimationFrame',
  'localStorage',
  'performance',
] as const;

export interface FakeBrowser {
  document: FakeDocument;
  window: Record<string, unknown>;
  canvas: FakeElement;
  uiRoot: FakeElement;
  frame(ms?: number): void;
  windowEvent(type: string, event?: Record<string, unknown>): void;
  documentEvent(type: string, event?: Record<string, unknown>): void;
  restore(): void;
}

/** Installs fake globals; call restore() afterwards. */
export function installFakeBrowser(search = ''): FakeBrowser {
  // globalThis has no index signature, so read and write the browser globals reflectively.
  const saved: Record<string, unknown> = {};
  for (const key of BROWSER_GLOBALS) saved[key] = Reflect.get(globalThis, key);

  const body = new FakeElement('body');
  const canvas = new FakeElement('canvas');
  const uiRoot = new FakeElement('div');
  body.append(canvas, uiRoot);
  const docListeners = new Map<string, Listener[]>();
  const document: FakeDocument = Object.assign(new FakeElement('document'), {
    body,
    pointerLockElement: null as unknown,
    hidden: false,
    createElement: (tag: string) => new FakeElement(tag),
    createTextNode: (t: string) => t,
    getElementById: (idName: string) => (idName === 'game-canvas' ? canvas : idName === 'ui-root' ? uiRoot : null),
    exitPointerLock: () => undefined,
  });
  document.addEventListener = (type: string, l: Listener) => docListeners.set(type, [...(docListeners.get(type) ?? []), l]);

  const store = new Map<string, string>();
  const callbacks: Array<(t: number) => void> = [];
  let now = 0;
  const windowListeners = new Map<string, Listener[]>();
  const window: Record<string, unknown> = {
    devicePixelRatio: 1,
    innerHeight: 720,
    innerWidth: 1280,
    location: { search, reload: () => undefined },
    addEventListener: (type: string, l: Listener) => windowListeners.set(type, [...(windowListeners.get(type) ?? []), l]),
    removeEventListener: () => undefined,
    AudioContext: undefined,
  };
  Object.assign(globalThis, {
    window,
    document,
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    performance: { now: () => now },
    requestAnimationFrame: (cb: (t: number) => void) => {
      callbacks.push(cb);
      return callbacks.length;
    },
  });
  return {
    document,
    window,
    canvas,
    uiRoot,
    frame(ms = 1000 / 60) {
      now += ms;
      const pending = callbacks.splice(0);
      for (const cb of pending) cb(now);
    },
    windowEvent(type, event = {}) {
      for (const l of windowListeners.get(type) ?? []) l({ preventDefault: () => undefined, repeat: false, ...event });
    },
    documentEvent(type, event = {}) {
      for (const l of docListeners.get(type) ?? []) l({ preventDefault: () => undefined, ...event });
    },
    restore() {
      for (const [k, v] of Object.entries(saved)) Reflect.set(globalThis, k, v);
    },
  };
}
