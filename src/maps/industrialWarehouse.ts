import { MapBuilder } from './builder';
import { Material as M, type MapDefinition, type Rgb } from './mapTypes';

const RED: Rgb = [0.62, 0.2, 0.15];
const BLUE: Rgb = [0.18, 0.33, 0.58];
const GREEN: Rgb = [0.22, 0.45, 0.27];
const ORANGE: Rgb = [0.8, 0.45, 0.14];
const GREY: Rgb = [0.55, 0.57, 0.6];
const CONTAINER_HEIGHT = 2.6;

/**
 * Map 2 — Industrial Warehouse (60 m x 80 m interior).
 * Shipping-container rows split the hall into three aisles: storage racks to the west,
 * an open combat floor in the centre and a raised catwalk platform to the east.
 */
export function buildIndustrialWarehouse(): MapDefinition {
  const b = new MapBuilder();
  const tints = [RED, BLUE, GREEN, ORANGE];
  let tintIndex = 0;
  const container = (x0: number, z0: number, x1: number, z1: number, tiers = 1): void => {
    for (let t = 0; t < tiers; t++) {
      const tint = tints[tintIndex++ % tints.length]!;
      b.box(x0, t * CONTAINER_HEIGHT, z0, x1, (t + 1) * CONTAINER_HEIGHT, z1, M.corrugated, { tint, textureScale: 2.6 });
    }
  };

  // Shell: floor, walls, roof and ceiling lights.
  b.box(-30, -1, -40, 30, 0, 40, M.concrete, { textureScale: 4 });
  b.box(-31, 0, -41, 31, 10, -40, M.metalPanel, { tint: GREY, textureScale: 4 });
  b.box(-31, 0, 40, 31, 10, 41, M.metalPanel, { tint: GREY, textureScale: 4 });
  b.box(-31, 0, -40, -30, 10, 40, M.metalPanel, { tint: GREY, textureScale: 4 });
  b.box(30, 0, -40, 31, 10, 40, M.metalPanel, { tint: GREY, textureScale: 4 });
  b.box(-31, 10, -41, 31, 10.5, 41, M.roofing, { castShadow: false, textureScale: 4 });
  for (const x of [-20, 0, 20]) {
    for (let z = -32; z <= 32; z += 16) {
      b.box(x - 2, 9.6, z - 0.3, x + 2, 9.8, z + 0.3, M.plain, {
        tint: [1, 0.97, 0.88],
        emissive: true,
        solid: false,
        castShadow: false,
      });
    }
  }
  // Hazard stripe skirting along the walls (visual).
  b.box(-30, 0, -40, 30, 0.6, -39.9, M.hazard, { solid: false, castShadow: false, textureScale: 1 });
  b.box(-30, 0, 39.9, 30, 0.6, 40, M.hazard, { solid: false, castShadow: false, textureScale: 1 });

  // West container row (x -14..-11.5) with gaps at z -14..-8 and 4..10.
  container(-14, -26, -11.5, -20, 2);
  container(-14, -20, -11.5, -14, 1);
  container(-14, -8, -11.5, -2, 2);
  container(-14, -2, -11.5, 4, 1);
  container(-14, 10, -11.5, 16, 1);
  container(-14, 16, -11.5, 22, 2);
  // East container row (x 11.5..14) with gaps at z -8..-2 and 10..16.
  container(11.5, -26, 14, -20, 1);
  container(11.5, -20, 14, -14, 2);
  container(11.5, -14, 14, -8, 1);
  container(11.5, -2, 14, 4, 2);
  container(11.5, 4, 14, 10, 1);
  container(11.5, 16, 14, 22, 1);
  // Spawn-side cover containers lying east-west.
  container(-9, -29.5, -3, -27, 1);
  container(3, 27, 9, 29.5, 1);

  // ---- West aisle: storage racks forming a narrow corridor along the wall ----------------
  b.box(-26, 0, -20, -24, 4, -6, M.metalPanel, { tint: [0.35, 0.42, 0.55], textureScale: 2 });
  b.box(-26, 0, 2, -24, 4, 16, M.metalPanel, { tint: [0.35, 0.42, 0.55], textureScale: 2 });
  for (const z of [-17, -12, -8, 5, 10, 14]) b.crate(-25, z, 1.1, 4.0);
  b.crate(-18, -12).crate(-19, 8).crate(-19, 9.2).crate(-28, 24).crate(-22, -28, 1.6);

  // ---- Centre: open combat floor ---------------------------------------------------------
  b.crate(0, -16, 1.4).crate(0, -16, 1.4, 1.4).crate(-5, -5).crate(5, 4).crate(6.2, 4).crate(0, 12, 1.6);
  b.box(-3, 0, -2.3, 3, 1.2, -1.7, M.concrete, { tint: [0.7, 0.7, 0.68] });
  b.box(-7, 0, 17.7, -3, 1.2, 18.3, M.concrete, { tint: [0.7, 0.7, 0.68] });
  b.box(3, 0, -24.3, 7, 1.2, -23.7, M.concrete, { tint: [0.7, 0.7, 0.68] });
  b.box(-6.7, 0, 19, -5.3, 2, 21.4, M.hazard, { textureScale: 1 }); // parked forklift body
  b.box(-7.4, 0, 21.4, -4.6, 0.3, 22.6, M.metalPanel, { tint: GREY }); // forks

  // ---- East aisle: catwalk platform with stairs and railings ------------------------------
  b.box(22, 3.7, -24, 30, 4, 18, M.grate, { textureScale: 1.5 });
  for (const z of [-23.6, -12, 0, 12, 17.6]) b.box(22.2, 0, z - 0.2, 22.6, 3.7, z + 0.2, M.metalPanel, { tint: GREY });
  b.box(22, 4, -24, 22.15, 5.1, 18, M.metalPanel, { tint: ORANGE }); // west railing
  b.box(22, 4, -24, 30, 5.1, -23.85, M.metalPanel, { tint: ORANGE }); // north railing
  b.box(22, 4, 17.85, 24.5, 5.1, 18, M.metalPanel, { tint: ORANGE });
  b.box(27.5, 4, 17.85, 30, 5.1, 18, M.metalPanel, { tint: ORANGE });
  b.stairs(26, 26, 3, 8, 4, 12, '-z', M.grate);
  b.crate(17, -18).crate(18, 6).crate(17, 26).crate(25, -6, 1.2, 4.0);

  return {
    id: 'warehouse',
    name: 'Industrial Warehouse',
    description: 'Cavernous logistics hall: container rows, storage racks, an open floor and a raised catwalk.',
    bounds: { minX: -30, maxX: 30, minZ: -40, maxZ: 40 },
    boxes: b.boxes,
    playerSpawns: [
      { x: 0, y: 0, z: 34 },
      { x: -3, y: 0, z: 35 },
      { x: 3, y: 0, z: 35 },
      { x: 0, y: 0, z: 37 },
    ],
    playerSpawnYaw: 0,
    botSpawnZones: [
      { minX: -28, maxX: -16, minZ: -37, maxZ: -32 },
      { minX: -8, maxX: 8, minZ: -37, maxZ: -32 },
      { minX: 16, maxX: 28, minZ: -37, maxZ: -32 },
    ],
    patrolPoints: [
      { x: -28, y: 0, z: -28 },
      { x: -20, y: 0, z: -16 },
      { x: -28, y: 0, z: -2 },
      { x: -19, y: 0, z: 0 },
      { x: -28, y: 0, z: 20 },
      { x: -18, y: 0, z: 26 },
      { x: -6, y: 0, z: -22 },
      { x: 6, y: 0, z: -10 },
      { x: -6, y: 0, z: 6 },
      { x: 6, y: 0, z: 14 },
      { x: 0, y: 0, z: 24 },
      { x: 0, y: 0, z: -30 },
      { x: 18, y: 0, z: -28 },
      { x: 26, y: 0, z: -18 },
      { x: 18, y: 0, z: -4 },
      { x: 26, y: 0, z: 6 },
      { x: 18, y: 0, z: 14 },
      { x: 20, y: 0, z: 31 },
    ],
    elevatedPositions: [{ x: 26, y: 4, z: 0 }],
    environment: {
      skyTop: [0.1, 0.11, 0.13],
      skyHorizon: [0.2, 0.21, 0.23],
      fogColor: [0.2, 0.21, 0.23],
      fogDensity: 0.011,
      sunDirection: [0.25, -1, 0.15],
      sunColor: [0.85, 0.85, 0.9],
      ambientSky: [0.52, 0.54, 0.6],
      ambientGround: [0.3, 0.3, 0.32],
      indoor: true,
    },
  };
}
