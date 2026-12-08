import type { Vec3 } from '../core/math';
import type { AABB } from '../physics/aabb';

export type MapId = 'desert' | 'warehouse';

export const MATERIALS = [
  'sand',
  'adobe',
  'stone',
  'wood',
  'metal',
  'concrete',
  'floor',
  'containerRed',
  'containerBlue',
  'containerGreen',
  'containerYellow',
  'sandbag',
  'rack',
  'trim',
] as const;
export type MaterialId = (typeof MATERIALS)[number];

export interface BoxDef extends AABB {
  material: MaterialId;
  noNav?: boolean;
  /** Purely visual boxes (e.g. ceilings) do not collide. */
  visualOnly?: boolean;
  castShadow?: boolean;
}

export interface Rect2D {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface NavLink {
  /** Polyline of points; consecutive points are connected bidirectionally. */
  points: Vec3[];
}

export interface RouteGate {
  name: string;
  /** Allowed X/Z window inside the gate band. */
  allowed: Rect2D;
}

export interface MapFeatures {
  buildings: { name: string; interior: Rect2D }[];
  courtyards: { name: string; area: Rect2D }[];
  /** Corridor sample: a point on the corridor centre line and the axis across the corridor. */
  corridors: { name: string; center: Vec3; acrossAxis: 'x' | 'z' }[];
  containers: number;
  openAreas: { name: string; area: Rect2D }[];
  /** Band crossed by every spawn-to-spawn route; each gate is one distinct route. */
  routeBand: Rect2D;
  routeGates: RouteGate[];
}

export interface MapLighting {
  sky: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  sunColor: number;
  sunIntensity: number;
  sunDirection: Vec3;
  ambientSky: number;
  ambientGround: number;
  ambientIntensity: number;
  indoor: boolean;
}

export interface MapDefinition {
  id: MapId;
  name: string;
  description: string;
  bounds: AABB;
  boxes: BoxDef[];
  playerSpawn: { pos: Vec3; yaw: number };
  botSpawnZones: Rect2D[];
  navLinks: NavLink[];
  /** Maximum bot sight distance on this map (metres). */
  sightRange: number;
  lighting: MapLighting;
  groundMaterial: MaterialId;
  features: MapFeatures;
}
