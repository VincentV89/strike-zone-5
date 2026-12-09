import type { RoundOutcome } from '../round/roundRules';
import { formatAccuracy, formatClock, type RoundStats, type SessionStats } from '../stats/stats';
import { button, el, setText, show } from './dom';

export class LoadingScreen {
  readonly root: HTMLDivElement;
  private readonly fill = el('div', { className: 'progress-fill' });
  private readonly bar = el(
    'div',
    {
      className: 'progress',
      testId: 'loading-progress',
      attrs: {
        role: 'progressbar',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-valuenow': '0',
      },
    },
    [this.fill],
  );
  private readonly step = el('div', { className: 'loading-step', testId: 'loading-step' });
  private readonly title = el('h2', { testId: 'loading-title', text: 'Deploying…' });
  /** Every progress value shown, for monotonicity checks. */
  readonly history: number[] = [];

  constructor() {
    this.root = el('div', { className: 'screen loading-screen', testId: 'loading-screen' }, [
      this.title,
      this.bar,
      this.step,
    ]);
  }

  setVisible(v: boolean, mapName = ''): void {
    show(this.root, v);
    if (v) {
      this.history.length = 0;
      setText(this.title, `Deploying to ${mapName}…`);
      this.setProgress(0, 'Preparing');
    }
  }

  setProgress(pct: number, label: string): void {
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    this.fill.style.width = `${p}%`;
    this.bar.setAttribute('aria-valuenow', String(p));
    setText(this.step, `${label} — ${p}%`);
    this.history.push(p);
  }
}

export interface PauseCallbacks {
  onResume(): void;
  onRestart(): void;
  onSettings(): void;
  onMainMenu(): void;
}

export class PauseMenu {
  readonly root: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly main: HTMLElement[];

  constructor(cb: PauseCallbacks) {
    this.main = [
      el('h2', { text: 'Paused' }),
      button('Resume', 'pause-resume', cb.onResume, 'btn primary'),
      button('Restart Round', 'pause-restart', cb.onRestart),
      button('Settings', 'pause-settings', cb.onSettings),
      button('Main Menu', 'pause-main-menu', cb.onMainMenu),
    ];
    this.body = el('div', { className: 'overlay-box' }, this.main);
    this.root = el('div', { className: 'screen overlay', testId: 'pause-menu' }, [this.body]);
  }

  setVisible(v: boolean): void {
    show(this.root, v);
    if (v) this.body.replaceChildren(...this.main);
  }

  showSettings(panel: HTMLElement, onBack: () => void): void {
    this.body.replaceChildren(
      el('h2', { text: 'Settings' }),
      panel,
      button(
        'Back',
        'pause-settings-back',
        () => {
          this.body.replaceChildren(...this.main);
          onBack();
        },
        'btn small',
      ),
    );
  }
}

export interface ResultsCallbacks {
  onPlayAgain(): void;
  onMainMenu(): void;
}

export class ResultsScreen {
  readonly root: HTMLDivElement;
  private readonly title = el('h2', { className: 'results-title', testId: 'results-title' });
  private readonly reason = el('div', { className: 'hint', testId: 'results-reason' });
  private readonly table = el('table', { className: 'kv', testId: 'results-stats' });

  constructor(cb: ResultsCallbacks) {
    this.root = el('div', { className: 'screen overlay', testId: 'results-screen' }, [
      el('div', { className: 'overlay-box' }, [
        this.title,
        this.reason,
        this.table,
        el('div', { className: 'panel-actions' }, [
          button('Play Again', 'results-play-again', cb.onPlayAgain, 'btn primary'),
          button('Main Menu', 'results-main-menu', cb.onMainMenu),
        ]),
      ]),
    ]);
  }

  setVisible(v: boolean): void {
    show(this.root, v);
  }

  render(outcome: RoundOutcome, stats: RoundStats, session: SessionStats): void {
    const victory = outcome.result === 'victory';
    setText(this.title, victory ? 'Victory' : 'Defeat');
    this.title.classList.toggle('victory', victory);
    this.title.classList.toggle('defeat', !victory);
    setText(this.reason, outcome.reason);
    const rows: [string, string, string][] = [
      ['Kills', String(stats.kills), 'results-kills'],
      ['Headshots', String(stats.headshots), 'results-headshots'],
      ['Accuracy', formatAccuracy(stats), 'results-accuracy'],
      ['Shots fired / hit', `${stats.shotsFired} / ${stats.shotsHit}`, 'results-shots'],
      ['Damage dealt', String(stats.damageDealt), 'results-damage'],
      ['Damage received', String(stats.damageReceived), 'results-damage-received'],
      ['Enemies remaining', String(stats.remainingEnemies), 'results-remaining'],
      ['Round duration', formatClock(stats.durationSeconds), 'results-duration'],
      ['Session (won / lost)', `${session.roundsWon} / ${session.roundsLost}`, 'results-session'],
    ];
    this.table.replaceChildren(
      ...rows.map(([k, v, id]) =>
        el('tr', {}, [el('td', { text: k }), el('td', { testId: id, text: v })]),
      ),
    );
  }
}

export class ClickToPlay {
  readonly root: HTMLDivElement;
  private readonly message = el('p', {
    className: 'hint',
    testId: 'click-to-play-message',
    text: 'Click to lock the mouse and start.',
  });

  constructor(onClick: () => void) {
    this.root = el(
      'div',
      {
        className: 'screen overlay click-to-play',
        testId: 'click-to-play',
        onClick: () => onClick(),
      },
      [
        el('div', { className: 'overlay-box' }, [
          el('h2', { text: 'Ready' }),
          button('Click to Deploy', 'click-to-play-button', () => undefined, 'btn primary'),
          this.message,
        ]),
      ],
    );
  }

  setVisible(v: boolean, message?: string): void {
    show(this.root, v);
    if (message) setText(this.message, message);
  }
}

export function unsupportedScreen(reason: string): HTMLDivElement {
  const root = el(
    'div',
    { className: 'screen unsupported visible', testId: 'unsupported-browser' },
    [
      el('div', {}, [
        el('h1', { className: 'brand' }, ['STRIKE', el('span', { text: 'ZONE' })]),
        el('h2', { text: 'Your browser cannot run StrikeZone' }),
        el('p', { text: reason }),
        el('p', {
          className: 'hint',
          text: 'Please use a current desktop version of Chrome, Edge or Firefox with hardware acceleration (WebGL 2) enabled.',
        }),
      ]),
    ],
  );
  return root;
}
