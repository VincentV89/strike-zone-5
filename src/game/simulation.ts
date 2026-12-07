import { Bot, type BotEnvironment, type BotTarget } from '../ai/bot';
import { BotManager, chooseSpawnPoints, generateSpawnPoints } from '../ai/botManager';
import type { BotStateName } from '../ai/brain';
import { applyDamage, falloffFactor, shotDamage } from '../combat/damage';
import { applySpread, castShot, type HitPart } from '../combat/hitscan';
import { type Difficulty, END_SCREEN_DELAY_SECONDS } from '../config/gameConfig';
import { EventBus } from '../core/events';
import { type Vec3, approach, cloneVec3, directionFromYawPitch, vec3 } from '../core/math';
import { Rng } from '../core/rng';
import { solidAabbs } from '../maps';
import type { MapDefinition } from '../maps/mapTypes';
import { NavGrid } from '../navigation/navGrid';
import { Pathfinder } from '../navigation/pathfinder';
import { PathScheduler } from '../navigation/pathScheduler';
import { CollisionWorld } from '../physics/collisionWorld';
import { type PlayerInputFrame } from '../player/inputFrame';
import { Player } from '../player/player';
import { applyLook, updatePlayerMovement } from '../player/playerController';
import type { WeaponId } from '../weapons/weaponDefs';
import { RoundState, type RoundEndReason, type RoundOutcome } from './round';
import { RoundStats } from './stats';

export interface SimulationConfig {
  map: MapDefinition;
  difficulty: Difficulty;
  botCount: number;
  roundDuration: number;
  seed?: number;
  countdown?: number;
}

/** Events emitted by the simulation for rendering, audio and HUD layers. */
export interface SimulationEvents {
  shot: {
    shooterId: number;
    weapon: WeaponId | 'bot';
    origin: Vec3;
    end: Vec3;
    normal: Vec3;
    hitWorld: boolean;
    hitTargetId: number | null;
  };
  botHit: { botId: number; damage: number; part: HitPart; killed: boolean; point: Vec3 };
  botKilled: { botId: number; botName: string; headshot: boolean; weapon: WeaponId };
  playerDamaged: { amount: number; from: Vec3; health: number; armor: number; botId: number };
  playerKilled: { botId: number; botName: string };
  dryFire: { weapon: WeaponId };
  reloadStarted: { weapon: WeaponId; duration: number };
  reloadFinished: { weapon: WeaponId };
  weaponSwitched: { weapon: WeaponId };
  footstep: { position: Vec3; loudness: number; isPlayer: boolean; botId: number };
  playerJumped: Record<string, never>;
  playerLanded: { speed: number };
  roundStarted: Record<string, never>;
  roundEnded: { outcome: RoundOutcome; reason: RoundEndReason };
  botStateChanged: { botId: number; from: BotStateName; to: BotStateName };
}

/**
 * Pure game simulation: world, player, bots, combat, round rules and statistics.
 * Has no dependency on DOM, WebGL or audio so it runs headless in tests.
 */
export class GameSimulation {
  readonly events = new EventBus<SimulationEvents>();
  readonly map: MapDefinition;
  readonly world: CollisionWorld;
  readonly grid: NavGrid;
  readonly pathfinder: Pathfinder;
  readonly scheduler: PathScheduler;
  readonly player = new Player();
  readonly botManager = new BotManager();
  readonly round: RoundState;
  readonly stats = new RoundStats();
  readonly rng: Rng;
  readonly difficulty: Difficulty;
  readonly botCount: number;
  time = 0;
  /** Bot ids the player has recently seen or heard firing (radar visibility). */
  readonly revealedBots = new Map<number, number>();
  private readonly env: SimulationBotEnvironment;
  private readonly targetSamples: Vec3[] = [vec3(), vec3()];
  private readonly scratchDir = vec3();
  private readonly scratchEye = vec3();
  private visibilityTimer = 0;
  private stepFootstepAccumulator = new Map<number, number>();
  /** Test hook: freeze bot AI (debug only). */
  botsFrozen = false;

