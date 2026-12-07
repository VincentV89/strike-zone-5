import {
  BOT_COUNT_OPTIONS,
  CONTROL_BINDINGS,
  DIFFICULTIES,
  type BotCount,
  type Difficulty,
  type GraphicsQuality,
} from '../config/gameConfig';
import { type Settings, SETTINGS_LIMITS } from '../config/settings';
import type { MatchRecord } from '../game/matchHistory';
import { formatDuration } from '../game/stats';
import { MAP_INFO } from '../maps';
import { button, el, setText, show } from './dom';

export interface MenuCallbacks {
  onPlay(): void;
  onSettingsChanged(settings: Settings): void;
  onResume(): void;
  onRestart(): void;
  onMainMenu(): void;
  onPlayAgain(): void;
  onInteraction(): void;
}

export interface EndScreenData {
  victory: boolean;
  reason: string;
  kills: number;
  headshots: number;
  accuracy: number;
  shotsFired: number;
  shotsHit: number;
  damageDealt: number;
  damageReceived: number;
  duration: number;
  roundsWon: number;
  roundsLost: number;
  deaths: number;
  enemiesRemaining: number;
}

const DIFFICULTY_TEXT: Record<Difficulty, { title: string; text: string }> = {
  easy: { title: 'Easy', text: 'Slow reactions, loose aim, cautious and predictable.' },
  normal: { title: 'Normal', text: 'Moderate reactions and accuracy. Uses cover, flanks occasionally.' },
  hard: { title: 'Hard', text: 'Fast and accurate. Aggressive, frequent cover use and flanking.' },
};

type PanelId = 'home' | 'map' | 'bots' | 'difficulty' | 'settings' | 'controls' | 'about' | 'history';

/** All menu screens: main menu (+ sub-panels), loading, pause, end-of-round and error. */
export class MenuUi {
  readonly root: HTMLElement;
  private readonly mainMenu: HTMLElement;
  private readonly panels = new Map<PanelId, HTMLElement>();
  private readonly summary: HTMLElement;
  private readonly loading: HTMLElement;
  private readonly loadingFill: HTMLElement;
  private readonly loadingLabel: HTMLElement;
  private readonly pause: HTMLElement;
  private readonly end: HTMLElement;
  private readonly endTitle: HTMLElement;
  private readonly endReason: HTMLElement;
  private readonly endStats: HTMLElement;
  private readonly error: HTMLElement;
  private readonly errorText: HTMLElement;
  private readonly historyList: HTMLElement;
  private readonly settingsHost: HTMLElement;
  private settingsReturn: 'menu' | 'pause' = 'menu';
  private settings: Settings;
  private readonly settingsInputs: Record<string, HTMLInputElement | HTMLSelectElement> = {};
  private readonly settingsValues: Record<string, HTMLElement> = {};

