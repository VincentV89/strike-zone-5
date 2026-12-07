import { AudioEngine } from '../audio/audioEngine';
import { type Settings, browserStorage, loadSettings, saveSettings } from '../config/settings';
import { type Vec3, directionFromYawPitch, vec3, wrapAngle, yawTowards } from '../core/math';
import { EffectsSystem } from '../effects/effects';
import { getMapDefinition } from '../maps';
import { emptyInputFrame } from '../player/inputFrame';
import { InputManager } from '../player/inputManager';
import { InstanceBuffer } from '../render/instanceBuffer';
import { type ViewModelState, writeBotModel, writeViewModel } from '../render/models';
import { Renderer } from '../render/renderer';
import { Hud } from '../ui/hud';
import { MenuUi } from '../ui/menus';
import { appendHistory, loadHistory } from './matchHistory';
import { describeEndReason } from './round';
import { GameSimulation } from './simulation';
import { SessionStats } from './stats';

export type AppState = 'menu' | 'loading' | 'playing' | 'paused' | 'ended';

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/**
 * Browser application shell: owns the renderer, audio, input, menus and HUD, and drives a
 * GameSimulation per round from a requestAnimationFrame loop.
 */
export class GameApp {
  state: AppState = 'menu';
  settings: Settings;
  readonly session = new SessionStats();
  readonly renderer: Renderer;
  readonly audio = new AudioEngine();
  readonly input: InputManager;
  readonly menus: MenuUi;
  readonly hud = new Hud();
  readonly effects = new EffectsSystem(260);
  sim: GameSimulation | null = null;
  readonly testMode: boolean;
  private readonly storage = browserStorage();
  private readonly worldInstances = new InstanceBuffer(512);
  private readonly viewInstances = new InstanceBuffer(32);
  private readonly inputFrame = emptyInputFrame();
  private readonly frozenInput = emptyInputFrame();
  private lastTime = 0;
  private running = false;
  private loadToken = 0;
  private lastCountdownSecond = -1;
  private wasLockedThisRound = false;
  private readonly frameTimes: number[] = [];
  private readonly view: ViewModelState = {
    weapon: 'rifle',
    kick: 0,
    reload: 0,
    draw: 0,
    bobPhase: 0,
    bobAmount: 0,
    muzzleFlash: 0,
    crouchBlend: 0,
  };
  private flashIntensity = 0;
  private readonly flashPosition = vec3();
  private shake = 0;
  private deathCameraDrop = 0;
  private readonly cameraPos = vec3();
  private readonly eye = vec3();