  constructor(config: SimulationConfig) {
    if (!Number.isInteger(config.botCount) || config.botCount < 1 || config.botCount > 20) {
      throw new Error(`botCount must be an integer 1..20, got ${config.botCount}`);
    }
    this.map = config.map;
    this.difficulty = config.difficulty;
    this.botCount = config.botCount;
    this.rng = new Rng(config.seed ?? (Date.now() & 0xffffffff));
    const boxes = solidAabbs(config.map);
    this.world = new CollisionWorld(boxes, 4);
    this.grid = new NavGrid(boxes, config.map.bounds);
    this.pathfinder = new Pathfinder(this.grid);
    this.scheduler = new PathScheduler(this.pathfinder, 3);
    this.round = new RoundState(config.roundDuration, config.countdown);

    const spawn = this.rng.pick(config.map.playerSpawns);
    this.player.spawn(spawn, config.map.playerSpawnYaw);

    const candidates = generateSpawnPoints(this.world, this.grid, config.map.botSpawnZones, spawn);
    const points = chooseSpawnPoints(candidates, config.botCount, this.rng);
    this.botManager.spawn(config.botCount, config.difficulty, points, spawn);

    this.env = new SimulationBotEnvironment(this);
  }

  get bots(): readonly Bot[] {
    return this.botManager.bots;
  }

  get botsRemaining(): number {
    return this.botManager.aliveCount;
  }

  /** Head and chest points of the player used for bot line-of-sight checks. */
  targetSamplePoints(): Vec3[] {
    const p = this.player.position;
    const h = this.player.body.height;
    this.targetSamples[0]!.x = p.x;
    this.targetSamples[0]!.y = p.y + h - 0.15;
    this.targetSamples[0]!.z = p.z;
    this.targetSamples[1]!.x = p.x;
    this.targetSamples[1]!.y = p.y + h * 0.62;
    this.targetSamples[1]!.z = p.z;
    return this.targetSamples;
  }

  /** Advances the whole game by dt seconds using the given player input. */
  step(dt: number, input: PlayerInputFrame): void {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    const phase = this.round.phase;

    // Look is always available (even during countdown) for a responsive feel.
    if (this.player.alive) applyLook(this.player, input);

    if (phase === 'live') {
      if (this.player.alive) this.updatePlayer(dt, input);
      this.scheduler.update(dt);
      if (!this.botsFrozen) this.botManager.update(dt, this.env);
      this.emitBotFootsteps(dt);
      this.updateRevealedBots(dt);
      this.stats.duration = this.round.elapsed;
    }

    const transition = this.round.update(dt, {
      playerAlive: this.player.alive,
      botsRemaining: this.botsRemaining,
    });
    if (transition === 'started') this.events.emit('roundStarted', {});
    if (transition === 'ended') {
      this.stats.duration = this.round.elapsed;
      this.events.emit('roundEnded', { outcome: this.round.outcome!, reason: this.round.reason! });
    }
    if (this.round.phase === 'ended') {
      // Keep corpses settling and recoil recovering after the round ends.
      for (const bot of this.bots) if (!bot.alive) bot.update(dt, this.env);
    }
  }

  /** True once the end-of-round screen should be shown. */
  get readyForEndScreen(): boolean {
    return this.round.phase === 'ended' && this.round.sinceEnded >= END_SCREEN_DELAY_SECONDS;
  }

