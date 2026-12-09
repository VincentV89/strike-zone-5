import { AudioEngine } from '../audio/audioEngine';
import { distance } from '../core/math';
import { getMapDefinition, MAP_NAMES } from '../maps/index';
import { KEY_BINDINGS } from '../player/inputState';
import { GameRenderer } from '../render/gameRenderer';
import {
  loadSettings,
  saveSettings,
  sanitizeSettings,
  type GameSettings,
  type KeyValueStorage,
} from '../settings/settings';
import { appendHistory, formatAccuracy, loadHistory, type MatchHistoryEntry } from '../stats/stats';
import { Hud } from '../ui/hud';
import { MainMenu } from '../ui/menu';
import { ClickToPlay, LoadingScreen, PauseMenu, ResultsScreen } from '../ui/overlays';
import { WEAPONS } from '../weapons/weaponDefs';
import { FIXED_DT, Simulation, type RoundConfig } from './simulation';

export type AppScreen = 'menu' | 'loading' | 'ready' | 'playing' | 'paused' | 'results';

const GAME_KEYS = new Set<string>(Object.values(KEY_BINDINGS).flat());
const MAX_STEPS_PER_FRAME = 8;
/**
 * The loading screen stays up at least this long (ms). A cached map can load in a few frames;
 * without a floor the screen flashes past faster than a player (or a test) can see it.
 */
const MIN_LOADING_SCREEN_MS = 800;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    // rAF is throttled in background tabs; a timeout keeps loading moving regardless.
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    requestAnimationFrame(finish);
    setTimeout(finish, 50);
  });
}

/**
 * Browser application shell: owns the simulation, renderer, audio and UI, drives the frame
 * loop, and maps DOM input / pointer lock onto the game's screen flow.
 */
