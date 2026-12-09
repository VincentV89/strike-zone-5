import { buildDesertCompound } from './desertCompound';
import { buildIndustrialWarehouse } from './industrialWarehouse';
import type { MapDefinition, MapId } from './types';

export const MAP_IDS: readonly MapId[] = ['desert', 'warehouse'];

export const MAP_NAMES: Record<MapId, string> = {
  desert: 'Desert Compound',
  warehouse: 'Industrial Warehouse',
};

const cache = new Map<MapId, MapDefinition>();

export function getMapDefinition(id: MapId): MapDefinition {
  let def = cache.get(id);
  if (!def) {
    def = id === 'desert' ? buildDesertCompound() : buildIndustrialWarehouse();
    cache.set(id, def);
  }
  return def;
}

export function isMapId(value: unknown): value is MapId {
  return value === 'desert' || value === 'warehouse';
}

export type { MapDefinition, MapId } from './types';