  constructor(
    canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
    options: { testMode?: boolean } = {},
  ) {
    this.testMode = options.testMode ?? false;
    this.settings = loadSettings(this.storage);
    this.renderer = new Renderer(canvas);
    this.renderer.setQuality(this.settings.graphicsQuality);
    this.input = new InputManager(canvas);
    this.input.allowUnlockedInput = this.testMode;
    this.input.sensitivity = this.settings.mouseSensitivity;
    this.menus = new MenuUi(this.settings, {
      onPlay: () => this.startRound(),
      onSettingsChanged: (s) => this.applySettings(s),
      onResume: () => this.resume(),
      onRestart: () => this.startRound(),
      onMainMenu: () => this.returnToMenu(),
      onPlayAgain: () => this.startRound(),
      onInteraction: () => this.audio.unlock(),
    });
    this.menus.playClick = () => this.audio.play('menu');
    this.menus.renderHistory = () => this.menus.setHistory(loadHistory(this.storage));
    uiRoot.append(this.hud.root, this.menus.root);
    this.applySettings(this.settings);

    document.addEventListener('pointerlockchange', () => this.onPointerLockChange());
    document.addEventListener('pointerlockerror', () => console.warn('[input] pointer lock was refused by the browser'));
    canvas.addEventListener('click', () => this.onCanvasClick());
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('resize', () => this.renderer.resize());
    window.addEventListener('keydown', () => this.audio.unlock(), { once: false, passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing' && !this.testMode) this.pause();
    });
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.menus.showMainMenu();
    const loop = (now: number): void => {
      if (!this.running) return;
      try {
        this.frame(now);
      } catch (err) {
        console.error('[app] frame failed', err);
        this.fail(err);
        return;
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  fail(err: unknown): void {
    this.running = false;
    this.input.exitPointerLock();
    this.menus.showError(err instanceof Error ? err.message : String(err));
  }

  // ---------------------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------------------

  applySettings(next: Settings): void {
    const qualityChanged = next.graphicsQuality !== this.settings.graphicsQuality;
    this.settings = next;
    saveSettings(this.storage, next);
    this.input.sensitivity = next.mouseSensitivity;
    this.audio.setVolumes(next.masterVolume, next.sfxVolume);
    if (qualityChanged) {
      this.renderer.setQuality(next.graphicsQuality);
      this.effects.maxParticles = this.renderer.quality.maxParticles;
    }
  }

  // ---------------------------------------------------------------------------------------
  // Round lifecycle
  // ---------------------------------------------------------------------------------------

  async startRound(): Promise<void> {
    const token = ++this.loadToken;
    this.audio.unlock();
    this.disposeRound();
    this.state = 'loading';
    this.hud.setVisible(false);
    if (!this.testMode) this.input.requestPointerLock();
    try {
      const steps: Array<[string, () => void]> = [];
      const map = getMapDefinition(this.settings.map);
      const built: { sim: GameSimulation | null } = { sim: null };
      steps.push(['Building map geometry', () => this.renderer.loadMap(map)]);
      steps.push([
        'Generating navigation and spawning operatives',
        () => {
          built.sim = new GameSimulation({
            map,
            difficulty: this.settings.difficulty,
            botCount: this.settings.botCount,
            roundDuration: this.settings.roundDuration,
          });
        },
      ]);
      steps.push(['Preparing HUD and radar', () => this.hud.setMap(map)]);
      steps.push(['Warming up renderer', () => this.renderOnce(built.sim)]);
      for (let i = 0; i < steps.length; i++) {
        const [label, run] = steps[i]!;
        this.menus.showLoading(i / steps.length, `${label}…`);
        await nextFrame();
        if (token !== this.loadToken) return;
        run();
      }
      this.menus.showLoading(1, 'Ready');
      await nextFrame();
      const sim = built.sim;
      if (token !== this.loadToken || !sim) return;
      this.sim = sim;
      this.wireEvents(sim);
      this.effects.clear();
      this.hud.reset();
      this.lastCountdownSecond = -1;
      this.wasLockedThisRound = this.input.pointerLocked;
      this.deathCameraDrop = 0;
      this.menus.hideAll();
      this.hud.setVisible(true);
      this.input.reset();
      this.input.enabled = true;
      this.state = 'playing';
    } catch (err) {
      console.error('[app] failed to start round', err);
      this.fail(err);
    }
  }

  private renderOnce(sim: GameSimulation | null): void {
    if (!sim) return;
    sim.player.eyePosition(this.cameraPos);
    this.buildFrameInstances(sim);
    this.renderer.render({
      camera: { position: this.cameraPos, yaw: sim.player.yaw, pitch: 0, fovDegrees: this.settings.fov },
      world: this.worldInstances,
      viewModel: this.viewInstances,
      flash: { position: this.flashPosition, intensity: 0 },
    });
  }

  private disposeRound(): void {
    this.sim?.dispose();
    this.sim = null;
    this.input.enabled = false;
  }

  returnToMenu(): void {
    this.loadToken++;
    this.disposeRound();
    this.input.exitPointerLock();
    this.state = 'menu';
    this.hud.setVisible(false);
    this.menus.setSettings(this.settings);
    this.menus.showMainMenu();
  }

  pause(): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.input.enabled = false;
    this.input.reset();
    this.input.exitPointerLock();
    this.menus.showPause(true);
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.menus.showPause(false);
    this.state = 'playing';
    this.input.reset();
    this.input.enabled = true;
    if (!this.testMode) this.input.requestPointerLock();
  }

  private finishRound(sim: GameSimulation): void {
    this.state = 'ended';
    this.input.enabled = false;
    this.input.exitPointerLock();
    const victory = sim.round.outcome === 'victory';
    this.session.record(victory ? 'victory' : 'defeat', sim.stats);
    this.audio.play(victory ? 'victory' : 'defeat');
    appendHistory(this.storage, {
      date: new Date().toISOString(),
      map: sim.map.id,
      difficulty: sim.difficulty,
      bots: sim.botCount,
      outcome: victory ? 'victory' : 'defeat',
      reason: describeEndReason(sim.round.reason),
      kills: sim.stats.kills,
      headshots: sim.stats.headshots,
      accuracy: Math.round(sim.stats.accuracy * 10) / 10,
      duration: Math.round(sim.stats.duration),
    });
    this.menus.showEnd({
      victory,
      reason: describeEndReason(sim.round.reason),
      kills: sim.stats.kills,
      headshots: sim.stats.headshots,
      accuracy: sim.stats.accuracy,
      shotsFired: sim.stats.shotsFired,
      shotsHit: sim.stats.shotsHit,
      damageDealt: sim.stats.damageDealt,
      damageReceived: sim.stats.damageReceived,
      duration: sim.stats.duration,
      roundsWon: this.session.roundsWon,
      roundsLost: this.session.roundsLost,
      deaths: sim.stats.deaths,
      enemiesRemaining: sim.botsRemaining,
    });
  }

  private wireEvents(sim: GameSimulation): void {
    const ev = sim.events;
    ev.on('shot', (e) => {
      if (e.shooterId === sim.player.id) {
        if (e.weapon !== 'bot') this.audio.playWeapon(e.weapon);
        this.view.kick = 1;
        this.view.muzzleFlash = 0.05;
        const dir = directionFromYawPitch(vec3(), sim.player.yaw, sim.player.viewPitch);
        this.flashPosition.x = e.origin.x + dir.x * 0.9;
        this.flashPosition.y = e.origin.y + dir.y * 0.9 - 0.1;
        this.flashPosition.z = e.origin.z + dir.z * 0.9;
        this.flashIntensity = 2.2;
        const muzzle = { x: e.origin.x + dir.x * 0.6, y: e.origin.y - 0.12, z: e.origin.z + dir.z * 0.6 };
        this.effects.tracer(muzzle, e.end);
      } else {
        this.audio.play('botShot', e.origin, 0.9);
        this.effects.tracer(e.origin, e.end);
      }
      if (e.hitWorld) this.effects.impact(e.end, e.normal);
    });
    ev.on('botHit', (e) => {
      this.hud.showHitmarker(e.killed ? 'kill' : e.part === 'head' ? 'headshot' : 'hit');
      this.audio.play(e.part === 'head' ? 'headshot' : 'hit');
      this.effects.bloodHit(e.point, e.part === 'head');
    });
    ev.on('botKilled', (e) => {
      this.hud.addKill('You', e.botName, e.headshot, true);
      const bot = sim.botManager.byId(e.botId);
      this.audio.play('kill');
      if (bot) this.audio.play('enemyDeath', bot.position, 0.8);
    });
    ev.on('playerDamaged', (e) => {
      const rel = wrapAngle(yawTowards(sim.player.position, e.from) - sim.player.yaw);
      this.hud.showDamage(rel, e.amount);
      this.audio.play('playerHurt', undefined, 0.7);
      this.shake = 0.18;
    });
    ev.on('playerKilled', (e) => this.hud.addKill(e.botName, 'You', false, true));
    ev.on('reloadStarted', () => this.audio.play('reload'));
    ev.on('weaponSwitched', () => this.audio.play('switch'));
    ev.on('dryFire', () => this.audio.play('dryFire'));
    ev.on('playerJumped', () => this.audio.play('jump', undefined, 0.6));
    ev.on('footstep', (e) => {
      if (e.isPlayer) {
        if (e.loudness > 0) this.audio.play('footstep', undefined, 0.25 + e.loudness * 0.35);
      } else {
        this.audio.play('footstep', { x: e.position.x, y: e.position.y + 0.1, z: e.position.z }, 0.8);
      }
    });
  }

  // ---------------------------------------------------------------------------------------
  // Input / pointer lock
  // ---------------------------------------------------------------------------------------

  private onPointerLockChange(): void {
    if (this.input.pointerLocked) {
      this.wasLockedThisRound = true;
      return;
    }
    // Lock released (Esc or focus loss) during a round: open the pause menu.
    if (this.state === 'playing' && this.wasLockedThisRound && !this.testMode) this.pause();
  }

  private onCanvasClick(): void {
    this.audio.unlock();
    if (this.state === 'playing' && !this.input.pointerLocked && !this.testMode) this.input.requestPointerLock();
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.code !== 'Escape' && e.code !== 'KeyP') return;
    if (this.state === 'playing' && (e.code === 'KeyP' || !this.input.pointerLocked)) {
      this.pause();
    } else if (this.state === 'paused' && e.code === 'KeyP') {
      this.resume();
    }
  }

  // ---------------------------------------------------------------------------------------
  // Frame
  // ---------------------------------------------------------------------------------------

  /** True when gameplay input can be captured (pointer locked, or automated test mode). */
  get hasControl(): boolean {
    return this.input.pointerLocked || this.testMode;
  }

  private frame(now: number): void {
    const rawDt = Math.min(0.1, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    if (rawDt > 0) {
      this.frameTimes.push(rawDt * 1000);
      if (this.frameTimes.length > 240) this.frameTimes.shift();
    }
    const sim = this.sim;
    if (!sim || (this.state !== 'playing' && this.state !== 'paused' && this.state !== 'ended')) return;

    const stepping = this.state === 'ended' || (this.state === 'playing' && this.hasControl);
    if (stepping) {
      const scoped = sim.player.scoped && sim.player.inventory.current.def.scopedFov !== undefined;
      this.input.sensitivity = this.settings.mouseSensitivity * (scoped ? 0.35 : 1);
      const input = this.state === 'playing' ? this.input.sample(this.inputFrame) : this.frozenInput;
      sim.step(rawDt, input);
      this.effects.update(rawDt);
      this.updateCountdownAudio(sim);
      if (this.state === 'playing' && sim.readyForEndScreen) this.finishRound(sim);
    }

    this.updateViewModelState(sim, stepping ? rawDt : 0);
    this.updateCamera(sim, stepping ? rawDt : 0);
    this.buildFrameInstances(sim);
    const scopedFov = sim.player.scoped ? sim.player.inventory.current.def.scopedFov : undefined;
    this.renderer.render({
      camera: { position: this.cameraPos, yaw: sim.player.yaw, pitch: sim.player.viewPitch, fovDegrees: scopedFov ?? this.settings.fov },
      world: this.worldInstances,
      viewModel: this.viewInstances,
      flash: { position: this.flashPosition, intensity: this.flashIntensity },
    });
    this.audio.setListener(this.cameraPos, sim.player.yaw);
    this.updateHud(sim, rawDt);
  }

  private updateCountdownAudio(sim: GameSimulation): void {
    if (sim.round.phase !== 'countdown') return;
    const second = Math.ceil(sim.round.countdownRemaining);
    if (second !== this.lastCountdownSecond) {
      this.lastCountdownSecond = second;
      if (second > 0) this.audio.play('countdown');
    }
  }

  private updateViewModelState(sim: GameSimulation, dt: number): void {
    const p = sim.player;
    const inv = p.inventory;
    const v = this.view;
    v.weapon = inv.currentId;
    v.kick = Math.max(0, v.kick - dt * 9);
    v.muzzleFlash = Math.max(0, v.muzzleFlash - dt);
    v.reload = inv.current.reloadProgress;
    v.draw = inv.drawing ? inv.drawRemaining / inv.current.def.drawTime : 0;
    v.bobPhase += p.horizontalSpeed * dt * 1.7;
    v.bobAmount = p.body.onGround ? Math.min(1, p.horizontalSpeed / 5) : 0.2;
    v.crouchBlend = p.crouchBlend;
    this.flashIntensity = Math.max(0, this.flashIntensity - dt * 40);
  }

  private updateCamera(sim: GameSimulation, dt: number): void {
    const p = sim.player;
    p.eyePosition(this.cameraPos);
    if (!p.alive) {
      this.deathCameraDrop = Math.min(1, this.deathCameraDrop + dt * 1.5);
      this.cameraPos.y -= (p.eyeHeight - 0.35) * this.deathCameraDrop;
    }
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      const a = this.shake * 0.25;
      this.cameraPos.x += (Math.random() - 0.5) * a;
      this.cameraPos.y += (Math.random() - 0.5) * a;
    }
  }

  private buildFrameInstances(sim: GameSimulation): void {
    this.worldInstances.clear();
    this.viewInstances.clear();
    const eye = sim.player.eyePosition(this.eye);
    const detail = this.renderer.quality.botDetailDistance;
    for (const bot of sim.bots) writeBotModel(this.worldInstances, bot, eye, detail);
    this.effects.write(this.worldInstances);
    if (sim.player.alive && !sim.player.scoped) {
      writeViewModel(this.viewInstances, this.view, this.cameraPos, sim.player.yaw, sim.player.viewPitch);
    }
  }

  private updateHud(sim: GameSimulation, dt: number): void {
    const p = sim.player;
    const w = p.inventory.current;
    const spreadRad = w.currentSpread(p.horizontalSpeed > 1, p.scoped, p.crouching);
    const fov = (this.settings.fov * Math.PI) / 180;
    const gap = 4 + (spreadRad / Math.tan(fov / 2)) * (window.innerHeight / 2);
    const enemies: Vec3[] = [];
    for (const bot of sim.bots) if (bot.alive && sim.isBotRevealed(bot.id)) enemies.push(bot.position);
    this.hud.update(dt, {
      health: p.health,
      armor: p.armor,
      weaponName: w.def.name,
      weaponSlot: w.def.slot,
      magazine: w.magazine,
      reserve: w.reserve,
      reloading: w.reloading,
      reloadProgress: w.reloadProgress,
      enemiesRemaining: sim.botsRemaining,
      enemiesTotal: sim.botCount,
      kills: sim.stats.kills,
      timeRemaining: sim.round.timeRemaining,
      crosshairGap: gap,
      scoped: p.scoped,
      countdown: sim.round.phase === 'countdown' ? sim.round.countdownRemaining : null,
      playerX: p.position.x,
      playerZ: p.position.z,
      yaw: p.yaw,
      radarEnemies: enemies,
      showClickPrompt: this.state === 'playing' && !this.hasControl,
    });
  }

  /** Median frame time-derived FPS over the recent window (for automated performance checks). */
  get medianFps(): number {
    if (this.frameTimes.length === 0) return 0;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    return median > 0 ? 1000 / median : 0;
  }

  get maxFrameTimeMs(): number {
    return this.frameTimes.length ? Math.max(...this.frameTimes) : 0;
  }
}
