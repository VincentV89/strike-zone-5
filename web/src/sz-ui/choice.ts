// Choice resolution (LG-SZ-08). Pure and total: it never throws, so a render path can call it
// with any props (BR-SZ-18). The component renders options by index, marks only `selectedIndex`
// as checked, and never calls onChange while rendering.

export interface ChoiceOption<V extends string | number> {
  readonly value: V;
  readonly label: string;
  readonly hint?: string;
  /** Visible text. Its presence makes the option unselectable. */
  readonly disabledReason?: string;
}

export type ChoiceProblem = 'empty' | 'duplicate-value' | 'none-enabled';

export interface ChoiceResolution {
  /** Index of the option shown as selected, or null when nothing can be selected. */
  readonly selectedIndex: number | null;
  /** True when `value` was not an enabled option and a fall-back was shown instead. */
  readonly usedFallback: boolean;
  /** Reported to the owner's test (H-2). Never shown to the player. */
  readonly problems: readonly ChoiceProblem[];
}

/** An option is enabled when it is an object without a disabledReason. */
export function isOptionEnabled<V extends string | number>(
  option: ChoiceOption<V> | null | undefined,
): boolean {
  if (option === null || option === undefined || typeof option !== 'object') {
    return false;
  }
  return option.disabledReason === undefined;
}

function firstEnabledEqual<V extends string | number>(
  options: readonly ChoiceOption<V>[],
  value: V | undefined,
): number | null {
  for (let i = 0; i < options.length; i++) {
    const option = options[i];
    if (option !== undefined && isOptionEnabled(option) && option.value === value) {
      return i;
    }
  }
  return null;
}

function firstEnabled<V extends string | number>(options: readonly ChoiceOption<V>[]): number | null {
  for (let i = 0; i < options.length; i++) {
    if (isOptionEnabled(options[i])) {
      return i;
    }
  }
  return null;
}

function hasDuplicateValue<V extends string | number>(options: readonly ChoiceOption<V>[]): boolean {
  const seen = new Set<V>();
  for (let i = 0; i < options.length; i++) {
    const option = options[i];
    if (option === undefined || option === null) {
      continue;
    }
    if (seen.has(option.value)) {
      return true;
    }
    seen.add(option.value);
  }
  return false;
}

export function resolveChoice<V extends string | number>(
  options: readonly ChoiceOption<V>[],
  value: V,
  fallbackValue?: V,
): ChoiceResolution {
  const list: readonly ChoiceOption<V>[] = Array.isArray(options) ? options : [];
  const problems: ChoiceProblem[] = [];
  if (list.length === 0) {
    problems.push('empty');
  }
  if (hasDuplicateValue(list)) {
    problems.push('duplicate-value');
  }
  const firstOk = firstEnabled(list);
  if (list.length > 0 && firstOk === null) {
    problems.push('none-enabled');
  }
  const exact = firstEnabledEqual(list, value);
  if (exact !== null) {
    return { selectedIndex: exact, usedFallback: false, problems };
  }
  if (fallbackValue !== undefined) {
    const viaFallback = firstEnabledEqual(list, fallbackValue);
    if (viaFallback !== null) {
      return { selectedIndex: viaFallback, usedFallback: true, problems };
    }
  }
  return { selectedIndex: firstOk, usedFallback: firstOk !== null, problems };
}
