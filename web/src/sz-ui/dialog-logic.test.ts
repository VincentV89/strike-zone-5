import { describe, expect, it } from 'vitest';
import {
  SAME_ESC_WINDOW_MS,
  chooseOpener,
  closeOwned,
  createGuardState,
  decideNative,
  openDialog,
  openWithFallback,
  shouldRefocus,
  shouldRestoreFocus,
} from './dialog-logic';
import type { DialogLike, EscapeAction, GuardState } from './dialog-logic';

// A recording fake of the browser's dialog. close() on an open dialog queues its close event for
// later delivery, so the deferred-event timing is modelled and not assumed away.
class FakeDialog implements DialogLike {
  isConnected = true;
  open = false;
  showCalls = 0;
  closeCalls = 0;
  failShow = false;
  failClose = false;
  queued: number[] = [];

  showPlainCalls = 0;
  failShowPlain = false;
  /** Plain open: present on the fake unless a test removes it. */
  show?: () => void = () => {
    this.showPlainCalls++;
    if (this.failShowPlain) {
      throw new Error('show failed');
    }
    this.open = true;
  };

  showModal(): void {
    this.showCalls++;
    if (this.failShow) {
      throw new Error('showModal failed');
    }
    this.open = true;
  }

  close(): void {
    this.closeCalls++;
    if (this.failClose) {
      throw new Error('close failed');
    }
    if (this.open) {
      this.open = false;
      this.queued.push(0);
    }
  }
}

// A driver that plays the part of dialog.react.tsx: it stores the guard state and counts escapes.
class Driver {
  state: GuardState = createGuardState();
  escapes = 0;
  readonly dialog = new FakeDialog();

  constructor(private readonly action: EscapeAction = 'resume') {}

  mount(): void {
    openDialog(this.dialog);
  }

  unmount(): void {
    this.state = closeOwned(this.dialog, this.state);
  }

  cancel(stamp: number): void {
    const decision = decideNative(this.state, { kind: 'cancel', stamp }, this.action);
    this.state = decision.state;
    if (decision.escape) {
      this.escapes++;
    }
  }

  close(stamp: number): void {
    const decision = decideNative(
      this.state,
      { kind: 'close', stamp, isOpen: this.dialog.open },
      this.action,
    );
    this.state = decision.state;
    if (decision.reshow) {
      openDialog(this.dialog);
    }
    if (decision.escape) {
      this.escapes++;
    }
  }

  /** Delivers the close events that dialog.close() queued. */
  deliver(stamp: number): void {
    const count = this.dialog.queued.length;
    this.dialog.queued = [];
    for (let i = 0; i < count; i++) {
      this.close(stamp);
    }
  }
}

const HOSTILE: readonly unknown[] = [
  undefined, null, 0, -1, 1, Number.NaN, Number.POSITIVE_INFINITY, '', 'x', 'resume', {}, [], () => 1, Symbol('s'),
];

describe('decideNative cancel (T-DL-01)', () => {
  it('prevents the default and escapes for each counted action', () => {
    for (const action of ['resume', 'back', 'cancel'] as const) {
      const decision = decideNative(createGuardState(), { kind: 'cancel', stamp: 5 }, action);
      expect(decision.preventDefault).toBe(true);
      expect(decision.escape).toBe(true);
      expect(decision.reshow).toBe(false);
      expect(decision.state.lastCancelStamp).toBe(5);
    }
  });

  it('prevents the default but does not escape for none and for anything that is not an action', () => {
    for (const action of ['none', undefined, null, 'RESUME', 'quit', 7, {}] as const) {
      const decision = decideNative(createGuardState(), { kind: 'cancel', stamp: 5 }, action as unknown as EscapeAction);
      expect(decision.preventDefault).toBe(true);
      expect(decision.escape).toBe(false);
    }
  });
});

