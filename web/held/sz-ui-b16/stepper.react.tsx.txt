import { checkRange, snapToStep, stepValue } from './format';

export interface StepperProps {
  readonly id: string;
  /** Row label, for example from the copy module. */
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** For round duration, formatDuration. */
  readonly format: (value: number) => string;
  /** Accessible names from the copy module. The buttons show a symbol. */
  readonly decreaseLabel: string;
  readonly increaseLabel: string;
  readonly onChange: (value: number) => void;
}

/** A format function that throws or returns a non-string gives empty text; render never throws (BR-SZ-18). */
function safeText(format: (value: number) => string, value: number): string {
  try {
    const text = format(value);
    return typeof text === 'string' ? text : '';
  } catch {
    return '';
  }
}

/**
 * Two buttons and an output. At a bound, or with an invalid range, a button is aria-disabled: it
 * keeps focus, does nothing and announces nothing. Off-step input is rounded half up, then clamped.
 */
export function Stepper(props: StepperProps) {
  const { id, label, value, min, max, step, format, decreaseLabel, increaseLabel, onChange } = props;
  const range = { min, max, step };
  const valid = checkRange(range).length === 0;
  const down = stepValue(value, -1, range);
  const up = stepValue(value, 1, range);
  const current = snapToStep(value, range);
  const labelId = `${id}-label`;
  return (
    <div className="sz-stepper" role="group" id={id} aria-labelledby={labelId} data-testid="sz-stepper">
      <span className="sz-stepper-label" id={labelId}>
        {label}
      </span>
      <button
        type="button"
        className="sz-button sz-stepper-button"
        aria-label={decreaseLabel}
        aria-disabled={!valid || !down.changed}
        data-testid="sz-stepper-decrease"
        onClick={(event) => {
          if (!valid || !down.changed) {
            event.preventDefault();
            return;
          }
          onChange(down.value);
        }}
      >
        <span aria-hidden="true">−</span>
      </button>
      <output className="sz-stepper-value" aria-live="polite">
        {safeText(format, current)}
      </output>
      <button
        type="button"
        className="sz-button sz-stepper-button"
        aria-label={increaseLabel}
        aria-disabled={!valid || !up.changed}
        data-testid="sz-stepper-increase"
        onClick={(event) => {
          if (!valid || !up.changed) {
            event.preventDefault();
            return;
          }
          onChange(up.value);
        }}
      >
        <span aria-hidden="true">+</span>
      </button>
    </div>
  );
}
