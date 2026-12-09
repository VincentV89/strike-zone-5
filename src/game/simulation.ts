import {
  DEG,
  directionFromAngles,
  distance,
  perturbDirection,
  wrapAngle,
  yawTowards,
  type Vec3,
} from '../core/math';
import { EventBus } from '../core/events';
import { Rng } from '../core/rng';
import { AIDirector, type AIPlayerView, type TransitionLogEntry } from '../ai/aiDirector';
import type { Bot, BotStateName } from '../ai/bot';
import { BOT_WEAPON, DIFFICULTY_PARAMS } from '../ai/difficulty';
import { applyDamage, MAX_ARMOR, MAX_HEALTH } from '../combat/damage';
import { computeHitboxes, type CharacterHitboxes, type HitPart } from '../combat/hitboxes';
import { resolveHitscan, type ShotResult } from '../combat/hitscan';
import { getMapDefinition, type MapId } from '../maps/index';
import { buildMapRuntime, type MapRuntime } from '../maps/runtime';
import { PlayerController, type MoveIntent } from '../player/playerController';
import { InputState, KEY_BINDINGS } from '../player/inputState';
import {
  evaluateOutcome,
  RoundClock,
  type RoundOutcome,
  type RoundPhase,
} from '../round/roundRules';
import type { BotCount, Difficulty } from '../settings/settings';
import {
  accuracyPercent,
  createRoundStats,
  createSessionStats,
  recordRoundInSession,
  type RoundStats,
  type SessionStats,
} from '../stats/stats';
import { WEAPONS, type WeaponId } from '../weapons/weaponDefs';
import { cycleWeapon, WeaponSystem, type WeaponEvent } from '../weapons/weaponSystem';

export const FIXED_DT = 1 / 60;

export interface RoundConfig {
  map: MapId;
  botCount: BotCount | number;
  difficulty: Difficulty;
  roundDuration: number;
}

export interface SimEvents {
  playerShot: { weapon: WeaponId; origin: Vec3; dir: Vec3; result: ShotResult };
  botShot: { botId: string; origin: Vec3; dir: Vec3; result: ShotResult; hitPlayer: boolean };
  botHit: { botId: string; part: HitPart; damage: number; killed: boolean; point: Vec3 };
  hitMarker: { headshot: boolean; kill: boolean };
  playerDamaged: { amount: number; from: Vec3; health: number; armor: number };
  kill: { victim: string; victimId: string; headshot: boolean; weapon: WeaponId };
  playerDied: Record<string, never>;
  weapon: WeaponEvent;
  footstep: { pos: Vec3; sprinting: boolean; source: 'player' | 'bot'; botId?: string };
  botReload: { botId: string; pos: Vec3 };
  jump: Record<string, never>;
  land: { impact: number };
  phase: { phase: RoundPhase };
  roundEnded: { outcome: RoundOutcome; stats: RoundStats; config: RoundConfig };
}

export interface PlayerVitals {
  health: number;
  armor: number;
  alive: boolean;
}

/**
 * Headless game simulation: player, weapons, bots, round loop and statistics. Contains no
 * rendering, DOM or audio code so it runs unchanged in Node for unit/integration tests.
 * Presentation layers subscribe to {@link Simulation.events}.
 */
export class Simulation {
  readonly events = new EventBus<SimEvents>();
  readonly rng = new Rng(1);
  readonly input = new InputState();
  readonly weapons: WeaponSystem;
  readonly vitals: PlayerVitals = { health: MAX_HEALTH, armor: MAX_ARMOR, alive: true };
  readonly clock = new RoundClock(180);
  readonly session: SessionStats = createSessionStats();
  stats: RoundStats = createRoundStats(0);
  config: RoundConfig = { map: 'desert', botCount: 5, difficulty: 'normal', roundDuration: 180 };
  runtime: MapRuntime | null = null;
  player: PlayerController;
  ai: AIDirector;
  outcome: RoundOutcome | null = null;
  time = 0;
  paused = false;
  /** Mouse sensitivity multiplier applied to look input. */
  sensitivity = 1;
  /** Test-only: player takes no damage (used by long soak/statistics scenarios). */
  godMode = false;
  /** Bots the player can currently see (for the radar fairness rule). */
  readonly visibleBots = new Set<string>();
  readonly lastBotFire = new Map<string, number>();
  private readonly playerHitboxes: CharacterHitboxes;
  private runtimes = new Map<MapId, MapRuntime>();
  private visibilityTimer = 0;
  frame = 0;

