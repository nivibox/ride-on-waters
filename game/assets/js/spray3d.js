// Pure WebGL2 3D World-Space Water Spray, Flying Droplets, Rooster-Tail Carve Sheets,
// Splashdown Crowns, Rock-Crash Plumes, Fish-Breach Eruptions & Storm Rain/Spindrift

import { getWaveHeight } from './wave.js';

const MAX_PARTICLES = 2600;
const STRIDE_FLOATS = 12; // aPosAge (4) + aVelSize (4) + aMeta (4)
const GRAVITY_DROP = 19.5;
const GRAVITY_FOAM = 16.0;
const GRAVITY_MIST = 4.2;
const GRAVITY_RAIN = 6.0;

const KIND_DROP = 0; // Glossy refracting water droplet / bead
const KIND_MIST = 1; // Airy sunlit sea-spray mist / lacy rooster-tail sheet
const KIND_FOAM = 2; // Frothy heavy whitewater foam clump
const KIND_RAIN = 3; // Velocity-stretched driving rain / spindrift streak
const KIND_BREAKER = 4; // Waterline-anchored sheet (velocity stores outward xz and peak height)

const DEFAULT_MOOD = {
  skyHoriz: [0.56, 0.84, 1.0],
  sunColor: [1.05, 0.97, 0.85],
  sunDir: [0.22, 0.46, -0.86],
  shallowWater: [0.022, 0.36, 0.38],
  foamColor: [0.97, 0.99, 1.0],
  fogColor: [0.56, 0.82, 0.96],
  stormMix: 0
};

export const SPRAY_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aPosAge;   // xyz = world pos, w = normalized age [0..1]
layout(location = 2) in vec4 aVelSize;  // xyz = world vel, w = base world radius/width
layout(location = 3) in vec4 aMeta;     // x = kind, y = seed, z = maxLife, w = opacity

uniform mat4 uVP;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamPos;
uniform vec3 uSunDir;

out vec2 vLocal;
out vec2 vSun2D;
out vec3 vWorldPos;
out float vAge;
out float vMaxLife;
out float vKind;
out float vSeed;
out float vOpacity;
out float vStretchMask;
out float vNearFade;

void main() {
  vec3 pos = aPosAge.xyz;
  float age = clamp(aPosAge.w, 0.0, 1.0);
  vec3 vel = aVelSize.xyz;
  float baseSize = aVelSize.w;
  float kind = aMeta.x;
  float seed = aMeta.y;
  float maxLife = max(aMeta.z, 0.05);
  float opacity = aMeta.w;

  vec3 right = length(uCamRight) > 0.001 ? normalize(uCamRight) : vec3(1.0, 0.0, 0.0);
  vec3 up = length(uCamUp) > 0.001 ? normalize(uCamUp) : vec3(0.0, 1.0, 0.0);
  vec3 toCam = uCamPos - pos;
  float camDist = max(length(toCam), 0.1);

  // Fade particles smoothly near camera lens so droplets never turn into oversized foreground marbles
  float nearFade = kind > 2.5 && kind < 3.5
    ? smoothstep(1.2, 4.2, camDist)
    : smoothstep(0.95, 2.35, camDist);

  // Project velocity onto camera image plane for velocity-aligned stretching
  vec2 velScreen = vec2(dot(vel, right), dot(vel, up));
  float velProjLen = length(velScreen);
  vec2 velDir = velProjLen > 0.001 ? (velScreen / velProjLen) : vec2(0.0, 1.0);
  vec2 velPerp = vec2(-velDir.y, velDir.x);
  float velBlend = smoothstep(0.15, 2.2, velProjLen);

  float spin = seed * 6.2831853 + (fract(seed * 7.13) - 0.5) * age * 1.9;
  float cs = cos(spin);
  float sn = sin(spin);
  vec2 rotX = vec2(cs, sn);
  vec2 rotY = vec2(-sn, cs);

  vec2 axisX = rotX;
  vec2 axisY = rotY;
  float halfW = baseSize;
  float halfL = baseSize;
  float stretchMask = 0.0;

  if (kind < 0.5) {
    // Kind 0: Crisp sparkling fine sunlit ocean water spray droplet / micro-streak
    float r = baseSize * (0.85 + 0.18 * (1.0 - age));
    r = max(r, camDist * 0.0014);
    float stretch = 1.0 + clamp(velProjLen * 0.12, 0.0, 3.2) * velBlend;
    vec2 blendX = mix(rotX, velDir, velBlend);
    axisX = length(blendX) > 0.001 ? normalize(blendX) : velDir;
    axisY = vec2(-axisX.y, axisX.x);
    halfL = r * stretch;
    halfW = r * mix(1.0, 0.68, clamp((stretch - 1.0) * 0.55, 0.0, 1.0));
    stretchMask = clamp((stretch - 1.12) * 0.85, 0.0, 1.0);
  } else if (kind < 1.5) {
    // Kind 1: Airy sunlit sea-spray mist & torn rooster-tail sheet
    float grow = 0.68 + pow(max(age, 0.0001), 0.64) * 1.48;
    float r = baseSize * grow;
    float stretch = 1.0 + clamp(velProjLen * 0.044, 0.0, 1.12) * (1.0 - age * 0.72) * velBlend;
    float alignMix = clamp((1.0 - age * 0.85) * 0.72 * velBlend, 0.0, 1.0);
    vec2 blendX = mix(rotX, velDir, alignMix);
    axisX = length(blendX) > 0.001 ? normalize(blendX) : velDir;
    axisY = vec2(-axisX.y, axisX.x);
    halfL = r * stretch;
    halfW = r;
    stretchMask = clamp((stretch - 1.08) * 0.7, 0.0, 1.0);
  } else if (kind < 2.5) {
    // Kind 2: Heavy frothy whitewater foam splash clump
    float r = baseSize * (0.76 + age * 0.56);
    float stretch = 1.0 + clamp(velProjLen * 0.048, 0.0, 1.05) * (1.0 - age * 0.55) * velBlend;
    vec2 blendX = mix(rotX, velDir, velBlend * 0.65);
    axisX = length(blendX) > 0.001 ? normalize(blendX) : velDir;
    axisY = vec2(-axisX.y, axisX.x);
    halfL = r * stretch;
    halfW = r;
    stretchMask = clamp((stretch - 1.08) * 0.6, 0.0, 1.0);
  } else if (kind < 3.5) {
    // Kind 3: Velocity-stretched driving rain / ocean crest spindrift streak
    float w = max(baseSize, camDist * 0.0017);
    float l = max(baseSize * (16.0 + fract(seed * 19.7) * 16.0), velProjLen * 0.046);
    axisX = velDir;
    axisY = velPerp;
    halfL = l * 0.5;
    halfW = w;
    stretchMask = 1.0;
  }

  // Build world-space corner keeping strictly CCW front-facing winding toward camera
  vec2 offset2D = axisX * (aCorner.x * halfL) + axisY * (aCorner.y * halfW);
  vec3 worldPos = pos + right * offset2D.x + up * offset2D.y;

  if (kind > 3.5) {
    // The foot of a breaking sheet rides the swell. Its lip rises and
    // pitches out from the rock, then folds back into the water.
    float lift = 4.0 * age * (1.0 - age);
    float v = aCorner.y * 0.5 + 0.5;
    vec2 tangent = vec2(vel.z, -vel.x);
    tangent = normalize(tangent * dot(tangent, right.xz) + right.xz * 0.75);
    worldPos.xz = pos.xz + tangent * aCorner.x * baseSize * (0.72 + age * 0.55)
      + vel.xz * v * (0.34 + age * 1.42) * baseSize;
    worldPos.y = pos.y - 0.48 + v * (0.62 + lift * vel.y);
  }

  // Project true 3D sun direction into this quad's local (axisX, axisY) plane
  vec3 sunL = length(uSunDir) > 0.001 ? normalize(uSunDir) : vec3(0.0, 1.0, 0.0);
  vec2 sunScreen = vec2(dot(sunL, right), dot(sunL, up));
  float sunScreenLen = length(sunScreen);
  vec2 sunDirScreen = sunScreenLen > 0.02 ? (sunScreen / sunScreenLen) : vec2(0.0, 1.0);
  vec2 sun2D = vec2(dot(sunDirScreen, axisX), dot(sunDirScreen, axisY));

  vLocal = aCorner;
  vSun2D = sun2D;
  vWorldPos = worldPos;
  vAge = age;
  vMaxLife = maxLife;
  vKind = kind;
  vSeed = seed;
  vOpacity = opacity;
  vStretchMask = stretchMask;
  vNearFade = nearFade;

  gl_Position = uVP * vec4(worldPos, 1.0);
}`;

export const SPRAY_FS = `#version 300 es
precision highp float;

