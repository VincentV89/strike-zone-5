import * as THREE from 'three';
import type { BoxDef, MapDefinition, MaterialId } from '../maps/types';
import { getTexture, materialSpec } from './textures';
import type { QualitySettings } from './quality';

interface GeoBuffers {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

// Face definitions: normal, and the four corners as (axis selectors) in CCW order seen from outside.
const FACES: { n: [number, number, number]; corners: [number, number, number][] }[] = [
  {
    n: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
  },
  {
    n: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
  },
  {
    n: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
  },
  {
    n: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
  },
  {
    n: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
  },
  {
    n: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
  },
];

function appendBox(buf: GeoBuffers, box: BoxDef, tileSize: number): void {
  const mn = box.min;
  const mx = box.max;
  const size = [mx.x - mn.x, mx.y - mn.y, mx.z - mn.z];
  for (const face of FACES) {
    // Skip faces nobody can see: bottoms resting on the ground.
    if (face.n[1] === -1 && mn.y <= 0.001) continue;
    const base = buf.positions.length / 3;
    for (const c of face.corners) {
      const x = c[0] ? mx.x : mn.x;
      const y = c[1] ? mx.y : mn.y;
      const z = c[2] ? mx.z : mn.z;
      buf.positions.push(x, y, z);
      buf.normals.push(face.n[0], face.n[1], face.n[2]);
      let u: number;
      let v: number;
      if (face.n[0] !== 0) {
        u = tileSize > 0 ? z / tileSize : c[2] ? 1 : 0;
        v = tileSize > 0 ? y / tileSize : c[1] ? 1 : 0;
      } else if (face.n[1] !== 0) {
        u = tileSize > 0 ? x / tileSize : c[0] ? 1 : 0;
        v = tileSize > 0 ? z / tileSize : c[2] ? 1 : 0;
      } else {
        u = tileSize > 0 ? x / tileSize : c[0] ? 1 : 0;
        v = tileSize > 0 ? y / tileSize : c[1] ? 1 : 0;
      }
      // Keep thin trims and long walls from looking stretched when face-mapped.
      if (tileSize === 0) {
        const su = face.n[0] !== 0 ? size[2] : size[0];
        const sv = face.n[1] !== 0 ? size[2] : size[1];
        u *= Math.max(
          1,
          Math.round((su as number) / Math.max(0.5, Math.min(su as number, sv as number))),
        );
      }
      buf.uvs.push(u, v);
    }
    buf.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

// Ambient boost that stands in for the indoor fill point lights when they are dropped on Low.
const SIMPLE_LIGHTING_AMBIENT_BOOST = 0.5;

/** Textured surface material: PBR normally, cheaper Lambert shading on simple-lighting presets. */
function surfaceMaterial(
  quality: QualitySettings,
  params: {
    map?: THREE.Texture;
    color?: number;
    roughness: number;
    metalness: number;
    side?: THREE.Side;
  },
): THREE.Material {
  const { roughness, metalness, ...common } = params;
  if (quality.simpleLighting) return new THREE.MeshLambertMaterial(common);
  return new THREE.MeshStandardMaterial({ ...common, roughness, metalness });
}

export interface BuiltMap {
  group: THREE.Group;
  sun: THREE.DirectionalLight;
  dispose(): void;
}

/** Builds the static scene for a map: merged geometry per material, ground, lights and sky. */
export function buildMapScene(def: MapDefinition, quality: QualitySettings): BuiltMap {
  const group = new THREE.Group();
  group.name = `map-${def.id}`;
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const byMaterial = new Map<string, { buf: GeoBuffers; shadow: boolean; material: MaterialId }>();
  for (const box of def.boxes) {
    const key = `${box.material}:${box.castShadow === false ? 'ns' : 's'}`;
    let entry = byMaterial.get(key);
    if (!entry) {
      entry = {
        buf: { positions: [], normals: [], uvs: [], indices: [] },
        shadow: box.castShadow !== false,
        material: box.material,
      };
      byMaterial.set(key, entry);
    }
    appendBox(entry.buf, box, materialSpec(box.material).tileSize);
  }
  for (const { buf, shadow, material } of byMaterial.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uvs, 2));
    geo.setIndex(buf.indices);
    geo.computeBoundingSphere();
    const spec = materialSpec(material);
    const mat = surfaceMaterial(quality, {
      map: getTexture(material, quality.textureSize),
      roughness: spec.roughness,
      metalness: spec.metalness,
      side: shadow ? THREE.FrontSide : THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = shadow && quality.shadows;
    mesh.receiveShadow = quality.shadows;
    mesh.name = `static-${material}`;
    group.add(mesh);
    geometries.push(geo);
    materials.push(mat);
  }

  // Ground.
  const b = def.bounds;
  const extent = def.lighting.indoor ? 2 : 160;
  const gw = b.max.x - b.min.x + extent * 2;
  const gd = b.max.z - b.min.z + extent * 2;
  const groundGeo = new THREE.PlaneGeometry(gw, gd);
  const tile = materialSpec(def.groundMaterial).tileSize || 4;
  const uv = groundGeo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, (uv.getX(i) * gw) / tile, (uv.getY(i) * gd) / tile);
  const groundMat = surfaceMaterial(quality, {
    map: getTexture(def.groundMaterial, quality.textureSize),
    roughness: 1,
    metalness: def.lighting.indoor ? 0.05 : 0,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((b.min.x + b.max.x) / 2, 0, (b.min.z + b.max.z) / 2);
  ground.receiveShadow = quality.shadows;
  ground.name = 'ground';
  group.add(ground);
  geometries.push(groundGeo);
  materials.push(groundMat);

  if (!def.lighting.indoor) {
    // Distant dunes beyond the compound walls for a sense of place.
    const duneMat = surfaceMaterial(quality, { color: 0xcfb07a, roughness: 1, metalness: 0 });
    materials.push(duneMat);
    const duneGeo = new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    geometries.push(duneGeo);
    const dunes = [
      [-110, -40, 40, 9],
      [-90, 80, 55, 12],
      [20, 120, 60, 10],
      [110, 30, 45, 11],
      [95, -95, 50, 8],
      [-40, -120, 55, 9],
    ];
    for (const [x, z, r, h] of dunes) {
      const dune = new THREE.Mesh(duneGeo, duneMat);
      dune.scale.set(r as number, h as number, (r as number) * 0.7);
      dune.position.set(x as number, 0, z as number);
      group.add(dune);
    }
  }

  // Lighting.
  const L = def.lighting;
  const dropFillLights = L.indoor && quality.simpleLighting;
  const hemi = new THREE.HemisphereLight(
    L.ambientSky,
    L.ambientGround,
    L.ambientIntensity + (dropFillLights ? SIMPLE_LIGHTING_AMBIENT_BOOST : 0),
  );
  group.add(hemi);
  const sun = new THREE.DirectionalLight(L.sunColor, L.sunIntensity);
  const cx = (b.min.x + b.max.x) / 2;
  const cz = (b.min.z + b.max.z) / 2;
  sun.position.set(cx - L.sunDirection.x * 80, -L.sunDirection.y * 80, cz - L.sunDirection.z * 80);
  sun.target.position.set(cx, 0, cz);
  sun.castShadow = quality.shadows;
  if (quality.shadows) {
    sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    const half = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) * 0.62;
    const cam = sun.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 1;
    cam.far = 220;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
  }
  group.add(sun);
  group.add(sun.target);
  if (L.indoor && !dropFillLights) {
    // Fill lights hanging from the roof (no shadows). Every lit fragment pays for all four, which
    // a software rasteriser cannot afford, so the Low preset folds them into the ambient term.
    for (const [x, z] of [
      [-20, -12],
      [20, -12],
      [-20, 14],
      [20, 14],
    ]) {
      const p = new THREE.PointLight(0xffe2b0, 40, 40, 1.6);
      p.position.set(x as number, 8.5, z as number);
      group.add(p);
    }
  }
  return {
    group,
    sun,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
