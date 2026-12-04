export type IconName = 'check' | 'cross' | 'warning' | 'info';

export interface IconProps {
  readonly name: IconName;
}

function IconPath(props: IconProps) {
  switch (props.name) {
    case 'check':
      return <path d="M5 12.5l4.5 4.5L19 7.5" />;
    case 'cross':
      return <path d="M6 6l12 12M18 6L6 18" />;
    case 'warning':
      return <path d="M12 4L2.5 20h19zM12 10v5M12 17.5v.5" />;
    case 'info':
      return <path d="M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v6M12 7.5v.5" />;
    default:
      return null;
  }
}

/** Inline SVG, 24 by 24, drawn with currentColor. Decorative: the caller's text carries the meaning. */
export function Icon(props: IconProps) {
  if (props.name !== 'check' && props.name !== 'cross' && props.name !== 'warning' && props.name !== 'info') {
    return null;
  }
  return (
    <svg
      className="sz-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <IconPath name={props.name} />
    </svg>
  );
}
