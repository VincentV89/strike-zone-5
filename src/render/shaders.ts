/** GLSL ES 3.00 shader sources for the WebGL2 renderer. */

const LIT_VERTEX_BODY = /* glsl */ `
uniform mat4 uViewProj;
uniform mat4 uLightViewProj;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
flat out float vLayer;
out vec4 vColor;
out vec4 vLightPos;
void main() {
#ifdef INSTANCED
  vec4 world = aModel * vec4(aPos, 1.0);
  vNormal = normalize(mat3(aModel) * aNormal);
#else
  vec4 world = vec4(aPos, 1.0);
  vNormal = aNormal;
#endif
  vWorld = world.xyz;
  vUv = aUv;
  vLayer = aLayer;
  vColor = aColor;
  vLightPos = uLightViewProj * world;
  gl_Position = uViewProj * world;
}
`;

const ATTRIBUTES = /* glsl */ `
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aLayer;
layout(location = 4) in vec4 aColor;
`;

export const STATIC_VERTEX = `#version 300 es
${ATTRIBUTES}
${LIT_VERTEX_BODY}`;

export const INSTANCED_VERTEX = `#version 300 es
#define INSTANCED 1
${ATTRIBUTES}
layout(location = 5) in mat4 aModel;
${LIT_VERTEX_BODY}`;

export const LIT_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2DArray;
precision highp sampler2DShadow;
uniform sampler2DArray uTextures;
uniform sampler2DShadow uShadowMap;
uniform int uShadowMode;
uniform float uShadowTexel;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientSky;
uniform vec3 uAmbientGround;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uCameraPos;
uniform vec4 uFlash;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
flat in float vLayer;
in vec4 vColor;
in vec4 vLightPos;
out vec4 outColor;

float shadowFactor(float ndl) {
  if (uShadowMode == 0) return 1.0;
  vec3 p = vLightPos.xyz / vLightPos.w * 0.5 + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  float bias = max(0.0022 * (1.0 - ndl), 0.0006);
  p.z -= bias;
  if (uShadowMode == 1) return texture(uShadowMap, p);
  float sum = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      sum += texture(uShadowMap, vec3(p.xy + vec2(float(x), float(y)) * uShadowTexel, p.z));
    }
  }
  return sum / 9.0;
}

void main() {
  vec4 tex = texture(uTextures, vec3(vUv, vLayer));
  vec3 albedo = tex.rgb * vColor.rgb;
  float dist = length(vWorld - uCameraPos);
  float fog = clamp(1.0 - exp(-pow(uFogDensity * dist, 2.0)), 0.0, 1.0);
  if (vColor.a > 0.5) {
    outColor = vec4(mix(albedo, uFogColor, fog * 0.5), 1.0);
    return;
  }
  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, -uSunDir), 0.0);
  float shadow = shadowFactor(ndl);
  vec3 ambient = mix(uAmbientGround, uAmbientSky, n.y * 0.5 + 0.5);
  vec3 light = ambient + uSunColor * ndl * shadow;
  if (uFlash.w > 0.0) {
    vec3 toFlash = uFlash.xyz - vWorld;
    float d = length(toFlash);
    light += vec3(1.0, 0.78, 0.45) * uFlash.w * max(dot(n, toFlash / max(d, 0.001)), 0.0) / (1.0 + d * d * 0.5);
  }
  vec3 color = albedo * light;
  color = color / (1.0 + color * 0.22);
  outColor = vec4(mix(color, uFogColor, fog), 1.0);
}
`;

export const SHADOW_STATIC_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uLightViewProj;
void main() {
  gl_Position = uLightViewProj * vec4(aPos, 1.0);
}
`;

export const SHADOW_INSTANCED_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 5) in mat4 aModel;
uniform mat4 uLightViewProj;
void main() {
  gl_Position = uLightViewProj * aModel * vec4(aPos, 1.0);
}
`;

export const SHADOW_FRAGMENT = `#version 300 es
precision mediump float;
void main() {}
`;

export const SKY_VERTEX = `#version 300 es
out vec2 vNdc;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  vNdc = p;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const SKY_FRAGMENT = `#version 300 es
precision highp float;
uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
in vec2 vNdc;
out vec4 outColor;
void main() {
  vec4 far = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(far.xyz / far.w - uCameraPos);
  float t = clamp(dir.y * 1.6 + 0.05, 0.0, 1.0);
  vec3 sky = mix(uSkyHorizon, uSkyTop, sqrt(t));
  float sun = max(dot(dir, -uSunDir), 0.0);
  sky += uSunColor * (pow(sun, 900.0) * 1.5 + pow(sun, 12.0) * 0.12);
  outColor = vec4(sky, 1.0);
}
`;
