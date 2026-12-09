import type { Vec3 } from '../core/math';
import type { AABB } from '../physics/aabb';

export type HitPart = 'head' | 'body';

export const BODY_HALF_WIDTH = 0.3;
export const HEAD_HALF_WIDTH = 0.16;
export const STAND_HEIGHT = 1.8;
export const CROUCH_HEIGHT = 1.2;
/** Height of the head hitbox. */
export const HEAD_SIZE = 0.32;

export interface CharacterHitboxes {
  head: AABB;
  body: AABB;
}

/** Head and body hitboxes for a humanoid with feet at `feet` and total `height`. */
export function computeHitboxes(
  feet: Vec3,
  height: number,
  out?: CharacterHitboxes,
): CharacterHitboxes {
  const boxes = out ?? {
    head: { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } },
    body: { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } },
  };
  const headBottom = feet.y + height - HEAD_SIZE;
  boxes.body.min.x = feet.x - BODY_HALF_WIDTH;
  boxes.body.max.x = feet.x + BODY_HALF_WIDTH;
  boxes.body.min.z = feet.z - BODY_HALF_WIDTH;
  boxes.body.max.z = feet.z + BODY_HALF_WIDTH;
  boxes.body.min.y = feet.y;
  boxes.body.max.y = headBottom;
  boxes.head.min.x = feet.x - HEAD_HALF_WIDTH;
  boxes.head.max.x = feet.x + HEAD_HALF_WIDTH;
  boxes.head.min.z = feet.z - HEAD_HALF_WIDTH;
  boxes.head.max.z = feet.z + HEAD_HALF_WIDTH;
  boxes.head.min.y = headBottom;
  boxes.head.max.y = feet.y + height;
  return boxes;
}

/** Perception sample points used for line-of-sight checks: head, chest and feet. */
export function samplePoints(feet: Vec3, height: number): Vec3[] {
  return [
    { x: feet.x, y: feet.y + height - HEAD_SIZE / 2, z: feet.z },
    { x: feet.x, y: feet.y + height * 0.62, z: feet.z },
    { x: feet.x, y: feet.y + 0.25, z: feet.z },
  ];
}
