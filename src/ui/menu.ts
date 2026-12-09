import { CONTROLS_HELP } from '../player/inputState';
import { MAP_IDS, MAP_NAMES, getMapDefinition } from '../maps/index';
import { DIFFICULTY_PARAMS } from '../ai/difficulty';
import {
  BOT_COUNTS,
  DIFFICULTIES,
  QUALITY_PRESETS,
  SETTING_RANGES,
  type GameSettings,
  type BotCount,
  type Difficulty,
} from '../settings/settings';
import { formatClock, type MatchHistoryEntry, type SessionStats } from '../stats/stats';
import { button, el, setText, show } from './dom';

export interface MenuCallbacks {
  onPlay(): void;
  onSettingsChange(patch: Partial<GameSettings>): void;
  onResetStats(): void;
  onClick(): void;
  getSettings(): GameSettings;
  getSession(): SessionStats;
  getHistory(): MatchHistoryEntry[];
}

type PanelId =
  'summary' | 'map' | 'bots' | 'difficulty' | 'settings' | 'controls' | 'about' | 'history';

const DIFFICULTY_TEXT: Record<Difficulty, string> = {
  easy: 'Slow reactions, wide aim error, short bursts. Bots rarely use cover and never flank.',
  normal: 'Balanced reactions and aim. Bots use cover, share sightings and sometimes flank.',
  hard: 'Fast reactions, tight aim, aggressive repositioning, frequent cover and coordinated flanks.',
};

export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

/** Main menu with every SPEC option: play, map, bots, difficulty, settings, controls, about. */
export class MainMenu {
  readonly root: HTMLDivElement;
  private readonly right: HTMLDivElement;
  private panel: PanelId = 'summary';
  readonly settingsPanel: SettingsPanel;

  constructor(private readonly cb: MenuCallbacks) {
    const nav = (label: string, id: string, panel: PanelId) =>
      button(label, `menu-${id}`, () => {
        cb.onClick();
        this.open(panel);
      });
    const left = el('div', { className: 'menu-left' }, [
      el('h1', { className: 'brand', testId: 'menu-title' }, [
        'STRIKE',
        el('span', { text: 'ZONE' }),
      ]),
      el('p', { className: 'tagline', text: 'Tactical close-quarters combat' }),
      button(
        'Play Game',
        'menu-play',
        () => {
          cb.onClick();
          cb.onPlay();
        },
        'btn primary',
      ),
      nav('Select Map', 'select-map', 'map'),
      nav('Configure CPU Enemies', 'bots', 'bots'),
      nav('Select Difficulty', 'difficulty', 'difficulty'),
      nav('Settings', 'settings', 'settings'),
      nav('Controls', 'controls', 'controls'),
      nav('About', 'about', 'about'),
      nav('Match History', 'history', 'history'),
      button(
        'Reset Stats',
        'menu-reset-stats',
        () => {
          cb.onClick();
          cb.onResetStats();
          this.render();
        },
        'btn small',
      ),
    ]);
    this.right = el('div', { className: 'menu-right', testId: 'menu-panel' });
    this.root = el('div', { className: 'screen menu-screen', testId: 'main-menu' }, [
      el('div', { className: 'menu-layout' }, [left, this.right]),
    ]);
    this.settingsPanel = new SettingsPanel(cb);
    this.render();
  }

  setVisible(v: boolean): void {
    show(this.root, v);
    if (v) this.render();
  }

  open(panel: PanelId): void {
    this.panel = panel;
    this.render();
  }

