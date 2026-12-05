import type { ReactNode } from 'react';

export interface NavMenuProps {
  readonly label: string;
  /** Usually Buttons. Tab order equals DOM order equals visual order (CSS-10). */
  readonly items: readonly ReactNode[];
}

export function NavMenu(props: NavMenuProps) {
  return (
    <nav className="sz-nav" aria-label={props.label}>
      <ul className="sz-nav-list">
        {props.items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </nav>
  );
}
