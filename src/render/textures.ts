import * as THREE from 'three';
import { Rng } from '../core/rng';
import type { MaterialId } from '../maps/types';

/**
 * Procedurally generated, original textures (canvas 2D) — no external image assets.
 * Each material declares how many metres one texture tile covers.
 */
export interface MaterialSpec {
  /** World metres per texture repeat; 0 means map each face 0..1 (crates). */
  tileSize: number;
  roughness: number;
  metalness: number;
  draw: (ctx: CanvasRenderingContext2D, size: number, rng: Rng) => void;
}

function noise(
  ctx: CanvasRenderingContext2D,
  size: number,
  rng: Rng,
  count: number,
  alpha: number,
  light = false,
): void {
  for (let i = 0; i < count; i++) {
    const v = light ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${rng.range(0, alpha)})`;
    const s = rng.range(1, 3);
    ctx.fillRect(rng.range(0, size), rng.range(0, size), s, s);
  }
}

function fill(ctx: CanvasRenderingContext2D, size: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size, size);
}

const SPECS: Record<MaterialId, MaterialSpec> = {
  sand: {
    tileSize: 6,
    roughness: 1,
    metalness: 0,
    draw: (ctx, s, rng) => {
      fill(ctx, s, '#d6bd8a');
      for (let i = 0; i < 14; i++) {
        ctx.strokeStyle = `rgba(150,115,60,${rng.range(0.05, 0.14)})`;
        ctx.lineWidth = rng.range(1, 3);
        ctx.beginPath();
        const y = rng.range(0, s);
        ctx.moveTo(0, y);
        for (let x = 0; x <= s; x += s / 8) ctx.lineTo(x, y + Math.sin(x * 0.05 + i) * 6);
        ctx.stroke();
      }
      noise(ctx, s, rng, s * 6, 0.12);
      noise(ctx, s, rng, s * 3, 0.15, true);
    },
  },
  adobe: {
    tileSize: 3,
    roughness: 0.95,
    metalness: 0,
    draw: (ctx, s, rng) => {
      fill(ctx, s, '#c7a275');
      noise(ctx, s, rng, s * 8, 0.1);
      noise(ctx, s, rng, s * 4, 0.12, true);
      ctx.strokeStyle = 'rgba(90,60,30,0.25)';
      for (let i = 0; i < 5; i++) {
        ctx.lineWidth = 1;
        ctx.beginPath();
        let x = rng.range(0, s);
        let y = rng.range(0, s);
        ctx.moveTo(x, y);
        for (let k = 0; k < 6; k++) {
          x += rng.range(-12, 12);
          y += rng.range(4, 14);
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    },
  },
  stone: {
    tileSize: 2,
    roughness: 0.9,
    metalness: 0,
    draw: (ctx, s, rng) => {
      fill(ctx, s, '#8d8172');
      const rows = 4;
      const h = s / rows;
      for (let r = 0; r < rows; r++) {
        const offset = r % 2 ? h : 0;
        for (let x = -offset; x < s; x += h * 2) {
          const shade = rng.range(-18, 18);
          ctx.fillStyle = `rgb(${141 + shade},${129 + shade},${114 + shade})`;
          ctx.fillRect(x + 2, r * h + 2, h * 2 - 4, h - 4);
        }
      }
      noise(ctx, s, rng, s * 6, 0.12);
    },
  },
  wood: {
    tileSize: 0,
    roughness: 0.85,
    metalness: 0,
    draw: (ctx, s, rng) => {
      fill(ctx, s, '#9c6b3b');
      for (let y = 0; y < s; y += s / 6) {
        ctx.fillStyle = `rgba(60,35,15,${rng.range(0.1, 0.25)})`;
        ctx.fillRect(0, y, s, 2);
        for (let k = 0; k < 6; k++) {
          ctx.fillStyle = 'rgba(70,40,20,0.12)';
          ctx.fillRect(0, y + rng.range(0, s / 6), s, 1);
        }
      }
      ctx.strokeStyle = '#6e4724';
      ctx.lineWidth = s * 0.08;
      ctx.strokeRect(s * 0.04, s * 0.04, s * 0.92, s * 0.92);
      ctx.beginPath();
      ctx.moveTo(s * 0.08, s * 0.08);
      ctx.lineTo(s * 0.92, s * 0.92);
      ctx.stroke();
      noise(ctx, s, rng, s * 3, 0.1);
    },
  },
  metal: {
    tileSize: 2,
    roughness: 0.55,
    metalness: 0.5,
    draw: (ctx, s, rng) => {
      fill(ctx, s, '#7b858e');
      ctx.strokeStyle = 'rgba(30,35,40,0.6)';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, s - 2, s - 2);
      ctx.beginPath();
      ctx.moveTo(s / 2, 0);
      ctx.lineTo(s / 2, s);
      ctx.stroke();
      ctx.fillStyle = 'rgba(220,225,230,0.5)';
      for (const [x, y] of [
        [8, 8],
        [s - 8, 8],
        [8, s - 8],
        [s - 8, s - 8],
      ]) {
        ctx.beginPath();
        ctx.arc(x as number, y as number, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      noise(ctx, s, rng, s * 4, 0.1);
    },
  },
  concrete: {
    tileSize: 4,
    roughness: 0.95,
    metalness: 0,
    draw: (ctx, s, rng) => {
      fill(ctx, s, '#9b9b95');
      noise(ctx, s, rng, s * 10, 0.1);
      noise(ctx, s, rng, s * 4, 0.1, true);
      ctx.strokeStyle = 'rgba(60,60,60,0.35)';
      ctx.lineWidth = 2;
      ctx.strokeRect(0, 0, s, s);
      ctx.fillStyle = 'rgba(70,70,70,0.4)';
      for (const [x, y] of [
        [s * 0.25, s * 0.25],
        [s * 0.75, s * 0.25],
        [s * 0.25, s * 0.75],
        [s * 0.75, s * 0.75],
      ]) {
        ctx.beginPath();
        ctx.arc(x as number, y as number, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    },
  },
  floor: {
    tileSize: 4,
    roughness: 0.8,
    metalness: 0.1,
    draw: (ctx, s, rng) => {
      fill(ctx, s, '#6a6d6f');
      noise(ctx, s, rng, s * 10, 0.12);
      ctx.strokeStyle = 'rgba(30,30,30,0.5)';
      ctx.lineWidth = 2;
      ctx.strokeRect(0, 0, s, s);
      ctx.fillStyle = 'rgba(40,30,20,0.18)';
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.ellipse(
          rng.range(0, s),
          rng.range(0, s),
          rng.range(10, 40),
          rng.range(6, 20),
          rng.range(0, 3),
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    },
  },
  containerRed: {
    tileSize: 2.6,
    roughness: 0.6,
    metalness: 0.4,
    draw: (c, s, r) => corrugated(c, s, r, '#9a3328'),
  },
  containerBlue: {
    tileSize: 2.6,
    roughness: 0.6,
    metalness: 0.4,
    draw: (c, s, r) => corrugated(c, s, r, '#2f5a8a'),
  },
  containerGreen: {
    tileSize: 2.6,
    roughness: 0.6,
    metalness: 0.4,
    draw: (c, s, r) => corrugated(c, s, r, '#3f6e3a'),
  },
  containerYellow: {
    tileSize: 2.6,
    roughness: 0.6,
    metalness: 0.4,
    draw: (c, s, r) => corrugated(c, s, r, '#b8902a'),
  },
  sandbag: {
    tileSize: 1.2,
    roughness: 1,
    metalness: 0,
    draw: (ctx, s, rng) => {
      fill(ctx, s, '#8a7a55');
      const rows = 3;
      const h = s / rows;
      for (let r = 0; r < rows; r++) {
        const off = r % 2 ? s / 4 : 0;
        for (let x = -off; x < s; x += s / 2) {
          ctx.fillStyle = `rgb(${160 + rng.range(-12, 12)},${142 + rng.range(-12, 12)},${100 + rng.range(-10, 10)})`;
          ctx.beginPath();
          ctx.ellipse(x + s / 4, r * h + h / 2, s / 4 - 3, h / 2 - 3, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      noise(ctx, s, rng, s * 4, 0.12);
    },
  },
  rack: {
    tileSize: 2,
    roughness: 0.6,
    metalness: 0.4,
    draw: (ctx, s, rng) => {
      fill(ctx, s, '#2d3a4a');
      ctx.fillStyle = '#c4621f';
      for (let y = s * 0.1; y < s; y += s / 2) ctx.fillRect(0, y, s, s * 0.08);
      ctx.fillStyle = 'rgba(160,120,70,0.9)';
      for (let i = 0; i < 4; i++)
        ctx.fillRect(rng.range(0, s * 0.7), s * 0.2 + (i % 2) * (s / 2), s * 0.25, s * 0.25);
      noise(ctx, s, rng, s * 3, 0.15);
    },
  },
  trim: {
    tileSize: 1,
    roughness: 0.6,
    metalness: 0.3,
    draw: (ctx, s) => {
      fill(ctx, s, '#e0b521');
      ctx.fillStyle = '#1d1d1d';
      for (let i = -s; i < s * 2; i += s / 4) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + s / 8, 0);
        ctx.lineTo(i + s / 8 + s, s);
        ctx.lineTo(i + s, s);
        ctx.fill();
      }
    },
  },
};

function corrugated(ctx: CanvasRenderingContext2D, s: number, rng: Rng, color: string): void {
  fill(ctx, s, color);
  const ribs = 10;
  for (let i = 0; i < ribs; i++) {
    const x = (i / ribs) * s;
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(x, 0, s / ribs / 3, s);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x + s / ribs / 2, 0, s / ribs / 5, s);
  }
  noise(ctx, s, rng, s * 4, 0.15);
  ctx.fillStyle = 'rgba(110,60,30,0.25)';
  for (let i = 0; i < 6; i++)
    ctx.fillRect(rng.range(0, s), rng.range(0, s), rng.range(3, 12), rng.range(3, 20));
}

export function materialSpec(id: MaterialId): MaterialSpec {
  return SPECS[id];
}

const textureCache = new Map<string, THREE.Texture>();

/** Creates (and caches) the procedural texture for a material at the given resolution. */
export function getTexture(id: MaterialId, size: number): THREE.Texture {
  const key = `${id}@${size}`;
  const cached = textureCache.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable for texture generation');
  SPECS[id].draw(ctx, size, new Rng(id.length * 7919 + size));
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  textureCache.set(key, tex);
  return tex;
}

export function disposeTextures(): void {
  for (const t of textureCache.values()) t.dispose();
  textureCache.clear();
}