describe('decideNative close (T-DL-02, T-DL-03, T-DL-04)', () => {
  it('treats a close within the window after a cancel as the same key press', () => {
    const afterCancel = decideNative(createGuardState(), { kind: 'cancel', stamp: 1000 }, 'resume').state;
    const same = decideNative(afterCancel, { kind: 'close', stamp: 1000 + SAME_ESC_WINDOW_MS - 1, isOpen: false }, 'resume');
    expect(same.escape).toBe(false);
    expect(same.reshow).toBe(true);
  });

  it('treats a close exactly at the window, or earlier than the cancel, as a new press', () => {
    const afterCancel = decideNative(createGuardState(), { kind: 'cancel', stamp: 1000 }, 'resume').state;
    expect(decideNative(afterCancel, { kind: 'close', stamp: 1000 + SAME_ESC_WINDOW_MS, isOpen: false }, 'resume').escape).toBe(true);
    expect(decideNative(afterCancel, { kind: 'close', stamp: 900, isOpen: false }, 'resume').escape).toBe(true);
  });

  it('never throws for NaN, infinite or non-number stamps', () => {
    for (const stamp of HOSTILE) {
      const cancel = decideNative(createGuardState(), { kind: 'cancel', stamp: stamp as number }, 'back');
      const close = decideNative(cancel.state, { kind: 'close', stamp: stamp as number, isOpen: false }, 'back');
      expect(typeof close.escape).toBe('boolean');
    }
  });

  it('ignores a close while the dialog is open and nothing is pending', () => {
    const decision = decideNative(createGuardState(), { kind: 'close', stamp: 5, isOpen: true }, 'resume');
    expect(decision).toEqual({ state: createGuardState(), reshow: false, escape: false, preventDefault: false });
  });

  it('consumes a pending own close: silent re-show only when the dialog is closed', () => {
    const pending: GuardState = { lastCancelStamp: Number.NEGATIVE_INFINITY, pendingOwnCloses: 1 };
    const stillOpen = decideNative(pending, { kind: 'close', stamp: 5, isOpen: true }, 'resume');
    expect(stillOpen).toMatchObject({ reshow: false, escape: false });
    expect(stillOpen.state.pendingOwnCloses).toBe(0);
    const closed = decideNative(pending, { kind: 'close', stamp: 5, isOpen: false }, 'resume');
    expect(closed).toMatchObject({ reshow: true, escape: false });
    expect(closed.state.pendingOwnCloses).toBe(0);
  });

  it('consumes the counter before it looks at the open state (rule order)', () => {
    const pending: GuardState = { lastCancelStamp: Number.NEGATIVE_INFINITY, pendingOwnCloses: 1 };
    const first = decideNative(pending, { kind: 'close', stamp: 5, isOpen: true }, 'resume');
    const second = decideNative(first.state, { kind: 'close', stamp: 6, isOpen: false }, 'resume');
    expect(second.escape).toBe(true);
  });

  it('does nothing for an unknown event kind', () => {
    const decision = decideNative(createGuardState(), { kind: 'other' } as unknown as { kind: 'cancel'; stamp: number }, 'resume');
    expect(decision).toMatchObject({ reshow: false, escape: false, preventDefault: false });
  });

  it('repairs a hostile state', () => {
    for (const state of HOSTILE) {
      const decision = decideNative(state as GuardState, { kind: 'close', stamp: 1, isOpen: false }, 'resume');
      expect(decision.state.pendingOwnCloses === 0 || decision.state.pendingOwnCloses === 1).toBe(true);
    }
  });
});

describe('the Dialog sequence against the fake (T-DL-05 to T-DL-08)', () => {
  it('T-DL-05: StrictMode mount, cleanup, remount, then the deferred close gives zero escapes and an open dialog', () => {
    const driver = new Driver('resume');
    driver.mount();
    driver.unmount();
    driver.mount();
    driver.deliver(10);
    expect(driver.escapes).toBe(0);
    expect(driver.dialog.open).toBe(true);
    expect(driver.state.pendingOwnCloses).toBe(0);
  });

  it('T-DL-06: after that sequence a genuine browser close gives one escape and a re-show', () => {
    const driver = new Driver('resume');
    driver.mount();
    driver.unmount();
    driver.mount();
    driver.deliver(10);
    driver.dialog.open = false;
    driver.close(5000);
    expect(driver.escapes).toBe(1);
    expect(driver.dialog.open).toBe(true);
  });

  it('T-DL-07: when the remount fails, the deferred close arrives closed and gives a silent re-show attempt', () => {
    const driver = new Driver('resume');
    driver.mount();
    driver.unmount();
    driver.dialog.failShow = true;
    driver.mount();
    driver.dialog.failShow = false;
    const showsBefore = driver.dialog.showCalls;
    driver.deliver(10);
    expect(driver.escapes).toBe(0);
    expect(driver.dialog.showCalls).toBe(showsBefore + 1);
    expect(driver.dialog.open).toBe(true);
  });

  it('T-DL-08: a second Esc without user activation (cancel, then a native close) gives exactly one escape', () => {
    const driver = new Driver('back');
    driver.mount();
    driver.cancel(1000);
    driver.dialog.open = false;
    driver.close(1001);
    expect(driver.escapes).toBe(1);
    expect(driver.dialog.open).toBe(true);
  });

  it('gives one escape per genuine press when presses are far apart', () => {
    const driver = new Driver('cancel');
    driver.mount();
    driver.cancel(1000);
    driver.cancel(5000);
    expect(driver.escapes).toBe(2);
  });

  it('never escapes for the none action', () => {
    const driver = new Driver('none');
    driver.mount();
    driver.cancel(1);
    driver.dialog.open = false;
    driver.close(9999);
    expect(driver.escapes).toBe(0);
    expect(driver.dialog.open).toBe(true);
  });
});

