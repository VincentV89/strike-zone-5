import {
  type Mat4,
  type Vec3,
  fpsViewMat4,
  invertMat4,
  lookAtMat4,
  mat4,
  multiplyMat4,
  normalizeVec3,
  orthoMat4,
  perspectiveMat4,
  vec3,
} from '../core/math';
import { MATERIAL_COUNT, type MapDefinition } from '../maps/mapTypes';
import { INSTANCE_FLOATS, type InstanceBuffer } from './instanceBuffer';
import { VERTEX_STRIDE, buildStaticMesh, buildUnitCube } from './meshBuilder';
import { QUALITY_PRESETS, type QualityPreset, effectivePixelRatio } from './quality';
import {
  INSTANCED_VERTEX,
  LIT_FRAGMENT,
  SHADOW_FRAGMENT,
  SHADOW_INSTANCED_VERTEX,
  SHADOW_STATIC_VERTEX,
  SKY_FRAGMENT,
  SKY_VERTEX,
  STATIC_VERTEX,
} from './shaders';
import { TEXTURE_SIZE, generateTextureArray } from './textures';
import type { GraphicsQuality } from '../config/gameConfig';

export interface CameraState {
  position: Vec3;
  yaw: number;
  pitch: number;
  fovDegrees: number;
}

export interface RenderFrame {
  camera: CameraState;
  /** Dynamic world-space boxes (bots, effects). */
  world: InstanceBuffer;
  /** First-person weapon boxes (world-space, drawn after clearing depth). */
  viewModel: InstanceBuffer;
  /** Muzzle-flash point light. */
  flash: { position: Vec3; intensity: number };
}

interface ProgramInfo {
  program: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation>;
}

export class RendererError extends Error {}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new RendererError('Could not create shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'unknown error';
    gl.deleteShader(shader);
    throw new RendererError(`Shader compile failed: ${log}`);
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext, vs: string, fs: string): ProgramInfo {
  const program = gl.createProgram();
  if (!program) throw new RendererError('Could not create program');
  const v = compileShader(gl, gl.VERTEX_SHADER, vs);
  const f = compileShader(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(program, v);
  gl.attachShader(program, f);
  gl.linkProgram(program);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new RendererError(`Program link failed: ${gl.getProgramInfoLog(program) ?? 'unknown error'}`);
  }
  const uniforms = new Map<string, WebGLUniformLocation>();
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (!info) continue;
    const name = info.name.replace(/\[0\]$/, '');
    const loc = gl.getUniformLocation(program, info.name);
    if (loc) uniforms.set(name, loc);
  }
  return { program, uniforms };
}

/**
 * Purpose-built WebGL2 renderer for box worlds: one draw call for all static geometry, one
 * instanced draw for dynamic objects, a directional shadow map, a procedural sky and a
 * separate depth range for the first-person weapon.
 */
