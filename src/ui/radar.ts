import type { MapDefinition } from '../maps/mapTypes';

export interface RadarBlip {
  x: number;
  z: number;
}

const SIZE = 168;
const RANGE = 36; // metres from centre to edge

/** Rotating top-down radar: the player is at the centre, facing up. */
export class Radar {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private mapImage: HTMLCanvasElement | null = null;
  private mapOriginX = 0;
  private mapOriginZ = 0;
  private readonly pxPerMetre = SIZE / 2 / RANGE;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = SIZE;
    this.canvas.height = SIZE;
    this.canvas.className = 'radar';
    this.canvas.setAttribute('data-testid', 'hud-radar');
    this.ctx = this.canvas.getContext('2d');
  }

  /** Pre-renders the map's solid footprint once per map load. */
  setMap(map: MapDefinition): void {
    const s = this.pxPerMetre;
    const w = Math.ceil((map.bounds.maxX - map.bounds.minX + 4) * s);
    const h = Math.ceil((map.bounds.maxZ - map.bounds.minZ + 4) * s);
    const img = document.createElement('canvas');
    img.width = w;
    img.height = h;
    const c = img.getContext('2d');
    this.mapOriginX = map.bounds.minX - 2;
    this.mapOriginZ = map.bounds.minZ - 2;
    if (c) {
      c.fillStyle = 'rgba(20, 28, 24, 0.85)';
      c.fillRect(0, 0, w, h);
      for (const b of map.boxes) {
        if (b.solid === false || b.max[1] <= 0.2 || b.min[1] > 2) continue;
        const high = b.max[1] > 2;
        c.fillStyle = high ? 'rgba(170, 190, 170, 0.85)' : 'rgba(120, 140, 120, 0.7)';
        c.fillRect((b.min[0] - this.mapOriginX) * s, (b.min[2] - this.mapOriginZ) * s, (b.max[0] - b.min[0]) * s, (b.max[2] - b.min[2]) * s);
      }
    }
    this.mapImage = img;
  }

  draw(playerX: number, playerZ: number, yaw: number, enemies: readonly RadarBlip[]): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const s = this.pxPerMetre;
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.beginPath();
    ctx.arc(SIZE / 2, SIZE / 2, SIZE / 2 - 1, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgba(8, 12, 10, 0.75)';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.translate(SIZE / 2, SIZE / 2);
    ctx.rotate(yaw);
    if (this.mapImage) {
      ctx.drawImage(this.mapImage, (this.mapOriginX - playerX) * s, (this.mapOriginZ - playerZ) * s);
    }
    ctx.fillStyle = '#ff4a3d';
    for (const e of enemies) {
      const x = (e.x - playerX) * s;
      const y = (e.z - playerZ) * s;
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    // Player arrow (always pointing up).
    ctx.fillStyle = '#7dffb0';
    ctx.beginPath();
    ctx.moveTo(SIZE / 2, SIZE / 2 - 7);
    ctx.lineTo(SIZE / 2 - 5, SIZE / 2 + 5);
    ctx.lineTo(SIZE / 2 + 5, SIZE / 2 + 5);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(125, 255, 176, 0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(SIZE / 2, SIZE / 2, SIZE / 2 - 2, 0, Math.PI * 2);
    ctx.stroke();
  }
}
