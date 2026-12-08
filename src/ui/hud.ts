import { DEG, wrapAngle, yawTowards, type Vec3 } from '../core/math';
import type { Simulation } from '../game/simulation';
import { formatClock } from '../stats/stats';
import { formatAccuracy } from '../stats/stats';
import { WEAPONS } from '../weapons/weaponDefs';
import { el, setText, show } from './dom';
import { Radar } from './radar';

interface FeedEntry {
  node: HTMLElement;
  born: number;
}

interface DamageArc {
  node: HTMLElement;
  born: number;
  from: Vec3;
}

/** In-game HUD bound to live simulation state (updated every rendered frame). */
export class Hud {
  readonly root: HTMLDivElement;
  readonly radar = new Radar();
  private readonly health = el('div', { className: 'value', testId: 'hud-health', text: '100' });
  private readonly healthBox = el('div', { className: 'hud-stat health' }, [
    el('div', { className: 'label', text: 'Health' }),
    this.health,
  ]);
  private readonly armor = el('div', { className: 'value', testId: 'hud-armor', text: '100' });
  private readonly weapon = el('div', { className: 'hud-weapon', testId: 'hud-weapon' });
  private readonly mag = el('span', { testId: 'hud-ammo-mag' });
  private readonly reserve = el('span', { className: 'reserve', testId: 'hud-ammo-reserve' });
  private readonly ammo = el('div', { className: 'hud-ammo', testId: 'hud-ammo' }, [
    this.mag,
    ' / ',
    this.reserve,
  ]);
  private readonly reloadFill = el('div', { className: 'hud-reload-fill' });
  private readonly reloadBar = el('div', { className: 'hud-reload', testId: 'hud-reload' }, [
    this.reloadFill,
  ]);
  private readonly timer = el('div', {
    className: 'hud-timer',
    testId: 'hud-timer',
    text: '03:00',
  });
  private readonly enemies = el('b', { testId: 'hud-enemies', text: '0' });
  private readonly kills = el('b', { testId: 'hud-kills', text: '0' });
  private readonly crosshair: HTMLDivElement;
  private readonly chTop = el('i', { className: 'ch-top' });
  private readonly chBottom = el('i', { className: 'ch-bottom' });
  private readonly chLeft = el('i', { className: 'ch-left' });
  private readonly chRight = el('i', { className: 'ch-right' });
  private readonly hitmarker = el('div', { className: 'hitmarker', testId: 'hud-hitmarker' });
  private readonly damageWrap = el('div', { className: 'damage-indicators', testId: 'hud-damage' });
  private readonly feed = el('div', { className: 'killfeed', testId: 'hud-killfeed' });
  private readonly countdown = el('div', { className: 'countdown', testId: 'hud-countdown' });
  private readonly scope = el('div', { className: 'scope hidden', testId: 'hud-scope' });
  private readonly damageFlash = el('div', { className: 'damage-flash' });
  private readonly deathBanner = el('div', {
    className: 'death-banner hidden',
    testId: 'hud-death',
    text: 'ELIMINATED',
  });
  private readonly scoreboard = el('div', {
    className: 'scoreboard hidden',
    testId: 'hud-scoreboard',
  });
  private feedEntries: FeedEntry[] = [];
  private damageArcs: DamageArc[] = [];
  private hitTime = -10;
  private damageTime = -10;
  private clockTime = 0;
  /** Monotonic counters for tests (hit markers shown, headshot markers shown, damage arcs shown). */
  readonly counters = { hitMarkers: 0, headshotMarkers: 0, damageIndicators: 0, killFeed: 0 };

  constructor() {
    this.crosshair = el('div', { className: 'crosshair', testId: 'hud-crosshair' }, [
      this.chTop,
      this.chBottom,
      this.chLeft,
      this.chRight,
      el('i', { className: 'ch-dot' }),
    ]);
    this.root = el('div', { className: 'screen hud', testId: 'hud' }, [
      this.damageFlash,
      this.scope,
      this.radar.canvas,
      el('div', { className: 'hud-top' }, [
        el('div', { className: 'hud-chip' }, ['Enemies ', this.enemies]),
        this.timer,
        el('div', { className: 'hud-chip' }, ['Kills ', this.kills]),
      ]),
      this.feed,
      this.crosshair,
      this.hitmarker,
      this.damageWrap,
      this.countdown,
      this.deathBanner,
      el('div', { className: 'hud-bottom-left' }, [
        this.healthBox,
        el('div', { className: 'hud-stat' }, [
          el('div', { className: 'label', text: 'Armor' }),
          this.armor,
        ]),
      ]),
      el('div', { className: 'hud-bottom-right' }, [this.weapon, this.ammo, this.reloadBar]),
      this.scoreboard,
    ]);
  }

  setVisible(v: boolean): void {
    show(this.root, v);
  }

  /** Clears transient HUD state at round start. */
  reset(): void {
    this.feed.replaceChildren();
    this.feedEntries = [];
    this.damageWrap.replaceChildren();
    this.damageArcs = [];
    this.hitmarker.style.opacity = '0';
    this.damageFlash.style.opacity = '0';
    this.deathBanner.classList.add('hidden');
  }

  showHitMarker(headshot: boolean): void {
    this.hitTime = this.clockTime;
    this.hitmarker.classList.toggle('headshot', headshot);
    this.hitmarker.dataset.kind = headshot ? 'headshot' : 'body';
    this.counters.hitMarkers++;
    if (headshot) this.counters.headshotMarkers++;
  }

