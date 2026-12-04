// The ActorScene aggregate (business-logic-model-actor-view D-AV-3, section 5.3; security-design-
// actor-view section 4 statement-order contracts, AM-SDD-AV-2, AM-SDD-AV-3, AM-SDD-AV-4,
// AM-SDD-AV-5, AM-SDD-AV-7).
//
// The unit's whole decision logic. `queue` gates a batch and appends private records;
// `advance` gates the two views, detects a reset, computes the display tick, consumes the queue,
// steps every effect and writes one reused ActorFrame (or returns null for a skipped frame). The
// three-bound adapter copies the frame onto meshes and calls `confirm(seq)` afterwards. There is
// no throw, no clock, no randomness and no module state in this file or in any file it imports.
//
// advance(prev, curr, alpha, dtMs), statement order (a contract, ST-AV-19): A0 return null when
// disposed; A1 snapshot curr (reject: count it, return null, nothing else touched); A2 snapshot
// prev; A3 reset detection and roster binding; A4 time model; A5 consume the queue; A6 step the
// effects; A7 write the frame and its seq; A8 count the frame; A9 return it.

import { sanitiseAlpha, shortestArcDeg } from '../renderer/index';
import { ACTOR_CONFIG, RAD_PER_DEG, bump, capFor } from './actor-config';
import type {
  ActorCounters,
  ActorFrame,
  ActorStats,
  BotFlashFrame,
  BotFrame,
} from './actor-config';
import { BotMotion, MotionContext, placeMuzzle } from './bot-motion';
import {
  CameraBasis,
  FlashPool,
  HitRing,
  MarkStore,
  ParticleStore,
  clearQueue,
  hash01,
  trimQueue,
} from './effect-state';
import { TimeModel, WINDOW_FUTURE, WINDOW_STALE, admitEvent } from './time-model';
import { ViewModelMotion } from './viewmodel-motion';
import {
  EV_BAD_IMPACT,
  EV_ENTITY_KILLED,
  EV_SHOT_FIRED,
  EV_SHOT_HIT,
  EV_SHOT_IMPACT,
  EV_UNUSED,
  EV_WEAPON,
  PHASE_ENDED,
  REJECT_NONE,
  ViewSnapshot,
  WEAPON_EMPTY,
  batchLength,
  isTrue,
  readBatchEvent,
  readQuality,
  snapshotView,
} from './view-gate';
import type { PendingEvent, QualityValues } from './view-gate';

const TURN = 2 * Math.PI;

function createCounters(): ActorCounters {
  return {
    framesApplied: 0,
    framesSkipped: 0,
    resets: 0,
    eventsApplied: 0,
    eventsIgnored: 0,
    eventsFuture: 0,
    eventsStale: 0,
    eventsDropped: 0,
    eventsOverCap: 0,
    eventsUnbound: 0,
    marksIgnored: 0,
    marksSuppressed: 0,
    botsOverCap: 0,
    botsUnusable: 0,
    idsUnusable: 0,
    rosterDuplicates: 0,
    disposeFaults: 0,
  };
}

function createBotFrame(): BotFrame {
  return {
    visible: false,
    x: 0,
    y: 0,
    z: 0,
    yawRad: 0,
    fallRad: 0,
    bobM: 0,
    rollRad: 0,
    gunPitchRad: 0,
    shade: 0,
  };
}

function createBotFlashFrame(): BotFlashFrame {
  return { visible: false, x: 0, y: 0, z: 0, scale: 0, spinRad: 0 };
}

/** The one frame record of the unit (PD-AV-3). `marks` is the store's own matrix buffer. */
export function createFrame(markMatrices: Float32Array): ActorFrame {
  const bots: BotFrame[] = [];
  for (let k = 0; k < ACTOR_CONFIG.MAX_BOTS; k += 1) bots.push(createBotFrame());
  const botFlashes: BotFlashFrame[] = [];
  for (let j = 0; j < ACTOR_CONFIG.BOT_FLASH_POOL; j += 1) botFlashes.push(createBotFlashFrame());
  return {
    seq: 0,
    bots,
    viewModel: {
      visible: false,
      slot: 0,
      x: 0,
      y: 0,
      z: 0,
      pitchRad: 0,
      rollRad: 0,
      flash: { visible: false, scale: 0, spinRad: 0 },
    },
    botFlashes,
    camera: { yawRad: 0, pitchRad: 0 },
    marks: { matrices: markMatrices, count: 0, version: 0 },
    particles: {
      matrices: new Float32Array(ACTOR_CONFIG.PARTICLE_POOL * 16),
      colors: new Float32Array(ACTOR_CONFIG.PARTICLE_POOL * 3),
      count: 0,
    },
  };
}