  render(): void {
    const s = this.cb.getSettings();
    this.right.replaceChildren();
    const back = () =>
      el('div', { className: 'panel-actions' }, [
        button(
          'Back',
          'panel-back',
          () => {
            this.cb.onClick();
            this.open('summary');
          },
          'btn small',
        ),
      ]);
    switch (this.panel) {
      case 'summary': {
        const session = this.cb.getSession();
        this.right.append(
          el('h2', { text: 'Deployment' }),
          el('div', { className: 'summary', testId: 'menu-config-summary' }, [
            el('div', {}, ['Map: ', el('b', { testId: 'summary-map', text: MAP_NAMES[s.map] })]),
            el('div', {}, [
              'CPU enemies: ',
              el('b', { testId: 'summary-bots', text: String(s.botCount) }),
            ]),
            el('div', {}, [
              'Difficulty: ',
              el('b', { testId: 'summary-difficulty', text: cap(s.difficulty) }),
            ]),
            el('div', {}, ['Round time: ', el('b', { text: formatClock(s.roundDuration) })]),
            el('div', {}, ['Graphics: ', el('b', { text: cap(s.graphicsQuality) })]),
          ]),
          el('h2', { text: 'Session', attrs: { style: 'margin-top:26px' } }),
          el('div', { className: 'summary', testId: 'menu-session' }, [
            el('div', {}, [
              'Rounds won: ',
              el('b', { testId: 'session-won', text: String(session.roundsWon) }),
            ]),
            el('div', {}, [
              'Rounds lost: ',
              el('b', { testId: 'session-lost', text: String(session.roundsLost) }),
            ]),
            el('div', {}, [
              'Kills / deaths: ',
              el('b', { text: `${session.kills} / ${session.deaths}` }),
            ]),
          ]),
          el('p', {
            className: 'hint',
            text: 'Click Play Game, then click the screen to lock the mouse. Esc pauses.',
          }),
        );
        break;
      }
      case 'map': {
        const cards = MAP_IDS.map((id) => {
          const def = getMapDefinition(id);
          return el(
            'div',
            {
              className: `card${s.map === id ? ' selected' : ''}`,
              testId: `map-option-${id}`,
              onClick: () => {
                this.cb.onClick();
                this.cb.onSettingsChange({ map: id });
                this.render();
              },
            },
            [
              el('div', { className: `map-thumb ${id}` }),
              el('h3', { text: def.name }),
              el('p', { text: def.description }),
            ],
          );
        });
        this.right.append(
          el('h2', { text: 'Select Map' }),
          el('div', { className: 'map-cards', testId: 'map-options' }, cards),
          back(),
        );
        break;
      }
      case 'bots': {
        const opts = BOT_COUNTS.map((n) =>
          button(
            String(n),
            `bots-option-${n}`,
            () => {
              this.cb.onClick();
              this.cb.onSettingsChange({ botCount: n as BotCount });
              this.render();
            },
            `btn${s.botCount === n ? ' selected' : ''}`,
          ),
        );
        this.right.append(
          el('h2', { text: 'Configure CPU Enemies' }),
          el('p', {
            className: 'hint',
            text: 'Exactly this many independent CPU opponents will spawn.',
          }),
          el('div', { className: 'option-grid', testId: 'bots-options' }, opts),
          back(),
        );
        break;
      }
      case 'difficulty': {
        const cards = DIFFICULTIES.map((d) => {
          const p = DIFFICULTY_PARAMS[d];
          return el(
            'div',
            {
              className: `card${s.difficulty === d ? ' selected' : ''}`,
              testId: `difficulty-option-${d}`,
              onClick: () => {
                this.cb.onClick();
                this.cb.onSettingsChange({ difficulty: d });
                this.render();
              },
            },
            [
              el('h3', { text: cap(d) }),
              el('p', { text: DIFFICULTY_TEXT[d] }),
              el('p', {
                text: `Reaction ${Math.round(p.reactionMin * 1000)}–${Math.round(p.reactionMax * 1000)} ms · aim error ${p.aimErrorDeg}°`,
              }),
            ],
          );
        });
        this.right.append(
          el('h2', { text: 'Select Difficulty' }),
          el('div', { className: 'map-cards', testId: 'difficulty-options' }, cards),
          back(),
        );
        break;
      }
      case 'settings':
        this.right.append(el('h2', { text: 'Settings' }), this.settingsPanel.build(), back());
        break;
      case 'controls': {
        const rows = CONTROLS_HELP.map((c) =>
          el('tr', {}, [el('td', { text: c.action }), el('td', { text: c.binding })]),
        );
        this.right.append(
          el('h2', { text: 'Controls' }),
          el('table', { className: 'kv', testId: 'controls-list' }, rows),
          back(),
        );
        break;
      }
      case 'about':
        this.right.append(
          el('h2', { text: 'About' }),
          el('div', { className: 'summary', testId: 'about-text' }, [
            el('p', {}, [el('b', { text: 'StrikeZone' }), ` — version ${APP_VERSION}`]),
            el('p', {
              text: 'A single-player 3D tactical shooter that runs entirely in your browser: you against autonomous CPU opponents that patrol, hear gunfire, take cover, flank and retreat.',
            }),
            el('p', {
              text: 'All maps, models, textures and sounds are original and generated procedurally at runtime (Three.js geometry, canvas textures and Web Audio synthesis). No third-party game assets are used.',
            }),
            el('p', {
              text: 'Built with TypeScript, Three.js and Vite; hosted on AWS (S3 + CloudFront) via AWS CDK.',
            }),
          ]),
          back(),
        );
        break;
      case 'history': {
        const list = this.cb.getHistory();
        const rows = list.map((h, i) =>
          el('tr', { testId: 'history-entry', attrs: { 'data-index': String(i) } }, [
            el('td', { text: h.result === 'victory' ? 'Victory' : 'Defeat' }),
            el('td', { text: h.map }),
            el('td', { text: `${h.bots} bots` }),
            el('td', { text: cap(h.difficulty) }),
            el('td', { text: `${h.kills} kills` }),
            el('td', { text: h.accuracy }),
          ]),
        );
        this.right.append(
          el('h2', { text: 'Match History' }),
          list.length
            ? el('table', { className: 'kv', testId: 'history-list' }, rows)
            : el('p', {
                className: 'hint',
                testId: 'history-empty',
                text: 'No rounds played yet.',
              }),
          back(),
        );
        break;
      }
    }
  }
}