  constructor() {
    this.weapons = new WeaponSystem(() => this.rng.next());
    this.player = new PlayerController({ x: 0, y: 0, z: 0 }, 0);
    this.playerHitboxes = computeHitboxes(this.player.position, this.player.body.height);
    this.ai = new AIDirector(this.createAIContext(DIFFICULTY_PARAMS.normal));
  }

  get phase(): RoundPhase {
    return this.clock.phase;
  }

  /** Builds (or reuses) collision + navigation for a map. Heavy on first call only. */
  loadMap(id: MapId): MapRuntime {
    let rt = this.runtimes.get(id);
    if (!rt) {
      rt = buildMapRuntime(getMapDefinition(id));
      this.runtimes.set(id, rt);
    }
    return rt;
  }

  private createAIContext(params: (typeof DIFFICULTY_PARAMS)[Difficulty]) {
    const rt = this.runtime;
    return {
      world: rt ? rt.world : (null as unknown as MapRuntime['world']),
      nav: rt ? rt.nav : (null as unknown as MapRuntime['nav']),
      rng: this.rng,
      sightRange: rt ? rt.def.sightRange : 50,
      params,
      hooks: {
        onBotShot: (bot: Bot, origin: Vec3, dir: Vec3, result: ShotResult) =>
          this.handleBotShot(bot, origin, dir, result),
        onBotReload: (bot: Bot) =>
          this.events.emit('botReload', { botId: bot.id, pos: { ...bot.pos } }),
        onBotFootstep: (bot: Bot) =>
          this.events.emit('footstep', {
            pos: { ...bot.pos },
            sprinting: false,
            source: 'bot',
            botId: bot.id,
          }),
      },
    };
  }

  /** Starts (or restarts) a round with the given configuration; enters the 3 s countdown. */
  startRound(config: RoundConfig, seed?: number): void {
    if (!Number.isInteger(config.botCount) || config.botCount < 1 || config.botCount > 20) {
      throw new Error(`Invalid bot count ${config.botCount}`);
    }
    this.config = { ...config };
    if (seed !== undefined) this.rng.reseed(seed);
    const rt = this.loadMap(config.map);
    this.runtime = rt;
    this.time = 0;
    this.frame = 0;
    this.paused = false;
    this.outcome = null;
    this.vitals.health = MAX_HEALTH;
    this.vitals.armor = MAX_ARMOR;
    this.vitals.alive = true;
    this.weapons.reset();
    this.input.releaseAll();
    this.player.reset(rt.def.playerSpawn.pos, rt.def.playerSpawn.yaw);
    this.ai.setContext(this.createAIContext(DIFFICULTY_PARAMS[config.difficulty]));
    this.ai.reset();
    this.ai.perceptionEnabled = true;
    this.ai.spawn(config.botCount, rt.botSpawns, rt.def.playerSpawn.pos, 0);
    this.stats = createRoundStats(config.botCount);
    this.visibleBots.clear();
    this.lastBotFire.clear();
    this.clock.reset(config.roundDuration);
    this.updatePlayerHitboxes();
    this.events.emit('phase', { phase: 'countdown' });
  }

  /** Ends the round immediately (e.g. quitting to the menu) without recording a result. */
  abandonRound(): void {
    this.clock.phase = 'idle';
    this.input.releaseAll();
    this.events.emit('phase', { phase: 'idle' });
  }