function lerp(a: number, b: number, t: number): number {
  return a * (1 - t) + b * t;
}

export class ActorScene {
  private readonly mapId: string;
  private readonly counters: ActorCounters = createCounters();
  private readonly curr = new ViewSnapshot();
  private readonly prevSnap = new ViewSnapshot();
  private readonly quality: QualityValues = { density: 1, advanced: false };
  private reducedMotion = false;
  private qualityDirty = true;
  private readonly time = new TimeModel();
  private readonly ctx = new MotionContext();
  private readonly bots = new BotMotion();
  private readonly viewModel = new ViewModelMotion();
  private readonly playerFlashes = new FlashPool(ACTOR_CONFIG.PLAYER_FLASH_SLOTS);
  private readonly botFlashes = new FlashPool(ACTOR_CONFIG.BOT_FLASH_POOL);
  private readonly lastBotFlash: number[] = [];
  private readonly marks = new MarkStore();
  private readonly particles = new ParticleStore();
  private readonly hitRing = new HitRing();
  private readonly basis = new CameraBasis();
  private readonly pending: PendingEvent[] = [];
  private readonly frame: ActorFrame;
  private readonly boundIds: string[] = [];
  private bound = false;
  private boundLength = 0;
  private hasEpoch = false;
  private lastCurrTick = -1;
  private camYawDeg = 0;
  private camPitchDeg = 0;
  private seq = 0;
  private disposed = false;

  constructor(mapId: string, profile: unknown, reducedMotion: boolean) {
    this.mapId = mapId;
    this.reducedMotion = reducedMotion;
    for (let k = 0; k < ACTOR_CONFIG.MAX_BOTS; k += 1) {
      this.boundIds.push('');
      this.lastBotFlash.push(-1e9);
    }
    readQuality(profile, this.quality);
    this.applyCaps();
    this.frame = createFrame(this.marks.matrices);
    this.hitRing.clear();
  }

  /** Gates a batch and appends private records (O0 to O4 of section 4). Never throws. */
  queue(batch: unknown): void {
    if (this.disposed) return;
    const length = batchLength(batch);
    if (length < 0) {
      this.counters.eventsIgnored = bump(this.counters.eventsIgnored);
      return;
    }
    const count = Math.min(length, ACTOR_CONFIG.MAX_EVENTS);
    const start = length - count;
    if (start > 0) this.counters.eventsOverCap = bump(this.counters.eventsOverCap, start);
    for (let i = 0; i < count; i += 1) {
      const e = readBatchEvent(batch, start + i);
      if (e === null) {
        this.counters.eventsIgnored = bump(this.counters.eventsIgnored);
        continue;
      }
      if (e.kind === EV_UNUSED) continue;
      if (e.kind === EV_BAD_IMPACT) {
        this.counters.eventsIgnored = bump(this.counters.eventsIgnored);
        this.counters.marksIgnored = bump(this.counters.marksIgnored);
        continue;
      }
      this.pending.push(e);
    }
    const dropped = trimQueue(this.pending, ACTOR_CONFIG.PENDING_MAX);
    if (dropped > 0) this.counters.eventsDropped = bump(this.counters.eventsDropped, dropped);
  }

  /** Clears state and the pending queue, ends the epoch. Not a frame (BR-AV-70). */
  reset(): void {
    if (this.disposed) return;
    this.clearState();
    clearQueue(this.pending);
    this.counters.resets = bump(this.counters.resets);
  }

  /** Stores the profile; the caps apply on the next advance, also while paused (BR-AV-46). */
  applyQuality(profile: unknown): void {
    if (this.disposed) return;
    readQuality(profile, this.quality);
    this.qualityDirty = true;
  }

  setReducedMotion(on: unknown): void {
    if (this.disposed) return;
    this.reducedMotion = isTrue(on);
  }

  /** The adapter released its objects; failing cleanup steps are counted (GT-AV-12). */
  noteDisposeFaults(count: number): void {
    this.counters.disposeFaults = bump(this.counters.disposeFaults, count);
  }

  dispose(): void {
    this.disposed = true;
  }