export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private readonly litStatic: ProgramInfo;
  private readonly litInstanced: ProgramInfo;
  private readonly shadowStatic: ProgramInfo;
  private readonly shadowInstanced: ProgramInfo;
  private readonly sky: ProgramInfo;
  private readonly textureArray: WebGLTexture;
  private readonly cubeVao: WebGLVertexArrayObject;
  private readonly instanceVbo: WebGLBuffer;
  private readonly skyVao: WebGLVertexArrayObject;
  private instanceCapacityBytes = 0;
  private staticVao: WebGLVertexArrayObject | null = null;
  private staticBuffers: WebGLBuffer[] = [];
  private staticIndexCount = 0;
  private casterIndexCount = 0;
  private cubeIndexCount = 0;
  private shadowFbo: WebGLFramebuffer | null = null;
  private shadowTexture: WebGLTexture | null = null;
  private dummyShadow: WebGLTexture;
  private preset: QualityPreset = QUALITY_PRESETS.medium;
  private map: MapDefinition | null = null;
  private frameIndex = 0;
  private anisotropyExt: EXT_texture_filter_anisotropic | null;
  contextLost = false;

  private readonly view = mat4();
  private readonly proj = mat4();
  private readonly viewProj = mat4();
  private readonly invViewProj = mat4();
  private readonly vmProj = mat4();
  private readonly vmViewProj = mat4();
  private readonly lightView = mat4();
  private readonly lightProj = mat4();
  private readonly lightViewProj = mat4();
  private readonly sunDir = vec3(0, -1, 0);

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance', alpha: false });
    if (!gl) throw new RendererError('WebGL2 is not available in this browser.');
    this.gl = gl;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      console.error('[render] WebGL context lost');
    });
    this.anisotropyExt = gl.getExtension('EXT_texture_filter_anisotropic');

    this.litStatic = createProgram(gl, STATIC_VERTEX, LIT_FRAGMENT);
    this.litInstanced = createProgram(gl, INSTANCED_VERTEX, LIT_FRAGMENT);
    this.shadowStatic = createProgram(gl, SHADOW_STATIC_VERTEX, SHADOW_FRAGMENT);
    this.shadowInstanced = createProgram(gl, SHADOW_INSTANCED_VERTEX, SHADOW_FRAGMENT);
    this.sky = createProgram(gl, SKY_VERTEX, SKY_FRAGMENT);

    this.textureArray = this.createTextureArray();
    this.dummyShadow = this.createDepthTexture(1);

    // Unit cube + per-instance attributes.
    const cube = buildUnitCube();
    this.cubeIndexCount = cube.indices.length;
    const cubeVao = gl.createVertexArray();
    const instanceVbo = gl.createBuffer();
    const cubeVbo = gl.createBuffer();
    const cubeIbo = gl.createBuffer();
    if (!cubeVao || !instanceVbo || !cubeVbo || !cubeIbo) throw new RendererError('Could not allocate GPU buffers');
    this.cubeVao = cubeVao;
    this.instanceVbo = instanceVbo;
    gl.bindVertexArray(cubeVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, cubeVbo);
    gl.bufferData(gl.ARRAY_BUFFER, cube.vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cubeIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cube.indices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);
    const stride = INSTANCE_FLOATS * 4;
    for (let col = 0; col < 4; col++) {
      gl.enableVertexAttribArray(5 + col);
      gl.vertexAttribPointer(5 + col, 4, gl.FLOAT, false, stride, col * 16);
      gl.vertexAttribDivisor(5 + col, 1);
    }
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, stride, 64);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 80);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);

    const skyVao = gl.createVertexArray();
    if (!skyVao) throw new RendererError('Could not allocate sky VAO');
    this.skyVao = skyVao;

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
  }

  private createTextureArray(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new RendererError('Could not create texture');
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      gl.RGBA8,
      TEXTURE_SIZE,
      TEXTURE_SIZE,
      MATERIAL_COUNT,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      generateTextureArray(),
    );
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    return tex;
  }

  private createDepthTexture(size: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new RendererError('Could not create depth texture');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    return tex;
  }

  setQuality(quality: GraphicsQuality): void {
    const gl = this.gl;
    this.preset = QUALITY_PRESETS[quality];
    if (this.shadowTexture) gl.deleteTexture(this.shadowTexture);
    if (this.shadowFbo) gl.deleteFramebuffer(this.shadowFbo);
    this.shadowTexture = null;
    this.shadowFbo = null;
    if (this.preset.shadowMapSize > 0) {
      this.shadowTexture = this.createDepthTexture(this.preset.shadowMapSize);
      const fbo = gl.createFramebuffer();
      if (!fbo) throw new RendererError('Could not create shadow framebuffer');
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTexture, 0);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        console.warn('[render] shadow framebuffer incomplete, disabling shadows', status);
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(this.shadowTexture);
        this.shadowTexture = null;
      } else {
        this.shadowFbo = fbo;
      }
    }
    if (this.anisotropyExt) {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textureArray);
      const max = gl.getParameter(this.anisotropyExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
      gl.texParameterf(gl.TEXTURE_2D_ARRAY, this.anisotropyExt.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(max, this.preset.anisotropy));
    }
    this.resize();
  }

  get quality(): QualityPreset {
    return this.preset;
  }

  /** Uploads the static geometry of a map and configures lighting. */
  loadMap(map: MapDefinition): void {
    const gl = this.gl;
    this.unloadMap();
    this.map = map;
    const mesh = buildStaticMesh(map.boxes);
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    if (!vao || !vbo || !ibo) throw new RendererError('Could not allocate map buffers');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_STRIDE, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, VERTEX_STRIDE, 32);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, VERTEX_STRIDE, 36);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.staticVao = vao;
    this.staticBuffers = [vbo, ibo];
    this.staticIndexCount = mesh.indices.length;
    this.casterIndexCount = mesh.casterIndexCount;

    const d = map.environment.sunDirection;
    normalizeVec3(this.sunDir, vec3(d[0], d[1], d[2]));
    const b = map.bounds;
    const center = vec3((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
    const radius = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 2;
    const eye = vec3(center.x - this.sunDir.x * 150, center.y - this.sunDir.y * 150, center.z - this.sunDir.z * 150);
    const up = Math.abs(this.sunDir.y) > 0.99 ? vec3(0, 0, 1) : vec3(0, 1, 0);
    lookAtMat4(this.lightView, eye, center, up);
    orthoMat4(this.lightProj, -radius, radius, -radius, radius, Math.max(1, 150 - radius - 20), 150 + radius + 20);
    multiplyMat4(this.lightViewProj, this.lightProj, this.lightView);
    this.frameIndex = 0;
  }

  unloadMap(): void {
    const gl = this.gl;
    if (this.staticVao) gl.deleteVertexArray(this.staticVao);
    for (const buf of this.staticBuffers) gl.deleteBuffer(buf);
    this.staticVao = null;
    this.staticBuffers = [];
    this.map = null;
  }

  resize(): void {
    const ratio = effectivePixelRatio(this.preset, window.devicePixelRatio);
    const width = Math.max(1, Math.floor(this.canvas.clientWidth * ratio));
    const height = Math.max(1, Math.floor(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  private uploadInstances(buffer: InstanceBuffer): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    const bytes = buffer.count * INSTANCE_FLOATS * 4;
    if (bytes > this.instanceCapacityBytes) {
      this.instanceCapacityBytes = Math.max(bytes, this.instanceCapacityBytes * 2, 4096);
      gl.bufferData(gl.ARRAY_BUFFER, this.instanceCapacityBytes, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, buffer.data, 0, buffer.count * INSTANCE_FLOATS);
  }

  private setLitUniforms(info: ProgramInfo, viewProj: Mat4, frame: RenderFrame): void {
    const gl = this.gl;
    const env = this.map!.environment;
    const u = info.uniforms;
    gl.uniformMatrix4fv(u.get('uViewProj') ?? null, false, viewProj);
    gl.uniformMatrix4fv(u.get('uLightViewProj') ?? null, false, this.lightViewProj);
    gl.uniform1i(u.get('uTextures') ?? null, 0);
    gl.uniform1i(u.get('uShadowMap') ?? null, 1);
    const shadowsOn = this.shadowFbo !== null && this.preset.shadowFilter > 0;
    gl.uniform1i(u.get('uShadowMode') ?? null, shadowsOn ? this.preset.shadowFilter : 0);
    gl.uniform1f(u.get('uShadowTexel') ?? null, shadowsOn ? 1 / this.preset.shadowMapSize : 0);
    gl.uniform3f(u.get('uSunDir') ?? null, this.sunDir.x, this.sunDir.y, this.sunDir.z);
    gl.uniform3fv(u.get('uSunColor') ?? null, env.sunColor as number[]);
    gl.uniform3fv(u.get('uAmbientSky') ?? null, env.ambientSky as number[]);
    gl.uniform3fv(u.get('uAmbientGround') ?? null, env.ambientGround as number[]);
    gl.uniform3fv(u.get('uFogColor') ?? null, env.fogColor as number[]);
    gl.uniform1f(u.get('uFogDensity') ?? null, env.fogDensity);
    const c = frame.camera.position;
    gl.uniform3f(u.get('uCameraPos') ?? null, c.x, c.y, c.z);
    const f = frame.flash;
    gl.uniform4f(u.get('uFlash') ?? null, f.position.x, f.position.y, f.position.z, f.intensity);
  }

  render(frame: RenderFrame): void {
    if (this.contextLost || !this.map || !this.staticVao) return;
    const gl = this.gl;
    this.resize();
    const width = this.canvas.width;
    const height = this.canvas.height;
    const aspect = width / height;
    const cam = frame.camera;

    fpsViewMat4(this.view, cam.position, cam.yaw, cam.pitch);
    perspectiveMat4(this.proj, (cam.fovDegrees * Math.PI) / 180, aspect, 0.05, 400);
    multiplyMat4(this.viewProj, this.proj, this.view);
    invertMat4(this.invViewProj, this.viewProj);
    perspectiveMat4(this.vmProj, (68 * Math.PI) / 180, aspect, 0.01, 10);
    multiplyMat4(this.vmViewProj, this.vmProj, this.view);

    // --- Shadow pass -------------------------------------------------------------------
    const shadowsOn = this.shadowFbo !== null;
    if (shadowsOn && this.frameIndex % this.preset.shadowUpdateInterval === 0) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
      gl.viewport(0, 0, this.preset.shadowMapSize, this.preset.shadowMapSize);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.5, 3);
      gl.useProgram(this.shadowStatic.program);
      gl.uniformMatrix4fv(this.shadowStatic.uniforms.get('uLightViewProj') ?? null, false, this.lightViewProj);
      gl.bindVertexArray(this.staticVao);
      gl.drawElements(gl.TRIANGLES, this.casterIndexCount, gl.UNSIGNED_INT, 0);
      if (frame.world.count > 0) {
        this.uploadInstances(frame.world);
        gl.useProgram(this.shadowInstanced.program);
        gl.uniformMatrix4fv(this.shadowInstanced.uniforms.get('uLightViewProj') ?? null, false, this.lightViewProj);
        gl.bindVertexArray(this.cubeVao);
        gl.drawElementsInstanced(gl.TRIANGLES, this.cubeIndexCount, gl.UNSIGNED_SHORT, 0, frame.world.count);
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    this.frameIndex++;

    // --- Main pass ---------------------------------------------------------------------
    gl.viewport(0, 0, width, height);
    const fog = this.map.environment.fogColor;
    gl.clearColor(fog[0], fog[1], fog[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textureArray);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture ?? this.dummyShadow);

    // Sky (outdoor maps; indoor maps still draw it but it is hidden by the roof).
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(this.sky.program);
    const env = this.map.environment;
    const su = this.sky.uniforms;
    gl.uniformMatrix4fv(su.get('uInvViewProj') ?? null, false, this.invViewProj);
    gl.uniform3f(su.get('uCameraPos') ?? null, cam.position.x, cam.position.y, cam.position.z);
    gl.uniform3fv(su.get('uSkyTop') ?? null, env.skyTop as number[]);
    gl.uniform3fv(su.get('uSkyHorizon') ?? null, env.skyHorizon as number[]);
    gl.uniform3f(su.get('uSunDir') ?? null, this.sunDir.x, this.sunDir.y, this.sunDir.z);
    gl.uniform3fv(su.get('uSunColor') ?? null, env.indoor ? [0, 0, 0] : (env.sunColor as number[]));
    gl.bindVertexArray(this.skyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);

    gl.useProgram(this.litStatic.program);
    this.setLitUniforms(this.litStatic, this.viewProj, frame);
    gl.bindVertexArray(this.staticVao);
    gl.drawElements(gl.TRIANGLES, this.staticIndexCount, gl.UNSIGNED_INT, 0);

    if (frame.world.count > 0) {
      this.uploadInstances(frame.world);
      gl.useProgram(this.litInstanced.program);
      this.setLitUniforms(this.litInstanced, this.viewProj, frame);
      gl.bindVertexArray(this.cubeVao);
      gl.drawElementsInstanced(gl.TRIANGLES, this.cubeIndexCount, gl.UNSIGNED_SHORT, 0, frame.world.count);
    }

    // --- First-person weapon -------------------------------------------------------------
    if (frame.viewModel.count > 0) {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      this.uploadInstances(frame.viewModel);
      gl.useProgram(this.litInstanced.program);
      this.setLitUniforms(this.litInstanced, this.vmViewProj, frame);
      gl.bindVertexArray(this.cubeVao);
      gl.drawElementsInstanced(gl.TRIANGLES, this.cubeIndexCount, gl.UNSIGNED_SHORT, 0, frame.viewModel.count);
    }
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    this.unloadMap();
    if (this.shadowTexture) gl.deleteTexture(this.shadowTexture);
    if (this.shadowFbo) gl.deleteFramebuffer(this.shadowFbo);
    gl.deleteTexture(this.textureArray);
    gl.deleteTexture(this.dummyShadow);
  }
}
