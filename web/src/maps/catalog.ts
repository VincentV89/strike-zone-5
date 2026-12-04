// Map catalog, getMap and mapCount (business logic model 4.1; rules BR-MP-C1 to C9; decisions
// FD-MP-8, SDD-MP-10).
//
// The catalog is the second constant of the unit. It carries the availability that drives the
// disclosed one-map fall-back. Desert Compound has no flag and cannot be cut. Industrial Warehouse
// is the only part that may be cut, by the one constant below.
//
// Pass 1 (Bolt B04) registers Map 2 as unavailable and holds no data file for it. Pass 2 (Bolt B20)
// adds industrial-warehouse.ts, its import and its case below, flips the constant, and is merged
// only on the evidence rule BR-MP-M8. This file is the only one that reads the constant (BR-MP-C9).

import { DESERT_COMPOUND } from './desert-compound';
import { MapUnavailableError } from './map-errors';
import type { MapAvailability, MapCatalogEntry, MapDefinition, MapId } from './map-types';

/** Annotated boolean so a lint rule on constant conditions does not narrow it to the literal false. */
export const INDUSTRIAL_WAREHOUSE_SHIPPED: boolean = false;

const AVAILABLE: MapAvailability = Object.freeze({ available: true });
const NOT_IN_THIS_BUILD: MapAvailability = Object.freeze({
  available: false,
  reason: 'Not in this build',
});

export const MAP_CATALOG: readonly MapCatalogEntry[] = Object.freeze([
  Object.freeze({ id: 'desert-compound', displayName: 'Desert Compound', availability: AVAILABLE }),
  Object.freeze({
    id: 'industrial-warehouse',
    displayName: 'Industrial Warehouse',
    availability: INDUSTRIAL_WAREHOUSE_SHIPPED ? AVAILABLE : NOT_IN_THIS_BUILD,
  }),
]);

/** The number of catalog entries that are available (About shows "Maps: N"). */
export function mapCount(): number {
  let count = 0;
  for (const entry of MAP_CATALOG) {
    if (entry.availability.available === true) count += 1;
  }
  return count;
}

/**
 * The definition of an available map. Any value is accepted at run time, because session data is
 * forwarded. The lookup is a switch on strict equality, so a string such as __proto__ reaches the
 * default branch. The message is one of two literals and never holds the argument.
 */
export function getMap(id: MapId): MapDefinition {
  switch (id) {
    case 'desert-compound':
      return DESERT_COMPOUND;
    case 'industrial-warehouse':
      throw new MapUnavailableError('not-in-this-build', 'industrial-warehouse');
    default:
      throw new MapUnavailableError('unknown-id', null);
  }
}