  private updatePlayerHitboxes(): void {
    computeHitboxes(this.player.position, this.player.body.height, this.playerHitboxes);
  }

  private aiPlayerView(): AIPlayerView {
    return {
      feet: this.player.position,
      height: this.player.body.height,
      eye: this.player.eyePosition,
      alive: this.vitals.alive,
      hitboxes: this.playerHitboxes,
    };
  }

  /** View pitch including weapon recoil (radians). */
  get viewPitch(): number {
    return Math.min(89 * DEG, this.player.pitch + this.weapons.recoilOffset * DEG);
  }

  get viewDirection(): Vec3 {
    return directionFromAngles(this.player.yaw, this.viewPitch);
  }

  /** Advances the simulation by one fixed step. */
  step(dt = FIXED_DT): void {
    const rt = this.runtime;
    if (!rt || this.paused) return;
    const phase = this.clock.phase;
    if (phase !== 'countdown' && phase !== 'combat') return;
    this.frame++;
    this.time += dt;

    // Look is allowed during the countdown; movement and firing are not.
    const look = this.input.consumeMouse();
    if (this.vitals.alive) this.player.applyLook(look.dx, look.dy, this.sensitivity);

    if (this.clock.tick(dt)) this.events.emit('phase', { phase: 'combat' });
    const combat = this.clock.phase === 'combat';

    const intent = this.readIntent();
    const moveEvents = this.player.update(dt, intent, rt.world, combat && this.vitals.alive);
    for (const ev of moveEvents) {
      if (ev.type === 'footstep') {
        this.events.emit('footstep', { pos: ev.pos, sprinting: ev.sprinting, source: 'player' });
        if (combat) this.ai.notifyFootstep(ev.pos, ev.sprinting);
      } else if (ev.type === 'jump') this.events.emit('jump', {});
      else this.events.emit('land', { impact: ev.impact });
    }
    this.updatePlayerHitboxes();

    if (combat && this.vitals.alive) this.updateWeapons(dt);
    else this.input.clearEdges();

    if (combat) {
      this.ai.update(dt, this.time, this.aiPlayerView());
      this.updateVisibility(dt);
      this.stats.durationSeconds = this.clock.elapsedCombat;
      this.evaluateRoundEnd();
    }
  }

  /** Runs `seconds` of simulation in fixed steps (used by tests and the frame loop). */
  advance(seconds: number): void {
    const steps = Math.round(seconds / FIXED_DT);
    for (let i = 0; i < steps; i++) {
      this.step(FIXED_DT);
      if (this.clock.phase === 'ended') break;
    }
  }

  private readIntent(): MoveIntent {
    const i = this.input;
    return {
      forward: (i.isDown(KEY_BINDINGS.forward) ? 1 : 0) - (i.isDown(KEY_BINDINGS.back) ? 1 : 0),
      right: (i.isDown(KEY_BINDINGS.right) ? 1 : 0) - (i.isDown(KEY_BINDINGS.left) ? 1 : 0),
      jump: i.isDown(KEY_BINDINGS.jump),
      sprint: i.isDown(KEY_BINDINGS.sprint),
      crouch: i.isDown(KEY_BINDINGS.crouch),
    };
  }

  private updateWeapons(dt: number): void {
    const input = this.input;
    let switchTo = input.consumeWeaponSelect();
    const wheel = input.consumeWheel();
    if (!switchTo && wheel !== 0) switchTo = cycleWeapon(this.weapons.current, wheel > 0 ? 1 : -1);
    const events = this.weapons.update(dt, {
      fireHeld: input.fireHeld,
      aimHeld: input.aimHeld,
      reloadPressed: input.consumePress(KEY_BINDINGS.reload),
      switchTo,
      moveSpeed: this.player.horizontalSpeed,
      airborne: !this.player.body.grounded,
    });
    for (const ev of events) {
      if (ev.type === 'fire')
        this.firePlayerShot(ev.weapon, ev.spreadDeg, ev.recoilYaw, ev.recoilPitch);
      this.events.emit('weapon', ev);
    }
  }

