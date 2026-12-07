import type { MapId } from '../config/gameConfig';
import { buildDesertCompound } from './desertCompound';
import { buildIndustrialWarehouse } from './industrialWarehouse';
import type { MapDefinition } from './mapTypes';
import type { Aabb } from '../physics/aabb';

export const MAP_INFO: ReadonlyArray<{ id: MapId; name: string; description: string }> = [
  { id: 'desert', name: 'Desert Compound', description: 'Outdoor compound with alleys, courtyard and a central lookout.' },
  { id: 'warehouse', name: 'Industrial Warehouse', description: 'Indoor hall with containers, racks and a catwalk.' },
];

export function getMapDefinition(id: MapId): MapDefinition {
  switch (id) {
    case 'desert':
      return buildDesertCompound();
    case 'warehouse':
      return buildIndustrialWarehouse();
    default: {
      const exhaustive: never = id;
      throw new Error(`Unknown map id: ${String(exhaustive)}`);
    }
  }
}

/** Collision boxes for every solid map element. */
export function solidAabbs(map: MapDefinition): Aabb[] {
  return map.boxes
    .filter((b) => b.solid !== false)
    .map((b) => ({ minX: b.min[0], minY: b.min[1], minZ: b.min[2], maxX: b.max[0], maxY: b.max[1], maxZ: b.max[2] }));
}
