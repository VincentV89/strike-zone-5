import { useId } from 'react';
import type { ReactNode } from 'react';

export interface PanelProps {
  /** Default 'section'. One 'main' per view. */
  readonly landmark?: 'section' | 'main';
  readonly heading: string;
  readonly headingLevel: 1 | 2 | 3;
  readonly id?: string;
  readonly children: ReactNode;
}

interface PanelHeadingProps {
  readonly id: string;
  readonly level: 1 | 2 | 3;
  readonly text: string;
}

/** One literal tag per level, so the tag name is never computed (SDD-SZ-12). */
function PanelHeading(props: PanelHeadingProps) {
  switch (props.level) {
    case 1:
      return (
        <h1 id={props.id} className="sz-panel-heading">
          {props.text}
        </h1>
      );
    case 3:
      return (
        <h3 id={props.id} className="sz-panel-heading">
          {props.text}
        </h3>
      );
    default:
      return (
        <h2 id={props.id} className="sz-panel-heading">
          {props.text}
        </h2>
      );
  }
}

/** A labelled region that grows with its content: no fixed height (CSS-12). */
export function Panel(props: PanelProps) {
  const { landmark, heading, headingLevel, id, children } = props;
  const generated = useId();
  const headingId = id === undefined ? generated : id;
  return landmark === 'main' ? (
    <main className="sz-panel" aria-labelledby={headingId}>
      <PanelHeading id={headingId} level={headingLevel} text={heading} />
      {children}
    </main>
  ) : (
    <section className="sz-panel" aria-labelledby={headingId}>
      <PanelHeading id={headingId} level={headingLevel} text={heading} />
      {children}
    </section>
  );
}