  constructor(
    initial: Settings,
    private readonly callbacks: MenuCallbacks,
  ) {
    this.settings = { ...initial };
    this.summary = el('div', { class: 'menu-summary', testid: 'menu-summary' });

    const home = el('div', { class: 'menu-panel', testid: 'panel-home' }, [
      el('div', { class: 'menu-buttons' }, [
        button('Play Game', 'menu-play', () => this.callbacks.onPlay(), 'btn btn-primary'),
        button('Select Map', 'menu-select-map', () => this.openPanel('map')),
        button('Configure CPU Enemies', 'menu-bot-count', () => this.openPanel('bots')),
        button('Select Difficulty', 'menu-difficulty', () => this.openPanel('difficulty')),
        button('Settings', 'menu-settings', () => this.openSettings('menu')),
        button('Controls', 'menu-controls', () => this.openPanel('controls')),
        button('Match History', 'menu-history', () => this.openPanel('history')),
        button('About', 'menu-about', () => this.openPanel('about')),
      ]),
      this.summary,
    ]);
    this.panels.set('home', home);
    this.panels.set('map', this.buildMapPanel());
    this.panels.set('bots', this.buildBotsPanel());
    this.panels.set('difficulty', this.buildDifficultyPanel());
    this.settingsHost = this.buildSettingsPanel();
    this.panels.set('settings', this.settingsHost);
    this.panels.set('controls', this.buildControlsPanel());
    this.historyList = el('div', { class: 'history-list', testid: 'history-list' });
    this.panels.set(
      'history',
      this.panelFrame('Match History', 'panel-history', [this.historyList], () => this.openPanel('home')),
    );
    this.panels.set('about', this.buildAboutPanel());

    this.mainMenu = el('div', { class: 'screen main-menu', testid: 'main-menu' }, [
      el('div', { class: 'brand' }, [
        el('div', { class: 'brand-mark', text: '◎' }),
        el('h1', { class: 'brand-title', text: 'STRIKEZONE' }),
        el('div', { class: 'brand-sub', text: 'Tactical Operations · Single Player vs CPU' }),
      ]),
      ...this.panels.values(),
    ]);

    this.loadingFill = el('div', { class: 'loading-fill', testid: 'loading-progress' });
    this.loadingLabel = el('div', { class: 'loading-label', testid: 'loading-label', text: 'Preparing…' });
    this.loading = el('div', { class: 'screen loading hidden', testid: 'loading-screen' }, [
      el('h2', { class: 'loading-title', text: 'DEPLOYING' }),
      el('div', { class: 'loading-bar' }, [this.loadingFill]),
      this.loadingLabel,
    ]);

    this.pause = el('div', { class: 'screen overlay pause hidden', testid: 'pause-menu' }, [
      el('h2', { text: 'PAUSED' }),
      el('div', { class: 'menu-buttons' }, [
        button('Resume Game', 'pause-resume', () => this.callbacks.onResume(), 'btn btn-primary'),
        button('Restart Round', 'pause-restart', () => this.callbacks.onRestart()),
        button('Settings', 'pause-settings', () => this.openSettings('pause')),
        button('Return to Main Menu', 'pause-main-menu', () => this.callbacks.onMainMenu()),
      ]),
    ]);

    this.endTitle = el('h2', { class: 'end-title', testid: 'end-result' });
    this.endReason = el('div', { class: 'end-reason', testid: 'end-reason' });
    this.endStats = el('div', { class: 'end-stats', testid: 'end-stats' });
    this.end = el('div', { class: 'screen overlay end hidden', testid: 'end-screen' }, [
      this.endTitle,
      this.endReason,
      this.endStats,
      el('div', { class: 'menu-buttons row' }, [
        button('Play Again', 'end-play-again', () => this.callbacks.onPlayAgain(), 'btn btn-primary'),
        button('Main Menu', 'end-main-menu', () => this.callbacks.onMainMenu()),
      ]),
    ]);

    this.errorText = el('p', { testid: 'error-text' });
    this.error = el('div', { class: 'screen overlay error hidden', testid: 'error-overlay' }, [
      el('h2', { text: 'Something went wrong' }),
      this.errorText,
      button('Reload', 'error-reload', () => window.location.reload(), 'btn btn-primary'),
    ]);

    this.root = el('div', { class: 'menus' }, [this.mainMenu, this.loading, this.pause, this.end, this.error]);
    this.root.addEventListener('click', (e) => {
      this.callbacks.onInteraction();
      if ((e.target as HTMLElement).closest('button')) this.playClick?.();
    });
    this.openPanel('home');
    this.refreshSummary();
  }

  /** Optional hook so the app can play a UI click sound. */
  playClick: (() => void) | null = null;

  // ---- Panels ---------------------------------------------------------------------------

  private panelFrame(title: string, testid: string, body: Node[], onBack: () => void): HTMLElement {
    return el('div', { class: 'menu-panel hidden', testid }, [
      el('h2', { class: 'panel-title', text: title }),
      el('div', { class: 'panel-body' }, body),
      button('Back', `${testid}-back`, onBack, 'btn btn-back'),
    ]);
  }

  private buildMapPanel(): HTMLElement {
    const options = MAP_INFO.map((m) => {
      const card = el('button', { class: 'option-card', testid: `map-option-${m.id}`, type: 'button' }, [
        el('div', { class: `map-thumb map-thumb-${m.id}` }),
        el('div', { class: 'option-title', text: m.name }),
        el('div', { class: 'option-text', text: m.description }),
      ]);
      card.addEventListener('click', () => this.update({ map: m.id }));
      card.dataset.value = m.id;
      return card;
    });
    return this.panelFrame('Select Map', 'panel-map', [el('div', { class: 'option-grid', testid: 'map-options' }, options)], () =>
      this.openPanel('home'),
    );
  }