  /** A fresh record of the 20 pinned numbers (SDD-AV-3). */
  stats(): ActorStats {
    const c = this.counters;
    return {
      framesApplied: c.framesApplied,
      framesSkipped: c.framesSkipped,
      resets: c.resets,
      eventsApplied: c.eventsApplied,
      eventsIgnored: c.eventsIgnored,
      eventsFuture: c.eventsFuture,
      eventsStale: c.eventsStale,
      eventsDropped: c.eventsDropped,
      eventsOverCap: c.eventsOverCap,
      eventsUnbound: c.eventsUnbound,
      marksIgnored: c.marksIgnored,
      marksSuppressed: c.marksSuppressed,
      botsOverCap: c.botsOverCap,
      botsUnusable: c.botsUnusable,
      idsUnusable: c.idsUnusable,
      rosterDuplicates: c.rosterDuplicates,
      disposeFaults: c.disposeFaults,
      marksLive: this.marks.count,
      flashesLive: this.playerFlashes.liveCount() + this.botFlashes.liveCount(),
      particlesLive: this.frame.particles.count,
    };
  }

  /** The adapter applied frame `seq` without a throw: its flashes are confirmed (AM-SDD-AV-3). */
  confirm(seq: number): void {
    if (this.disposed || seq !== this.seq) return;
    this.playerFlashes.confirmFrame();
    this.botFlashes.confirmFrame();
  }

  /** The pending queue length (tests only). */
  pendingCount(): number {
    return this.pending.length;
  }

  advance(prev: unknown, curr: unknown, alpha: unknown, presentationDtMs: unknown): ActorFrame | null {
    if (this.disposed) return null;
    const rejected = snapshotView(curr, this.curr, this.mapId);
    if (rejected !== REJECT_NONE) {
      this.counters.framesSkipped = bump(this.counters.framesSkipped);
      return null;
    }
    const c = this.curr;
    let p = c;
    let prevAfter = false;
    if (prev !== curr) {
      if (snapshotView(prev, this.prevSnap, this.mapId) === REJECT_NONE) {
        if (this.prevSnap.tick <= c.tick) p = this.prevSnap;
        else prevAfter = true;
      }
    }
    const regress = this.hasEpoch && c.tick < this.lastCurrTick;
    const changed = this.bound && this.rosterChanged(c);
    if (this.hasEpoch && (regress || prevAfter || changed)) {
      this.clearState();
      this.counters.resets = bump(this.counters.resets);
    }
    if (!this.bound) this.bind(c);
    this.hasEpoch = true;
    this.lastCurrTick = c.tick;
    if (this.qualityDirty) this.applyCaps();

    const a = sanitiseAlpha(alpha);
    this.time.step(p.tick, c.tick, c.phase === PHASE_ENDED, a, presentationDtMs);
    const display = this.time.display;
    this.ctx.display = display;
    this.ctx.dt = this.time.dt;
    this.ctx.alpha = a;
    this.ctx.reducedMotion = this.reducedMotion;

    this.consume(c);
    return this.writeFrame(c, p, a, display);
  }

  private clearState(): void {
    this.time.clear();
    this.bots.clear();
    this.viewModel.clear();
    this.playerFlashes.clear();
    this.botFlashes.clear();
    this.marks.clear();
    this.particles.clear();
    this.hitRing.clear();
    this.bound = false;
    this.boundLength = 0;
    this.hasEpoch = false;
    this.lastCurrTick = -1;
    for (let k = 0; k < ACTOR_CONFIG.MAX_BOTS; k += 1) {
      this.boundIds[k] = '';
      this.lastBotFlash[k] = -1e9;
    }
  }

  private applyCaps(): void {
    const density = this.quality.density;
    this.marks.setCap(capFor(ACTOR_CONFIG.MARK_POOL, density, ACTOR_CONFIG.MARK_MIN));
    this.botFlashes.setCap(capFor(ACTOR_CONFIG.BOT_FLASH_POOL, density, ACTOR_CONFIG.BOT_FLASH_MIN));
    const particleCap = this.quality.advanced
      ? capFor(ACTOR_CONFIG.PARTICLE_POOL, density, ACTOR_CONFIG.PARTICLE_MIN)
      : 0;
    this.particles.setCap(particleCap);
    this.qualityDirty = false;
  }

  private rosterChanged(c: ViewSnapshot): boolean {
    if (c.reported !== this.boundLength) return true;
    for (let k = 0; k < c.count; k += 1) {
      const b = c.bots[k];
      if (b === undefined || b.id !== this.boundIds[k]) return true;
    }
    return false;
  }