/** Settings form, reused by the main menu and the pause menu. */
export class SettingsPanel {
  constructor(private readonly cb: Pick<MenuCallbacks, 'onSettingsChange' | 'getSettings'>) {}

  build(): HTMLElement {
    const s = this.cb.getSettings();
    const range = (
      label: string,
      key: 'mouseSensitivity' | 'masterVolume' | 'sfxVolume' | 'fov' | 'roundDuration',
      fmt: (v: number) => string,
    ) => {
      const r = SETTING_RANGES[key];
      const value = el('span', {
        className: 'setting-value',
        testId: `setting-${key}-value`,
        text: fmt(s[key]),
      });
      const input = el('input', {
        testId: `setting-${key}`,
        attrs: {
          type: 'range',
          min: String(r.min),
          max: String(r.max),
          step: String(r.step),
          value: String(s[key]),
        },
      });
      input.addEventListener('input', () => {
        const v = Number(input.value);
        setText(value, fmt(v));
        this.cb.onSettingsChange({ [key]: v } as Partial<GameSettings>);
      });
      return el('div', { className: 'setting-row' }, [el('label', { text: label }), input, value]);
    };
    const quality = el(
      'select',
      { testId: 'setting-graphicsQuality' },
      QUALITY_PRESETS.map((q) => el('option', { text: cap(q), attrs: { value: q } })),
    );
    quality.value = s.graphicsQuality;
    quality.addEventListener('change', () =>
      this.cb.onSettingsChange({
        graphicsQuality: quality.value as GameSettings['graphicsQuality'],
      }),
    );
    return el('div', { testId: 'settings-panel' }, [
      range('Mouse sensitivity', 'mouseSensitivity', (v) => v.toFixed(1)),
      range('Master volume', 'masterVolume', (v) => String(Math.round(v))),
      range('SFX volume', 'sfxVolume', (v) => String(Math.round(v))),
      el('div', { className: 'setting-row' }, [
        el('label', { text: 'Graphics quality' }),
        quality,
        el('span'),
      ]),
      range('Field of view', 'fov', (v) => `${Math.round(v)}°`),
      range('Round duration', 'roundDuration', (v) => formatClock(v)),
    ]);
  }
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