  private buildBotsPanel(): HTMLElement {
    const select = el('select', { class: 'select', testid: 'bot-count-select' }) as HTMLSelectElement;
    for (const n of BOT_COUNT_OPTIONS) select.append(el('option', { value: n, text: `${n} ${n === 1 ? 'enemy' : 'enemies'}` }));
    select.addEventListener('change', () => this.update({ botCount: Number(select.value) as BotCount }));
    this.settingsInputs.botCount = select;
    const chips = BOT_COUNT_OPTIONS.map((n) => {
      const chip = button(String(n), `bot-count-option-${n}`, () => this.update({ botCount: n }), 'chip');
      chip.dataset.value = String(n);
      return chip;
    });
    return this.panelFrame(
      'Configure CPU Enemies',
      'panel-bots',
      [
        el('p', { class: 'panel-hint', text: 'Exactly this many CPU opponents will be deployed.' }),
        el('div', { class: 'chip-row', testid: 'bot-count-options' }, chips),
        select,
      ],
      () => this.openPanel('home'),
    );
  }

  private buildDifficultyPanel(): HTMLElement {
    const options = DIFFICULTIES.map((d) => {
      const card = el('button', { class: 'option-card', testid: `difficulty-option-${d}`, type: 'button' }, [
        el('div', { class: 'option-title', text: DIFFICULTY_TEXT[d].title }),
        el('div', { class: 'option-text', text: DIFFICULTY_TEXT[d].text }),
      ]);
      card.dataset.value = d;
      card.addEventListener('click', () => this.update({ difficulty: d }));
      return card;
    });
    return this.panelFrame('Select Difficulty', 'panel-difficulty', [el('div', { class: 'option-grid three', testid: 'difficulty-options' }, options)], () =>
      this.openPanel('home'),
    );
  }

  private slider(key: keyof Settings, label: string, min: number, max: number, step: number, format: (v: number) => string): HTMLElement {
    const input = el('input', { type: 'range', min, max, step, class: 'slider', testid: `settings-${key}` }) as HTMLInputElement;
    const value = el('span', { class: 'setting-value', testid: `settings-${key}-value` });
    input.addEventListener('input', () => {
      const v = Number(input.value);
      setText(value, format(v));
      this.update({ [key]: v } as Partial<Settings>);
    });
    this.settingsInputs[key] = input;
    this.settingsValues[key] = value;
    (value as HTMLElement & { format?: (v: number) => string }).format = format;
    return el('label', { class: 'setting-row' }, [el('span', { class: 'setting-label', text: label }), input, value]);
  }

  private buildSettingsPanel(): HTMLElement {
    const L = SETTINGS_LIMITS;
    const pct = (v: number): string => `${Math.round(v * 100)}%`;
    const quality = el('select', { class: 'select', testid: 'settings-graphicsQuality' }) as HTMLSelectElement;
    for (const q of ['low', 'medium', 'high'] as GraphicsQuality[]) quality.append(el('option', { value: q, text: q[0]!.toUpperCase() + q.slice(1) }));
    quality.addEventListener('change', () => this.update({ graphicsQuality: quality.value as GraphicsQuality }));
    this.settingsInputs.graphicsQuality = quality;
    return this.panelFrame(
      'Settings',
      'panel-settings',
      [
        this.slider('mouseSensitivity', 'Mouse sensitivity', L.mouseSensitivity.min, L.mouseSensitivity.max, 0.05, (v) => v.toFixed(2)),
        this.slider('masterVolume', 'Master volume', 0, 1, 0.01, pct),
        this.slider('sfxVolume', 'Sound effects volume', 0, 1, 0.01, pct),
        el('label', { class: 'setting-row' }, [el('span', { class: 'setting-label', text: 'Graphics quality' }), quality]),
        this.slider('fov', 'Field of view', L.fov.min, L.fov.max, 1, (v) => `${v}°`),
        this.slider('roundDuration', 'Round duration', L.roundDuration.min, L.roundDuration.max, 30, (v) => formatDuration(v)),
      ],
      () => this.closeSettings(),
    );
  }