  private firePlayerShot(
    weaponId: WeaponId,
    spreadDeg: number,
    recoilYaw: number,
    kickDeg: number,
  ): void {
    const rt = this.runtime;
    if (!rt) return;
    const def = WEAPONS[weaponId];
    const origin = this.player.eyePosition;
    // Spread: uniform sample inside the cone. Accumulated recoil from earlier shots raises the aim;
    // this shot's own kick (already added to the recoil offset) applies after it leaves the barrel.
    const r = spreadDeg * DEG * Math.sqrt(this.rng.next());
    const theta = this.rng.next() * Math.PI * 2;
    const aimPitch = this.viewPitch - kickDeg * DEG;
    const dir = perturbDirection(
      directionFromAngles(this.player.yaw, aimPitch),
      r * Math.cos(theta),
      r * Math.sin(theta),
    );
    this.player.yaw = wrapAngle(this.player.yaw + recoilYaw * DEG * 0.3);
    this.stats.shotsFired++;
    this.ai.notifyGunshot(origin);
    const targets = this.ai.bots.map((b) => ({ id: b.id, alive: b.alive, hitboxes: b.hitboxes }));
    const result = resolveHitscan(rt.world, origin, dir, def.range, targets);
    this.events.emit('playerShot', { weapon: weaponId, origin, dir, result });
    if (result.kind !== 'target') return;
    const bot = this.ai.bots.find((b) => b.id === result.targetId);
    if (!bot) return;
    const headshot = result.part === 'head';
    const damage = def.bodyDamage * (headshot ? def.headMultiplier : 1);
    const dmg = applyDamage(bot, damage);
    if (dmg.healthLoss <= 0 && !dmg.killed) return;
    this.stats.shotsHit++;
    this.stats.damageDealt += dmg.healthLoss;
    if (headshot) this.stats.headshots++;
    this.events.emit('botHit', {
      botId: bot.id,
      part: result.part,
      damage: dmg.healthLoss,
      killed: dmg.killed,
      point: result.point,
    });
    this.events.emit('hitMarker', { headshot, kill: dmg.killed });
    if (dmg.killed) {
      this.ai.notifyBotKilled(bot);
      this.stats.kills++;
      this.stats.remainingEnemies = this.ai.aliveCount();
      this.events.emit('kill', { victim: bot.name, victimId: bot.id, headshot, weapon: weaponId });
    } else {
      this.ai.notifyBotDamaged(bot, this.player.position);
    }
  }

  private handleBotShot(bot: Bot, origin: Vec3, dir: Vec3, result: ShotResult): void {
    this.lastBotFire.set(bot.id, this.time);
    const hitPlayer = result.kind === 'target' && result.targetId === 'player';
    this.events.emit('botShot', { botId: bot.id, origin, dir, result, hitPlayer });
    if (!hitPlayer || !this.vitals.alive || this.godMode) return;
    const damage = BOT_WEAPON.bodyDamage * (result.part === 'head' ? BOT_WEAPON.headMultiplier : 1);
    const dmg = applyDamage(this.vitals, damage);
    this.stats.damageReceived += dmg.healthLoss + dmg.armorLoss;
    this.events.emit('playerDamaged', {
      amount: dmg.healthLoss + dmg.armorLoss,
      from: { ...bot.pos },
      health: this.vitals.health,
      armor: this.vitals.armor,
    });
    if (dmg.killed) {
      this.stats.deaths++;
      this.input.releaseAll();
      this.events.emit('playerDied', {});
    }
  }