  private updatePlayer(dt: number, input: PlayerInputFrame): void {
    const player = this.player;
    const inv = player.inventory;

    // Weapon selection.
    let switched = false;
    if (input.selectWeapon >= 0) switched = inv.switchTo(input.selectWeapon);
    else if (input.cycleWeapon !== 0) switched = inv.cycle(input.cycleWeapon > 0 ? 1 : -1);
    if (switched) {
      player.scoped = false;
      this.events.emit('weaponSwitched', { weapon: inv.currentId });
    }

    if (inv.update(dt)) this.events.emit('reloadFinished', { weapon: inv.currentId });
    const weapon = inv.current;
    weapon.setTrigger(input.fire);

    if (input.reload && weapon.startReload()) {
      player.scoped = false;
      this.events.emit('reloadStarted', { weapon: inv.currentId, duration: weapon.def.reloadTime });
    }
    player.scoped = input.scope && weapon.def.scopedFov !== undefined && !weapon.reloading && !inv.drawing;

    const moveEvents = updatePlayerMovement(player, input, this.world, dt);
    if (moveEvents.jumped) this.events.emit('playerJumped', {});
    if (moveEvents.landed) this.events.emit('playerLanded', { speed: 0 });
    if (moveEvents.footstep) {
      this.events.emit('footstep', {
        position: cloneVec3(player.position),
        loudness: moveEvents.footstepLoudness,
        isPlayer: true,
        botId: -1,
      });
      if (moveEvents.footstepLoudness > 0) {
        this.botManager.broadcastNoise(this.world, player.position, 12 * moveEvents.footstepLoudness);
      }
    }

    if (input.fire) {
      if (inv.canFire()) {
        this.firePlayerWeapon();
      } else if (weapon.isEmpty() && !weapon.reloading && !inv.drawing && weapon.cooldown <= 0) {
        if (weapon.startReload()) {
          player.scoped = false;
          this.events.emit('reloadStarted', { weapon: inv.currentId, duration: weapon.def.reloadTime });
        } else {
          weapon.cooldown = 0.3;
          this.events.emit('dryFire', { weapon: inv.currentId });
        }
      }
    }
    player.recoilOffset = approach(player.recoilOffset, 0, weapon.def.recoilRecovery * dt * (input.fire ? 0.25 : 1));
  }

  private firePlayerWeapon(): void {
    const player = this.player;
    const weapon = player.inventory.current;
    if (!weapon.tryFire()) return;
    const def = weapon.def;
    const eye = player.eyePosition(this.scratchEye);
    const moving = player.horizontalSpeed > 1 || !player.body.onGround;
    const spread = weapon.currentSpread(moving, player.scoped, player.crouching);
    const aim = directionFromYawPitch(vec3(), player.yaw, player.viewPitch);
    const dir = applySpread(this.scratchDir, aim, spread, () => this.rng.next());
    const result = castShot(this.world, eye, dir, def.range, this.bots);
    this.stats.shotsFired++;

    // Recoil: kick the view up and jitter sideways.
    player.recoilOffset += def.recoilPitch * (player.crouching ? 0.7 : 1);
    player.pitch += def.recoilPitch * 0.35;
    player.yaw += (this.rng.next() - 0.5) * 2 * def.recoilYaw;

    this.events.emit('shot', {
      shooterId: player.id,
      weapon: def.id,
      origin: cloneVec3(eye),
      end: result.point,
      normal: result.normal,
      hitWorld: result.hitWorld,
      hitTargetId: result.target ? result.target.id : null,
    });
    // Gunfire is loud: bots within the weapon's sound radius may hear it.
    this.botManager.broadcastNoise(this.world, eye, def.soundRadius);

    const bot = result.target;
    if (!bot || !result.part) return;
    const headshot = result.part === 'head';
    const damage = shotDamage(
      def.damage,
      headshot,
      def.headshotMultiplier,
      falloffFactor(result.distance, def.falloffStart, def.falloffEnd, def.falloffMin),
    );
    const outcome = bot.takeDamage(damage, player.position, this.rng);
    if (!outcome.applied) return;
    this.stats.shotsHit++;
    this.stats.damageDealt += outcome.healthDamage + outcome.armorDamage;
    if (headshot) this.stats.headshots++;
    this.revealedBots.set(bot.id, this.time + 2);
    this.events.emit('botHit', { botId: bot.id, damage, part: result.part, killed: outcome.killed, point: result.point });
    if (outcome.killed) {
      this.stats.kills++;
      this.events.emit('botKilled', { botId: bot.id, botName: bot.name, headshot, weapon: def.id });
    }
  }

