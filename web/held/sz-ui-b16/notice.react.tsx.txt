import { Button } from './button.react';
import { Icon } from './icon.react';

export interface NoticeProps {
  readonly text: string;
  /** Default 'info'. Never colour only. */
  readonly icon?: 'info' | 'warn';
  readonly dismissible?: boolean;
  /** From the copy module. Used when dismissible. */
  readonly dismissLabel?: string;
  readonly onDismiss?: () => void;
}

/**
 * A status message. It never takes focus and keeps no state: the caller owns the dismissed state.
 * When dismissible is true but dismissLabel or onDismiss is missing, the button is not rendered.
 */
export function Notice(props: NoticeProps) {
  const { text, icon, dismissible, dismissLabel, onDismiss } = props;
  return (
    <div className="sz-notice" role="status" data-icon={icon === 'warn' ? 'warn' : 'info'} data-testid="sz-notice">
      <Icon name={icon === 'warn' ? 'warning' : 'info'} />
      <span className="sz-notice-text">{text}</span>
      {dismissible === true && dismissLabel !== undefined && onDismiss !== undefined ? (
        <Button label={dismissLabel} variant="secondary" onActivate={onDismiss} />
      ) : null}
    </div>
  );
}