describe('openDialog (T-DL-09)', () => {
  it('does not call showModal on a detached dialog', () => {
    const dialog = new FakeDialog();
    dialog.isConnected = false;
    expect(openDialog(dialog)).toBe(false);
    expect(dialog.showCalls).toBe(0);
  });

  it('does not call showModal on an open dialog', () => {
    const dialog = new FakeDialog();
    dialog.open = true;
    expect(openDialog(dialog)).toBe(true);
    expect(dialog.showCalls).toBe(0);
  });

  it('returns false when showModal throws and true on success', () => {
    const failing = new FakeDialog();
    failing.failShow = true;
    expect(openDialog(failing)).toBe(false);
    const ok = new FakeDialog();
    expect(openDialog(ok)).toBe(true);
    expect(ok.showCalls).toBe(1);
  });
});

describe('closeOwned (T-DL-10)', () => {
  it('leaves a closed dialog alone and expects no event', () => {
    const dialog = new FakeDialog();
    const state = createGuardState();
    expect(closeOwned(dialog, state)).toBe(state);
    expect(dialog.closeCalls).toBe(0);
  });

  it('closes an open dialog and expects one event, saturating at 1', () => {
    const dialog = new FakeDialog();
    dialog.open = true;
    const once = closeOwned(dialog, createGuardState());
    expect(once.pendingOwnCloses).toBe(1);
    dialog.open = true;
    expect(closeOwned(dialog, once).pendingOwnCloses).toBe(1);
  });

  it('leaves the state unchanged when close throws', () => {
    const dialog = new FakeDialog();
    dialog.open = true;
    dialog.failClose = true;
    const state = createGuardState();
    expect(closeOwned(dialog, state)).toBe(state);
  });

  it('keeps the last cancel stamp', () => {
    const dialog = new FakeDialog();
    dialog.open = true;
    const state: GuardState = { lastCancelStamp: 42, pendingOwnCloses: 0 };
    expect(closeOwned(dialog, state).lastCancelStamp).toBe(42);
  });
});

describe('opener and view helpers (T-DL-11)', () => {
  it('chooseOpener drops null and the body', () => {
    const body = { id: 'body' };
    const button = { id: 'button' };
    expect(chooseOpener(button, body)).toBe(button);
    expect(chooseOpener(body, body)).toBeNull();
    expect(chooseOpener(null, body)).toBeNull();
    expect(chooseOpener(button, null)).toBe(button);
  });

  it('shouldRestoreFocus needs a connected opener that is not the body', () => {
    const body = { isConnected: true };
    expect(shouldRestoreFocus(null, body)).toBe(false);
    expect(shouldRestoreFocus(undefined, body)).toBe(false);
    expect(shouldRestoreFocus(body, body)).toBe(false);
    expect(shouldRestoreFocus({ isConnected: false }, body)).toBe(false);
    expect(shouldRestoreFocus({ isConnected: true }, body)).toBe(true);
  });

  it('shouldRefocus is false for the first run and an unchanged key', () => {
    expect(shouldRefocus(undefined, 'menu')).toBe(false);
    expect(shouldRefocus('menu', 'menu')).toBe(false);
    expect(shouldRefocus('menu', 'settings')).toBe(true);
  });
});