  /** Radar fairness: which bots are currently visible to the player (10 Hz). */
  private updateVisibility(dt: number): void {
    this.visibilityTimer -= dt;
    if (this.visibilityTimer > 0) return;
    this.visibilityTimer = 0.1;
    const rt = this.runtime;
    if (!rt) return;
    const eye = this.player.eyePosition;
    this.visibleBots.clear();
    for (const bot of this.ai.bots) {
      if (!bot.alive) continue;
      if (distance(eye, bot.pos) > 120) continue;
      const bearing = yawTowards(eye, bot.pos);
      if (Math.abs(wrapAngle(bearing - this.player.yaw)) > 60 * DEG) continue;
      const chest = { x: bot.pos.x, y: bot.pos.y + 1.2, z: bot.pos.z };
      const head = { x: bot.pos.x, y: bot.pos.y + 1.65, z: bot.pos.z };
      if (rt.world.lineOfSight(eye, chest) || rt.world.lineOfSight(eye, head))
        this.visibleBots.add(bot.id);
    }
  }

  /** Bots that should appear on the radar: visible now, or fired within the last 2 s. */
  radarBots(): Bot[] {
    return this.ai.bots.filter(
      (b) =>
        b.alive &&
        (this.visibleBots.has(b.id) || this.time - (this.lastBotFire.get(b.id) ?? -Infinity) < 2),
    );
  }

  private evaluateRoundEnd(): void {
    const outcome = evaluateOutcome({
      playerHealth: this.vitals.health,
      botsAlive: this.ai.aliveCount(),
      timeRemaining: this.clock.timeRemaining,
    });
    if (!outcome) return;
    this.outcome = outcome;
    this.clock.phase = 'ended';
    this.stats.remainingEnemies = this.ai.aliveCount();
    this.stats.durationSeconds = this.clock.elapsedCombat;
    recordRoundInSession(this.session, this.stats, outcome.result === 'victory');
    this.input.releaseAll();
    this.events.emit('phase', { phase: 'ended' });
    this.events.emit('roundEnded', {
      outcome,
      stats: { ...this.stats },
      config: { ...this.config },
    });
  }

  resetSession(): void {
    this.session.roundsWon = 0;
    this.session.roundsLost = 0;
    this.session.kills = 0;
    this.session.deaths = 0;
  }

  // ---------------------------------------------------------------------------------------
  // Test / observability helpers (exposed only through the ?test=1 hook)
  // ---------------------------------------------------------------------------------------

  /** Skips the remaining countdown (the countdown itself is verified separately). */
  skipCountdown(): void {
    if (this.clock.phase === 'countdown') this.clock.countdownRemaining = 0;
  }

  teleportPlayer(pos: Vec3, yaw?: number, pitch?: number): void {
    this.player.body.pos = { ...pos };
    this.player.velocity.x = this.player.velocity.y = this.player.velocity.z = 0;
    if (yaw !== undefined) this.player.yaw = yaw;
    if (pitch !== undefined) this.player.pitch = pitch;
    this.updatePlayerHitboxes();
  }

  placeBot(id: string, pos: Vec3, yaw?: number): void {
    const bot = this.ai.bots.find((b) => b.id === id);
    if (!bot) throw new Error(`No bot ${id}`);
    bot.body.pos = { ...pos };
    bot.velocity.x = bot.velocity.y = bot.velocity.z = 0;
    bot.clearPath();
    bot.stuckSamplePos = { ...pos };
    if (yaw !== undefined) bot.yaw = yaw;
    bot.updateHitboxes();
  }

  forceBotFire(id: string, target: Vec3): ShotResult | null {
    const bot = this.ai.bots.find((b) => b.id === id);
    if (!bot) throw new Error(`No bot ${id}`);
    const eye = bot.eye;
    return this.ai.forceFire(bot, {
      x: target.x - eye.x,
      y: target.y - eye.y,
      z: target.z - eye.z,
    });
  }

