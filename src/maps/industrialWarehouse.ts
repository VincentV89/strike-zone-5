import { normalize } from '../core/math';
import { aabb } from '../physics/aabb';
import { MapBuilder } from './builders';
import type { MapDefinition } from './types';

/**
 * Map 2 — Industrial Warehouse (indoor). 80 m × 60 m hall with shipping containers, storage
 * racks, an elevated west walkway (two staircases), a central loading bay and a site office.
 */
export function buildIndustrialWarehouse(): MapDefinition {
  const b = new MapBuilder();
  b.perimeter(-40, -30, 40, 30, 10, 'concrete');
  // Roof: visual only (no collision, no shadow casting) so skylight sun still lights the floor.
  b.box(-41, 10, -31, 41, 10.4, 31, 'metal', { visualOnly: true, castShadow: false });

  // --- South: player spawn ----------------------------------------------------------------
  b.crates(-4, -21, 1.4, 2);
  b.crates(5, -22, 1.4, 1);
  b.block(0, -18, 6, 1, 1.2, 'concrete');
  b.wall(10, -26, 10, -20, 3, 0.4, 'concrete');
  b.crates(-30, -20, 1.4, 2);
  b.crates(30, -24, 1.4, 1);
  b.crates(14, -24, 1.4, 1);

  // --- Containers ---------------------------------------------------------------------------
  b.container(-22, -12, 'z', 12.2, 'containerRed');
  b.container(-22, -12, 'z', 12.2, 'containerRed', 2.6);
  b.container(-16.96, -12, 'z', 12.2, 'containerBlue'); // 2.6 m corridor between these two
  b.container(20, -14, 'x', 12.2, 'containerGreen');
  b.container(22, -6, 'x', 6.1, 'containerYellow');
  b.container(-24, 10, 'x', 12.2, 'containerBlue');
  b.container(26, 10, 'z', 6.1, 'containerRed');
  b.container(14, 18, 'x', 6.1, 'containerGreen');
  b.container(-12, 20, 'z', 6.1, 'containerYellow');
  b.container(2, 13, 'x', 6.1, 'containerRed');

  // --- Storage racks along the east side ---------------------------------------------------
  b.block(32.6, -14, 1.2, 12, 4, 'rack');
  b.block(32.6, 4, 1.2, 12, 4, 'rack');
  b.crates(36, -2, 1.2, 1);

  // --- Elevated west walkway (top at 4 m) -------------------------------------------------
  b.box(-40, 3.7, -10, -36, 4.0, 20, 'metal');
  b.box(-36.15, 4.0, -10, -35.85, 5.0, 16.8, 'trim', { noNav: true });
  for (const z of [-9, -1, 7, 13]) b.block(-36.5, z, 0.4, 0.4, 3.7, 'metal');
  b.stairs(-38, -26, '+z', 4, 4, 16, 0.25, 'metal', [
    { x: -38, y: 0, z: -27.2 },
    { x: -38, y: 4, z: -8.5 },
  ]);
  b.stairs(-20, 18.5, '-x', 3, 4, 16, 0.25, 'metal', [
    { x: -19, y: 0, z: 18.5 },
    { x: -38, y: 4, z: 18.5 },
  ]);

  // --- North: bot spawn area, site office, cover -------------------------------------------
  b.building(28, 18, 38, 28, 3.5, 'concrete', { south: [[2, 4]], west: [[3, 5]] });
  b.crates(-6, 24, 1.4, 2);
  b.crates(20, 25, 1.4, 1);
  b.block(-28, 24, 6, 1, 1.2, 'concrete');

  return {
    id: 'warehouse',
    name: 'Industrial Warehouse',
    description:
      'Cavernous logistics hall: container canyons, storage racks, a loading bay and a catwalk.',
    bounds: aabb(-40, 0, -30, 40, 12, 30),
    boxes: b.boxes,
    navLinks: b.navLinks,
    playerSpawn: { pos: { x: 0, y: 0, z: -26 }, yaw: Math.PI },
    botSpawnZones: [{ minX: -34, minZ: 20, maxX: 37, maxZ: 28.5 }],
    sightRange: 50,
    groundMaterial: 'floor',
    lighting: {
      sky: 0x2f343c,
      fog: 0x2c3038,
      fogNear: 35,
      fogFar: 110,
      sunColor: 0xfff0d8,
      sunIntensity: 1.6,
      sunDirection: normalize({ x: -0.3, y: -1, z: -0.2 }),
      ambientSky: 0xa9b3c4,
      ambientGround: 0x4a4238,
      ambientIntensity: 1.3,
      indoor: true,
    },
    features: {
      buildings: [
        { name: 'Site Office', interior: { minX: 28.4, minZ: 18.4, maxX: 37.6, maxZ: 27.6 } },
      ],
      courtyards: [],
      corridors: [
        { name: 'Container Canyon', center: { x: -19.48, y: 1.2, z: -12 }, acrossAxis: 'x' },
      ],
      containers: 10,
      openAreas: [{ name: 'Loading Bay', area: { minX: -9, minZ: -8, maxX: 9, maxZ: 8 } }],
      routeBand: { minX: -40, minZ: 0, maxX: 40, maxZ: 4 },
      routeGates: [
        { name: 'West catwalk side', allowed: { minX: -40, minZ: 0, maxX: -15, maxZ: 4 } },
        { name: 'Loading bay', allowed: { minX: -8, minZ: 0, maxX: 8, maxZ: 4 } },
        { name: 'East racks', allowed: { minX: 15, minZ: 0, maxX: 40, maxZ: 4 } },
      ],
    },
  };
}
