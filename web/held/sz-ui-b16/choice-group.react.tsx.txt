import { resolveChoice } from './choice';
import type { ChoiceOption } from './choice';

export interface ChoiceGroupProps<V extends string | number> {
  /** Radio group name, unique in the document. */
  readonly name: string;
  readonly legend: string;
  readonly options: readonly ChoiceOption<V>[];
  readonly value: V;
  /** Shown as selected when value is not an enabled option. */
  readonly fallbackValue?: V;
  readonly layout: 'cards' | 'chips';
  readonly onChange: (value: V) => void;
}

/**
 * Native radio inputs in a fieldset: arrow keys, Tab and Space come from the browser. Options render
 * by index, so duplicate values cannot collide. Rendering never calls onChange; the domain layer owns
 * the correction and this fall-back only guarantees one visible selection (IV-3).
 */
export function ChoiceGroup<V extends string | number>(props: ChoiceGroupProps<V>) {
  const { name, legend, options, value, fallbackValue, layout, onChange } = props;
  const resolution = resolveChoice(options, value, fallbackValue);
  const list: readonly ChoiceOption<V>[] = Array.isArray(options) ? options : [];
  return (
    <fieldset className="sz-choice" data-layout={layout === 'chips' ? 'chips' : 'cards'} data-testid="sz-choice-group">
      <legend className="sz-choice-legend">{legend}</legend>
      {list.map((option, i) => {
        if (typeof option !== 'object' || option === null) {
          return null;
        }
        const selected = i === resolution.selectedIndex;
        const disabled = option.disabledReason !== undefined;
        const inputId = `${name}-${i}`;
        const hintId = `${inputId}-hint`;
        const reasonId = `${inputId}-reason`;
        const describedBy =
          option.disabledReason !== undefined ? reasonId : option.hint !== undefined ? hintId : undefined;
        return (
          <label
            key={i}
            className="sz-choice-option"
            data-selected={selected ? 'true' : 'false'}
            data-disabled={disabled ? 'true' : 'false'}
          >
            <input
              className="sz-choice-input"
              type="radio"
              name={name}
              value={String(option.value)}
              id={inputId}
              checked={selected}
              disabled={disabled}
              aria-describedby={describedBy}
              data-testid="sz-choice-radio"
              onChange={() => {
                onChange(option.value);
              }}
            />
            <span className="sz-choice-dot" aria-hidden="true" />
            <span className="sz-choice-label">{option.label}</span>
            {option.hint !== undefined ? (
              <span className="sz-choice-hint" id={hintId}>
                {option.hint}
              </span>
            ) : null}
            {option.disabledReason !== undefined ? (
              <span className="sz-choice-reason" id={reasonId}>
                {option.disabledReason}
              </span>
            ) : null}
          </label>
        );
      })}
    </fieldset>
  );
}