describe('totality (T-DL-12)', () => {
  it('no function throws for hostile values', () => {
    for (const value of HOSTILE) {
      const dialog = value as DialogLike;
      expect(() => openDialog(dialog)).not.toThrow();
      expect(() => closeOwned(dialog, value as GuardState)).not.toThrow();
      expect(() => decideNative(value as GuardState, value as { kind: 'cancel'; stamp: number }, value as EscapeAction)).not.toThrow();
      expect(() => chooseOpener(value, value)).not.toThrow();
      expect(() => shouldRestoreFocus(value as { isConnected: boolean }, null)).not.toThrow();
      expect(() => shouldRefocus(value as string, value as string)).not.toThrow();
    }
  });

  it('survives a revoked proxy and a throwing getter', () => {
    const revocable = Proxy.revocable({}, {});
    revocable.revoke();
    const revoked = revocable.proxy as unknown as DialogLike;
    expect(openDialog(revoked)).toBe(false);
    expect(closeOwned(revoked, createGuardState()).pendingOwnCloses).toBe(0);
    const thrower = Object.defineProperty({}, 'pendingOwnCloses', {
      get() {
        throw new Error('getter');
      },
    }) as GuardState;
    expect(decideNative(thrower, { kind: 'close', stamp: 1, isOpen: false }, 'resume').reshow).toBe(true);
  });
});

describe('openWithFallback (T-SZD-11, AM-SDD-SZ-12)', () => {
  it('modal success gives modal and never calls show', () => {
    const dialog = new FakeDialog();
    expect(openWithFallback(dialog)).toBe('modal');
    expect(dialog.showCalls).toBe(1);
    expect(dialog.showPlainCalls).toBe(0);
  });

  it('an already open dialog gives modal and calls nothing', () => {
    const dialog = new FakeDialog();
    dialog.open = true;
    expect(openWithFallback(dialog)).toBe('modal');
    expect(dialog.showCalls + dialog.showPlainCalls).toBe(0);
  });

  it('showModal throwing and show working gives plain', () => {
    const dialog = new FakeDialog();
    dialog.failShow = true;
    expect(openWithFallback(dialog)).toBe('plain');
    expect(dialog.showCalls).toBe(1);
    expect(dialog.showPlainCalls).toBe(1);
    expect(dialog.open).toBe(true);
  });

  it('both calls throwing gives failed', () => {
    const dialog = new FakeDialog();
    dialog.failShow = true;
    dialog.failShowPlain = true;
    expect(openWithFallback(dialog)).toBe('failed');
  });

  it('a show that does not open the dialog gives failed', () => {
    const dialog = new FakeDialog();
    dialog.failShow = true;
    dialog.show = () => {
      dialog.showPlainCalls++;
    };
    expect(openWithFallback(dialog)).toBe('failed');
  });

  it('no show function gives failed', () => {
    const dialog = new FakeDialog();
    dialog.failShow = true;
    dialog.show = undefined;
    expect(openWithFallback(dialog)).toBe('failed');
  });

  it('a detached dialog gives failed and calls neither', () => {
    const dialog = new FakeDialog();
    dialog.isConnected = false;
    expect(openWithFallback(dialog)).toBe('failed');
    expect(dialog.showCalls + dialog.showPlainCalls).toBe(0);
  });

  it('never throws for a fake with throwing getters, and the result is one of three values', () => {
    const hostile = {
      get isConnected(): boolean {
        throw new Error('getter');
      },
      get open(): boolean {
        throw new Error('getter');
      },
      showModal(): void {
        throw new Error('showModal');
      },
      close(): void {},
    } as unknown as DialogLike;
    const results = new Set<string>();
    results.add(openWithFallback(hostile));
    const noShow = new FakeDialog();
    noShow.failShow = true;
    noShow.show = undefined;
    results.add(openWithFallback(noShow));
    results.add(openWithFallback(new FakeDialog()));
    const plain = new FakeDialog();
    plain.failShow = true;
    results.add(openWithFallback(plain));
    expect([...results].sort()).toEqual(['failed', 'modal', 'plain']);
  });
});

describe('characterisation of S8 (T-SZD-10): documents the behaviour, does not endorse it', () => {
  it('ten browser closes 100 ms apart give ten escapes and ten re-shows', () => {
    const driver = new Driver('resume');
    driver.mount();
    let reshows = 0;
    for (let i = 0; i < 10; i++) {
      driver.dialog.open = false;
      driver.close(1000 + i * SAME_ESC_WINDOW_MS);
      reshows += driver.dialog.open ? 1 : 0;
    }
    expect(driver.escapes).toBe(10);
    expect(reshows).toBe(10);
  });
});
