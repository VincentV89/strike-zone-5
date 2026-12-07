import { formatDuration } from '../game/stats';
import { el, setText, show } from './dom';
import { Radar, type RadarBlip } from './radar';
import type { MapDefinition } from '../maps/mapTypes';

export interface HudSnapshot {
  health: number;
  armor: number;
  weaponName: string;
  weaponSlot: number;
  magazine: number;
  reserve: number;
  reloading: boolean;
  reloadProgress: number;
  enemiesRemaining: number;
  enemiesTotal: number;
  kills: number;
  timeRemaining: number;
  /** Crosshair gap in pixels (from spread). */
  crosshairGap: number;
  scoped: boolean;
  countdown: number | null;
  playerX: number;
  playerZ: number;
  yaw: number;
  radarEnemies: readonly RadarBlip[];
  showClickPrompt: boolean;
}

interface KillFeedEntry {
  node: HTMLElement;
  expires: number;
}

interface DamageIndicator {
  node: HTMLElement;
  angle: number;
  expires: number;
}

/** In-game heads-up display bound to live simulation state. */
export class Hud {
  readonly root: HTMLElement;
  private readonly health: HTMLElement;
  private readonly healthBar: HTMLElement;
  private readonly armor: HTMLElement;
  private readonly armorBar: HTMLElement;
  private readonly weapon: HTMLElement;
  private readonly slot: HTMLElement;
  private readonly magazine: HTMLElement;
  private readonly reserve: HTMLElement;
  private readonly reloadBar: HTMLElement;
  private readonly reloadFill: HTMLElement;
  private readonly enemies: HTMLElement;
  private readonly kills: HTMLElement;
  private readonly timer: HTMLElement;
  private readonly crosshair: HTMLElement;
  private readonly hitmarker: HTMLElement;
  private readonly killfeed: HTMLElement;
  private readonly indicators: HTMLElement;
  private readonly vignette: HTMLElement;
  private readonly scope: HTMLElement;
  private readonly countdown: HTMLElement;
  private readonly clickPrompt: HTMLElement;
  private readonly radar = new Radar();
  private feed: KillFeedEntry[] = [];
  private damage: DamageIndicator[] = [];
  private hitmarkerUntil = 0;
  private vignetteLevel = 0;
  private now = 0;

  constructor() {
    this.health = el('span', { class: 'hud-value', testid: 'hud-health', text: '100' });
    this.healthBar = el('div', { class: 'bar-fill health' });
    this.armor = el('span', { class: 'hud-value', testid: 'hud-armor', text: '100' });
    this.armorBar = el('div', { class: 'bar-fill armor' });
    this.weapon = el('div', { class: 'hud-weapon-name', testid: 'hud-weapon', text: '' });
    this.slot = el('div', { class: 'hud-weapon-slot', text: '' });
    this.magazine = el('span', { class: 'hud-ammo-mag', testid: 'hud-ammo-mag', text: '0' });
    this.reserve = el('span', { class: 'hud-ammo-reserve', testid: 'hud-ammo-reserve', text: '0' });
    this.reloadFill = el('div', { class: 'reload-fill' });
    this.reloadBar = el('div', { class: 'reload-bar hidden', testid: 'hud-reload' }, [this.reloadFill]);
    this.enemies = el('span', { class: 'hud-value', testid: 'hud-enemies', text: '0' });
    this.kills = el('span', { class: 'hud-value', testid: 'hud-kills', text: '0' });
    this.timer = el('div', { class: 'hud-timer', testid: 'hud-timer', text: '0:00' });
    this.crosshair = el('div', { class: 'crosshair', testid: 'hud-crosshair' }, [
      el('span', { class: 'ch ch-top' }),
      el('span', { class: 'ch ch-bottom' }),
      el('span', { class: 'ch ch-left' }),
      el('span', { class: 'ch ch-right' }),
      el('span', { class: 'ch-dot' }),
    ]);
    this.hitmarker = el('div', { class: 'hitmarker hidden', testid: 'hud-hitmarker' }, [
      el('span', { class: 'hm hm-a' }),
      el('span', { class: 'hm hm-b' }),
    ]);
    this.killfeed = el('div', { class: 'killfeed', testid: 'hud-killfeed' });
    this.indicators = el('div', { class: 'damage-indicators', testid: 'hud-damage-indicators' });
    this.vignette = el('div', { class: 'damage-vignette' });
    this.scope = el('div', { class: 'scope-overlay hidden', testid: 'scope-overlay' }, [
      el('div', { class: 'scope-lens' }, [el('div', { class: 'scope-h' }), el('div', { class: 'scope-v' })]),
    ]);
    this.countdown = el('div', { class: 'countdown hidden', testid: 'hud-countdown' });
    this.clickPrompt = el('div', { class: 'click-prompt hidden', testid: 'hud-click-prompt', text: 'Click to take control' });

    this.root = el('div', { class: 'hud hidden', testid: 'hud' }, [
      this.vignette,
      this.scope,
      this.crosshair,
      this.hitmarker,
      this.indicators,
      this.countdown,
      this.clickPrompt,
      el('div', { class: 'hud-top' }, [
        el('div', { class: 'hud-chip' }, [el('span', { class: 'hud-label', text: 'ENEMIES' }), this.enemies]),
        this.timer,
        el('div', { class: 'hud-chip' }, [el('span', { class: 'hud-label', text: 'KILLS' }), this.kills]),
      ]),
      el('div', { class: 'hud-radar-wrap' }, [this.radar.canvas]),
      this.killfeed,
      el('div', { class: 'hud-vitals' }, [
        el('div', { class: 'vital' }, [
          el('span', { class: 'hud-label', text: 'HEALTH' }),
          this.health,
          el('div', { class: 'bar' }, [this.healthBar]),
        ]),
        el('div', { class: 'vital' }, [
          el('span', { class: 'hud-label', text: 'ARMOR' }),
          this.armor,
          el('div', { class: 'bar' }, [this.armorBar]),
        ]),
      ]),
      el('div', { class: 'hud-ammo' }, [
        this.slot,
        this.weapon,
        el('div', { class: 'ammo-row' }, [this.magazine, el('span', { class: 'ammo-sep', text: '/' }), this.reserve]),
        this.reloadBar,
      ]),
    ]);
  }

