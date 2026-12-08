import * as THREE from 'three';
import { DEG } from '../core/math';
import type { Simulation } from '../game/simulation';
import type { MapDefinition } from '../maps/types';
import { BOT_COUNTS, type QualityPreset } from '../settings/settings';
import { WEAPONS } from '../weapons/weaponDefs';
import { BotInstances } from './botInstances';
import { BotModel } from './botModel';
import { Effects } from './effects';
import { buildMapScene, type BuiltMap } from './mapRenderer';
import { qualitySettings, type QualitySettings } from './quality';
import { ViewModel } from './viewModel';

export interface RenderInfo {
  drawCalls: number;
  triangles: number;
  pixelRatio: number;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  quality: QualityPreset;
  verticalFov: number;
  horizontalFov: number;
  width: number;
  height: number;
  gpu: string;
}

/** Converts a horizontal FOV (deg) into the vertical FOV Three.js cameras use. */
export function verticalFromHorizontal(hFovDeg: number, aspect: number): number {
  return (2 * Math.atan(Math.tan((hFovDeg * DEG) / 2) / aspect)) / DEG;
}

/**
 * Three.js presentation of the simulation: map geometry, bot models, first-person weapon,
 * effects and camera. Reads simulation state every frame and reacts to simulation events.
 */
export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 400);
  readonly viewModel = new ViewModel();
  effects: Effects;
  private quality: QualitySettings;
  private built: BuiltMap | null = null;
  private mapDef: MapDefinition | null = null;
  private readonly botModels = new Map<string, BotModel>();
  private readonly botInstances: BotInstances;
  /** Same models as {@link botModels}, in instance-slot order. */
  private botModelList: BotModel[] = [];
  private unsubscribers: (() => void)[] = [];
  private lastInfo = { calls: 0, triangles: 0 };
  /** Horizontal FOV from settings (deg). */
  fovSetting = 90;
  readonly gpu: string;

  constructor(canvas: HTMLCanvasElement, preset: QualityPreset) {
    this.quality = qualitySettings(preset, window.devicePixelRatio || 1);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: preset === 'high',
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;
    this.camera.rotation.order = 'YXZ';
    this.botInstances = new BotInstances(
      BOT_COUNTS[BOT_COUNTS.length - 1] as number,
      this.quality.shadows,
    );
    this.scene.add(this.botInstances.group);
    this.effects = new Effects(this.quality.maxDecals, this.quality.maxParticles);
    this.scene.add(this.effects.group);
    this.gpu = GameRenderer.describeGpu(this.renderer);
    this.applyRendererQuality();
  }

  static describeGpu(renderer: THREE.WebGLRenderer): string {
    try {
      const gl = renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const value = ext
        ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER);
      return String(value);
    } catch {
      return 'unknown';
    }
  }

  get qualityPreset(): QualityPreset {
    return this.quality.preset;
  }

  private applyRendererQuality(): void {
    this.renderer.setPixelRatio(this.quality.pixelRatio);
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.resize();
  }

  /** Switches graphics preset; rebuilds the map scene when shadows/texture budgets change. */
  setQuality(preset: QualityPreset): void {
    if (preset === this.quality.preset) return;
    this.quality = qualitySettings(preset, window.devicePixelRatio || 1);
    this.applyRendererQuality();
    this.scene.remove(this.effects.group);
    this.effects.dispose();
    this.effects = new Effects(this.quality.maxDecals, this.quality.maxParticles);
    this.scene.add(this.effects.group);
    if (this.mapDef) this.loadMap(this.mapDef);
    this.botInstances.setShadows(this.quality.shadows);
  }

  resize(): void {
    const canvas = this.renderer.domElement;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.viewModel.setAspect(this.camera.aspect);
  }

  loadMap(def: MapDefinition): void {
    if (this.built) {
      this.scene.remove(this.built.group);
      this.built.dispose();
    }
    this.mapDef = def;
    this.built = buildMapScene(def, this.quality);
    this.scene.add(this.built.group);
    this.scene.background = new THREE.Color(def.lighting.sky);
    this.scene.fog = new THREE.Fog(def.lighting.fog, def.lighting.fogNear, def.lighting.fogFar);
  }

  /** Compiles shaders up-front so the first combat frame does not hitch. */
  warmUp(): void {
    this.renderer.compile(this.scene, this.camera);
    this.renderer.compile(this.viewModel.scene, this.viewModel.camera);
  }

  /** (Re)creates bot models to match the simulation's bots and wires simulation events. */
  attach(sim: Simulation): void {
    for (const u of this.unsubscribers) u();
    this.unsubscribers = [];
    this.botModels.clear();
    for (const bot of sim.ai.bots) this.botModels.set(bot.id, new BotModel(this.quality.shadows));
    this.botModelList = [...this.botModels.values()];
    this.effects.clear();
    this.viewModel.setWeapon(sim.weapons.current, 0.01);
    const ev = sim.events;
    this.unsubscribers.push(
      ev.on('playerShot', (e) => {
        this.viewModel.fire();
        if (e.result.kind === 'world') this.effects.impact(e.result.point, e.result.normal);
      }),
      ev.on('botHit', (e) => this.effects.hit(e.point, e.part === 'head')),
      ev.on('botShot', (e) => {
        this.botModels.get(e.botId)?.fire();
        const end = e.result.kind === 'miss' ? e.result.end : e.result.point;
        this.effects.tracer({ x: e.origin.x, y: e.origin.y - 0.15, z: e.origin.z }, end);
        if (e.result.kind === 'world') this.effects.impact(e.result.point, e.result.normal);
      }),
      ev.on('weapon', (e) => {
        if (e.type === 'switch') this.viewModel.setWeapon(e.weapon, e.drawTime);
        else if (e.type === 'reloadStart') this.viewModel.startReload(e.duration);
        else if (e.type === 'reloadCancel') this.viewModel.cancelReload();
      }),
      ev.on('kill', (e) => {
        const bot = sim.ai.bots.find((b) => b.id === e.victimId);
        this.botModels.get(e.victimId)?.die(bot ? Math.sin(bot.yaw - sim.player.yaw) : 1);
      }),
    );
  }

  render(sim: Simulation, dt: number): void {
    const eye = sim.player.eyePosition;
    this.camera.position.set(eye.x, eye.y, eye.z);
    this.camera.rotation.set(sim.viewPitch, sim.player.yaw, 0, 'YXZ');
    const weapon = WEAPONS[sim.weapons.current];
    const hFov = sim.weapons.scoped && weapon.scopeFov ? weapon.scopeFov : this.fovSetting;
    const vFov = verticalFromHorizontal(hFov, this.camera.aspect);
    if (Math.abs(this.camera.fov - vFov) > 1e-3) {
      this.camera.fov = vFov;
      this.camera.updateProjectionMatrix();
    }
    for (const bot of sim.ai.bots) {
      const model = this.botModels.get(bot.id);
      if (!model) continue;
      if (!bot.alive) model.die(1);
      model.update(dt, bot.pos, bot.yaw, bot.pitch, Math.hypot(bot.velocity.x, bot.velocity.z));
    }
    this.botInstances.sync(this.botModelList);
    this.effects.update(dt);
    this.viewModel.setHidden(sim.weapons.scoped || !sim.vitals.alive);
    this.viewModel.update(dt, sim.player.horizontalSpeed, sim.player.body.grounded);

    this.renderer.info.reset();
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.clearDepth();
    this.renderer.render(this.viewModel.scene, this.viewModel.camera);
    this.lastInfo = {
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    };
  }

  info(): RenderInfo {
    const canvas = this.renderer.domElement;
    return {
      drawCalls: this.lastInfo.calls,
      triangles: this.lastInfo.triangles,
      pixelRatio: this.renderer.getPixelRatio(),
      shadowsEnabled: this.renderer.shadowMap.enabled,
      shadowMapSize: this.quality.shadowMapSize,
      quality: this.quality.preset,
      verticalFov: this.camera.fov,
      horizontalFov:
        (2 * Math.atan(Math.tan((this.camera.fov * DEG) / 2) * this.camera.aspect)) / DEG,
      width: canvas.width,
      height: canvas.height,
      gpu: this.gpu,
    };
  }
}
