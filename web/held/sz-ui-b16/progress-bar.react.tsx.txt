import { useEffect, useId, useRef, useState } from 'react';
import { nextProgressAnnouncement, progressPercent } from './format';
import { VisuallyHidden } from './visually-hidden.react';

export interface ProgressBarProps {
  /** For example "Loading Desert Compound". */
  readonly label: string;
  /** 0 to 1. A value that is not finite means 0. */
  readonly progress: number;
  /** Announcement text from the copy module. */
  readonly valueMessage: (percent: number) => string;
  /** For example the slow-load line, supplied by ui-screens when its own 5 s timer fires. */
  readonly statusText?: string;
}

/**
 * The bar updates every time; the hidden status text changes only when a new 10-point bucket is
 * reached, so a load causes about ten announcements at most (WCAG 4.1.3). The bucket ref starts at 0.
 */
export function ProgressBar(props: ProgressBarProps) {
  const { label, progress, valueMessage, statusText } = props;
  const percent = progressPercent(progress);
  const labelId = useId();
  const [announcement, setAnnouncement] = useState('');
  const bucketRef = useRef(0);
  useEffect(() => {
    const next = nextProgressAnnouncement(bucketRef.current, progress, valueMessage);
    bucketRef.current = next.bucket;
    if (next.text !== null) {
      setAnnouncement(next.text);
    }
  }, [progress, valueMessage]);
  return (
    <div className="sz-progress">
      <div className="sz-progress-head">
        <span id={labelId}>{label}</span>
        <span>{percent}%</span>
      </div>
      <progress className="sz-progress-bar" max={100} value={percent} aria-labelledby={labelId} />
      <div role="status" aria-live="polite">
        <VisuallyHidden>{announcement}</VisuallyHidden>
      </div>
      {statusText !== undefined ? <p className="sz-progress-status">{statusText}</p> : null}
    </div>
  );
}
