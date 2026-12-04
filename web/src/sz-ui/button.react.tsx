export type ButtonVariant = 'primary' | 'secondary' | 'destructive';

export interface ButtonProps {
  /** Needed when a Dialog names the button as its defaultAction. */
  readonly id?: string;
  /** Visible text and accessible name. Unique within a view. */
  readonly label: string;
  /** Default 'secondary'. One primary per section. */
  readonly variant?: ButtonVariant;
  /** Called synchronously inside the click event (LG-SZ-12), so a pointer-lock request stays in the user gesture. */
  readonly onActivate: () => void;
  /** Sets aria-disabled. The button stays focusable and the click is ignored. */
  readonly disabled?: boolean;
  /** Id of a linked hint. */
  readonly describedBy?: string;
}

export function Button(props: ButtonProps) {
  const { id, label, variant, onActivate, disabled, describedBy } = props;
  const isDisabled = disabled === true;
  return (
    <button
      type="button"
      className="sz-button"
      id={id}
      data-variant={variant === 'primary' ? 'primary' : variant === 'destructive' ? 'destructive' : 'secondary'}
      data-testid="sz-button"
      aria-disabled={isDisabled}
      aria-describedby={describedBy}
      onClick={(event) => {
        if (isDisabled) {
          event.preventDefault();
          return;
        }
        onActivate();
      }}
    >
      {label}
    </button>
  );
}