  private buildControlsPanel(): HTMLElement {
    const rows = CONTROL_BINDINGS.map((b) =>
      el('div', { class: 'control-row' }, [el('span', { class: 'control-action', text: b.action }), el('kbd', { text: b.keys })]),
    );
    return this.panelFrame('Controls', 'panel-controls', [el('div', { class: 'controls-list', testid: 'controls-list' }, rows)], () =>
      this.openPanel('home'),
    );
  }

  private buildAboutPanel(): HTMLElement {
    return this.panelFrame(
      'About',
      'panel-about',
      [
        el('p', { text: 'StrikeZone is an original single-player tactical shooter that runs entirely in your browser.' }),
        el('p', { text: 'Eliminate every CPU operative before the timer expires. Bots patrol, investigate gunfire, take cover, flank and retreat — they only know what they can see or hear.' }),
        el('p', { text: 'All geometry, textures and sounds are generated procedurally at runtime. Rendering uses a purpose-built WebGL2 engine.' }),
        el('p', { class: 'muted', text: 'Hosted on Amazon S3 + CloudFront, provisioned with AWS CDK.' }),
      ],
      () => this.openPanel('home'),
    );
  }

  private openPanel(id: PanelId): void {
    for (const [key, node] of this.panels) show(node, key === id);
    if (id === 'history') this.renderHistory?.();
    this.syncInputs();
  }

  /** Set by the app to refresh the match-history list when opened. */
  renderHistory: (() => void) | null = null;

  setHistory(records: readonly MatchRecord[]): void {
    this.historyList.replaceChildren();
    if (records.length === 0) {
      this.historyList.append(el('p', { class: 'muted', text: 'No rounds played yet.' }));
      return;
    }
    for (const r of records) {
      const mapName = MAP_INFO.find((m) => m.id === r.map)?.name ?? r.map;
      this.historyList.append(
        el('div', { class: `history-row ${r.outcome}` }, [
          el('span', { class: 'history-outcome', text: r.outcome === 'victory' ? 'VICTORY' : 'DEFEAT' }),
          el('span', { text: `${mapName} · ${r.difficulty} · ${r.bots} bots` }),
          el('span', { text: `${r.kills} kills · ${r.accuracy.toFixed(0)}% · ${formatDuration(r.duration)}` }),
          el('span', { class: 'muted', text: new Date(r.date).toLocaleString() }),
        ]),
      );
    }
  }

  private openSettings(from: 'menu' | 'pause'): void {
    this.settingsReturn = from;
    if (from === 'pause') {
      show(this.pause, false);
      show(this.mainMenu, true);
      this.mainMenu.classList.add('over-game');
    }
    this.openPanel('settings');
  }

  private closeSettings(): void {
    if (this.settingsReturn === 'pause') {
      this.mainMenu.classList.remove('over-game');
      show(this.mainMenu, false);
      show(this.pause, true);
      this.openPanel('home');
    } else {
      this.openPanel('home');
    }
  }

  // ---- State ----------------------------------------------------------------------------