  /** Binds rigs to roster ids; counts the unusable and duplicate ids and the entries over the cap. */
  private bind(c: ViewSnapshot): void {
    this.boundLength = c.reported;
    const over = c.reported - ACTOR_CONFIG.MAX_BOTS;
    if (over > 0) this.counters.botsOverCap = bump(this.counters.botsOverCap, over);
    for (let k = 0; k < ACTOR_CONFIG.MAX_BOTS; k += 1) {
      const b = c.bots[k];
      const id = k < c.count && b !== undefined ? b.id : '';
      this.boundIds[k] = id;
      if (k >= c.count) continue;
      if (id === '') {
        this.counters.idsUnusable = bump(this.counters.idsUnusable);
        continue;
      }
      for (let j = 0; j < k; j += 1) {
        if (this.boundIds[j] === id) {
          this.counters.rosterDuplicates = bump(this.counters.rosterDuplicates);
          break;
        }
      }
    }
    this.bound = true;
  }

  /** The rig index bound to an id (the first match), or -1. */
  private routeBot(id: string): number {
    if (id === '') return -1;
    for (let k = 0; k < ACTOR_CONFIG.MAX_BOTS; k += 1) {
      if (this.boundIds[k] === id) return k;
    }
    return -1;
  }

  /** A5: applies the queued events inside the admission window, in arrival order. */
  private consume(c: ViewSnapshot): void {
    const n = Math.min(this.pending.length, ACTOR_CONFIG.PENDING_MAX);
    this.hitRing.clear();
    for (let i = 0; i < n; i += 1) {
      const e = this.pending[i];
      if (e === undefined) continue;
      const verdict = admitEvent(c.tick, e.tick);
      if (verdict === WINDOW_FUTURE) {
        this.counters.eventsFuture = bump(this.counters.eventsFuture);
        continue;
      }
      if (verdict === WINDOW_STALE) {
        this.counters.eventsStale = bump(this.counters.eventsStale);
        continue;
      }
      this.counters.eventsApplied = bump(this.counters.eventsApplied);
      this.applyEvent(e, c);
    }
    clearQueue(this.pending);
  }

  private applyEvent(e: PendingEvent, c: ViewSnapshot): void {
    const playerId = c.player.id;
    if (e.kind === EV_SHOT_FIRED) {
      if (playerId !== '' && e.id === playerId) {
        this.viewModel.noteKick(e.tick, e.weapon);
        this.playerFlashes.add(e.tick, e.shotId, -1);
        return;
      }
      const k = this.routeBot(e.id);
      if (k < 0) {
        this.counters.eventsUnbound = bump(this.counters.eventsUnbound);
        return;
      }
      const last = this.lastBotFlash[k] ?? -1e9;
      const limited =
        this.reducedMotion && e.tick >= last && e.tick - last < ACTOR_CONFIG.RM_BOT_FLASH_GAP_TICKS;
      if (limited) return;
      this.lastBotFlash[k] = e.tick;
      this.botFlashes.add(e.tick, e.shotId, k);
      return;
    }
    if (e.kind === EV_SHOT_HIT) {
      this.hitRing.write(e.shotId);
      if (playerId !== '' && e.id === playerId) return;
      const k = this.routeBot(e.id);
      const b = k >= 0 ? c.bots[k] : undefined;
      if (b === undefined || !b.usable) {
        this.counters.eventsUnbound = bump(this.counters.eventsUnbound);
        return;
      }
      if (this.quality.advanced) {
        const y = e.head ? ACTOR_CONFIG.SPARK_HEAD_Y : ACTOR_CONFIG.SPARK_CHEST_Y;
        this.particles.sparks(e.shotId, e.tick, b.pos.x, b.pos.y + y, b.pos.z);
      }
      return;
    }
    if (e.kind === EV_SHOT_IMPACT) {
      if (this.hitRing.has(e.shotId)) {
        this.counters.marksSuppressed = bump(this.counters.marksSuppressed);
        return;
      }
      this.marks.add(e);
      if (this.quality.advanced) {
        const len = Math.sqrt(e.nx * e.nx + e.ny * e.ny + e.nz * e.nz);
        const nx = e.nx / len;
        const ny = e.ny / len;
        const nz = e.nz / len;
        const o = ACTOR_CONFIG.MARK_OFFSET_M;
        this.particles.dust(e.shotId, e.tick, e.px + nx * o, e.py + ny * o, e.pz + nz * o, nx, ny, nz);
      }
      return;
    }
    if (e.kind === EV_ENTITY_KILLED) {
      if (playerId !== '' && e.id === playerId) return;
      const k = this.routeBot(e.id);
      if (k < 0) {
        this.counters.eventsUnbound = bump(this.counters.eventsUnbound);
        return;
      }
      this.bots.noteKill(k, e.tick);
      const b = c.bots[k];
      if (this.quality.advanced && b !== undefined && b.usable) {
        this.particles.death(e.tick * ACTOR_CONFIG.MAX_BOTS + k, e.tick, b.pos.x, b.pos.y, b.pos.z);
      }
      return;
    }
    if (e.kind === EV_WEAPON && e.wkind === WEAPON_EMPTY && playerId !== '' && e.id === playerId) {
      this.viewModel.noteEmpty(e.tick);
    }
  }

