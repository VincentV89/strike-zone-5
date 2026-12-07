import type { BoxDef } from '../maps/mapTypes';

/** Interleaved vertex layout: position(3) normal(3) uv(2) layer(1) color(4: rgb + emissive). */
export const VERTEX_FLOATS = 13;
export const VERTEX_STRIDE = VERTEX_FLOATS * 4;

export interface MeshData {
  vertices: Float32Array;
  indices: Uint32Array;
  /** Index count of the shadow-casting prefix (casters are emitted first). */
  casterIndexCount: number;
}

interface Face {
  normal: [number, number, number];
  /** Four corners as indices into the 8 box corners. */
  corners: [number, number, number, number];
}

// Box corners: bit0 = x(max), bit1 = y(max), bit2 = z(max)
const FACES: Face[] = [
  { normal: [1, 0, 0], corners: [1, 3, 7, 5] },
  { normal: [-1, 0, 0], corners: [4, 6, 2, 0] },
  { normal: [0, 1, 0], corners: [2, 6, 7, 3] },
  { normal: [0, -1, 0], corners: [0, 1, 5, 4] },
  { normal: [0, 0, 1], corners: [5, 7, 6, 4] },
  { normal: [0, 0, -1], corners: [0, 2, 3, 1] },
];

function faceUv(normal: readonly number[], x: number, y: number, z: number, scale: number): [number, number] {
  if (normal[0] !== 0) return [z / scale, -y / scale];
  if (normal[1] !== 0) return [x / scale, z / scale];
  return [x / scale, -y / scale];
}

/**
 * Builds one static mesh for all map boxes. Shadow casters are emitted first so the shadow
 * pass can draw a prefix of the index buffer. Bottom faces of boxes resting on the floor
 * are culled since they can never be seen.
 */
export function buildStaticMesh(boxes: readonly BoxDef[]): MeshData {
  const ordered = [...boxes].sort((a, b) => Number(b.castShadow !== false) - Number(a.castShadow !== false));
  const vertices: number[] = [];
  const indices: number[] = [];
  let casterIndexCount = 0;
  for (const box of ordered) {
    const [x0, y0, z0] = box.min;
    const [x1, y1, z1] = box.max;
    const scale = box.textureScale ?? 2;
    const tint = box.tint ?? [1, 1, 1];
    const emissive = box.emissive ? 1 : 0;
    for (const face of FACES) {
      if (face.normal[1] === -1 && y0 <= 0.001) continue;
      const base = vertices.length / VERTEX_FLOATS;
      for (const c of face.corners) {
        const x = c & 1 ? x1 : x0;
        const y = c & 2 ? y1 : y0;
        const z = c & 4 ? z1 : z0;
        const [u, v] = faceUv(face.normal, x, y, z, scale);
        vertices.push(x, y, z, face.normal[0], face.normal[1], face.normal[2], u, v, box.material, tint[0], tint[1], tint[2], emissive);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    if (box.castShadow !== false) casterIndexCount = indices.length;
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices), casterIndexCount };
}

/** Unit cube centred on the origin with per-face 0..1 UVs, for instanced dynamic objects. */
export function buildUnitCube(): { vertices: Float32Array; indices: Uint16Array } {
  const vertices: number[] = [];
  const indices: number[] = [];
  const uvs: Array<[number, number]> = [
    [0, 1],
    [0, 0],
    [1, 0],
    [1, 1],
  ];
  for (const face of FACES) {
    const base = vertices.length / 8;
    face.corners.forEach((c, i) => {
      const x = c & 1 ? 0.5 : -0.5;
      const y = c & 2 ? 0.5 : -0.5;
      const z = c & 4 ? 0.5 : -0.5;
      const uv = uvs[i]!;
      vertices.push(x, y, z, face.normal[0], face.normal[1], face.normal[2], uv[0], uv[1]);
    });
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
}
