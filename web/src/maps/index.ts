// Public surface of maps (contract-map-definition, contract-map-catalog; domain-entities-maps
// section 8.2).
//
// Other features import this unit only through this file: `../maps/index`. The bare directory form
// fails the import-graph check. A new export is a contract change: update the name lists in
// public-surface.test.ts in the same review. The map data files, the builders, the shipping
// constant, MAP_LIMITS, MAP_NAV, MAP_REQUIREMENTS, runValidation and every file-internal helper are
// not exported here.

export { MAP_IDS, MATERIAL_IDS, SOLID_TAGS, VIOLATION_CODES, isMapId } from './map-types';
export type {
  FogDef,
  GroupName,
  LandmarkKind,
  LightingDef,
  MapAvailability,
  MapCatalogEntry,
  MapDefinition,
  MapId,
  MapIntegrityReport,
  MapLandmark,
  MapRuntime,
  MapStats,
  MapUnavailableReason,
  MapViolation,
  MaterialId,
  SolidDef,
  SolidTag,
  SpawnPoint,
  ViolationCode,
} from './map-types';
export { MapUnavailableError } from './map-errors';
export { MAP_CATALOG, getMap, mapCount } from './catalog';
export { buildMapNavGraph, buildMapRuntime, buildWorld } from './world';
export { validateMap } from './validate';
