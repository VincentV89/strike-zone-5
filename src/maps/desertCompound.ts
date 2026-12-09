import { normalize } from '../core/math';
import { aabb } from '../physics/aabb';
import { MapBuilder } from './builders';
import type { MapDefinition } from './types';

/**
 * Map 1 — Desert Compound (outdoor). 100 m × 100 m walled compound.
 * Player spawns in the south; bots spawn in the northern ruins. Three lanes (west past the
 * Adobe House, middle through the courtyard, east past the Watch House) connect the two.
 */
export function buildDesertCompound(): MapDefinition {
  const b = new MapBuilder();
  b.perimeter(-50, -50, 50, 50, 6, 'stone');

  // --- South: player spawn cover -------------------------------------------------------
  b.block(-7, -36, 5, 1, 1.1, 'sandbag');
  b.block(7, -36, 5, 1, 1.1, 'sandbag');
  b.crates(0, -31, 1.5, 1);
  b.crates(18, -30, 1.5, 1);
  b.crates(-20, -30, 1.5, 1);
  b.block(-14, -18, 1, 6, 1.2, 'sandbag');
  b.block(14, -18, 1, 6, 1.2, 'sandbag');
  b.crates(-4, -14, 1.4, 1);

  // --- West: Adobe House (enterable, interior partition) -------------------------------
  b.building(-37, -11, -23, 1, 3.5, 'adobe', {
    south: [[6, 8]],
    north: [[10, 12]],
    east: [[5, 7]],
  });
  b.wall(-33, -10.6, -33, 0.6, 3.25, 0.3, 'adobe', [[4.6, 6.6]]);
  b.crates(-26, -8.5, 1.2, 1);
  b.crates(-35.5, -1, 1.0, 1);

  // West lane cover.
  b.crates(-42, -26, 1.5, 2);
  b.block(-30, -22, 6, 1, 1.1, 'sandbag');
  b.crates(-40, 12, 1.5, 1);
  b.crates(-28, 18, 1.2, 2);
  b.block(-36, 26, 1, 5, 1.2, 'sandbag');

  // --- Middle: walled courtyard with four gates ----------------------------------------
  b.wall(-10, -5.75, 10, -5.75, 3, 0.5, 'adobe', [[8, 12]]);
  b.wall(-10, 13.75, 10, 13.75, 3, 0.5, 'adobe', [[8, 12]]);
  b.wall(-9.75, -5.5, -9.75, 13.5, 3, 0.5, 'adobe', [[7.5, 11.5]]);
  b.wall(9.75, -5.5, 9.75, 13.5, 3, 0.5, 'adobe', [[7.5, 11.5]]);
  b.block(0, 4, 2, 2, 1.0, 'stone'); // well
  b.crates(-6, -2, 1.2, 2);
  b.crates(6, 10, 1.2, 1);
  b.crates(5, -2, 1.0, 1);

  // Narrow corridor ("the Alley") north-west of the courtyard: 2.5 m wide, 16 m long.
  b.wall(-16.25, 16, -16.25, 32, 4, 0.5, 'adobe');
  b.wall(-13.25, 16, -13.25, 32, 4, 0.5, 'adobe');

  // Middle-north cover.
  b.crates(0, 22, 1.5, 1);
  b.block(6, 26, 1, 5, 1.5, 'sandbag');
  b.crates(-6, 28, 1.2, 1);

  // --- East: Watch House with roof access (elevated position, 3.5 m) -------------------
  b.building(24, -4, 36, 8, 3.5, 'adobe', {
    west: [[5, 7.2]],
    north: [[5, 7]],
  });
  b.crates(33, 5, 1.2, 2);
  // Roof parapet (gap at the south-east corner where the stairs arrive).
  b.box(24, 3.5, 7.7, 36, 4.1, 8, 'adobe');
  b.box(24, 3.5, -4, 24.3, 4.1, 8, 'adobe');
  b.box(35.7, 3.5, -4, 36, 4.1, 8, 'adobe');
  b.box(24, 3.5, -4, 34, 4.1, -3.7, 'adobe');
  // Exterior staircase along the south wall up to a landing that joins the roof.
  b.stairs(24, -5.1, '+x', 2.2, 3.5, 10, 0.25, 'stone', [
    { x: 23.2, y: 0, z: -5.1 },
    { x: 35, y: 3.5, z: -5.1 },
    { x: 35, y: 3.5, z: -2.5 },
  ]);
  b.box(34, 0, -6.2, 36, 3.5, -4.0, 'stone', { noNav: true });

  // East lane cover.
  b.crates(38, -25, 1.5, 2);
  b.crates(26, -22, 1.5, 1);
  b.block(32, -14, 6, 1, 1.1, 'sandbag');
  b.crates(41, 15, 1.5, 1);
  b.crates(28, 20, 1.2, 2);
  b.block(36, 28, 1, 6, 1.2, 'sandbag');

  // --- North: ruins around the bot spawn area -------------------------------------------
  b.wall(-30, 36, -20, 36, 3, 0.5, 'adobe', [[4, 6]]);
  b.wall(18, 36, 30, 36, 3, 0.5, 'adobe', [[5, 7]]);
  b.block(0, 40, 8, 0.6, 2.2, 'stone');
  b.crates(-10, 42, 1.4, 2);
  b.crates(12, 44, 1.4, 1);
  b.crates(40, 40, 1.5, 1);
  b.crates(-42, 42, 1.5, 1);

  return {
    id: 'desert',
    name: 'Desert Compound',
    description:
      'Sun-baked walled compound: adobe houses, a central courtyard, a narrow alley and a rooftop overwatch.',
    bounds: aabb(-50, 0, -50, 50, 12, 50),
    boxes: b.boxes,
    navLinks: b.navLinks,
    playerSpawn: { pos: { x: 0, y: 0, z: -44 }, yaw: Math.PI },
    botSpawnZones: [{ minX: -44, minZ: 30, maxX: 44, maxZ: 47 }],
    sightRange: 70,
    groundMaterial: 'sand',
    lighting: {
      sky: 0xbcd6e8,
      fog: 0xd9cdb0,
      fogNear: 70,
      fogFar: 190,
      sunColor: 0xfff1d6,
      sunIntensity: 2.4,
      sunDirection: normalize({ x: -0.45, y: -1, z: -0.35 }),
      ambientSky: 0xdfe8f0,
      ambientGround: 0xb8a07a,
      ambientIntensity: 1.1,
      indoor: false,
    },
    features: {
      buildings: [
        { name: 'Adobe House', interior: { minX: -36.6, minZ: -10.6, maxX: -23.4, maxZ: 0.6 } },
        { name: 'Watch House', interior: { minX: 24.4, minZ: -3.6, maxX: 35.6, maxZ: 7.6 } },
      ],
      courtyards: [
        { name: 'Central Courtyard', area: { minX: -9.5, minZ: -5.5, maxX: 9.5, maxZ: 13.5 } },
      ],
      corridors: [{ name: 'The Alley', center: { x: -14.75, y: 1.2, z: 24 }, acrossAxis: 'x' }],
      containers: 0,
      openAreas: [],
      routeBand: { minX: -50, minZ: 2, maxX: 50, maxZ: 6 },
      routeGates: [
        { name: 'West lane', allowed: { minX: -50, minZ: 2, maxX: -20, maxZ: 6 } },
        { name: 'Courtyard', allowed: { minX: -6, minZ: 2, maxX: 6, maxZ: 6 } },
        { name: 'East lane', allowed: { minX: 18, minZ: 2, maxX: 50, maxZ: 6 } },
      ],
    },
  };
}