  /** Resolves a bullet fired by a bot (called through the bot environment). */
  resolveBotShot(bot: Bot, origin: Vec3, direction: Vec3): void {
    const result = castShot(this.world, origin, direction, 120, [this.player]);
    this.revealedBots.set(bot.id, this.time + 1.5);
    this.events.emit('shot', {
      shooterId: bot.id,
      weapon: 'bot',
      origin,
      end: result.point,
      normal: result.normal,
      hitWorld: result.hitWorld,
      hitTargetId: result.target ? result.target.id : null,
    });
    if (!result.target || !this.player.alive) return;
    const multiplier = result.part === 'head' ? 2 : 1;
    const damage = bot.profile.damage * multiplier;
    const outcome = applyDamage(this.player, damage);
    if (!outcome.applied) return;
    this.stats.damageReceived += outcome.healthDamage + outcome.armorDamage;
    this.events.emit('playerDamaged', {
      amount: damage,
      from: cloneVec3(bot.position),
      health: this.player.health,
      armor: this.player.armor,
      botId: bot.id,
    });
    if (outcome.killed) {
      this.stats.deaths++;
      this.player.scoped = false;
      this.events.emit('playerKilled', { botId: bot.id, botName: bot.name });
    }
  }

  private emitBotFootsteps(dt: number): void {
    for (const bot of this.bots) {
      if (!bot.alive) continue;
      const speed = Math.hypot(bot.body.velocity.x, bot.body.velocity.z);
      if (speed < 0.8) continue;
      const acc = (this.stepFootstepAccumulator.get(bot.id) ?? 0) + speed * dt;
      if (acc >= 2.4) {
        this.stepFootstepAccumulator.set(bot.id, acc - 2.4);
        this.events.emit('footstep', { position: cloneVec3(bot.position), loudness: speed / 5, isPlayer: false, botId: bot.id });
      } else {
        this.stepFootstepAccumulator.set(bot.id, acc);
      }
    }
  }

  /** Bots are revealed on the radar while the player can see them or shortly after they fire. */
  private updateRevealedBots(dt: number): void {
    this.visibilityTimer -= dt;
    if (this.visibilityTimer > 0) return;
    this.visibilityTimer = 0.2;
    const eye = this.player.eyePosition(this.scratchEye);
    const forward = directionFromYawPitch(vec3(), this.player.yaw, 0);
    for (const bot of this.bots) {
      if (!bot.alive) continue;
      const dx = bot.position.x - eye.x;
      const dz = bot.position.z - eye.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.01) continue;
      const cos = (dx * forward.x + dz * forward.z) / dist;
      if (cos < Math.cos((60 * Math.PI) / 180)) continue;
      if (this.world.segmentClear(eye.x, eye.y, eye.z, bot.position.x, bot.position.y + 1.5, bot.position.z)) {
        this.revealedBots.set(bot.id, this.time + 0.5);
      }
    }
  }

  isBotRevealed(id: number): boolean {
    return (this.revealedBots.get(id) ?? -1) > this.time;
  }

  dispose(): void {
    this.events.clear();
    this.scheduler.clear();
  }
}

/** Player as seen by bots: live position, alive flag and line-of-sight sample points. */
class PlayerTarget implements BotTarget {
  constructor(private readonly sim: GameSimulation) {}

  get alive(): boolean {
    return this.sim.player.alive;
  }

  get position(): Vec3 {
    return this.sim.player.position;
  }

  get samplePoints(): readonly Vec3[] {
    return this.sim.targetSamplePoints();
  }

  get hitTarget(): Player {
    return this.sim.player;
  }
}

/** Services the simulation exposes to its bots. */
class SimulationBotEnvironment implements BotEnvironment {
  readonly target: BotTarget;

  constructor(private readonly sim: GameSimulation) {
    this.target = new PlayerTarget(sim);
  }

  get world(): CollisionWorld {
    return this.sim.world;
  }

  get grid(): NavGrid {
    return this.sim.grid;
  }

  get scheduler(): PathScheduler {
    return this.sim.scheduler;
  }

  get patrolPoints(): readonly Vec3[] {
    return this.sim.map.patrolPoints;
  }

  get rng(): Rng {
    return this.sim.rng;
  }

  get time(): number {
    return this.sim.time;
  }

  get bots(): readonly Bot[] {
    return this.sim.bots;
  }

  fireShot(bot: Bot, origin: Vec3, direction: Vec3): void {
    this.sim.resolveBotShot(bot, origin, direction);
  }

  callout(bot: Bot, position: Vec3): void {
    this.sim.botManager.callout(bot, position);
  }

  onStateChange(bot: Bot, from: BotStateName, to: BotStateName): void {
    this.sim.events.emit('botStateChanged', { botId: bot.id, from, to });
  }
}
