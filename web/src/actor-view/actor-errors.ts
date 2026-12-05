// The one error of the unit (business-logic-model-actor-view D-AV-12; security-design-actor-view
// SDD-AV-5, SEC-AV-15).
//
// createActorView throws only this class. The reason is one of two closed values and the message is
// one of two literals chosen by a switch in this file. The error carries no cause, no received
// value, no Three.js message and no stack text of its own, so a hostile host can never leak text
// through it.

export type ActorViewInitReason = 'host-invalid' | 'scene-build-failed';

function messageFor(reason: ActorViewInitReason): string {
  switch (reason) {
    case 'host-invalid':
      return 'actor-view: the scene host, assets or quality profile is not usable';
    case 'scene-build-failed':
      return 'actor-view: the scene objects could not be built';
    default:
      return 'actor-view: unknown start-up failure';
  }
}

export class ActorViewInitError extends Error {
  readonly reason: ActorViewInitReason;

  constructor(reason: ActorViewInitReason) {
    super(messageFor(reason));
    this.name = 'ActorViewInitError';
    this.reason = reason;
  }
}
