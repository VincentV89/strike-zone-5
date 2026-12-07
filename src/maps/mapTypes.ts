import type { MapId } from '../config/gameConfig';
import type { Vec3 } from '../core/math';

/** Texture-array layers. Order must match the generators in render/textures.ts. */
export const Material = {
  sand: 0,
  plaster: 1,
  brick: 2,
  crate: 3,
  concrete: 4,
  metalPanel: 5,
  corrugated: 6,
  grate: 7,
  plain: 8,
  roofing: 9,
  hazard: 10,
  dirt: 11,
} as const;
export type MaterialId = (typeof Material)[keyof typeof Material];
export const MATERIAL_COUNT = 12;

export type Rgb = readonly [number, number, number];

export interface BoxDef {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  material: MaterialId;
  /** Multiplied with the texture colour. Defaults to white. */
  tint?: Rgb;
  /** Rendered without lighting (light fixtures). */
  emissive?: boolean;
  /** Participates in the shadow pass. Defaults to true. */
  castShadow?: boolean;
  /** Participates in collision, hitscan and navigation. Defaults to true. */
  solid?: boolean;
  /** World units per texture repeat. Defaults to 2. */
  textureScale?: number;
}

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface MapEnvironment {
  skyTop: Rgb;
  skyHorizon: Rgb;
  fogColor: Rgb;
  fogDensity: number;
  /** Direction the light travels (normalised in the renderer). */
  sunDirection: Rgb;
  sunColor: Rgb;
  ambientSky: Rgb;
  ambientGround: Rgb;
  indoor: boolean;
}

export interface MapDefinition {
  id: MapId;
  name: string;
  description: string;
  bounds: Rect;
  boxes: BoxDef[];
  playerSpawns: Vec3[];
  /** Yaw the player faces at spawn. */
  playerSpawnYaw: number;
  botSpawnZones: Rect[];
  patrolPoints: Vec3[];
  /** Player-reachable elevated vantage points (validated by tests). */
  elevatedPositions: Vec3[];
  environment: MapEnvironment;
}
