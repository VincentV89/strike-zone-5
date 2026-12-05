import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  closeOwned,
  createGuardState,
  decideNative,
  openDialog,
  shouldRefocus,
} from './dialog-logic';
import type { GuardState } from './dialog-logic';
import { focusById, focusElement, readOpener, restoreOpener } from './focus.dom';

type DialogEscapeProps =
  | { readonly escapeAction: 'none'; readonly onEscape?: undefined }
  | {
      readonly escapeAction: 'resume' | 'back' | 'cancel';
      readonly onEscape: (action: 'resume' | 'back' | 'cancel') => void;
    };

export type DialogProps = DialogEscapeProps & {
  /** Heading and accessible name. */
  readonly title: string;
  /** Linked by aria-describedby. */
  readonly description?: string;
  /** Id of the element that gets focus on open and when viewKey changes. */
  readonly defaultAction: string;
  /** Changes when the content is swapped inside the same dialog. Dialogs are never nested. */
  readonly viewKey: string;
  /** 'alertdialog' only for the map-load error. */
  readonly kind?: 'dialog' | 'alertdialog';
  readonly children: ReactNode;
};

function focusDefault(root: HTMLElement, heading: HTMLElement | null, defaultAction: string): void {
  if (!focusById(root, defaultAction)) {
    focusElement(heading);
  }
}

/**
 * A native modal dialog. React state decides whether it exists; the DOM element mirrors it, and a
 * native close that React did not ask for is undone (LG-SZ-11). Every decision lives in
 * dialog-logic.ts and every document access in focus.dom.ts; this file only delegates.
 */
export function Dialog(props: DialogProps) {
  const { title, description, defaultAction, viewKey, kind, children } = props;
  const headingId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const guardRef = useRef<GuardState | null>(null);
  const openerRef = useRef<HTMLElement | null | undefined>(undefined);
  const previousViewKeyRef = useRef<string | undefined>(undefined);
  const descriptionId = `${headingId}-description`;

  const readGuard = (): GuardState => {
    if (guardRef.current === null) {
      guardRef.current = createGuardState();
    }
    return guardRef.current;
  };

  // Open and close. The opener is captured once, so React StrictMode's simulated remount does
  // not capture an element inside the dialog.
  useEffect(() => {
    const element = dialogRef.current;
    if (element === null) {
      return undefined;
    }
    if (openerRef.current === undefined) {
      openerRef.current = readOpener();
    }
    if (openDialog(element)) {
      focusDefault(element, headingRef.current, defaultAction);
    }
    return () => {
      guardRef.current = closeOwned(element, readGuard());
      restoreOpener(openerRef.current ?? null);
    };
  }, []);

  // A swapped view moves focus to the new default action.
  useEffect(() => {
    const element = dialogRef.current;
    if (element !== null && shouldRefocus(previousViewKeyRef.current, viewKey)) {
      focusDefault(element, headingRef.current, defaultAction);
    }
    previousViewKeyRef.current = viewKey;
  }, [viewKey]);

  return (
    <dialog
      ref={dialogRef}
      className="sz-dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      aria-describedby={description !== undefined ? descriptionId : undefined}
      role={kind === 'alertdialog' ? 'alertdialog' : undefined}
      data-testid="sz-dialog"
      onCancel={(event) => {
        const decision = decideNative(
          readGuard(),
          { kind: 'cancel', stamp: event.timeStamp },
          props.escapeAction,
        );
        guardRef.current = decision.state;
        if (decision.preventDefault) {
          event.preventDefault();
        }
        if (decision.escape && props.escapeAction !== 'none') {
          props.onEscape(props.escapeAction);
        }
      }}
      onClose={(event) => {
        const element = event.currentTarget;
        const decision = decideNative(
          readGuard(),
          { kind: 'close', stamp: event.timeStamp, isOpen: element.open },
          props.escapeAction,
        );
        guardRef.current = decision.state;
        if (decision.reshow && openDialog(element)) {
          focusDefault(element, headingRef.current, defaultAction);
        }
        if (decision.escape && props.escapeAction !== 'none') {
          props.onEscape(props.escapeAction);
        }
      }}
    >
      <h2 ref={headingRef} id={headingId} className="sz-dialog-title" tabIndex={-1}>
        {title}
      </h2>
      {description !== undefined ? (
        <p id={descriptionId} className="sz-dialog-description">
          {description}
        </p>
      ) : null}
      <div>{children}</div>
    </dialog>
  );
}
