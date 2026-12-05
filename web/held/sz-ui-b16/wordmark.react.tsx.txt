export interface WordmarkProps {
  readonly name: string;
}

/** A ring crossed by a diagonal bar, drawn with currentColor, plus the product name as live text. */
export function Wordmark(props: WordmarkProps) {
  return (
    <span className="sz-wordmark">
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
        <circle cx="16" cy="16" r="11" />
        <line x1="6" y1="26" x2="26" y2="6" />
      </svg>
      <span className="sz-wordmark-name">{props.name}</span>
    </span>
  );
}
