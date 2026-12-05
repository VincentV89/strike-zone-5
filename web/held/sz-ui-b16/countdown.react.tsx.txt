import { countdownText } from './format';

export interface CountdownProps {
  /** Whole seconds left: 3, 2, 1, 0. Null renders an empty live region. */
  readonly value: number | null;
  /** The word for 0, supplied by the copy module. */
  readonly goText: string;
}

/**
 * The live region must be mounted with value null before the first number (H-5), because many
 * screen readers ignore a region that is inserted together with its text.
 */
export function Countdown(props: CountdownProps) {
  return (
    <div className="sz-countdown" role="status" aria-live="assertive" aria-atomic="true">
      <span className="sz-countdown-numeral">{countdownText(props.value, props.goText)}</span>
    </div>
  );
}
