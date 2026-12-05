import type { ReactNode } from 'react';

export interface HudPlateProps {
  readonly caption: string;
  readonly children: ReactNode;
  /** Draws the bold outline (the last enemy). */
  readonly emphasis?: boolean;
}

/**
 * The only sz-ui component on the 30 Hz HUD path: three elements, no hook, no state. The enclosing
 * region, the throttled updates and LOW HEALTH belong to the hud unit.
 */
export function HudPlate(props: HudPlateProps) {
  return (
    <div className="sz-hud-plate" data-emphasis={props.emphasis === true ? 'true' : 'false'}>
      <span className="sz-hud-caption">{props.caption}</span>
      <span className="sz-hud-value">{props.children}</span>
    </div>
  );
}