  snapshot(): SimulationSnapshot {
    const w = this.weapons;
    return {
      phase: this.clock.phase,
      paused: this.paused,
      time: this.time,
      frame: this.frame,
      config: { ...this.config },
      countdown: this.clock.countdownRemaining,
      timeRemaining: this.clock.timeRemaining,
      outcome: this.outcome,
      player: {
        pos: { ...this.player.position },
        yaw: this.player.yaw,
        pitch: this.player.pitch,
        viewPitch: this.viewPitch,
        eyeHeight: this.player.eyeHeight,
        velocity: { ...this.player.velocity },
        grounded: this.player.body.grounded,
        crouching: this.player.crouching,
        sprinting: this.player.sprinting,
        health: this.vitals.health,
        armor: this.vitals.armor,
        alive: this.vitals.alive,
      },
      weapon: {
        current: w.current,
        state: w.state,
        scoped: w.scoped,
        bloom: w.bloom,
        recoil: w.recoilOffset,
        spread: w.currentSpread(this.player.horizontalSpeed, !this.player.body.grounded),
        reloadRemaining: w.reloadRemaining,
        ammo: w.ammoSnapshot(),
      },
      bots: this.ai.bots.map((b) => ({
        id: b.id,
        name: b.name,
        state: b.state,
        alive: b.alive,
        health: b.health,
        pos: { ...b.pos },
        yaw: b.yaw,
        mag: b.mag,
        reserve: b.reserve,
        reloading: b.reloading,
        canSee: b.canSee,
        pathLength: b.path.length - b.pathIndex,
        shotsFired: b.shotsFired,
        shotsHit: b.shotsHit,
        reactionSamples: [...b.reactionSamples],
        maxStuckSeconds: b.maxStuckSeconds,
        coverPos: b.coverPos ? { ...b.coverPos } : null,
        visibleToPlayer: this.visibleBots.has(b.id),
      })),
      aliveBots: this.ai.aliveCount(),
      stats: { ...this.stats, accuracy: accuracyPercent(this.stats) },
      session: { ...this.session },
      ai: {
        updates: this.ai.stats.updates,
        avgMs: this.ai.stats.updates ? this.ai.stats.totalMs / this.ai.stats.updates : 0,
        maxMs: this.ai.stats.maxMs,
        replans: this.ai.stats.replans,
        stateEntries: { ...this.ai.stateEntries },
      },
      radar: this.radarBots().map((b) => b.id),
    };
  }

  transitionLog(sinceIndex = 0): TransitionLogEntry[] {
    return this.ai.transitions.slice(sinceIndex);
  }
}

export interface SimulationSnapshot {
  phase: RoundPhase;
  paused: boolean;
  time: number;
  frame: number;
  config: RoundConfig;
  countdown: number;
  timeRemaining: number;
  outcome: RoundOutcome | null;
  player: {
    pos: Vec3;
    yaw: number;
    pitch: number;
    viewPitch: number;
    eyeHeight: number;
    velocity: Vec3;
    grounded: boolean;
    crouching: boolean;
    sprinting: boolean;
    health: number;
    armor: number;
    alive: boolean;
  };
  weapon: {
    current: WeaponId;
    state: string;
    scoped: boolean;
    bloom: number;
    recoil: number;
    spread: number;
    reloadRemaining: number;
    ammo: Record<WeaponId, { mag: number; reserve: number }>;
  };
  bots: {
    id: string;
    name: string;
    state: BotStateName;
    alive: boolean;
    health: number;
    pos: Vec3;
    yaw: number;
    mag: number;
    reserve: number;
    reloading: boolean;
    canSee: boolean;
    pathLength: number;
    shotsFired: number;
    shotsHit: number;
    reactionSamples: number[];
    maxStuckSeconds: number;
    coverPos: Vec3 | null;
    visibleToPlayer: boolean;
  }[];
  aliveBots: number;
  stats: RoundStats & { accuracy: number | null };
  session: SessionStats;
  ai: {
    updates: number;
    avgMs: number;
    maxMs: number;
    replans: number;
    stateEntries: Record<BotStateName, number>;
  };
  radar: string[];
}