  setMap(map: MapDefinition): void {
    this.radar.setMap(map);
  }

  setVisible(visible: boolean): void {
    show(this.root, visible);
  }

  reset(): void {
    this.feed.forEach((f) => f.node.remove());
    this.feed = [];
    this.damage.forEach((d) => d.node.remove());
    this.damage = [];
    this.hitmarkerUntil = 0;
    this.vignetteLevel = 0;
    this.vignette.style.opacity = '0';
    show(this.hitmarker, false);
  }

  showHitmarker(kind: 'hit' | 'headshot' | 'kill'): void {
    this.hitmarkerUntil = this.now + (kind === 'kill' ? 0.35 : 0.18);
    this.hitmarker.classList.toggle('headshot', kind === 'headshot');
    this.hitmarker.classList.toggle('kill', kind === 'kill');
    show(this.hitmarker, true);
  }

  /** `relativeAngle` = source bearing minus player yaw (radians, positive = to the left). */
  showDamage(relativeAngle: number, amount: number): void {
    const node = el('div', { class: 'damage-indicator' });
    node.style.transform = `rotate(${-relativeAngle}rad)`;
    this.indicators.append(node);
    this.damage.push({ node, angle: relativeAngle, expires: this.now + 1.4 });
    if (this.damage.length > 6) this.damage.shift()?.node.remove();
    this.vignetteLevel = Math.min(1, this.vignetteLevel + amount / 40);
  }

  addKill(killer: string, victim: string, headshot: boolean, playerInvolved: boolean): void {
    const node = el('div', { class: `feed-entry${playerInvolved ? ' mine' : ''}` }, [
      el('span', { class: 'feed-killer', text: killer }),
      el('span', { class: 'feed-icon', text: headshot ? ' ✜ ' : ' ▸ ' }),
      el('span', { class: 'feed-victim', text: victim }),
    ]);
    this.killfeed.prepend(node);
    this.feed.push({ node, expires: this.now + 5 });
    while (this.feed.length > 5) this.feed.shift()?.node.remove();
  }

  update(dt: number, s: HudSnapshot): void {
    this.now += dt;
    setText(this.health, String(Math.ceil(s.health)));
    this.healthBar.style.width = `${Math.max(0, Math.min(100, s.health))}%`;
    this.health.classList.toggle('low', s.health <= 25);
    setText(this.armor, String(Math.ceil(s.armor)));
    this.armorBar.style.width = `${Math.max(0, Math.min(100, s.armor))}%`;
    setText(this.weapon, s.weaponName);
    setText(this.slot, `[${s.weaponSlot}]`);
    setText(this.magazine, String(s.magazine));
    setText(this.reserve, String(s.reserve));
    this.magazine.classList.toggle('low', s.magazine <= 3);
    show(this.reloadBar, s.reloading);
    if (s.reloading) this.reloadFill.style.width = `${Math.round(s.reloadProgress * 100)}%`;
    setText(this.enemies, `${s.enemiesRemaining}/${s.enemiesTotal}`);
    setText(this.kills, String(s.kills));
    setText(this.timer, formatDuration(s.timeRemaining));
    this.timer.classList.toggle('low', s.timeRemaining <= 20);

    const gap = Math.round(Math.min(60, s.crosshairGap));
    this.crosshair.style.setProperty('--gap', `${gap}px`);
    show(this.crosshair, !s.scoped);
    show(this.scope, s.scoped);

    if (s.countdown !== null && s.countdown > 0) {
      show(this.countdown, true);
      setText(this.countdown, String(Math.ceil(s.countdown)));
    } else {
      show(this.countdown, false);
    }
    show(this.clickPrompt, s.showClickPrompt);

    if (this.now > this.hitmarkerUntil) show(this.hitmarker, false);
    for (let i = this.feed.length - 1; i >= 0; i--) {
      if (this.feed[i]!.expires < this.now) {
        this.feed[i]!.node.remove();
        this.feed.splice(i, 1);
      }
    }
    for (let i = this.damage.length - 1; i >= 0; i--) {
      const d = this.damage[i]!;
      const remaining = d.expires - this.now;
      if (remaining <= 0) {
        d.node.remove();
        this.damage.splice(i, 1);
      } else {
        d.node.style.opacity = String(Math.min(1, remaining));
      }
    }
    this.vignetteLevel = Math.max(0, this.vignetteLevel - dt * 0.8);
    const lowHealth = s.health > 0 && s.health <= 30 ? 0.35 : 0;
    this.vignette.style.opacity = String(Math.max(this.vignetteLevel, lowHealth));

    this.radar.draw(s.playerX, s.playerZ, s.yaw, s.radarEnemies);
  }
}
