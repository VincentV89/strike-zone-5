// The HUD model: a flat frozen object derived from one GameView (WF-1; rules BR-HUD-01 to
// BR-HUD-14; decisions D-HUD-6, D-HUD-7, D-HUD-13 to D-HUD-16; amendments AM-SDD-HN-1,
// AM-SDD-HN-6, AM-NFR-HN-5, AM-NFR-HN-6; gates GT-HN-1, GT-HN-2, GT-HN-6).
//
// Read set (RS-1, requirement SEC-HN-08): inside one function every property of the view, the
// player, a weapon view or the marker is read at most once, into a local, before any use. hud
// reads tick, phase, timer.remainingSec, enemiesRemaining, stats.kills, the player's health, armor,
// alive, scoped and activeSlot, and from the active weapon id, magazine, reserve and phase. It
// never reads bots, session, mapId, countdownSec, positions, directions or velocities (RD-9: the
// radar belongs to hud-extra). A missing object (for example view.player) throws a TypeError
// before anything is returned; that is the only permitted throw (SEC-HN-06, SD-HN-6).
//
// Displayed numbers equal state: health and armor are max(1, ceil(value)) for a value above 0, so
// a living player never shows 0; magazine and reserve are shown as they are in every weapon phase.
// Integers are clamped to MAX_SHOWN and the timer to MAX_TIMER_SEC, so a defective number cannot
// grow a plate over the canvas (F-SDD-HN-2).

import type { GameView, PlayerView, WeaponView } from '../round-engine/index';
import { formatDuration } from '../sz-ui/index';
import { NO_HIT_MARKER } from './hit-marker';
import type { HitKind, HitMarkerState } from './hit-marker';
import { HUD_CONFIG, MAX_SHOWN, MAX_TIMER_SEC, isFiniteNumber } from './hud-config';

export type WeaponId = WeaponView['id'];
export type AmmoPrompt = 'none' | 'reload' | 'no-ammo';

export interface HudModel {
  readonly visible: boolean;
  /** M:SS from formatDuration. */
  readonly timerText: string;
  readonly enemies: number;
  readonly kills: number;
  readonly lastEnemy: boolean;
  readonly health: number;
  readonly armor: number;
  readonly lowHealth: boolean;
  readonly weaponId: WeaponId | null;
  readonly activeSlot: 1 | 2 | 3 | null;
  readonly magazine: number;
  readonly reserve: number;
  readonly reloading: boolean;
  readonly ammoPrompt: AmmoPrompt;
  readonly scoped: boolean;
  readonly crosshair: boolean;
  readonly scopeMask: boolean;
  readonly hit: HitKind;
}

/**
 * Health or armor: 0 for a bad or non-positive value, else the ceiling, at most MAX_SHOWN. The
 * ceiling of a positive number is at least 1, so a living player never shows 0 (BR-HUD-04).
 */
function shown(value: unknown): number {
  return isFiniteNumber(value) && value > 0 ? Math.min(MAX_SHOWN, Math.ceil(value)) : 0;
}

/** A count: the floor of a finite value at or above 0, else 0. The + 0 turns -0 into 0. */
function count(value: unknown): number {
  return isFiniteNumber(value) && value >= 0 ? Math.min(MAX_SHOWN, Math.floor(value)) + 0 : 0;
}

/** The slot of a model: only 1, 2 and 3 are valid, anything else is null. */
function slotOf(slot: number): 1 | 2 | 3 | null {
  switch (slot) {
    case 1:
      return 1;
    case 2:
      return 2;
    case 3:
      return 3;
    default:
      return null;
  }
}

/** The weapon view of a valid slot, or null. */
function weaponAt(player: PlayerView, slot: 1 | 2 | 3 | null): WeaponView | null {
  const weapons = player.weapons;
  switch (slot) {
    case 1:
      return weapons[0];
    case 2:
      return weapons[1];
    case 3:
      return weapons[2];
    default:
      return null;
  }
}

function ammoPromptOf(magazine: number, reserve: number, reloading: boolean): AmmoPrompt {
  if (magazine === 0 && reserve === 0) {
    return 'no-ammo';
  }
  if (magazine === 0 && reserve > 0 && !reloading) {
    return 'reload';
  }
  return 'none';
}

export function selectHudModel(view: GameView, marker: HitMarkerState = NO_HIT_MARKER): HudModel {
  const tick = view.tick;
  const phase = view.phase;
  const player = view.player;
  const timer = view.timer;
  const enemiesRemaining = view.enemiesRemaining;
  const stats = view.stats;

  const healthValue = player.health;
  const armorValue = player.armor;
  const alive = player.alive;
  const scopedValue = player.scoped;
  const slot = slotOf(player.activeSlot);
  const weapon = weaponAt(player, slot);
  const seconds = timer.remainingSec;
  const killsValue = stats.kills;
  const markerKind = marker.kind;
  const markerUntil = marker.untilTick;

  const visible = phase !== 'Ended';
  const health = shown(healthValue);
  const armor = shown(armorValue);
  const enemies = count(enemiesRemaining);
  const scoped = visible && scopedValue === true;

  let weaponId: WeaponId | null = null;
  let magazine = 0;
  let reserve = 0;
  let reloading = false;
  if (weapon !== null) {
    weaponId = weapon.id;
    magazine = count(weapon.magazine);
    reserve = count(weapon.reserve);
    reloading = weapon.phase === 'reloading';
  }
  const hit: HitKind =
    visible && markerKind !== 'none' && isFiniteNumber(tick) && tick < markerUntil
      ? markerKind
      : 'none';

  return Object.freeze({
    visible,
    timerText: formatDuration(isFiniteNumber(seconds) ? Math.min(MAX_TIMER_SEC, seconds) : 0),
    enemies,
    kills: count(killsValue),
    lastEnemy: visible && enemies === 1,
    health,
    armor,
    lowHealth: visible && alive === true && health < HUD_CONFIG.LOW_HEALTH_BELOW,
    weaponId,
    activeSlot: slot,
    magazine,
    reserve,
    reloading,
    // An unknown slot has no weapon, so no prompt (BR-HUD-12), although both counts are 0.
    ammoPrompt: weapon === null ? 'none' : ammoPromptOf(magazine, reserve, reloading),
    scoped,
    crosshair: visible && !scoped,
    scopeMask: scoped,
    hit,
  });
}

/** Field-by-field equality of two models: a straight chain of 18 comparisons, no key loop. */
export function hudModelEquals(a: HudModel, b: HudModel): boolean {
  return (
    a.visible === b.visible &&
    a.timerText === b.timerText &&
    a.enemies === b.enemies &&
    a.kills === b.kills &&
    a.lastEnemy === b.lastEnemy &&
    a.health === b.health &&
    a.armor === b.armor &&
    a.lowHealth === b.lowHealth &&
    a.weaponId === b.weaponId &&
    a.activeSlot === b.activeSlot &&
    a.magazine === b.magazine &&
    a.reserve === b.reserve &&
    a.reloading === b.reloading &&
    a.ammoPrompt === b.ammoPrompt &&
    a.scoped === b.scoped &&
    a.crosshair === b.crosshair &&
    a.scopeMask === b.scopeMask &&
    a.hit === b.hit
  );
}