  /** A6 and A7: steps every effect to the display tick and writes the reused frame. */
  private writeFrame(c: ViewSnapshot, p: ViewSnapshot, a: number, display: number): ActorFrame {
    const f = this.frame;
    this.playerFlashes.expire(display);
    this.botFlashes.expire(display);
    this.playerFlashes.beginFrame();
    this.botFlashes.beginFrame();

    for (let k = 0; k < ACTOR_CONFIG.MAX_BOTS; k += 1) {
      const rec = f.bots[k];
      const cb = c.bots[k];
      const pb = p.bots[k];
      if (rec === undefined) continue;
      if (cb === undefined || pb === undefined || k >= c.count) {
        rec.visible = false;
        continue;
      }
      if (!cb.usable) this.counters.botsUnusable = bump(this.counters.botsUnusable);
      this.bots.write(k, rec, cb, pb, pb.id === cb.id, this.ctx);
    }

    this.viewModel.write(f.viewModel, c.player, this.ctx);
    const pf = f.viewModel.flash;
    pf.visible = false;
    if (f.viewModel.visible) {
      const s = this.playerFlashes.newest(display);
      if (s !== undefined) {
        s.inFrame = true;
        pf.visible = true;
        pf.scale = this.reducedMotion
          ? ACTOR_CONFIG.FLASH_SIZE_RM_M
          : ACTOR_CONFIG.FLASH_SIZE_M * this.flashJitter(s.shotId);
        pf.spinRad = this.reducedMotion ? 0 : TURN * hash01(s.shotId, 0, ACTOR_CONFIG.SALT_FLASH_SPIN);
      }
    }

    for (let j = 0; j < ACTOR_CONFIG.BOT_FLASH_POOL; j += 1) {
      const rec = f.botFlashes[j];
      const s = this.botFlashes.slots[j];
      if (rec === undefined) continue;
      rec.visible = false;
      if (s === undefined || j >= this.botFlashes.cap || !this.botFlashes.eligible(s, display)) continue;
      const k = s.botIndex;
      const rig = f.bots[k];
      const bot = c.bots[k];
      if (rig === undefined || bot === undefined || !rig.visible || !bot.alive) continue;
      placeMuzzle(rig, rec);
      s.inFrame = true;
      rec.visible = true;
      rec.scale = ACTOR_CONFIG.FLASH_SIZE_M * this.flashJitter(s.shotId);
      rec.spinRad = TURN * hash01(s.shotId, 0, ACTOR_CONFIG.SALT_FLASH_SPIN);
    }

    if (c.player.cameraOk) {
      const usePrev = p.player.cameraOk;
      this.camYawDeg = usePrev ? shortestArcDeg(p.player.yawDeg, c.player.yawDeg, a) : c.player.yawDeg;
      this.camPitchDeg = usePrev ? lerp(p.player.pitchDeg, c.player.pitchDeg, a) : c.player.pitchDeg;
    }
    f.camera.yawRad = this.camYawDeg * RAD_PER_DEG;
    f.camera.pitchRad = this.camPitchDeg * RAD_PER_DEG;
    this.basis.set(f.camera.yawRad, f.camera.pitchRad);

    f.marks.count = this.marks.count;
    f.marks.version = this.marks.version;
    if (this.quality.advanced) this.particles.write(display, this.basis, f.particles);
    else f.particles.count = 0;

    this.seq = bump(this.seq);
    f.seq = this.seq;
    this.counters.framesApplied = bump(this.counters.framesApplied);
    return f;
  }

  private flashJitter(shotId: number): number {
    const span = ACTOR_CONFIG.FLASH_SCALE_MAX - ACTOR_CONFIG.FLASH_SCALE_MIN;
    return ACTOR_CONFIG.FLASH_SCALE_MIN + span * hash01(shotId, 0, ACTOR_CONFIG.SALT_FLASH_SCALE);
  }
}
