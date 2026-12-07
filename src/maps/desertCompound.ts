import { MapBuilder } from './builder';
import { Material as M, type MapDefinition, type Rgb } from './mapTypes';

const ADOBE: Rgb = [0.95, 0.84, 0.68];
const ADOBE_DARK: Rgb = [0.82, 0.68, 0.52];
const BRICK: Rgb = [0.9, 0.72, 0.6];
const BARRIER: Rgb = [0.78, 0.78, 0.74];

/**
 * Map 1 — Desert Compound (80 m x 80 m).
 * Three north-south lanes (west alleys, central courtyard with an elevated platform, east road)
 * separated by building blocks with cross passages. Player spawns south, bots north.
 */
export function buildDesertCompound(): MapDefinition {
  const b = new MapBuilder();

  // Ground: sand on the west/centre, packed dirt road on the east lane.
  b.box(-40, -1, -40, 18, 0, 40, M.sand, { textureScale: 4 });
  b.box(18, -1, -40, 40, 0, 40, M.dirt, { textureScale: 4 });

  // Perimeter walls.
  b.box(-41, 0, -41, 41, 5, -40, M.plaster, { tint: ADOBE_DARK, textureScale: 3 });
  b.box(-41, 0, 40, 41, 5, 41, M.plaster, { tint: ADOBE_DARK, textureScale: 3 });
  b.box(-41, 0, -40, -40, 5, 40, M.plaster, { tint: ADOBE_DARK, textureScale: 3 });
  b.box(40, 0, -40, 41, 5, 40, M.plaster, { tint: ADOBE_DARK, textureScale: 3 });

  // Lane dividers: building blocks with cross passages (west gap z -8..-2, east gap z 4..10).
  b.box(-18, 0, -26, -12, 6, -8, M.plaster, { tint: ADOBE, textureScale: 3 });
  b.box(-18, 0, -2, -12, 6.5, 26, M.plaster, { tint: ADOBE, textureScale: 3 });
  b.box(12, 0, -26, 18, 6.5, 4, M.brick, { tint: BRICK, textureScale: 3 });
  b.box(12, 0, 10, 18, 6, 26, M.plaster, { tint: ADOBE, textureScale: 3 });
  // Roof parapets / trims for silhouette (purely visual, above head height).
  b.box(-18.2, 6, -26.2, -11.8, 6.4, -7.8, M.plaster, { tint: ADOBE_DARK, solid: false });
  b.box(11.8, 6.5, -26.2, 18.2, 6.9, 4.2, M.brick, { tint: ADOBE_DARK, solid: false });

  // ---- West lane -------------------------------------------------------------------------
  b.box(-36, 0, -6, -24, 4, 6, M.brick, { tint: BRICK, textureScale: 3 }); // hut (narrow corridor to its west)
  b.box(-36.3, 4, -6.3, -23.7, 4.3, 6.3, M.plaster, { tint: ADOBE_DARK, solid: false });
  b.wall(-40, -18, -30, -18, 2.2, M.plaster, 0.5, { tint: ADOBE });
  b.wall(-28, 16, -18, 16, 2.2, M.plaster, 0.5, { tint: ADOBE });
  b.crate(-22, -20).crate(-22, -20, 1.2, 1.2).crate(-23.3, -20);
  b.crate(-30, 12).crate(-38, 22).crate(-26, -30).crate(-34, -26, 1.6);
  b.crate(-21, 28).crate(-21, 29.3);

  // ---- Centre lane: elevated platform with stairs and parapets ----------------------------
  b.box(-4, 0, -3, 4, 3, 3, M.plaster, { tint: ADOBE, textureScale: 3 });
  b.stairs(0, 9, 3, 6, 3, 10, '-z', M.concrete);
  b.box(-4, 3, -3, 4, 4, -2.7, M.plaster, { tint: ADOBE_DARK });
  b.box(-4, 3, -2.7, -3.7, 4, 3, M.plaster, { tint: ADOBE_DARK });
  b.box(3.7, 3, -2.7, 4, 4, 3, M.plaster, { tint: ADOBE_DARK });
  b.box(-3.7, 3, 2.7, -1.5, 4, 3, M.plaster, { tint: ADOBE_DARK });
  b.box(1.5, 3, 2.7, 3.7, 4, 3, M.plaster, { tint: ADOBE_DARK });
  // Northern courtyard enclosed by compound walls with central gates.
  b.wall(-12, -14, -3, -14, 2.5, M.plaster, 0.5, { tint: ADOBE });
  b.wall(3, -14, 12, -14, 2.5, M.plaster, 0.5, { tint: ADOBE });
  b.wall(-12, -24, -4, -24, 2.5, M.plaster, 0.5, { tint: ADOBE });
  b.wall(4, -24, 12, -24, 2.5, M.plaster, 0.5, { tint: ADOBE });
  b.crate(-6, -19).crate(7, -20).crate(1.5, -17).crate(1.5, -17, 1.2, 1.2).crate(-8.5, -22);
  // Southern barriers and crates.
  b.box(-9, 0, 15.7, -5, 1.1, 16.3, M.concrete, { tint: BARRIER });
  b.box(5, 0, 15.7, 9, 1.1, 16.3, M.concrete, { tint: BARRIER });
  b.crate(-8, 22).crate(8, 21).crate(8, 22.2, 1.2, 0).crate(-3, 12, 1);
  b.crate(-9, -6).crate(9, -8).crate(9, -8, 1.2, 1.2);

  // ---- East lane --------------------------------------------------------------------------
  b.box(26, 0, -18, 36, 5, -6, M.brick, { tint: BRICK, textureScale: 3 }); // warehouse block (narrow alley east)
  b.box(25.8, 5, -18.2, 36.2, 5.3, -5.8, M.plaster, { tint: ADOBE_DARK, solid: false });
  b.box(20, 0, 5.7, 24, 1.1, 6.3, M.concrete, { tint: BARRIER });
  b.box(30, 0, 13.7, 34, 1.1, 14.3, M.concrete, { tint: BARRIER });
  b.box(28, 0, -26.3, 34, 1.1, -25.7, M.concrete, { tint: BARRIER });
  b.wall(30, 0, 40, 0, 2, M.plaster, 0.5, { tint: ADOBE });
  b.crate(22, -2).crate(22, -2, 1.2, 1.2).crate(33, 3).crate(38, 10).crate(24, 20).crate(34, 24, 1.6);
  b.crate(21, -30).crate(37, -30);
  // Awning over the warehouse door (visual only, above head height).
  b.box(24.5, 3.2, -14, 26, 3.35, -10, M.roofing, { tint: [0.6, 0.35, 0.25], solid: false });

  return {
    id: 'desert',
    name: 'Desert Compound',
    description: 'Sun-baked outdoor compound: alleys, a walled courtyard, a central lookout and a long east road.',
    bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 },
    boxes: b.boxes,
    playerSpawns: [
      { x: 0, y: 0, z: 34 },
      { x: -3, y: 0, z: 35 },
      { x: 3, y: 0, z: 35 },
      { x: 0, y: 0, z: 37 },
    ],
    playerSpawnYaw: 0,
    botSpawnZones: [
      { minX: -37, maxX: -23, minZ: -37, maxZ: -32 },
      { minX: -7, maxX: 7, minZ: -37, maxZ: -31 },
      { minX: 23, maxX: 37, minZ: -37, maxZ: -32 },
    ],
    patrolPoints: [
      { x: -30, y: 0, z: -28 },
      { x: -21, y: 0, z: -12 },
      { x: -38, y: 0, z: 0 },
      { x: -21, y: 0, z: 10 },
      { x: -30, y: 0, z: 22 },
      { x: -6, y: 0, z: -28 },
      { x: -2, y: 0, z: -19 },
      { x: -8, y: 0, z: -9 },
      { x: 8, y: 0, z: -4 },
      { x: -8, y: 0, z: 10 },
      { x: 8, y: 0, z: 10 },
      { x: 0, y: 0, z: 26 },
      { x: 22, y: 0, z: -28 },
      { x: 31, y: 0, z: -22 },
      { x: 38, y: 0, z: -12 },
      { x: 22, y: 0, z: -10 },
      { x: 31, y: 0, z: -3 },
      { x: 28, y: 0, z: 10 },
      { x: 36, y: 0, z: 19 },
      { x: 22, y: 0, z: 27 },
    ],
    elevatedPositions: [{ x: 0, y: 3, z: 0 }],
    environment: {
      skyTop: [0.3, 0.52, 0.86],
      skyHorizon: [0.88, 0.82, 0.7],
      fogColor: [0.86, 0.79, 0.66],
      fogDensity: 0.009,
      sunDirection: [-0.45, -0.8, -0.35],
      sunColor: [1.05, 0.95, 0.8],
      ambientSky: [0.42, 0.47, 0.58],
      ambientGround: [0.36, 0.3, 0.22],
      indoor: false,
    },
  };
}