export class App {
  readonly sim = new Simulation();
  readonly audio = new AudioEngine();
  readonly renderer: GameRenderer;
  readonly hud = new Hud();
  readonly loading = new LoadingScreen();
  readonly menu: MainMenu;
  readonly pause: PauseMenu;
  readonly results: ResultsScreen;
  readonly clickToPlay: ClickToPlay;
  settings: GameSettings;
  history: MatchHistoryEntry[];
  screen: AppScreen = 'menu';
  /** True while the pointer is locked (or virtually locked by the test hook). */
  pointerLocked = false;
  virtualPointerLock = false;
  pointerLockErrors = 0;
  private loadToken = 0;
  private lastFrame = 0;
  private accumulator = 0;
  private lastCountdown = 0;
  private scoreboardHeld = false;
  private resultsTimer: number | null = null;
  readonly frameTimes: number[] = [];
  roundsStarted = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
    private readonly storage: KeyValueStorage | null,
    readonly testMode: boolean,
  ) {
    this.settings = loadSettings(storage);
    this.history = loadHistory(storage);
    this.renderer = new GameRenderer(canvas, this.settings.graphicsQuality);
    this.menu = new MainMenu({
      onPlay: () => void this.startFromMenu(),
      onSettingsChange: (patch) => this.updateSettings(patch),
      onResetStats: () => this.sim.resetSession(),
      onClick: () => this.audio.play('click'),
      getSettings: () => this.settings,
      getSession: () => this.sim.session,
      getHistory: () => this.history,
    });
    this.pause = new PauseMenu({
      onResume: () => this.resume(),
      onRestart: () => void this.restartRound(),
      onSettings: () =>
        this.pause.showSettings(this.menu.settingsPanel.build(), () => {
          /* back to pause menu */
        }),
      onMainMenu: () => this.toMainMenu(),
    });
    this.results = new ResultsScreen({
      onPlayAgain: () => void this.restartRound(),
      onMainMenu: () => this.toMainMenu(),
    });
    this.clickToPlay = new ClickToPlay(() => this.requestPointerLock());
    uiRoot.append(
      this.hud.root,
      this.menu.root,
      this.loading.root,
      this.clickToPlay.root,
      this.pause.root,
      this.results.root,
    );
    this.applySettings();
    this.bindSimEvents();
    this.bindDom();
    this.setScreen('menu');
  }

  start(): void {
    this.lastFrame = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  // ---------------------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------------------

  updateSettings(patch: Partial<GameSettings>): void {
    this.settings = sanitizeSettings({ ...this.settings, ...patch });
    saveSettings(this.storage, this.settings);
    this.applySettings();
  }

  private applySettings(): void {
    const s = this.settings;
    this.sim.sensitivity = s.mouseSensitivity;
    this.renderer.fovSetting = s.fov;
    this.renderer.setQuality(s.graphicsQuality);
    this.audio.setVolumes(s.masterVolume, s.sfxVolume);
  }

  roundConfig(): RoundConfig {
    const s = this.settings;
    return {
      map: s.map,
      botCount: s.botCount,
      difficulty: s.difficulty,
      roundDuration: s.roundDuration,
    };
  }

  // ---------------------------------------------------------------------------------------
  // Screen flow
  // ---------------------------------------------------------------------------------------

  private setScreen(screen: AppScreen): void {
    this.screen = screen;
    this.menu.setVisible(screen === 'menu');
    this.loading.root.classList.toggle('visible', screen === 'loading');
    this.hud.setVisible(
      screen === 'playing' || screen === 'paused' || screen === 'ready' || screen === 'results',
    );
    this.clickToPlay.setVisible(screen === 'ready');
    this.pause.setVisible(screen === 'paused');
    this.results.setVisible(screen === 'results');
    this.canvas.style.visibility = screen === 'menu' || screen === 'loading' ? 'hidden' : 'visible';
    document.body.dataset.screen = screen;
  }

  async startFromMenu(): Promise<void> {
    this.audio.unlock();
    await this.loadAndStart(this.roundConfig());
  }

  /**
   * Loading pipeline with real progress: collision + navigation, render scene, bots, shaders,
   * audio. Combat (the countdown) cannot begin until every step has reported ready.
   */
  async loadAndStart(config: RoundConfig, seed?: number): Promise<void> {
    const token = ++this.loadToken;
    this.clearResultsTimer();
    const def = getMapDefinition(config.map);
    const shownAt = performance.now();
    this.loading.setVisible(true, def.name);
    this.setScreen('loading');
    const step = async (pct: number, label: string, work: () => void) => {
      this.loading.setProgress(pct, label);
      await nextFrame();
      if (token !== this.loadToken) throw new LoadCancelled();
      work();
    };
    try {
      await step(5, 'Building collision world and navigation mesh', () =>
        this.sim.loadMap(config.map),
      );
      await step(40, 'Generating textures and level geometry', () => {
        this.renderer.loadMap(def);
        this.hud.radar.setMap(def);
      });
      await step(70, 'Spawning CPU enemies', () => {
        this.sim.startRound(config, seed ?? Math.floor(Math.random() * 1e9));
        this.sim.paused = true;
        this.renderer.attach(this.sim);
        this.hud.reset();
      });
      await step(85, 'Compiling shaders', () => this.renderer.warmUp());
      await step(95, 'Initialising audio', () => this.applySettings());
      this.loading.setProgress(100, 'Ready');
      await nextFrame();
      await delay(MIN_LOADING_SCREEN_MS - (performance.now() - shownAt));
      if (token !== this.loadToken) return;
    } catch (err) {
      if (err instanceof LoadCancelled) return;
      console.error('[StrikeZone] failed to load the round', err);
      this.setScreen('menu');
      return;
    }
    this.beginRoundSampling();
    this.enterReady();
  }

  /** Counts the round and restarts frame-time sampling so FPS stats describe this round only. */
  private beginRoundSampling(): void {
    this.roundsStarted++;
    this.lastCountdown = 0;
    this.frameTimes.length = 0;
  }

  private enterReady(): void {
    this.sim.paused = true;
    if (this.pointerLocked) {
      this.setScreen('playing');
      this.sim.paused = false;
    } else {
      this.setScreen('ready');
    }
  }

  async restartRound(): Promise<void> {
    this.audio.unlock();
    this.clearResultsTimer();
    const config = this.roundConfig();
    // Same map already built → quick restart without the full loading pipeline.
    if (this.sim.runtime && this.sim.runtime.def.id === config.map) {
      this.sim.startRound(config, Math.floor(Math.random() * 1e9));
      this.renderer.attach(this.sim);
      this.hud.reset();
      this.beginRoundSampling();
      this.requestPointerLock();
      this.enterReady();
      return;
    }
    await this.loadAndStart(config);
  }

  pauseGame(): void {
    if (this.screen !== 'playing') return;
    this.sim.paused = true;
    this.sim.input.releaseAll();
    this.scoreboardHeld = false;
    this.hud.setScoreboard(false, this.sim);
    this.setScreen('paused');
  }

  resume(): void {
    if (this.screen !== 'paused' && this.screen !== 'ready') return;
    this.audio.unlock();
    this.requestPointerLock();
  }

  toMainMenu(): void {
    this.loadToken++;
    this.clearResultsTimer();
    this.sim.abandonRound();
    this.releasePointerLock();
    this.setScreen('menu');
  }

  private clearResultsTimer(): void {
    if (this.resultsTimer !== null) {
      clearTimeout(this.resultsTimer);
      this.resultsTimer = null;
    }
  }

  // ---------------------------------------------------------------------------------------
  // Pointer lock
  // ---------------------------------------------------------------------------------------

  requestPointerLock(): void {
    this.audio.unlock();
    if (this.virtualPointerLock) {
      this.onPointerLockChange(true);
      return;
    }
    if (document.pointerLockElement === this.canvas) {
      this.onPointerLockChange(true);
      return;
    }
    try {
      const result = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (result && typeof result.catch === 'function')
        result.catch(() => this.onPointerLockError());
    } catch {
      this.onPointerLockError();
    }
  }

  releasePointerLock(): void {
    if (this.virtualPointerLock) {
      this.pointerLocked = false;
      return;
    }
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** Single entry point for lock changes (real `pointerlockchange` and the test hook). */
  onPointerLockChange(locked: boolean): void {
    this.pointerLocked = locked;
    if (locked) {
      if (this.screen === 'ready' || this.screen === 'paused') {
        this.setScreen('playing');
        this.sim.paused = false;
        this.lastFrame = performance.now();
        this.accumulator = 0;
      }
    } else {
      this.sim.input.releaseAll();
      if (this.screen === 'playing') this.pauseGame();
    }
  }

  private onPointerLockError(): void {
    this.pointerLockErrors++;
    if (this.screen === 'ready' || this.screen === 'paused') {
      this.clickToPlay.setVisible(true, 'The browser blocked mouse capture. Click again to retry.');
    }
  }

  // ---------------------------------------------------------------------------------------
  // Input
  // ---------------------------------------------------------------------------------------

  private get acceptingGameInput(): boolean {
    return this.screen === 'playing' && this.pointerLocked;
  }

  private bindDom(): void {
    const input = this.sim.input;
    document.addEventListener('pointerlockchange', () => {
      if (this.virtualPointerLock) return;
      this.onPointerLockChange(document.pointerLockElement === this.canvas);
    });
    document.addEventListener('pointerlockerror', () => this.onPointerLockError());
    window.addEventListener('keydown', (e) => {
      this.audio.unlock();
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (this.screen === 'playing') {
          e.preventDefault();
          if (this.virtualPointerLock || e.code === 'KeyP') {
            this.releasePointerLock();
            this.onPointerLockChange(false);
          }
        }
        return;
      }
      if (!this.acceptingGameInput) return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (e.code === 'Tab') {
        this.scoreboardHeld = true;
        this.hud.setScoreboard(true, this.sim);
        return;
      }
      input.keyDown(e.code);
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Tab') {
        this.scoreboardHeld = false;
        this.hud.setScoreboard(false, this.sim);
      }
      input.keyUp(e.code);
    });
    document.addEventListener('mousemove', (e) => {
      if (
        this.acceptingGameInput ||
        (this.screen === 'playing' && this.sim.phase === 'countdown')
      ) {
        input.mouseMove(e.movementX || 0, e.movementY || 0);
      }
    });
    document.addEventListener('mousedown', (e) => {
      this.audio.unlock();
      if (this.acceptingGameInput) {
        e.preventDefault();
        input.mouseButton(e.button, true);
      }
    });
    document.addEventListener('mouseup', (e) => input.mouseButton(e.button, false));
    document.addEventListener(
      'wheel',
      (e) => {
        if (this.acceptingGameInput) input.wheelScroll(e.deltaY);
      },
      { passive: true },
    );
    document.addEventListener('contextmenu', (e) => {
      if (this.screen === 'playing') e.preventDefault();
    });
    this.canvas.addEventListener('click', () => {
      if (this.screen === 'ready' || (this.screen === 'playing' && !this.pointerLocked))
        this.requestPointerLock();
    });
    window.addEventListener('blur', () => {
      input.releaseAll();
      if (this.screen === 'playing' && !this.testMode) {
        this.releasePointerLock();
        this.onPointerLockChange(false);
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.screen === 'playing') {
        this.releasePointerLock();
        this.onPointerLockChange(false);
      }
    });
    window.addEventListener('resize', () => this.renderer.resize());
  }

  // ---------------------------------------------------------------------------------------
  // Simulation → presentation wiring
  // ---------------------------------------------------------------------------------------

  private bindSimEvents(): void {
    const ev = this.sim.events;
    const audio = this.audio;
    const near = (p: { x: number; y: number; z: number }, r: number) =>
      distance(p, this.sim.player.position) < r;
    ev.on('playerShot', (e) => audio.playWeaponFire(e.weapon));
    ev.on('weapon', (e) => {
      if (e.type === 'dryFire') audio.play('dry-fire');
      else if (e.type === 'reloadStart') audio.play('reload', { duration: e.duration });
      else if (e.type === 'switch') audio.play('switch');
    });
    ev.on('hitMarker', (e) => {
      this.hud.showHitMarker(e.headshot);
      audio.play(e.headshot ? 'headshot' : 'hit');
    });
    ev.on('kill', (e) => {
      this.hud.addKill(e.victim, e.headshot, WEAPONS[e.weapon].name.split(' ')[0] ?? e.weapon);
      const bot = this.sim.ai.bots.find((b) => b.id === e.victimId);
      audio.play('enemy-death', bot ? { pos: { ...bot.eye } } : {});
      audio.play('kill', { volume: 0.7 });
    });
    ev.on('playerDamaged', (e) => {
      this.hud.showDamage(e.from);
      audio.play('hurt');
    });
    ev.on('botShot', (e) => audio.play('bot-fire', { pos: e.origin }));
    ev.on('botReload', (e) => {
      if (near(e.pos, 25)) audio.play('reload', { pos: e.pos, volume: 0.5, duration: 2.5 });
    });
    ev.on('footstep', (e) => {
      if (e.source === 'player') audio.play('footstep', { sprint: e.sprinting });
      else if (near(e.pos, 22)) audio.play('bot-footstep', { pos: e.pos, volume: 0.6 });
    });
    ev.on('jump', () => audio.play('jump'));
    ev.on('land', () => audio.play('land'));
    ev.on('roundEnded', (e) => {
      audio.play(e.outcome.result === 'victory' ? 'victory' : 'defeat');
      this.history = appendHistory(this.storage, {
        timestamp: new Date().toISOString(),
        result: e.outcome.result,
        reason: e.outcome.reason,
        map: MAP_NAMES[e.config.map],
        bots: e.config.botCount,
        difficulty: e.config.difficulty,
        kills: e.stats.kills,
        accuracy: formatAccuracy(e.stats),
        durationSeconds: Math.round(e.stats.durationSeconds),
      });
      this.results.render(e.outcome, e.stats, this.sim.session);
      // Let the final moment (death reaction) show briefly before the results screen.
      this.clearResultsTimer();
      this.resultsTimer = window.setTimeout(
        () => {
          this.resultsTimer = null;
          if (this.sim.phase !== 'ended') return;
          this.releasePointerLock();
          this.setScreen('results');
        },
        this.testMode ? 300 : 1200,
      );
    });
  }

  // ---------------------------------------------------------------------------------------
  // Frame loop
  // ---------------------------------------------------------------------------------------

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const realDt = Math.min(0.25, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    try {
      this.tick(realDt);
    } catch (err) {
      console.error('[StrikeZone] frame failed', err);
    }
  }

  private tick(realDt: number): void {
    const simRunning = this.screen === 'playing' && !this.sim.paused;
    if (simRunning) {
      this.accumulator += realDt;
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
        this.sim.step(FIXED_DT);
        this.accumulator -= FIXED_DT;
        steps++;
      }
      if (steps >= MAX_STEPS_PER_FRAME) this.accumulator = 0;
      this.frameTimes.push(realDt * 1000);
      if (this.frameTimes.length > 3600) this.frameTimes.shift();
      // Countdown beeps.
      if (this.sim.phase === 'countdown') {
        const n = Math.ceil(this.sim.clock.countdownRemaining);
        if (n !== this.lastCountdown) {
          this.lastCountdown = n;
          this.audio.play('countdown');
        }
      }
    }
    const inRound =
      this.screen === 'playing' ||
      this.screen === 'paused' ||
      this.screen === 'ready' ||
      this.screen === 'results';
    if (inRound && this.sim.runtime) {
      const eye = this.sim.player.eyePosition;
      this.audio.updateListener(eye, this.sim.player.yaw);
      this.renderer.render(this.sim, simRunning ? realDt : 0);
      this.hud.update(this.sim, realDt);
      if (this.scoreboardHeld) this.hud.setScoreboard(true, this.sim);
    }
  }
}

class LoadCancelled extends Error {
  constructor() {
    super('load cancelled');
  }
}
