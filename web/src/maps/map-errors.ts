// The one error of the maps unit (domain-entities-maps section 2, amendment AM-MP-3).
//
// The message is one of two literals. It never holds the argument that was received, so a hostile
// id cannot leak into a screen or a log (SEC-MP-15).

import type { MapId, MapUnavailableReason } from './map-types';

export class MapUnavailableError extends Error {
  readonly reason: MapUnavailableReason;
  readonly mapId: MapId | null;

  constructor(reason: MapUnavailableReason, mapId: MapId | null) {
    super(reason === 'not-in-this-build' ? 'map is not in this build' : 'map id is not known');
    this.name = 'MapUnavailableError';
    this.reason = reason;
    this.mapId = mapId;
  }
}