in vec2 vLocal;
in vec2 vSun2D;
in vec3 vWorldPos;
in float vAge;
in float vMaxLife;
in float vKind;
in float vSeed;
in float vOpacity;
in float vStretchMask;
in float vNearFade;

uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyHoriz;
uniform vec3 uShallowWater;
uniform vec3 uFoamColor;
uniform vec3 uFogColor;
uniform float uStormMix;
uniform float uTime;
uniform float uLightning;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 acesToneMap(vec3 c) {
  return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  if (vNearFade <= 0.004) discard;

  vec3 toPart = vWorldPos - uCamPos;
  float camDist = max(length(toPart), 0.1);
  vec3 viewDir = toPart / camDist;
  vec3 sunDir = length(uSunDir) > 0.001 ? normalize(uSunDir) : vec3(0.0, 1.0, 0.0);

  // Backlit Mie forward-scattering (silvery/golden spray glow when looking toward sun)
  float sunCos = max(dot(viewDir, sunDir), 0.0001);
  float sunVis = 1.0 - uStormMix * 0.72;
  float mieGlow = (pow(sunCos, 5.0) * 0.48 + pow(sunCos, 20.0) * 0.92) * sunVis;
  float elapsed = vAge * vMaxLife;
  vec2 seedOff = vec2(vSeed * 19.7, fract(vSeed * 7.31) * 23.1);
  vec2 sun2D = length(vSun2D) > 0.01 ? normalize(vSun2D) : vec2(0.0, 1.0);

  vec3 col = vec3(1.0);
  float alpha = 0.0;

  if (vKind < 0.5) {
    // --- KIND 0: Crisp Sparkling Sunlit Fine Ocean Spray Droplet (ZERO dark grey glass marbles!) ---
    vec2 p = vLocal;
    float taper = mix(1.0, 1.0 - smoothstep(0.32, -0.96, p.x) * 0.42, vStretchMask);
    p.y /= max(taper, 0.42);
    float d = length(p);
    if (d > 0.92) discard;

    float mask = 1.0 - smoothstep(0.36, 0.90, d);
    float coreHot = exp(-d * d * 5.5);
    float glintPulse = 0.84 + 0.28 * sin(uTime * 22.0 + vSeed * 53.1);

    // Pure luminous sunlit silver-white/aqua spray bead with backlit Mie forward scatter
    vec3 sprayTint = mix(uFoamColor * 0.96, uSkyHoriz * 1.08 + uShallowWater * 0.35, 0.28);
    col = sprayTint * (0.88 + mieGlow * 0.72) + (uSunColor * 1.45 + vec3(0.65)) * coreHot * 0.95 * glintPulse;
    col += vec3(0.62, 0.78, 1.0) * uLightning * 0.9;

    float fadeIn = smoothstep(0.0, 0.025, elapsed);
    float fadeOut = 1.0 - smoothstep(0.66, 1.0, vAge);
    alpha = mask * fadeIn * fadeOut * mix(0.42, 0.82, coreHot) * vOpacity;

  } else if (vKind < 1.5) {
    // --- KIND 1: Gossamer Feathery Sunlit Sea-Spray Mist & Rooster-Tail Curtain ---
    vec2 advect = vec2(-vAge * 0.72, vAge * 0.48);
    vec2 warp = vec2(
      valueNoise(vLocal * 2.15 + seedOff + advect),
      valueNoise(vLocal * 2.15 + seedOff + vec2(5.7, -3.4) - advect * 0.8)
    ) - 0.5;
    vec2 wp = vLocal + warp * (0.52 + vAge * 0.28);
    float d = length(wp);
    if (d > 0.98) discard;

    float n1 = valueNoise(vLocal * 3.8 + seedOff * 1.3 + advect * 1.4);
    float n2 = valueNoise(vLocal * 7.6 - seedOff * 2.1 + vec2(vAge * 0.8, -vAge * 0.6));
    float n3 = valueNoise(vLocal * 15.5 + seedOff * 3.7);
    float cell = 1.0 - abs(n2 * 2.0 - 1.0);
    float lace = smoothstep(0.22 + vAge * 0.24, 0.78 + vAge * 0.14, n1 * 0.55 + cell * 0.45);
    float env = pow(max(1.0 - smoothstep(0.05, 0.96, d), 0.0), 1.35);

    float specks = smoothstep(0.84, 0.97, n3) * (1.0 - smoothstep(0.14, 0.82, length(vLocal))) * (1.0 - vAge * 0.65);
    float density = env * (0.28 + 0.72 * lace) + specks * 0.28;
    if (density <= 0.015) discard;

    float sunBias = clamp(dot(wp, sun2D) * 0.55 + 0.5 + (n1 - 0.5) * 0.35, 0.0, 1.0);
    vec3 shadeCol = mix(
      uShallowWater * 0.65 + uSkyHoriz * 0.52,
      uSkyHoriz * 0.78,
      0.42 + uStormMix * 0.42
    );
    vec3 litCol = uFoamColor * (1.02 - uStormMix * 0.22)
      + uSunColor * (0.26 * sunVis + mieGlow * 0.92);
    col = mix(shadeCol, litCol, smoothstep(0.14, 0.88, sunBias));
    col += (uSunColor * 0.85 + uFoamColor * 0.75) * specks * (0.8 + mieGlow * 0.6);
    col += vec3(0.55, 0.70, 0.95) * uLightning * 0.75;

    float fadeIn = smoothstep(0.0, 0.10, elapsed);
    float fadeOut = pow(max(1.0 - vAge, 0.0001), 1.45);
    alpha = clamp(density * fadeIn * fadeOut * 0.38 * vOpacity, 0.0, 0.62);

  } else if (vKind < 2.5) {
    // --- KIND 2: Perforated Lacy Whitewater Spray Clump (airy, zero popcorn tufts!) ---
    vec2 warp = vec2(
      valueNoise(vLocal * 3.1 + seedOff),
      valueNoise(vLocal * 3.1 + seedOff + vec2(4.3, 8.1))
    ) - 0.5;
    float d = length(vLocal + warp * 0.52);
    float nDetail = valueNoise(vLocal * 6.8 - seedOff * 1.9);
    float nFine = valueNoise(vLocal * 13.0 + seedOff * 2.7);
    float shape = (1.0 - d) + (nDetail - 0.5) * 0.44 + (nFine - 0.5) * 0.22;
    if (shape < 0.22) discard;

    float edgeMask = smoothstep(0.22, 0.46, shape);
    float bubbleHole = smoothstep(0.26, 0.54, nFine + (shape - 0.26) * 1.25);
    float mask = edgeMask * bubbleHole;
    if (mask <= 0.02) discard;

    float topLit = clamp(dot(vLocal, sun2D) * 0.62 + 0.56 + (nDetail - 0.45) * 0.38, 0.0, 1.0);
    vec3 coolBase = mix(
      uShallowWater * 0.62 + vec3(0.28, 0.38, 0.44),
      uSkyHoriz * 0.64,
      0.45 + uStormMix * 0.40
    );
    vec3 sunlitFoam = uFoamColor * (1.12 - uStormMix * 0.24) + uSunColor * (0.20 * sunVis + mieGlow * 0.52);
    col = mix(coolBase, sunlitFoam, smoothstep(0.18, 0.82, topLit));
    col += vec3(0.55, 0.72, 0.98) * uLightning * 0.72;

    float fadeIn = smoothstep(0.0, 0.03, elapsed);
    float fadeOut = 1.0 - smoothstep(0.55, 1.0, vAge);
    alpha = mask * fadeIn * fadeOut * 0.58 * vOpacity;

  } else if (vKind < 3.5) {
    // --- KIND 3: Velocity-Aligned Driving Storm Rain / Spindrift Streak ---
    // +x is leading head of raindrop streak, -x is tapered tail
    float head = smoothstep(-1.0, 0.42, vLocal.x) * (1.0 - smoothstep(0.76, 1.0, vLocal.x));
    float widthProfile = mix(0.26, 0.94, smoothstep(-1.0, 0.58, vLocal.x));
    float across = 1.0 - smoothstep(0.0, widthProfile, abs(vLocal.y));
    float tipDx = (vLocal.x - 0.56) * 4.2;
    float tipGlint = exp(-(tipDx * tipDx)) * across;

    float mask = head * across;
    if (mask <= 0.015) discard;

    vec3 streakBase = mix(uSkyHoriz * 1.15, vec3(0.78, 0.87, 0.95), 0.45);
    col = streakBase * (0.95 + mieGlow * 0.85) + (uSunColor * 0.65 + vec3(0.85)) * tipGlint * 0.85;
    col += vec3(0.72, 0.85, 1.0) * uLightning * 1.35;

    float fadeEnv = smoothstep(0.0, 0.14, vAge) * (1.0 - smoothstep(0.74, 1.0, vAge));
    alpha = mask * fadeEnv * 0.52 * vOpacity;
  } else {
    // Torn, translucent whitewater. Streaks follow the rising sheet,
    // breaking into finer bubbles and glints at its crest.
    float h = vLocal.y * 0.5 + 0.5;
    vec2 p = vec2(vLocal.x, h * 2.65 - vAge * 0.92);
    float fold = valueNoise(p * vec2(4.5, 3.5) + seedOff);
    float threads = valueNoise(p * vec2(14.0, 9.5) + seedOff.yx + fold * 1.6);
    float bubbles = valueNoise(p * vec2(32.0, 31.0) - seedOff + threads * 1.5);
    float flecks = valueNoise(p * vec2(58.0, 52.0) + seedOff + bubbles);
    float edge = abs(vLocal.x + (fold - 0.5) * 0.35);
    float shape = 0.70 - edge * edge * 0.66 - h + (fold - 0.5) * 0.38
      + (threads - 0.5) * 0.30 + (bubbles - 0.5) * 0.26 + (flecks - 0.5) * 0.30;
    float density = smoothstep(-0.04, 0.24, shape) * (1.0 - smoothstep(0.58, 1.0, abs(vLocal.x)));
    float lace = smoothstep(0.16 + h * 0.31, 0.75, threads * 0.38 + bubbles * 0.30 + flecks * 0.32);
    vec3 cool = mix(uShallowWater, uSkyHoriz, 0.22);
    vec3 bright = uFoamColor * (1.12 - uStormMix * 0.12) + uSunColor * (0.30 + mieGlow * 0.5);
    col = mix(cool, bright, clamp(-0.12 + h * 0.74 + lace * 0.73, 0.0, 1.0));
    col += vec3(0.68, 0.82, 1.0) * uLightning * 0.75;
    alpha = density * (0.13 + 0.68 * lace) * smoothstep(0.0, 0.18, vAge)
      * (1.0 - smoothstep(0.48, 1.0, vAge)) * vOpacity;
  }

  // Distance atmospheric fog blending matching OceanRenderer
  float fogDensity = mix(0.0042, 0.0096, uStormMix);
  float fogFactor = clamp(1.0 - exp(-pow(camDist * fogDensity, 1.55)), 0.0, 0.85);
  col = mix(col, uFogColor, fogFactor * (vKind > 2.5 && vKind < 3.5 ? 0.55 : 0.72));

  // Match SKY_FS / OCEAN_FS ACES filmic tone curve
  col = acesToneMap(col);
  alpha *= vNearFade;

  if (alpha <= 0.005) discard;
  fragColor = vec4(col, alpha);
}`;

function compileShader(gl, type, source) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`[WaterSpray3D] Shader compile error: ${log}`);
  }
  return sh;
}

function createProgram(gl, vsSrc, fsSrc) {
  const prog = gl.createProgram();
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`[WaterSpray3D] Program link error: ${log}`);
  }
  return prog;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export class WaterSpray3D {
  constructor(gl) {
    this.gl = gl;
    this.maxParticles = MAX_PARTICLES;
    this._cursor = 0;
    this._seedCounter = 0.137;
    this._surfSeed = 42;
    this._aliveCount = 0;

    // Zero-allocation Struct-of-Arrays pool
    this._px = new Float32Array(MAX_PARTICLES);
    this._py = new Float32Array(MAX_PARTICLES);
    this._pz = new Float32Array(MAX_PARTICLES);
    this._vx = new Float32Array(MAX_PARTICLES);
    this._vy = new Float32Array(MAX_PARTICLES);
    this._vz = new Float32Array(MAX_PARTICLES);
    this._size = new Float32Array(MAX_PARTICLES);
    this._life = new Float32Array(MAX_PARTICLES);
    this._maxLife = new Float32Array(MAX_PARTICLES);
    this._kind = new Uint8Array(MAX_PARTICLES);
    this._seed = new Float32Array(MAX_PARTICLES);
    this._opacity = new Float32Array(MAX_PARTICLES);

    // Pre-allocated bucket index lists so crisp droplets render cleanly above soft mist
    this._idxBack = new Uint16Array(MAX_PARTICLES);
    this._idxMid = new Uint16Array(MAX_PARTICLES);
    this._idxFront = new Uint16Array(MAX_PARTICLES);
    this._gpuData = new Float32Array(MAX_PARTICLES * STRIDE_FLOATS);

    // Pre-allocated uniform scratch vectors
    this._vecRight = new Float32Array(3);
    this._vecUp = new Float32Array(3);
    this._vecCam = new Float32Array(3);

    this.prog = createProgram(gl, SPRAY_VS, SPRAY_FS);
    this.u = {
      uVP: gl.getUniformLocation(this.prog, 'uVP'),
      uCamRight: gl.getUniformLocation(this.prog, 'uCamRight'),
      uCamUp: gl.getUniformLocation(this.prog, 'uCamUp'),
      uCamPos: gl.getUniformLocation(this.prog, 'uCamPos'),
      uSunDir: gl.getUniformLocation(this.prog, 'uSunDir'),
      uSunColor: gl.getUniformLocation(this.prog, 'uSunColor'),
      uSkyHoriz: gl.getUniformLocation(this.prog, 'uSkyHoriz'),
      uShallowWater: gl.getUniformLocation(this.prog, 'uShallowWater'),
      uFoamColor: gl.getUniformLocation(this.prog, 'uFoamColor'),
      uFogColor: gl.getUniformLocation(this.prog, 'uFogColor'),
      uStormMix: gl.getUniformLocation(this.prog, 'uStormMix'),
      uTime: gl.getUniformLocation(this.prog, 'uTime'),
      uLightning: gl.getUniformLocation(this.prog, 'uLightning')
    };

    // Static unit quad VAO (strictly CCW front-facing winding toward camera)
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    const quadVerts = new Float32Array([
      -1, -1, 1, -1, 1, 1,
      -1, -1, 1, 1, -1, 1
    ]);
    this.quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 0);

    // Dynamic per-instance interleaved buffer
    this.instBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this._gpuData.byteLength, gl.STREAM_DRAW);

    const byteStride = STRIDE_FLOATS * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, byteStride, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, byteStride, 16);
    gl.vertexAttribDivisor(2, 1);

    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, byteStride, 32);
    gl.vertexAttribDivisor(3, 1);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  _nextSeed() {
    this._seedCounter = (this._seedCounter + 0.61803398875) % 1.0;
    return this._seedCounter;
  }

  _spawn(x, y, z, vx, vy, vz, size, maxLife, kind, opacity = 1.0) {
    const i = this._cursor;
    this._cursor = (i + 1) % MAX_PARTICLES;

    this._px[i] = x;
    this._py[i] = y;
    this._pz[i] = z;
    this._vx[i] = vx;
    this._vy[i] = vy;
    this._vz[i] = vz;
    this._size[i] = size;
    this._life[i] = maxLife;
    this._maxLife[i] = maxLife;
    this._kind[i] = kind;
    this._seed[i] = this._nextSeed();
    this._opacity[i] = opacity;
  }

  reset() {
    this._life.fill(0);
    this._cursor = 0;
    this._surfSeed = 42;
    this._aliveCount = 0;
  }

  // Dense curved rooster-tail sheet & flying glistening droplets peeling off the carved rail
  emitCarveSpray({ x = 0, y = 0, z = 0, side = 1, speed = 25, carveIntensity = 1, boardYaw = 0 } = {}) {
    const s = side >= 0 ? 1 : -1;
    const ci = clamp(carveIntensity, 0.15, 1.8);
    const cosY = Math.cos(boardYaw);
    const sinY = Math.sin(boardYaw);

    // 26–42 fine sparkling sunlit ocean spray droplets peeling outward in a sweeping fan
    const dropCount = Math.round(26 + Math.min(1, ci) * 16);
    for (let i = 0; i < dropCount; i++) {
      const u = Math.random();
      const lx = s * (0.34 + u * 0.28 + (Math.random() - 0.5) * 0.10);
      const ly = 0.03 + Math.random() * 0.14;
      const lz = (Math.random() - 0.5) * 1.25;

      const wx = x + lx * cosY + lz * sinY;
      const wz = z - lx * sinY + lz * cosY;

      const fanScale = 0.72 + ci * 0.45;
      const lvx = s * (4.2 + u * 7.2 + Math.random() * 2.6) * fanScale;
      const lvy = (2.8 + (1.0 - Math.abs(u - 0.56)) * 5.6 + Math.random() * 2.8) * fanScale;
      const lvz = -speed * (0.70 + Math.random() * 0.20) + (u - 0.32) * 1.8;

      const vx = lvx * cosY + lvz * sinY;
      const vz = -lvx * sinY + lvz * cosY;

      const sizeRoll = Math.random();
      const size = sizeRoll < 0.45
        ? 0.006 + Math.random() * 0.007 // fine sunlit spray mist pinprick
        : sizeRoll < 0.90
          ? 0.011 + Math.random() * 0.012 // crisp fine ocean droplet
          : 0.022 + Math.random() * 0.012; // glistening lead bead

      const maxLife = 0.28 + Math.random() * 0.36;
      this._spawn(wx, y + ly, wz, vx, lvy, vz, size, maxLife, KIND_DROP, 0.80 + Math.random() * 0.20);
    }

    // 6–12 torn lacy rooster-tail spray sheets (kind 1) & frothy foam chunks (kind 2)
    const sheetCount = Math.round(6 + Math.min(1, ci) * 6);
    for (let i = 0; i < sheetCount; i++) {
      const u = i / Math.max(1, sheetCount - 1) + (Math.random() - 0.5) * 0.16;
      const cu = clamp(u, 0, 1);
      const isFoam = Math.random() < 0.36;

      const lx = s * (0.30 + cu * 0.28);
      const ly = 0.05 + cu * 0.16;
      const lz = (Math.random() - 0.45) * 1.05;
      const wx = x + lx * cosY + lz * sinY;
      const wz = z - lx * sinY + lz * cosY;

      const fanScale = 0.66 + ci * 0.36;
      const lvx = s * (2.9 + cu * 5.2 + Math.random() * 1.6) * fanScale;
      const lvy = (2.1 + Math.sin(cu * Math.PI * 0.85) * 4.4 + Math.random() * 1.5) * fanScale;
      const lvz = -speed * (0.70 + Math.random() * 0.18) + cu * 1.5;

      const vx = lvx * cosY + lvz * sinY;
      const vz = -lvx * sinY + lvz * cosY;

      if (isFoam) {
        this._spawn(
          wx, y + ly, wz, vx, lvy, vz,
          0.08 + Math.random() * 0.12,
          0.26 + Math.random() * 0.22,
          KIND_FOAM,
          0.78 + Math.random() * 0.20
        );
      } else {
        this._spawn(
          wx, y + ly, wz, vx, lvy, vz,
          (0.17 + Math.random() * 0.21) * (0.8 + ci * 0.25),
          0.32 + Math.random() * 0.26,
          KIND_MIST,
          0.58 + Math.random() * 0.24
        );
      }
    }
  }

  // Crisp bow chop beads & delicate mist kicking off both sides of the slicing nose
  emitBowChop({ x = 0, y = 0, z = 0, speed = 25, intensity = 1 } = {}) {
    const ci = clamp(intensity, 0.2, 1.8);
    const dropCount = Math.round(5 + Math.min(1, ci) * 4);
    for (let i = 0; i < dropCount; i++) {
      const s = i % 2 === 0 ? 1 : -1;
      const ox = s * (0.18 + Math.random() * 0.22);
      const oz = (Math.random() - 0.5) * 0.35;
      const vx = s * (1.8 + Math.random() * 3.1) * (0.75 + ci * 0.3);
      const vy = (1.6 + Math.random() * 2.8) * (0.75 + ci * 0.25);
      const vz = -speed * (0.64 + Math.random() * 0.22);
      this._spawn(
        x + ox, y + 0.04 + Math.random() * 0.08, z + oz,
        vx, vy, vz,
        0.007 + Math.random() * 0.013,
        0.20 + Math.random() * 0.22,
        KIND_DROP,
        0.74 + Math.random() * 0.22
      );
    }

    const mistCount = Math.random() < 0.65 ? 3 : 2;
    for (let i = 0; i < mistCount; i++) {
      const s = Math.random() < 0.5 ? 1 : -1;
      this._spawn(
        x + s * (0.22 + Math.random() * 0.24),
        y + 0.06,
        z + (Math.random() - 0.5) * 0.25,
        s * (1.4 + Math.random() * 2.2) * ci,
        1.1 + Math.random() * 1.9 * ci,
        -speed * (0.68 + Math.random() * 0.16),
        0.13 + Math.random() * 0.15,
        0.24 + Math.random() * 0.18,
        KIND_MIST,
        0.42 + Math.random() * 0.22
      );
    }
  }

  // Explosive 360-degree liquid splashdown crown + high ballistic droplet arcs (140–220 particles)
  emitSplashdown({ x = 0, y = 0, z = 0, impactSpeed = 10 } = {}) {
    const impact = clamp(impactSpeed / 12.0, 0.5, 1.8);
    const total = Math.round(140 + clamp((impact - 0.5) / 1.3, 0, 1) * 80);

    const crownCount = Math.round(total * 0.45);
    const arcCount = Math.round(total * 0.35);
    const boilCount = total - crownCount - arcCount;

    // Layer 1: Symmetrical outward-flaring 360° liquid crown ring
    for (let i = 0; i < crownCount; i++) {
      const theta = (i / crownCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.22;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const rSpawn = 0.35 + Math.random() * 0.45;
      const rVel = (4.6 + Math.random() * 6.2) * impact;
      const vy = (5.4 + Math.random() * 6.8) * impact;
      const isFoam = Math.random() < 0.28;

      this._spawn(
        x + cosT * rSpawn,
        y + 0.05 + Math.random() * 0.18,
        z + sinT * rSpawn,
        cosT * rVel,
        vy,
        sinT * rVel - 3.5,
        isFoam ? 0.08 + Math.random() * 0.12 : 0.010 + Math.random() * 0.020,
        isFoam ? 0.40 + Math.random() * 0.26 : 0.48 + Math.random() * 0.42,
        isFoam ? KIND_FOAM : KIND_DROP,
        isFoam ? 0.85 : 0.92
      );
    }

    // Layer 2: Towering ballistic arcs of glistening droplets raining back down
    for (let i = 0; i < arcCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const rSpawn = 0.20 + Math.random() * 0.55;
      const rVel = (2.0 + Math.random() * 6.6) * impact;
      const vy = (7.4 + Math.random() * 7.8) * impact;
      this._spawn(
        x + Math.cos(theta) * rSpawn,
        y + 0.10 + Math.random() * 0.20,
        z + Math.sin(theta) * rSpawn,
        Math.cos(theta) * rVel,
        vy,
        Math.sin(theta) * rVel - 4.5,
        0.009 + Math.random() * 0.022,
        0.65 + Math.random() * 0.60,
        KIND_DROP,
        0.88 + Math.random() * 0.12
      );
    }

    // Layer 3: Expanding lacy whitewater mist collar around impact zone
    for (let i = 0; i < boilCount; i++) {
      const theta = (i / Math.max(1, boilCount)) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const rSpawn = 0.45 + Math.random() * 0.65;
      const rVel = (3.0 + Math.random() * 4.5) * impact;
      const isFoam = Math.random() < 0.38;
      this._spawn(
        x + Math.cos(theta) * rSpawn,
        y + 0.12 + Math.random() * 0.25,
        z + Math.sin(theta) * rSpawn,
        Math.cos(theta) * rVel,
        (2.4 + Math.random() * 4.8) * impact,
        Math.sin(theta) * rVel - 2.5,
        isFoam ? 0.18 + Math.random() * 0.24 : 0.42 + Math.random() * 0.52,
        isFoam ? 0.36 + Math.random() * 0.24 : 0.58 + Math.random() * 0.45,
        isFoam ? KIND_FOAM : KIND_MIST,
        isFoam ? 0.84 : 0.66
      );
    }
  }

  // A small coherent fan per contact. The incoming water carries spray up
  // with it, so even on a fast-rising swell the fan clears the wave face.
  emitRockCrash({ x, y, z, nx, nz, lift, power, detail }) {
    const random = () => {
      this._surfSeed = (Math.imul(1664525, this._surfSeed) + 1013904223) >>> 0;
      return this._surfSeed / 4294967296;
    };
    // Keep room in the shared particle pool for board spray, rain and wipeouts.
    const budget = clamp((MAX_PARTICLES * 0.88 - this._aliveCount) / 500, 0, 1);
    const drops = Math.round((8 + 15 * power) * detail * budget);
    const spread = 0.24 + power * 0.42;
    const kick = (3.4 + power * 5.0) * (0.80 + random() * 0.35);
    this._spawn(x + nx * 0.14, y, z + nz * 0.14, nx, (0.52 + 1.42 * power) * (0.68 + random() * 0.55), nz,
      (0.55 + power * 0.88) * (0.78 + random() * 0.45),
      0.32 + power * 0.19, KIND_BREAKER, 0.96);
    if (!drops) return;
    for (let i = 0; i < drops + 8; i++) {
      const foam = i >= drops + 4;
      const mist = i >= drops && !foam;
      const side = random() * 2 - 1;
      const lateral = side * spread;
      const fan = lateral * (mist ? 2.5 : 4.8);
      const out = (0.7 + random() * 1.9) * (0.45 + power);
      const up = lift + kick * (1 - 0.36 * side * side) * (0.48 + random() * (mist ? 0.48 : 0.86));
      const size = mist ? (0.44 + random() * 0.38) * (0.60 + power * 0.55)
        : foam ? (0.046 + random() * 0.062) * (0.75 + power * 0.38) : 0.012 + random() * 0.032;
      this._spawn(
        x - nz * lateral, y + random() * 0.14, z + nx * lateral,
        nx * out - nz * fan, up * (mist ? 0.82 : 1), nz * out + nx * fan,
        size, (mist ? 0.44 : foam ? 0.20 : 0.54) + random() * 0.28,
        mist ? KIND_MIST : foam ? KIND_FOAM : KIND_DROP, foam ? 0.75 : 1
      );
    }
  }

  // Crisp glistening eruption where a breaching marlin exits or re-enters the swell (45–65 particles)
  emitFishBreach({ x = 0, y = 0, z = 0, vy = 7 } = {}) {
    const speedMag = clamp(Math.abs(vy) / 7.5, 0.55, 1.7);
    const total = Math.round(45 + clamp((speedMag - 0.55) / 1.15, 0, 1) * 20);

    for (let i = 0; i < total; i++) {
      const theta = Math.random() * Math.PI * 2;
      const rSpawn = Math.random() * 0.48;
      const rVel = (1.6 + Math.random() * 4.8) * speedMag;
      const upVel = (4.5 + Math.random() * 6.8) * speedMag;
      const roll = Math.random();

      if (roll < 0.65) {
        this._spawn(
          x + Math.cos(theta) * rSpawn,
          y + Math.random() * 0.22,
          z + Math.sin(theta) * rSpawn,
          Math.cos(theta) * rVel, upVel * 1.05, Math.sin(theta) * rVel,
          0.032 + Math.random() * 0.058,
          0.55 + Math.random() * 0.55,
          KIND_DROP,
          0.90
        );
      } else if (roll < 0.85) {
        this._spawn(
          x + Math.cos(theta) * rSpawn,
          y + Math.random() * 0.16,
          z + Math.sin(theta) * rSpawn,
          Math.cos(theta) * rVel * 0.78, upVel * 0.76, Math.sin(theta) * rVel * 0.78,
          0.14 + Math.random() * 0.22,
          0.42 + Math.random() * 0.30,
          KIND_FOAM,
          0.84
        );
      } else {
        this._spawn(
          x + Math.cos(theta) * rSpawn,
          y + 0.12 + Math.random() * 0.20,
          z + Math.sin(theta) * rSpawn,
          Math.cos(theta) * rVel * 0.55, upVel * 0.62, Math.sin(theta) * rVel * 0.55,
          0.42 + Math.random() * 0.48,
          0.62 + Math.random() * 0.44,
          KIND_MIST,
          0.54
        );
      }
    }
  }

  // Gentle sunlit sea-spray mist & fine droplets around title pier pilings
  emitPierMist({ x = 0, y = 0, z = 0 } = {}) {
    const count = 4 + (Math.random() < 0.5 ? 2 : 1);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const rSpawn = 0.25 + Math.random() * 0.65;
      const isDrop = Math.random() < 0.52;
      if (isDrop) {
        this._spawn(
          x + Math.cos(theta) * rSpawn,
          y + 0.05 + Math.random() * 0.28,
          z + Math.sin(theta) * rSpawn,
          Math.cos(theta) * (0.45 + Math.random() * 1.15),
          1.2 + Math.random() * 2.1,
          Math.sin(theta) * (0.45 + Math.random() * 1.15),
          0.025 + Math.random() * 0.042,
          0.65 + Math.random() * 0.55,
          KIND_DROP,
          0.62 + Math.random() * 0.22
        );
      } else {
        this._spawn(
          x + Math.cos(theta) * rSpawn,
          y + 0.08 + Math.random() * 0.35,
          z + Math.sin(theta) * rSpawn,
          Math.cos(theta) * (0.35 + Math.random() * 0.75) + 0.5,
          0.55 + Math.random() * 0.95,
          Math.sin(theta) * (0.35 + Math.random() * 0.75),
          0.45 + Math.random() * 0.70,
          0.95 + Math.random() * 0.90,
          KIND_MIST,
          0.26 + Math.random() * 0.16
        );
      }
    }
  }

  // Ambient wind-driven diagonal rain streaks & ocean-crest spindrift in Storm mood
  emitStormRain({ camPos = [0, 2, 0], vx = 0, speed = 25, stormMix = 0 } = {}) {
    const sm = clamp(stormMix, 0, 1);
    if (sm <= 0.05) return;

    const rainCount = Math.round(6 + sm * 28);
    const cx = camPos[0];
    const cy = camPos[1];
    const cz = camPos[2];
    const windSlant = 3.8 + sm * 5.2 - vx * 0.35;

    for (let i = 0; i < rainCount; i++) {
      let rx = (Math.random() - 0.5) * 44;
      const rz = -(4.0 + Math.random() * 38.0);
      // Lightly avoid dead-center nose clipping
      if (Math.abs(rx) < 1.1 && rz > -7.5) rx += rx < 0 ? -1.4 : 1.4;
      const ry = cy - 1.5 + Math.random() * 17.5;

      const rvx = windSlant + (Math.random() - 0.5) * 2.2;
      const rvy = -(22.0 + Math.random() * 11.0);
      const rvz = 3.5 + Math.random() * 7.5 + speed * 0.10;

      this._spawn(
        cx + rx, ry, cz + rz,
        rvx, rvy, rvz,
        0.011 + Math.random() * 0.014,
        0.28 + Math.random() * 0.24,
        KIND_RAIN,
        0.48 + sm * 0.38
      );
    }

    // Wind-ripped ocean crest spindrift wisps skimming above the troughs
    if (sm > 0.42 && Math.random() < sm * 0.85) {
      const spinCount = Math.random() < 0.5 ? 2 : 1;
      for (let i = 0; i < spinCount; i++) {
        this._spawn(
          cx + (Math.random() - 0.5) * 32,
          cy - (0.4 + Math.random() * 1.4),
          cz - (8.0 + Math.random() * 24.0),
          windSlant * 1.35 + (Math.random() - 0.5) * 2.0,
          0.3 + Math.random() * 1.1,
          4.0 + Math.random() * 5.0,
          0.8 + Math.random() * 1.2,
          0.55 + Math.random() * 0.45,
          KIND_MIST,
          0.22 + sm * 0.16
        );
      }
    }
  }

  update(dt, windX = 1.5, windZ = 4.0, time = 0, intensity = 1) {
    const step = clamp(dt, 0, 0.05);
    if (step <= 0) return;

    const dragDrop = Math.exp(-0.55 * step);
    const dragFoam = Math.exp(-1.15 * step);
    const dragMist = Math.exp(-2.35 * step);
    const dragRain = Math.exp(-0.22 * step);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const l = this._life[i];
      if (l <= 0) continue;

      const nextLife = l - step;
      this._life[i] = nextLife;
      if (nextLife <= 0) continue;

      const kind = this._kind[i];
      if (kind === KIND_BREAKER) {
        this._py[i] = getWaveHeight(this._px[i], this._pz[i], time, intensity);
        continue;
      }
      let vx = this._vx[i];
      let vy = this._vy[i];
      let vz = this._vz[i];

      if (kind === KIND_DROP) {
        vy -= GRAVITY_DROP * step;
        vx = vx * dragDrop + windX * 0.58 * step;
        vy *= dragDrop;
        vz = vz * dragDrop + windZ * 0.42 * step;
      } else if (kind === KIND_MIST) {
        vy -= GRAVITY_MIST * step;
        vx = vx * dragMist + windX * 1.45 * step;
        vy *= dragMist;
        vz = vz * dragMist + windZ * 1.12 * step;
      } else if (kind === KIND_FOAM) {
        vy -= GRAVITY_FOAM * step;
        vx = vx * dragFoam + windX * 0.85 * step;
        vy *= dragFoam;
        vz = vz * dragFoam + windZ * 0.52 * step;
      } else {
        vy -= GRAVITY_RAIN * step;
        vx = vx * dragRain + windX * 0.80 * step;
        vy *= dragRain;
        vz = vz * dragRain + windZ * 0.45 * step;
      }

      this._vx[i] = vx;
      this._vy[i] = vy;
      this._vz[i] = vz;

      this._px[i] += vx * step;
      this._py[i] += vy * step;
      this._pz[i] += vz * step;
    }
  }

  _packInstance(srcIdx, dstFloat) {
    const d = this._gpuData;
    const maxL = this._maxLife[srcIdx];
    const age = maxL > 0 ? clamp(1.0 - this._life[srcIdx] / maxL, 0, 1) : 1;

    d[dstFloat] = this._px[srcIdx];
    d[dstFloat + 1] = this._py[srcIdx];
    d[dstFloat + 2] = this._pz[srcIdx];
    d[dstFloat + 3] = age;

    d[dstFloat + 4] = this._vx[srcIdx];
    d[dstFloat + 5] = this._vy[srcIdx];
    d[dstFloat + 6] = this._vz[srcIdx];
    d[dstFloat + 7] = this._size[srcIdx];

    d[dstFloat + 8] = this._kind[srcIdx];
    d[dstFloat + 9] = this._seed[srcIdx];
    d[dstFloat + 10] = maxL;
    d[dstFloat + 11] = this._opacity[srcIdx];
  }

  render({ vp, camRight, camUp, camPos, mood = DEFAULT_MOOD, time = 0, lightning = 0 } = {}) {
    let nBack = 0;
    let nMid = 0;
    let nFront = 0;

    // Zero-allocation bucket sort: rain/mist behind -> heavy foam chunks -> crisp glossy droplets on top
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this._life[i] <= 0) continue;
      const k = this._kind[i];
      if (k === KIND_MIST || k === KIND_RAIN) {
        this._idxBack[nBack++] = i;
      } else if (k === KIND_FOAM || k === KIND_BREAKER) {
        this._idxMid[nMid++] = i;
      } else {
        this._idxFront[nFront++] = i;
      }
    }

    const totalAlive = nBack + nMid + nFront;
    this._aliveCount = totalAlive;
    if (totalAlive === 0 || !vp || !camRight || !camUp || !camPos) return;

    let writeFloat = 0;
    for (let i = 0; i < nBack; i++) {
      this._packInstance(this._idxBack[i], writeFloat);
      writeFloat += STRIDE_FLOATS;
    }
    for (let i = 0; i < nMid; i++) {
      this._packInstance(this._idxMid[i], writeFloat);
      writeFloat += STRIDE_FLOATS;
    }
    for (let i = 0; i < nFront; i++) {
      this._packInstance(this._idxFront[i], writeFloat);
      writeFloat += STRIDE_FLOATS;
    }

    const gl = this.gl;
    const m = mood || DEFAULT_MOOD;

    this._vecRight[0] = camRight[0];
    this._vecRight[1] = camRight[1];
    this._vecRight[2] = camRight[2];
    this._vecUp[0] = camUp[0];
    this._vecUp[1] = camUp[1];
    this._vecUp[2] = camUp[2];
    this._vecCam[0] = camPos[0];
    this._vecCam[1] = camPos[1];
    this._vecCam[2] = camPos[2];

    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._gpuData, 0, writeFloat);

    gl.uniformMatrix4fv(this.u.uVP, false, vp);
    gl.uniform3fv(this.u.uCamRight, this._vecRight);
    gl.uniform3fv(this.u.uCamUp, this._vecUp);
    gl.uniform3fv(this.u.uCamPos, this._vecCam);
    gl.uniform3fv(this.u.uSunDir, m.sunDir || DEFAULT_MOOD.sunDir);
    gl.uniform3fv(this.u.uSunColor, m.sunColor || DEFAULT_MOOD.sunColor);
    gl.uniform3fv(this.u.uSkyHoriz, m.skyHoriz || DEFAULT_MOOD.skyHoriz);
    gl.uniform3fv(this.u.uShallowWater, m.shallowWater || DEFAULT_MOOD.shallowWater);
    gl.uniform3fv(this.u.uFoamColor, m.foamColor || DEFAULT_MOOD.foamColor);
    gl.uniform3fv(this.u.uFogColor, m.fogColor || DEFAULT_MOOD.fogColor);
    gl.uniform1f(this.u.uStormMix, m.stormMix ?? 0);
    gl.uniform1f(this.u.uTime, time);
    gl.uniform1f(this.u.uLightning, lightning);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, totalAlive);

    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
}
