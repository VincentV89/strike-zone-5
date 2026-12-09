import type { MapDefinition } from '../maps/types';
import type { Vec3 } from '../core/math';

const RADAR_RANGE = 40;
const PIXELS_PER_METRE = 4;

/**
 * Rotating radar / mini-map. Static geometry is pre-rendered once per map; enemies are drawn
 * only when the simulation reports them as visible or recently firing (fairness rule).
 */
export class Radar {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private mapImage: HTMLCanvasElement | null = null;
  private mapOrigin = { x: 0, z: 0 };
  /** Ids drawn on the last frame (observable by tests). */
  lastDrawn: string[] = [];

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = 180;
    this.canvas.className = 'radar';
    this.canvas.dataset.testid = 'hud-radar';
    this.ctx = this.canvas.getContext('2d');
  }

  setMap(def: MapDefinition): void {
    const b = def.bounds;
    const w = Math.ceil((b.max.x - b.min.x) * PIXELS_PER_METRE);
    const h = Math.ceil((b.max.z - b.min.z) * PIXELS_PER_METRE);
    const img = document.createElement('canvas');
    img.width = w;
    img.height = h;
    const c = img.getContext('2d');
    if (!c) return;
    c.fillStyle = 'rgba(40,40,40,0.35)';
    c.fillRect(0, 0, w, h);
    for (const box of def.boxes) {
      if (box.visualOnly || box.max.y < 0.9) continue;
      c.fillStyle = box.max.y > 2.5 ? 'rgba(220,210,190,0.55)' : 'rgba(200,190,170,0.3)';
      c.fillRect(
        (box.min.x - b.min.x) * PIXELS_PER_METRE,
        (box.min.z - b.min.z) * PIXELS_PER_METRE,
        (box.max.x - box.min.x) * PIXELS_PER_METRE,
        (box.max.z - box.min.z) * PIXELS_PER_METRE,
      );
    }
    this.mapImage = img;
    this.mapOrigin = { x: b.min.x, z: b.min.z };
  }

  draw(player: Vec3, yaw: number, enemies: { id: string; pos: Vec3 }[]): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const size = this.canvas.width;
    const c = size / 2;
    const s = c / RADAR_RANGE;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, c - 2, 0, Math.PI * 2);
    ctx.clip();
    // World (x, z) → screen with the player's forward pointing up.
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const a = s * cos;
    const b = s * sin;
    const cc = -s * sin;
    const d = s * cos;
    const e = c - (a * player.x + cc * player.z);
    const f = c - (b * player.x + d * player.z);
    if (this.mapImage) {
      ctx.setTransform(a, b, cc, d, e, f);
      ctx.drawImage(
        this.mapImage,
        this.mapOrigin.x,
        this.mapOrigin.z,
        this.mapImage.width / PIXELS_PER_METRE,
        this.mapImage.height / PIXELS_PER_METRE,
      );
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.lastDrawn = [];
    ctx.fillStyle = '#e2483d';
    for (const en of enemies) {
      const sx = a * en.pos.x + cc * en.pos.z + e;
      const sy = b * en.pos.x + d * en.pos.z + f;
      if (Math.hypot(sx - c, sy - c) > c - 4) continue;
      ctx.beginPath();
      ctx.arc(sx, sy, 4, 0, Math.PI * 2);
      ctx.fill();
      this.lastDrawn.push(en.id);
    }
    ctx.restore();
    // Player marker.
    ctx.fillStyle = '#f2a541';
    ctx.beginPath();
    ctx.moveTo(c, c - 8);
    ctx.lineTo(c - 5, c + 6);
    ctx.lineTo(c + 5, c + 6);
    ctx.closePath();
    ctx.fill();
  }
}
