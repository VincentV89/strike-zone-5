export interface KeyCapProps {
  /** One key name, for example "Left Shift". */
  readonly children: string;
}

export function KeyCap(props: KeyCapProps) {
  return <kbd className="sz-keycap">{props.children}</kbd>;
}
