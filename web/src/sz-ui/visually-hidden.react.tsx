import type { ReactNode } from 'react';

export interface VisuallyHiddenProps {
  readonly children: ReactNode;
}

/** Text that stays in the accessibility tree but is not drawn (clip technique). */
export function VisuallyHidden(props: VisuallyHiddenProps) {
  return <span className="sz-visually-hidden">{props.children}</span>;
}
