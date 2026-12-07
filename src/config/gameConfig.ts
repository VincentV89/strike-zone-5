/** Static game configuration shared by menus, simulation and tests. */

export const BOT_COUNT_OPTIONS = [1, 2, 3, 5, 8, 10, 15, 20] as const;
export type BotCount = (typeof BOT_COUNT_OPTIONS)[number];

export const DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const MAP_IDS = ['desert', 'warehouse'] as const;
export type MapId = (typeof MAP_IDS)[number];

export const GRAPHICS_QUALITIES = ['low', 'medium', 'high'] as const;
export type GraphicsQuality = (typeof GRAPHICS_QUALITIES)[number];

export const PLAYER_START_HEALTH = 100;
export const PLAYER_START_ARMOR = 100;
export const BOT_HEALTH = 100;
export const COUNTDOWN_SECONDS = 3;
/** Delay between the round ending and the end-of-round screen appearing. */
export const END_SCREEN_DELAY_SECONDS = 1.6;

export function isBotCount(value: unknown): value is BotCount {
  return typeof value === 'number' && (BOT_COUNT_OPTIONS as readonly number[]).includes(value);
}

export function isDifficulty(value: unknown): value is Difficulty {
  return typeof value === 'string' && (DIFFICULTIES as readonly string[]).includes(value);
}

export function isMapId(value: unknown): value is MapId {
  return typeof value === 'string' && (MAP_IDS as readonly string[]).includes(value);
}

export function isGraphicsQuality(value: unknown): value is GraphicsQuality {
  return typeof value === 'string' && (GRAPHICS_QUALITIES as readonly string[]).includes(value);
}

/** Key bindings shown on the Controls screen. Kept here so UI and input share one source. */
export const CONTROL_BINDINGS: ReadonlyArray<{ action: string; keys: string }> = [
  { action: 'Move', keys: 'W A S D' },
  { action: 'Jump', keys: 'Space' },
  { action: 'Sprint', keys: 'Shift' },
  { action: 'Crouch', keys: 'C or Ctrl' },
  { action: 'Fire', keys: 'Left Mouse' },
  { action: 'Scope (sniper)', keys: 'Right Mouse' },
  { action: 'Reload', keys: 'R' },
  { action: 'Assault rifle', keys: '1' },
  { action: 'Pistol', keys: '2' },
  { action: 'Sniper rifle', keys: '3' },
  { action: 'Cycle weapons', keys: 'Mouse Wheel' },
  { action: 'Pause / release mouse', keys: 'Esc' },
];
