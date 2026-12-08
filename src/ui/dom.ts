export interface ElProps {
  className?: string;
  testId?: string;
  text?: string;
  attrs?: Record<string, string>;
  onClick?: (ev: MouseEvent) => void;
}

/** Tiny DOM builder. Text is always assigned via textContent (never innerHTML) for safety. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps = {},
  children: (Node | string | null | undefined)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.testId) node.dataset.testid = props.testId;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) node.setAttribute(k, v);
  if (props.onClick) node.addEventListener('click', props.onClick as EventListener);
  for (const c of children) {
    if (c === null || c === undefined) continue;
    node.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

export function button(
  label: string,
  testId: string,
  onClick: () => void,
  className = 'btn',
): HTMLButtonElement {
  return el('button', {
    className,
    testId,
    text: label,
    attrs: { type: 'button' },
    onClick: () => onClick(),
  });
}

/** Sets text only when it changed (keeps per-frame HUD updates cheap). */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

export function show(node: HTMLElement, visible: boolean): void {
  node.classList.toggle('visible', visible);
}