  showDamage(from: Vec3): void {
    this.damageTime = this.clockTime;
    const node = el('div', { className: 'damage-arc', testId: 'hud-damage-arc' });
    this.damageWrap.append(node);
    this.damageArcs.push({ node, born: this.clockTime, from: { ...from } });
    this.counters.damageIndicators++;
  }

  addKill(victim: string, headshot: boolean, weapon: string): void {
    const node = el('div', { className: 'killfeed-entry', testId: 'killfeed-entry' }, [
      'You ',
      el('span', { text: `[${weapon}]` }),
      ` ${victim}`,
      headshot ? el('span', { className: 'hs', text: ' ✦ HEADSHOT' }) : null,
    ]);
    this.feed.prepend(node);
    this.feedEntries.unshift({ node, born: this.clockTime });
    while (this.feedEntries.length > 5) this.feedEntries.pop()?.node.remove();
    this.counters.killFeed++;
  }

  setScoreboard(visible: boolean, sim: Simulation): void {
    this.scoreboard.classList.toggle('hidden', !visible);
    if (!visible) return;
    const st = sim.stats;
    const rows: [string, string][] = [
      ['Kills', String(st.kills)],
      ['Headshots', String(st.headshots)],
      ['Accuracy', formatAccuracy(st)],
      ['Damage dealt', String(st.damageDealt)],
      ['Damage received', String(st.damageReceived)],
      ['Enemies remaining', String(sim.ai.aliveCount())],
      ['Session W / L', `${sim.session.roundsWon} / ${sim.session.roundsLost}`],
    ];
    this.scoreboard.replaceChildren(
      el('h3', { text: 'Round Stats' }),
      el(
        'table',
        { className: 'kv' },
        rows.map(([k, v]) => el('tr', {}, [el('td', { text: k }), el('td', { text: v })])),
      ),
    );
  }

  update(sim: Simulation, realDt: number): void {
    this.clockTime += realDt;
    const now = this.clockTime;
    const v = sim.vitals;
    setText(this.health, String(Math.ceil(v.health)));
    this.healthBox.classList.toggle('low', v.health <= 25);
    setText(this.armor, String(Math.ceil(v.armor)));
    const w = sim.weapons;
    const def = WEAPONS[w.current];
    setText(this.weapon, def.name);
    const a = w.ammo[w.current];
    setText(this.mag, String(a.mag));
    setText(this.reserve, String(a.reserve));
    this.reloadFill.style.width =
      w.state === 'reloading' ? `${(1 - w.reloadRemaining / def.reloadTime) * 100}%` : '0%';
    setText(this.timer, formatClock(sim.clock.timeRemaining));
    setText(this.enemies, String(sim.ai.aliveCount()));
    setText(this.kills, String(sim.stats.kills));

    // Dynamic crosshair: gap grows with the current spread.
    const spread = w.currentSpread(sim.player.horizontalSpeed, !sim.player.body.grounded);
    const gap = Math.round(4 + spread * 6);
    this.chTop.style.top = `${-gap - 9}px`;
    this.chBottom.style.top = `${gap}px`;
    this.chLeft.style.left = `${-gap - 9}px`;
    this.chRight.style.left = `${gap}px`;
    this.crosshair.dataset.gap = String(gap);
    this.crosshair.classList.toggle('hidden', w.scoped);
    this.scope.classList.toggle('hidden', !w.scoped);

    const hitAge = now - this.hitTime;
    this.hitmarker.style.opacity = hitAge < 0.25 ? String(1 - hitAge / 0.25) : '0';
    const dmgAge = now - this.damageTime;
    this.damageFlash.style.opacity = dmgAge < 0.4 ? String(0.8 * (1 - dmgAge / 0.4)) : '0';

    // Directional damage arcs point towards the attacker relative to the view.
    const eye = sim.player.eyePosition;
    this.damageArcs = this.damageArcs.filter((d) => {
      const age = now - d.born;
      if (age > 1.2) {
        d.node.remove();
        return false;
      }
      const rel = wrapAngle(yawTowards(eye, d.from) - sim.player.yaw);
      d.node.style.transform = `rotate(${-rel / DEG}deg)`;
      d.node.style.opacity = String(1 - age / 1.2);
      return true;
    });
    // Kill feed fades after 5 s.
    this.feedEntries = this.feedEntries.filter((f) => {
      const age = now - f.born;
      if (age > 6) {
        f.node.remove();
        return false;
      }
      f.node.style.opacity = age > 5 ? String(1 - (age - 5)) : '1';
      return true;
    });

    if (sim.phase === 'countdown') {
      const n = Math.ceil(sim.clock.countdownRemaining);
      setText(this.countdown, n > 0 ? String(n) : '');
      this.countdown.classList.remove('hidden');
    } else if (sim.phase === 'combat' && sim.clock.elapsedCombat < 0.8) {
      setText(this.countdown, 'FIGHT!');
      this.countdown.classList.remove('hidden');
    } else {
      this.countdown.classList.add('hidden');
    }
    this.deathBanner.classList.toggle('hidden', v.alive);
    this.radar.draw(
      sim.player.position,
      sim.player.yaw,
      sim.radarBots().map((b) => ({ id: b.id, pos: b.pos })),
    );
  }
}
