import { checkRange, formatRangeValue, snapToStep } from './format';
import type { RangeFormat } from './format';

export interface RangeSettingProps {
  readonly id: string;
  readonly label: string;
  /** min, max and step are required and have no default (BR-SZ-09): they come from the settings schema. */
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly value: number;
  readonly format: RangeFormat;
  readonly onChange: (value: number) => void;
}

/**
 * Controlled native range input. It displays the snapped value, reports the snapped value on each
 * input event, and ignores NaN. A range that fails checkRange renders a natively disabled input
 * (never throws, never changes a value).
 */
export function RangeSetting(props: RangeSettingProps) {
  const { id, label, min, max, step, value, format, onChange } = props;
  const range = { min, max, step };
  const valid = checkRange(range).length === 0;
  const shown = snapToStep(value, range);
  const text = formatRangeValue(shown, format, step);
  return (
    <div className="sz-range">
      <label className="sz-range-label" htmlFor={id}>
        {label}
      </label>
      <input
        className="sz-range-input"
        id={id}
        type="range"
        min={valid ? min : undefined}
        max={valid ? max : undefined}
        step={valid ? step : undefined}
        value={shown}
        aria-valuetext={text}
        disabled={!valid}
        data-testid="sz-range-input"
        onChange={(event) => {
          const next = event.currentTarget.valueAsNumber;
          if (Number.isNaN(next)) {
            return;
          }
          onChange(snapToStep(next, range));
        }}
      />
      <output className="sz-range-output" htmlFor={id} aria-live="off">
        {text}
      </output>
    </div>
  );
}