  private update(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch };
    this.callbacks.onSettingsChanged(this.settings);
    this.syncInputs();
    this.refreshSummary();
  }

  setSettings(settings: Settings): void {
    this.settings = { ...settings };
    this.syncInputs();
    this.refreshSummary();
  }

  private syncInputs(): void {
    const s = this.settings;
    for (const [key, input] of Object.entries(this.settingsInputs)) {
      const value = String(s[key as keyof Settings]);
      if (input.value !== value) input.value = value;
      const label = this.settingsValues[key] as (HTMLElement & { format?: (v: number) => string }) | undefined;
      if (label?.format) setText(label, label.format(Number(value)));
    }
    this.root.querySelectorAll<HTMLElement>('[data-testid^="map-option-"]').forEach((n) => n.classList.toggle('selected', n.dataset.value === s.map));
    this.root
      .querySelectorAll<HTMLElement>('[data-testid^="difficulty-option-"]')
      .forEach((n) => n.classList.toggle('selected', n.dataset.value === s.difficulty));
    this.root
      .querySelectorAll<HTMLElement>('[data-testid^="bot-count-option-"]')
      .forEach((n) => n.classList.toggle('selected', n.dataset.value === String(s.botCount)));
  }

  private refreshSummary(): void {
    const s = this.settings;
    const mapName = MAP_INFO.find((m) => m.id === s.map)?.name ?? s.map;
    this.summary.replaceChildren(
      el('div', { class: 'summary-item' }, [el('span', { class: 'muted', text: 'MAP' }), el('strong', { testid: 'summary-map', text: mapName })]),
      el('div', { class: 'summary-item' }, [el('span', { class: 'muted', text: 'ENEMIES' }), el('strong', { testid: 'summary-bots', text: String(s.botCount) })]),
      el('div', { class: 'summary-item' }, [
        el('span', { class: 'muted', text: 'DIFFICULTY' }),
        el('strong', { testid: 'summary-difficulty', text: DIFFICULTY_TEXT[s.difficulty].title }),
      ]),
      el('div', { class: 'summary-item' }, [
        el('span', { class: 'muted', text: 'ROUND' }),
        el('strong', { testid: 'summary-duration', text: formatDuration(s.roundDuration) }),
      ]),
    );
  }

  // ---- Screens --------------------------------------------------------------------------

  showMainMenu(): void {
    this.mainMenu.classList.remove('over-game');
    show(this.mainMenu, true);
    show(this.loading, false);
    show(this.pause, false);
    show(this.end, false);
    this.openPanel('home');
  }

  hideAll(): void {
    show(this.mainMenu, false);
    show(this.loading, false);
    show(this.pause, false);
    show(this.end, false);
  }

  showLoading(progress: number, label: string): void {
    show(this.mainMenu, false);
    show(this.end, false);
    show(this.pause, false);
    show(this.loading, true);
    this.loadingFill.style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
    this.loadingFill.dataset.progress = String(Math.round(progress * 100));
    setText(this.loadingLabel, label);
  }

  showPause(visible: boolean): void {
    if (!visible) {
      this.mainMenu.classList.remove('over-game');
      if (this.settingsReturn === 'pause') show(this.mainMenu, false);
    }
    show(this.pause, visible);
  }

  get pauseVisible(): boolean {
    return !this.pause.classList.contains('hidden') || this.mainMenu.classList.contains('over-game');
  }

  showEnd(data: EndScreenData): void {
    show(this.pause, false);
    show(this.end, true);
    this.end.classList.toggle('victory', data.victory);
    this.end.classList.toggle('defeat', !data.victory);
    setText(this.endTitle, data.victory ? 'VICTORY' : 'DEFEAT');
    setText(this.endReason, data.reason);
    const stat = (label: string, value: string, testid: string): HTMLElement =>
      el('div', { class: 'stat' }, [el('span', { class: 'stat-label', text: label }), el('span', { class: 'stat-value', testid, text: value })]);
    this.endStats.replaceChildren(
      stat('Kills', String(data.kills), 'stat-kills'),
      stat('Headshots', String(data.headshots), 'stat-headshots'),
      stat('Accuracy', `${data.accuracy.toFixed(1)}%`, 'stat-accuracy'),
      stat('Shots fired / hit', `${data.shotsFired} / ${data.shotsHit}`, 'stat-shots'),
      stat('Damage dealt', String(Math.round(data.damageDealt)), 'stat-damage-dealt'),
      stat('Damage received', String(Math.round(data.damageReceived)), 'stat-damage-received'),
      stat('Deaths', String(data.deaths), 'stat-deaths'),
      stat('Enemies remaining', String(data.enemiesRemaining), 'stat-remaining'),
      stat('Round duration', formatDuration(data.duration), 'stat-duration'),
      stat('Rounds won / lost', `${data.roundsWon} / ${data.roundsLost}`, 'stat-rounds'),
    );
  }

  showError(message: string): void {
    setText(this.errorText, message);
    show(this.error, true);
  }
}
