// 2026 Black Flag Resynced-tier Volumetric Optical Ocean, Physical Sky & Material Shaders (GLSL ES 3.00)

import { MAX_SURF_ZONES, SPOKES } from './rock_surf.js';

export const SKY_EVAL_GLSL = `
float skyHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float skyNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(skyHash(i + vec2(0.0, 0.0)), skyHash(i + vec2(1.0, 0.0)), u.x),
    mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float skyFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * skyNoise(p);
    p = rot * p * 2.07 + vec2(13.1, 7.4);
    a *= 0.5;
  }
  return v;
}

vec3 evalSky(
  vec3 dir,
  vec3 skyTop,
  vec3 skyHoriz,
  vec3 sunColor,
  vec3 sunDir,
  float time,
  float stormMix,
  float lightning,
  bool includeDisc
) {
  float h = clamp(dir.y, 0.0, 1.0);
  // Rayleigh optical-depth zenith gradient (smooth horizon glow -> rose/azure mid -> rich zenith)
  float rayleighGrad = h > 1e-5 ? pow(h, 0.50) : 0.0;
  vec3 sky = mix(skyHoriz, skyTop, rayleighGrad);
  float warmSky = clamp((skyHoriz.r - skyHoriz.b) * 1.35, 0.0, 1.0);
  // Subtle dusty rose-coral mid-sky band during Sunset for photographic golden-hour depth
  float duskMidBand = smoothstep(0.03, 0.15, h) * (1.0 - smoothstep(0.18, 0.42, h));
  sky = mix(sky, vec3(0.76, 0.44, 0.48), duskMidBand * warmSky * 0.42);
  float horizonBand = exp(-h * 7.8);
  vec3 hazeTint = mix(skyHoriz * 1.08, skyHoriz * 0.90, stormMix);
  sky = mix(sky, hazeTint, horizonBand * 0.30);

  vec3 L = normalize(sunDir);
  float sunAmt = max(dot(dir, L), 0.0);
  float sunSafe = max(sunAmt, 1e-4);

  // Mie forward-scattering aureole + solar corona
  float mieWide = pow(sunSafe, 9.0) * (0.38 - stormMix * 0.28);
  float mieTight = pow(sunSafe, 40.0) * (0.28 - stormMix * 0.22);
  sky += sunColor * (mieWide + mieTight);

  // HDR exponential solar core (92% occluded under storm cloud deck)
  if (includeDisc) {
    float sunVis = 1.0 - stormMix * 0.92;
    float solarCore = pow(sunSafe, 1400.0) * 3.6 + pow(sunSafe, 110.0) * 0.42;
    sky += sunColor * solarCore * sunVis;
  }

  // 5-octave volumetric sunlit cumulus clouds with directional sun self-shadowing & silver linings
  if (dir.y > 0.012) {
    float denom = dir.y + 0.16;
    vec2 cloudUv = dir.xz / denom * 1.12 + vec2(time * 0.009, -time * 0.018);

    float c = skyFbm(cloudUv);
    float cSun = skyFbm(cloudUv + L.xz * 0.15);
    float lowThresh = 0.49 - stormMix * 0.17;
    float density = smoothstep(lowThresh, 0.78, c);
    float horizFade = smoothstep(0.012, 0.14, dir.y);
    float cloudMask = density * horizFade;

    // Subtle high-altitude cirrus wisps for atmospheric depth (faded in storm)
    float cirrus = smoothstep(0.56, 0.88, skyNoise(cloudUv * 2.15 + vec2(-time * 0.005, time * 0.004))) *
      (1.0 - stormMix * 0.82) * horizFade * (1.0 - cloudMask * 0.65);
    sky = mix(sky, mix(skyHoriz * 1.08, sunColor * 1.15, 0.25 + 0.45 * pow(sunSafe, 4.0)), cirrus * 0.22);

    // Directional Beer-shadow self-occlusion toward sun
    float selfShade = clamp(0.50 + (c - cSun) * 3.15, 0.10, 1.0);
    float powder = 1.0 - exp(-density * 2.8);
    float sunLight = clamp(selfShade * (0.72 + 0.45 * powder), 0.12, 1.18);

    // Clean sunlit cumulus bases (airy sunlit azure shadow in Tropical, dusky rose-slate in Sunset)
    vec3 tropBase = vec3(0.76, 0.86, 0.96);
    vec3 duskBase = vec3(0.44, 0.34, 0.46);
    vec3 cloudBase = mix(tropBase, duskBase, warmSky);
    vec3 cloudTop = mix(vec3(1.28, 1.24, 1.18), sunColor * 1.22, 0.34 + 0.40 * pow(sunSafe, 3.0));
    vec3 cloudLit = mix(cloudBase, cloudTop, sunLight);

    // Forward-scattered silver lining around thin sunlit cloud rims
    float rimMask = smoothstep(0.06, 0.42, density) * (1.0 - smoothstep(0.48, 0.90, density));
    float silverPhase = pow(sunSafe, 5.0) * 0.68 + pow(sunSafe, 22.0) * 1.20;
    vec3 silverLining = mix(vec3(1.06, 1.02, 0.96), sunColor * 1.38, 0.55) * rimMask * silverPhase * (1.0 - stormMix * 0.80);
    cloudLit += silverLining;

    // Storm darkening + lightning underside scatter
    cloudLit = mix(cloudLit, vec3(0.15, 0.19, 0.25), stormMix * 0.78);
    cloudLit += vec3(0.55, 0.72, 1.0) * lightning * (0.60 + 0.60 * (1.0 - selfShade));

    sky = mix(sky, cloudLit, cloudMask * (0.76 + stormMix * 0.20));
  }

  sky += vec3(0.7, 0.82, 1.0) * lightning;
  return sky;
}
`;

export const SKY_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0;
  vUv = pos;
  gl_Position = vec4(pos, 0.9999, 1.0);
}`;

export const SKY_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform mat4 uInvVP;
uniform vec3 uSkyTop;
uniform vec3 uSkyHoriz;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uStormMix;
uniform float uLightning;

${SKY_EVAL_GLSL}

void main() {
  vec4 farPt = uInvVP * vec4(vUv, 1.0, 1.0);
  vec4 nearPt = uInvVP * vec4(vUv, -1.0, 1.0);
  vec3 dir = normalize(farPt.xyz / farPt.w - nearPt.xyz / nearPt.w);

  vec3 sky = evalSky(dir, uSkyTop, uSkyHoriz, uSunColor, uSunDir, uTime, uStormMix, uLightning, true);
  sky = (sky * (2.51 * sky + 0.03)) / (sky * (2.43 * sky + 0.59) + 0.14);
  fragColor = vec4(clamp(sky, 0.0, 1.0), 1.0);
}`;

// Both the vertex run-up and the fragment foam follow the same waterline.
const ROCK_SURF_GLSL = `
uniform vec4 uRockCollars[${MAX_SURF_ZONES}]; // xz, yaw, bounding radius
uniform vec4 uRockSurge[${MAX_SURF_ZONES}];   // incident direction, wave energy, distance fade
uniform vec4 uRockRadii[${MAX_SURF_ZONES * SPOKES / 4}];

float rockRadius(int zone, int spoke) {
  return uRockRadii[zone * ${SPOKES / 4} + spoke / 4][spoke % 4];
}

// Outward direction, distance beyond the rock, and exposed fraction.
vec4 rockContact(int i, vec2 pos) {
  vec4 rock = uRockCollars[i];
  vec2 delta = pos - rock.xy;
  float reach = rock.w + 5.5;
  if (dot(delta, delta) > reach * reach) return vec4(0.0);
  float r = length(delta);
  if (r < 0.001) return vec4(0.0);
  float spoke = fract((atan(delta.y, delta.x) + rock.z) / 6.2831853) * ${SPOKES}.0;
  int k = int(spoke) % ${SPOKES};
  float radius = mix(rockRadius(i, k), rockRadius(i, (k + 1) % ${SPOKES}), fract(spoke));
  return vec4(delta / r, max(0.0, r - radius), smoothstep(0.0, 0.42, radius) * uRockSurge[i].w);
}
`;

export const OCEAN_VS = `#version 300 es
layout(location = 0) in vec2 aGrid;

uniform mat4 uVP;
uniform mat4 uReflVP;
uniform float uTime;
uniform float uPlayerZ;
uniform float uPlayerX;
uniform float uIntensity;

out vec3 vWorldPos;
out float vWaveH;
out float vCrestFold;
out float vDist;
out vec4 vClipPos;
out vec4 vReflClipPos;

${ROCK_SURF_GLSL}

float primaryWaveHeight(float x, float z, float t, float intensity) {
  float w1 = 2.65 * intensity * sin(z * 0.085 + t * 2.1 + x * 0.015);
  float w2 = 1.15 * intensity * sin(x * 0.11 - z * 0.055 + t * 1.65);
  float w3 = 0.42 * intensity * sin(x * 0.24 + z * 0.19 - t * 2.9);
  float w4 = 0.16 * intensity * cos(x * 0.48 - z * 0.37 + t * 3.8);
  return w1 + w2 + w3 + w4;
}

void main() {
  // Exponential Z spacing: starts 18m behind camera so near frustum never clips
  float zDist = (aGrid.y > 1e-6 ? pow(aGrid.y, 2.2) : 0.0) * 350.0 - 18.0;
  float xSpread = (aGrid.x - 0.5) * (74.0 + max(0.0, zDist) * 2.25);
  float wx = uPlayerX + xSpread;
  float wz = uPlayerZ - zDist;

  float wy = primaryWaveHeight(wx, wz, uTime, uIntensity);

  // 8 directional sharp-crested trochoidal chop waves attenuated cleanly with distance
  float chopFade = smoothstep(180.0, 18.0, zDist);
  float c1 = (exp(sin(wx * 0.31 + wz * 0.44 - uTime * 3.1) - 1.0) - 0.3679) * 0.24;
  float c2 = (exp(sin(-wx * 0.47 + wz * 0.39 - uTime * 3.6) - 1.0) - 0.3679) * 0.16;
  float c3 = (exp(sin(wx * 0.72 - wz * 0.61 + uTime * 4.2) - 1.0) - 0.3679) * 0.10;
  float c4 = (exp(sin(wx * 0.95 + wz * 0.85 - uTime * 4.8) - 1.0) - 0.3679) * 0.06;
  float c5 = (exp(sin(-wx * 1.28 + wz * 1.12 - uTime * 5.3) - 1.0) - 0.3679) * 0.04;
  float c6 = (exp(sin(wx * 1.64 + wz * 1.41 + uTime * 5.9) - 1.0) - 0.3679) * 0.025;
  float c7 = (exp(sin(-wx * 2.08 - wz * 1.72 + uTime * 6.5) - 1.0) - 0.3679) * 0.016;
  float c8 = (exp(sin(wx * 2.54 - wz * 2.18 - uTime * 7.2) - 1.0) - 0.3679) * 0.011;
  wy += (c1 + c2 + c3 + c4 + c5 + c6 + c7 + c8) * uIntensity * chopFade;

  // Gerstner horizontal trochoid pinch & Jacobian crest compression
  float p1 = wz * 0.085 + uTime * 2.1 + wx * 0.015;
  float p2 = wx * 0.11 - wz * 0.055 + uTime * 1.65;
  float p3 = wx * 0.24 + wz * 0.19 - uTime * 2.9;
  wx += (-0.52 * cos(p2) - 0.20 * cos(p3)) * uIntensity;
  wz += (-0.95 * cos(p1) - 0.18 * cos(p3)) * uIntensity;

  // Local run-up against the upstream face, falling away over the first metre.
  for (int i = 0; i < ${MAX_SURF_ZONES}; i++) {
    if (uRockCollars[i].w <= 0.0) break;
    vec4 contact = rockContact(i, vec2(wx, wz));
    if (contact.w <= 0.0) continue;
    float impact = uRockSurge[i].z * max(0.0, dot(contact.xy, uRockSurge[i].xy));
    wy += (0.045 + 0.20 * impact) * (1.0 - smoothstep(0.0, 1.45, contact.z)) * contact.w;
  }

  float jCompress = max(0.0, sin(p1)) * 0.65 + max(0.0, sin(p2)) * 0.35 + max(0.0, c1 * 3.0 + c2 * 1.8);
  vCrestFold = clamp(jCompress * uIntensity, 0.0, 1.5);
  vWorldPos = vec3(wx, wy, wz);
  vWaveH = wy;
  vDist = max(0.0, zDist);
  vClipPos = uVP * vec4(vWorldPos, 1.0);
  vReflClipPos = uReflVP * vec4(vWorldPos, 1.0);
  gl_Position = vClipPos;
}`;

export const OCEAN_FS = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in float vWaveH;
in float vCrestFold;
in float vDist;
in vec4 vClipPos;
in vec4 vReflClipPos;
out vec4 fragColor;

uniform vec3 uCamPos;
uniform float uTime;
uniform float uIntensity;
uniform float uStormMix;
uniform float uLightning;
uniform vec3 uSkyTop;
uniform vec3 uSkyHoriz;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uDeepWater;
uniform vec3 uShallowWater;
uniform vec3 uFoamColor;
uniform vec3 uFogColor;
uniform vec3 uAbsorption;
uniform vec3 uScatter;
uniform vec2 uNearFar;
uniform float uFlow;

uniform sampler2D uOceanDetailTexA;
uniform sampler2D uOceanDetailTexB;
uniform sampler2D uRefractColorTex;
uniform sampler2D uRefractDepthTex;
uniform sampler2D uReflectTex;
uniform sampler2D uRippleTex;
uniform vec4 uRippleWin;

uniform float uWakeActive;
uniform float uPlayerX;
uniform float uPlayerZ;
uniform float uCarve;
uniform float uSpeed;
uniform float uSplashPulse;
${ROCK_SURF_GLSL}

${SKY_EVAL_GLSL}

float linearizeDepth(float d, vec2 nearFar) {
  float near = nearFar.x;
  float far = nearFar.y;
  float zNdc = d * 2.0 - 1.0;
  return (2.0 * near * far) / max(far + near - zNdc * (far - near), 1e-4);
}

vec4 sampleOceanDetail(vec2 uv, float fftBlend) {
  return mix(texture(uOceanDetailTexA, uv), texture(uOceanDetailTexB, uv), fftBlend);
}

// 8-octave domain-warped exponential capillary wave train with Nyquist anti-aliasing
vec2 evalCapillaryGradient(vec2 pos, float t, float pixelFootprint) {
  vec2 grad = vec2(0.0);
  float freq = 1.35;
  float weight = 0.24;
  float iter = 0.0;
  vec2 p = pos;

  for (int i = 0; i < 8; i++) {
    vec2 dir = vec2(sin(iter), cos(iter));
    float nyquist = 1.0 - smoothstep(0.14, 0.46, pixelFootprint * freq);
    if (nyquist > 0.002) {
      float phase = dot(dir, p) * freq + t * (2.9 + iter * 0.42);
      float w = exp(sin(phase) - 1.0);
      float dw = w * cos(phase) * freq * weight * nyquist;
      grad += dir * dw;
      p -= dir * w * 0.05;
    }
    freq *= 1.44;
    weight *= 0.74;
    iter += 1.913;
  }
  return grad;
}

vec3 computeOceanNormal(
  vec2 xz,
  float t,
  float intensity,
  float dist,
  float pixelFootprint,
  float fftBlend,
  vec2 ripSlope
) {
  // 1. Exact 4-wave analytical swell slope matching wave.js
  float p1 = xz.y * 0.085 + t * 2.1 + xz.x * 0.015;
  float p2 = xz.x * 0.11 - xz.y * 0.055 + t * 1.65;
  float p3 = xz.x * 0.24 + xz.y * 0.19 - t * 2.9;
  float p4 = xz.x * 0.48 - xz.y * 0.37 + t * 3.8;

  float dhdx =
    2.65 * intensity * 0.015 * cos(p1) +
    1.15 * intensity * 0.11 * cos(p2) +
    0.42 * intensity * 0.24 * cos(p3) -
    0.16 * intensity * 0.48 * sin(p4);

  float dhdz =
    2.65 * intensity * 0.085 * cos(p1) -
    1.15 * intensity * 0.055 * cos(p2) +
    0.42 * intensity * 0.19 * cos(p3) +
    0.16 * intensity * 0.37 * sin(p4);

  // Leading trochoidal chop slope reinforcement
  float chopFade = smoothstep(180.0, 18.0, dist) * 0.38 * intensity;
  if (chopFade > 0.002) {
    float ph1 = xz.x * 0.31 + xz.y * 0.44 - t * 3.1;
    float ph2 = -xz.x * 0.47 + xz.y * 0.39 - t * 3.6;
    float d1 = exp(sin(ph1) - 1.0) * cos(ph1) * 0.24;
    float d2 = exp(sin(ph2) - 1.0) * cos(ph2) * 0.16;
    dhdx += (d1 * 0.31 - d2 * 0.47) * chopFade;
    dhdz += (d1 * 0.44 + d2 * 0.39) * chopFade;
  }

  // 2. 4 rotated wind-advected dual-phase Phillips IFFT normal cascades
  mat2 rot1 = mat2(0.866, -0.5, 0.5, 0.866);
  mat2 rot2 = mat2(0.588, 0.809, -0.809, 0.588);
  mat2 rot3 = mat2(0.309, -0.951, 0.951, 0.309);

  vec2 uv1 = xz * (1.0 / 26.0) + vec2(t * 0.025, -t * 0.052);
  vec2 uv2 = (rot1 * xz) * (1.0 / 9.0) + vec2(-t * 0.048, -t * 0.095);
  vec2 uv3 = (rot2 * xz) * (1.0 / 2.6) + vec2(t * 0.085, -t * 0.140);
  vec2 uv4 = (rot3 * xz) * (1.0 / 1.1) + vec2(-t * 0.115, t * 0.095);

  vec2 s1 = (sampleOceanDetail(uv1, fftBlend).rg * 2.0 - 1.0) * 0.30;
  vec2 s2 = (sampleOceanDetail(uv2, fftBlend).rg * 2.0 - 1.0) * 0.27;
  vec2 s3 = (sampleOceanDetail(uv3, fftBlend).rg * 2.0 - 1.0) * 0.25;
  vec2 s4 = (sampleOceanDetail(uv4, fftBlend).rg * 2.0 - 1.0) * 0.20;

  vec2 fftSlope = s1 + (transpose(rot1) * s2) + (transpose(rot2) * s3) + (transpose(rot3) * s4);
  float fftFade = 1.0 / (1.0 + dist * 0.011);

  // 3. Analytical 8-octave capillary ripples with Nyquist anti-aliasing
  vec2 capSlope = evalCapillaryGradient(xz, t, pixelFootprint);

  float totalX = dhdx + fftSlope.x * fftFade * (0.95 + 0.35 * intensity) + capSlope.x + ripSlope.x * 1.15;
  float totalZ = dhdz + fftSlope.y * fftFade * (0.95 + 0.35 * intensity) + capSlope.y + ripSlope.y * 1.15;
  return normalize(vec3(-totalX, 1.0, -totalZ));
}

float ggxDistribution(float NdotH, float alpha) {
  float a2 = alpha * alpha;
  float d = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * d * d + 1e-5);
}

vec3 acesToneMap(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// Recover approximate linear radiance from ACES-tonemapped RGBA8 offscreen buffers
vec3 invAcesApprox(vec3 y) {
  vec3 yc = clamp(y, 0.0, 0.97);
  vec3 a = 2.51 - 2.43 * yc;
  vec3 b = 0.03 - 0.59 * yc;
  vec3 c = -0.14 * yc;
  return max((-b + sqrt(max(b * b - 4.0 * a * c, vec3(0.0)))) / (2.0 * a), vec3(0.0));
}

void main() {
  float dist = length(uCamPos - vWorldPos);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Unconditional screen-space derivatives prior to dynamic branches
  float pixelFootprint = max(length(fwidth(vWorldPos.xz)), dist * 0.0020);
  vec2 fUv1 = vWorldPos.xz * (1.0 / 11.0) + vec2(uTime * 0.03, -uTime * 0.04);
  vec2 fUv2 = mat2(0.8, -0.6, 0.6, 0.8) * vWorldPos.xz * (1.0 / 3.4) + vec2(-uTime * 0.05, uTime * 0.02);
  float fw = clamp(length(fwidth(fUv2)) * 1.5, 0.0, 0.38);

  // Dual-phase IFFT temporal interference factor
  float fftBlend = 0.5 + 0.5 * sin(uTime * 1.15);

  // Live GPU ripple simulation height & slope [h, prevH, dhdx, dhdz]
  float ripHeight = 0.0;
  vec2 ripSlope = vec2(0.0);
  if (uRippleWin.w > 0.5) {
    vec2 ripUv = (vWorldPos.xz - uRippleWin.xy) * uRippleWin.z + 0.5;
    vec2 edgeD = min(ripUv, 1.0 - ripUv);
    float ripEdge = smoothstep(0.0, 0.14, min(edgeD.x, edgeD.y));
    if (ripEdge > 0.001) {
      vec4 rip = textureLod(uRippleTex, clamp(ripUv, 0.0, 1.0), 0.0) * 2.0 - 1.0;
      ripHeight = rip.r * ripEdge;
      ripSlope = rip.ba * ripEdge;
    }
  }

  // --- Multi-Layer Organic Foam: Meniscus + Lacy Whitecaps + Windrows + GPU-Ripple Wake ---
  float web1 = sampleOceanDetail(fUv1, fftBlend).a;
  float web2 = sampleOceanDetail(fUv2, fftBlend).a;
  float foamWeb = clamp(web1 * 0.58 + web2 * 0.54, 0.0, 1.0);
  float perfMix = 1.0 - smoothstep(14.0, 52.0, dist);
  float farBreakup = mix(0.42, 1.0, skyFbm(vWorldPos.xz * 0.14 + vec2(uTime * 0.02, -uTime * 0.03)));
  float foamWebAA = mix(farBreakup * 0.86, foamWeb, perfMix);
  float finePerforation = mix(farBreakup, smoothstep(0.30 - fw, 0.66 + fw, web2), perfMix);

  // Whitewater runs up the incident face, spills around the shoulders
  // and leaves broken tendrils on the lee side of each exposed outcrop.
  float rockSurf = 0.0;
  for (int i = 0; i < ${MAX_SURF_ZONES}; i++) {
    if (uRockCollars[i].w <= 0.0) break;
    vec4 contact = rockContact(i, vWorldPos.xz);
    if (contact.w <= 0.0) continue;
    vec4 surge = uRockSurge[i];
    vec2 radial = contact.xy;
    float facing = dot(radial, surge.xy);
    float impact = surge.z * max(facing, 0.0);
    float lee = max(-facing, 0.0);
    vec2 uv = vWorldPos.xz + vec2(0.17, 0.94) * uTime
      - radial * (0.7 + impact * 0.8) - surge.xy * contact.z * 0.42;
    float churn = skyNoise(uv * 1.8);
    float edge = max(0.0, contact.z + (churn - 0.5) * 0.45);
    float phase = 6.0 * edge - 6.5 * uTime + churn * 5.0;
    float breaker = 0.5 + 0.5 * sin(phase);
    float lace = smoothstep(0.36 - fw * 0.25, 0.73 + fw * 0.25, foamWebAA * 0.50
      + skyNoise(uv * 6.5) * 0.38 + churn * 0.32 + breaker * 0.16);
    float rim = exp(-edge * 2.35) * (0.64 + lace * 0.38);
    float wash = exp(-edge / (0.76 + 0.60 * impact + 0.72 * lee + 0.30 * uStormMix));
    // Reflected ripples disturb the local normal even beyond the board's ripple texture.
    ripSlope += radial * cos(phase) * (0.14 + 0.16 * impact) * wash * contact.w;
    wash *= (0.92 + impact * 0.68 + 0.24 * uStormMix) * lace * (0.70 + 0.48 * breaker);
    rockSurf = max(rockSurf, max(rim, wash) * contact.w);
  }

  vec3 N = computeOceanNormal(vWorldPos.xz, uTime, uIntensity, dist, pixelFootprint, fftBlend, ripSlope);
  // Prevent grazing micro-normals from back-facing V (eliminates hard-edged Fresnel mirror puddles)
  float rawNdotV = dot(N, V);
  if (rawNdotV < 0.08) {
    N = normalize(N + V * (0.08 - rawNdotV));
  }
  float cosTheta = clamp(dot(N, V), 0.05, 1.0);
  float warmSunset = clamp((uSkyHoriz.r - uSkyHoriz.b) * 1.4, 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - cosTheta, mix(4.4, 3.8, warmSunset));
  float microRough = clamp(dist / 120.0, 0.0, 1.0) * 0.34 + uStormMix * 0.18 + warmSunset * 0.18;
  float reflWeight = clamp(fresnel * mix(0.92, 0.48, microRough), 0.04, mix(0.84, 0.56, warmSunset));

  // --- Depth-Guarded Snell's Law Refraction + RGB Chromatic Dispersion ---
  vec2 screenUv = (vClipPos.xy / max(vClipPos.w, 1e-4)) * 0.5 + 0.5;
  vec2 baseUv = clamp(screenUv, 0.002, 0.998);
  float waterZ = linearizeDepth(gl_FragCoord.z, uNearFar);
  float sceneZBase = linearizeDepth(textureLod(uRefractDepthTex, baseUv, 0.0).r, uNearFar);

  vec2 refrOff = N.xz * (0.042 / (1.0 + dist * 0.06));
  vec2 refrUv = clamp(baseUv + refrOff, 0.002, 0.998);
  float sceneZRefr = linearizeDepth(textureLod(uRefractDepthTex, refrUv, 0.0).r, uNearFar);

  vec2 finalRefrUv = refrUv;
  float sceneZ = sceneZRefr;
  if (sceneZRefr < waterZ - 0.05) {
    // Refracted ray struck an above-water rock/pier/player — prevent ghost halos
    finalRefrUv = baseUv;
    refrOff = vec2(0.0);
    sceneZ = sceneZBase;
  }

  float refrMag = length(refrOff);
  vec2 dispStep = refrMag > 1e-5
    ? (refrOff / refrMag) * (0.0022 * clamp(refrMag / 0.042, 0.0, 1.4))
    : vec2(0.0);

  vec2 uvR = clamp(finalRefrUv + dispStep, 0.002, 0.998);
  vec2 uvB = clamp(finalRefrUv - dispStep, 0.002, 0.998);
  if (linearizeDepth(textureLod(uRefractDepthTex, uvR, 0.0).r, uNearFar) < waterZ - 0.05) {
    uvR = finalRefrUv;
  }
  if (linearizeDepth(textureLod(uRefractDepthTex, uvB, 0.0).r, uNearFar) < waterZ - 0.05) {
    uvB = finalRefrUv;
  }

  vec3 refrRaw = vec3(
    textureLod(uRefractColorTex, uvR, 0.0).r,
    textureLod(uRefractColorTex, finalRefrUv, 0.0).g,
    textureLod(uRefractColorTex, uvB, 0.0).b
  );
  vec3 refractedCol = invAcesApprox(refrRaw);

  float waterDepth = max(0.0, sceneZ - waterZ);
  float slantScale = mix(1.0, 1.0 / max(0.28, cosTheta), 0.35);
  float opticalDepth = waterDepth * slantScale;

  // --- Physical Beer-Lambert Absorption + Volumetric In-Scattering + Backlit Crest SSS ---
  float crestFactor = smoothstep(-1.1 * uIntensity, 2.5 * uIntensity, vWaveH);
  vec3 transmittance = exp(-opticalDepth * max(uAbsorption, vec3(0.001)));
  vec3 deepBodyTint = mix(uDeepWater * 1.18, uScatter, 0.50 + 0.30 * crestFactor);
  vec3 scatterCol = mix(uScatter, deepBodyTint, smoothstep(2.0, 9.5, opticalDepth));
  vec3 underwaterLit = refractedCol * 1.18 * transmittance + scatterCol * (1.0 - transmittance);
  // Subtle warm sky-dome in-scattering lifts shadowed Sunset troughs smoothly out of black
  underwaterLit += mix(uShallowWater, uSkyHoriz, 0.42) * 0.088 * warmSunset;

  float rawBack = clamp(dot(V, -L + N * 0.45), 0.0, 1.35);
  float backLit = rawBack > 1e-4 ? pow(rawBack, 3.6) : 0.0;
  float crestThinness = smoothstep(-0.20 * uIntensity, 2.7 * uIntensity, vWaveH) * (0.44 + 0.56 * vCrestFold);
  vec3 sssGlow = uShallowWater * (0.24 + 0.98 * backLit) * crestThinness * mix(1.0, 0.64, uStormMix);

  // --- Real-Time Planar Reflection Blending (slope-damped & 3-tap softened) + Unified Sky ---
  vec3 rawR = reflect(-V, N);
  float smoothRY = mix(0.03, max(rawR.y, 0.03), smoothstep(-0.08, 0.16, rawR.y));
  vec3 R = normalize(vec3(rawR.x, smoothRY, rawR.z));
  vec3 skyRefl = evalSky(R, uSkyTop, uSkyHoriz, uSunColor, uSunDir, uTime, uStormMix, uLightning, false);
  float troughOcclusion = mix(0.84, 1.0, smoothstep(-2.4 * uIntensity, 1.2 * uIntensity, vWaveH));
  skyRefl *= troughOcclusion;

  vec3 finalRefl = skyRefl;
  if (vReflClipPos.w > 0.001) {
    float reflDistort = mix(0.026, 0.009, clamp(dist / 85.0, 0.0, 1.0));
    vec2 reflUv = (vReflClipPos.xy / vReflClipPos.w) * 0.5 + 0.5 + N.xz * reflDistort;
    vec2 reflEdge = min(reflUv, 1.0 - reflUv);
    float edgeFade = smoothstep(0.006, 0.12, min(reflEdge.x, reflEdge.y));
    if (edgeFade > 0.002) {
      vec2 rUvC = clamp(reflUv, 0.005, 0.995);
      vec2 rOff = vec2(0.0044, 0.0032);
      vec3 p0 = textureLod(uReflectTex, rUvC, 0.0).rgb;
      vec3 p1 = textureLod(uReflectTex, clamp(rUvC + vec2(rOff.x, 0.0), 0.005, 0.995), 0.0).rgb;
      vec3 p2 = textureLod(uReflectTex, clamp(rUvC - vec2(rOff.x, 0.0), 0.005, 0.995), 0.0).rgb;
      vec3 planarRaw = p0 * 0.44 + (p1 + p2) * 0.28;
      vec3 planarRefl = invAcesApprox(planarRaw) * troughOcclusion;
      finalRefl = mix(skyRefl, planarRefl, edgeFade * 0.85);
    }
  }
  // Soften extreme Sunset reflection spikes so golden sky melts smoothly into emerald troughs (zero tiger-striping)
  if (warmSunset > 0.01) {
    vec3 softRefl = finalRefl / (vec3(1.0) + finalRefl * 0.58);
    finalRefl = mix(finalRefl, softRefl * 1.06, warmSunset * 0.82);
  }

  // Exact tight waterline meniscus & lacy contact foam hugging rocks, arches, and pilings
  float meniscusFoam = 0.0;
  if (waterDepth < 1.85) {
    float depthFoam = exp(-waterDepth * 2.45) * smoothstep(0.002, 0.035, waterDepth);
    vec2 frothWarp = vec2(skyNoise(vWorldPos.xz * 2.1 + uTime * 0.25), skyNoise(vWorldPos.xz * 2.1 - uTime * 0.22)) * 0.35;
    float frothA = skyNoise((vWorldPos.xz + frothWarp) * 3.6 + vec2(uTime * 0.35, -uTime * 0.30));
    float frothB = skyNoise((vWorldPos.xz - frothWarp) * 8.8 - vec2(uTime * 0.52, uTime * 0.40));
    float laceCell = smoothstep(0.36, 0.60, foamWebAA * 0.64 + frothA * 0.34 + frothB * 0.24);
    float tightMeniscus = smoothstep(0.002, 0.025, waterDepth) * exp(-waterDepth * 6.5);
    meniscusFoam = clamp(max(depthFoam * laceCell * 1.38, tightMeniscus * (0.76 + 0.24 * frothB)), 0.0, 0.96);
  }

  // Far-field anti-aliased lacy whitecaps (extra windswept storm spindrift in Storm!)
  float crestTrigger = smoothstep(0.72 - uStormMix * 0.14, 1.34 - uStormMix * 0.10, vCrestFold * 0.74 + crestFactor * 0.54 + uStormMix * 0.28);
  float whitecap = smoothstep(0.44 - fw * 0.5, 0.72 + fw * 0.5, crestTrigger * foamWebAA * 1.52) * finePerforation;

  // Downwind frothy foam windrows
  vec2 windUv = vec2(vWorldPos.x * 0.20, vWorldPos.z * 0.034 - uTime * 0.08 - mod(uFlow, 200.0) * 0.002);
  float windStreak = skyFbm(windUv);
  float windrow = smoothstep(0.60 - uStormMix * 0.14, 0.84, windStreak) * (0.18 + 0.26 * uStormMix) * foamWebAA * perfMix;

  // Crisp cellular lacy Kelvin V-wake, hydrodynamic rail ribbons, and GPU ripple height boost
  float wakeFoam = 0.0;
  float ripEnergy = smoothstep(0.07, 0.42, abs(ripHeight));
  if (uWakeActive > 0.5) {
    float relX = vWorldPos.x - uPlayerX;
    float behindZ = vWorldPos.z - (uPlayerZ - 2.35);
    float wakeFade = smoothstep(-0.55, 0.28, behindZ) * smoothstep(13.5, 5.0, behindZ);
    if (wakeFade > 0.002) {
      vec2 wWarp = vec2(skyNoise(vWorldPos.xz * 2.2 + vec2(0.0, uTime * 2.6)), skyNoise(vWorldPos.xz * 3.1 - vec2(uTime * 1.2, 0.0))) * 0.22;
      float cellFine = sampleOceanDetail((vWorldPos.xz + wWarp) * 0.52 + vec2(0.0, uTime * 0.65), fftBlend).a;
      float turbHi = skyNoise((vWorldPos.xz + wWarp) * 11.5 - vec2(uTime * 1.6, -uTime * 6.2));
      float laceMask = smoothstep(0.46, 0.62, foamWebAA * 0.54 + cellFine * 0.48 + turbHi * 0.22);

      float zNorm = max(0.0, behindZ + 0.35);
      float vSpread = 0.18 + zNorm * 0.353; // ~19.47 deg Kelvin half-angle
      float vDist = abs(abs(relX - uCarve * 0.02 * zNorm) - vSpread);
      float vArm = exp(-vDist * vDist * (10.5 - min(5.0, zNorm * 0.28))) * exp(-zNorm * 0.17);
      float railRibbon = exp(-vDist * vDist * 32.0) * smoothstep(2.6, 0.0, zNorm) * 1.15;
      float centerBubbles = exp(-relX * relX * 8.5) * exp(-zNorm * 0.42) * 0.55;
      float speedBoost = clamp(uSpeed / 26.0, 0.8, 1.35);
      float wakeBody = (vArm * 1.12 + centerBubbles) * laceMask + railRibbon * smoothstep(0.32, 0.52, cellFine + turbHi * 0.35);
      wakeFoam = clamp(wakeBody * wakeFade * speedBoost, 0.0, 0.94);
    }
    if (ripEnergy > 0.002) {
      float ripLace = smoothstep(0.44, 0.64, foamWebAA * 0.68 + skyNoise(vWorldPos.xz * 7.5 + vec2(0.0, uTime * 2.8)) * 0.46);
      wakeFoam = max(wakeFoam, ripEnergy * ripLace * 0.85);
    }
    if (uSplashPulse > 0.02) {
      float ringR = (1.0 - uSplashPulse) * 4.5 + 0.8;
      float dRing = abs(length(vec2(vWorldPos.x - uPlayerX, vWorldPos.z - (uPlayerZ - 1.5))) - ringR);
      float splashLace = smoothstep(0.42, 0.62, foamWebAA * 0.65 + skyFbm(vWorldPos.xz * 4.5) * 0.52);
      wakeFoam = max(wakeFoam, exp(-dRing * dRing * 3.2) * uSplashPulse * splashLace);
    }
  } else {
    // Title-screen crisp, tight lacy whitewater meniscus collars hugging each piling without hiding underwater depth
    float pileCells = smoothstep(0.26, 0.64, foamWeb * 0.85 + skyNoise(vWorldPos.xz * 7.0 + uTime * 0.42) * 0.50);
    vec2 p1 = vec2(-2.25, -3.05);
    vec2 p2 = vec2(2.25, -3.05);
    vec2 p3 = vec2(-2.25, -5.65);
    vec2 p4 = vec2(2.25, -5.65);
    vec2 p5 = vec2(-2.35, -8.05);
    vec2 p6 = vec2(2.35, -8.05);
    float dP = min(
      min(min(length(vWorldPos.xz - p1), length(vWorldPos.xz - p2)),
          min(length(vWorldPos.xz - p3), length(vWorldPos.xz - p4))),
      min(length(vWorldPos.xz - p5), length(vWorldPos.xz - p6))
    );
    float meniscusRing = exp(-pow((dP - 0.29) / 0.085, 2.0)) * (0.68 + 0.32 * pileCells) * 1.15;
    float lacyTendrils = exp(-max(0.0, dP - 0.31) * 2.5) * smoothstep(0.40, 0.72, pileCells) * 0.82;
    float outerRipple = exp(-max(0.0, dP - 0.42) * 1.35) * pow(0.5 + 0.5 * sin(dP * 8.0 - uTime * 3.0), 2.5) * smoothstep(0.36, 0.70, pileCells) * 0.48;
    wakeFoam = clamp(max(meniscusRing, max(lacyTendrils, outerRipple)), 0.0, 0.94);
  }

  wakeFoam = max(wakeFoam, min(rockSurf, 0.96));

  float totalFoam = clamp(max(max(whitecap, wakeFoam), meniscusFoam) + windrow * (1.0 - whitecap), 0.0, 0.95);

  // --- Physical Fresnel Composite + Pinpoint Diamond GGX Sun Sparkles ---
  vec2 sparkleJit = (sampleOceanDetail(vWorldPos.xz * 0.95 + vec2(uTime * 0.14, -uTime * 0.18), fftBlend).rg * 2.0 - 1.0) * 0.16 * (1.0 - clamp(dist / 120.0, 0.0, 0.85));
  vec3 Nspec = normalize(vec3(N.x + sparkleJit.x, N.y, N.z + sparkleJit.y));
  vec3 H = normalize(L + V);
  float NdotH = max(dot(Nspec, H), 0.0);
  float NdotL = max(dot(N, L), 0.0);
  float grazingRough = pow(1.0 - cosTheta, 3.0) * 0.12;
  float roughPin = mix(0.014, 0.095, clamp(dist / 135.0, 0.0, 1.0)) + uStormMix * 0.035 + grazingRough;
  float roughSheen = 0.20 + uStormMix * 0.06;
  float specPin = ggxDistribution(NdotH, roughPin) * fresnel * NdotL * 0.22 * smoothstep(0.04, 0.15, cosTheta);
  float specSheen = ggxDistribution(max(dot(N, H), 0.0), roughSheen) * fresnel * NdotL * 0.075;
  float glitterCore = (NdotH > 1e-4 ? pow(NdotH, 1600.0) : 0.0) * 3.4 * (1.0 - clamp(dist / 135.0, 0.0, 0.82)) * smoothstep(0.04, 0.16, cosTheta);
  float spec = specPin + specSheen + glitterCore * (1.0 - uStormMix * 0.82);

  vec3 col = mix(underwaterLit + sssGlow, finalRefl, reflWeight);
  col += uSunColor * spec * (1.0 - totalFoam * 0.90);

  vec3 foamIrradiance = uSunColor * (0.44 + 0.56 * max(NdotL, 0.20)) * mix(1.0, 0.65, uStormMix) + uSkyHoriz * 0.24;
  vec3 foamLit = uFoamColor * foamIrradiance * 0.88;
  float foamSub = clamp(1.0 - totalFoam * 0.6, 0.0, 1.0) * smoothstep(0.05, 0.4, meniscusFoam);
  foamLit = mix(foamLit, mix(uShallowWater * 0.85, uFoamColor * foamIrradiance, 0.55), foamSub * 0.35);
  col = mix(col, foamLit, totalFoam);

  // Smooth exponential aerial-perspective horizon haze + ACES filmic tone mapping
  float aerialHaze = 1.0 - exp(-max(0.0, dist - mix(55.0, 32.0, warmSunset)) * mix(0.0082, 0.0125, warmSunset));
  float fog = clamp(max(aerialHaze * 0.90, smoothstep(125.0, 305.0, dist)), 0.0, 1.0);
  col = mix(col, uFogColor, fog);
  col = acesToneMap(col);

  fragColor = vec4(col, 1.0);
}`;

export const MESH_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aColor;

uniform mat4 uVP;
uniform mat4 uModel;
uniform float uFishBend;
uniform float uTime;

out vec3 vWorldPos;
out vec3 vNormal;
out vec3 vColor;

void main() {
  vec3 pos = aPos;
  if (uFishBend > 0.001) {
    float tailFactor = smoothstep(-0.2, -1.0, pos.z);
    pos.x += sin(uTime * 11.0 + pos.z * 3.5) * uFishBend * tailFactor;
  }
  vec4 wp = uModel * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(uModel) * aNorm);
  vColor = aColor;
  gl_Position = uVP * wp;
}`;

export const MESH_FS = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormal;
in vec3 vColor;
out vec4 fragColor;

uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyHoriz;
uniform vec3 uFogColor;
uniform vec3 uDeepWater;
uniform vec3 uShallowWater;
uniform float uSpecPower;
uniform float uEmissive;
uniform float uFoamFade;
uniform float uMaterialType;
uniform float uWaterY;
uniform float uTime;
uniform float uClipY;
uniform float uClipDir;
uniform float uStormMix;
uniform float uBoardWetness;
uniform vec4 uHeroShadow;      // [heroWorldX, heroWorldZ, swayOffsetX, active]
uniform vec4 uHeroShadowMeta;  // [footLeftX, footRightX, boardTailX, breath]

float hash3(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}

float rockNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), u.x),
        mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), u.x), u.y),
    mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), u.x),
        mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), u.x), u.y),
    u.z
  );
}

float causticPattern(vec2 p, float t) {
  vec2 p1 = p * 0.85 + vec2(t * 0.28, -t * 0.21);
  vec2 p2 = mat2(0.8, -0.6, 0.6, 0.8) * p * 1.15 + vec2(-t * 0.23, t * 0.31);
  float w1 = abs(sin(p1.x + sin(p1.y * 1.3 + t * 0.7)) * cos(p1.y + cos(p1.x * 1.2 - t * 0.6)));
  float w2 = abs(sin(p2.x + cos(p2.y * 1.4 - t * 0.8)) * cos(p2.y + sin(p2.x * 1.1 + t * 0.55)));
  float r1 = clamp(1.0 - w1, 1e-4, 1.0);
  float r2 = clamp(1.0 - w2, 1e-4, 1.0);
  return clamp((pow(r1, 4.5) + pow(r2, 4.5)) * 0.62, 0.0, 1.35);
}

vec3 evalMeshCaustics(vec2 xz, float t, float depth) {
  float shallowFade = smoothstep(0.0, 0.22, depth) * exp(-depth * 0.26);
  if (shallowFade < 0.004) return vec3(0.0);
  float cR = causticPattern(xz + vec2(0.035, 0.015), t);
  float cG = causticPattern(xz, t);
  float cB = causticPattern(xz - vec2(0.035, 0.015), t);
  return vec3(cR * 0.82, cG * 1.05, cB * 1.00) * shallowFade;
}

void main() {
  if (uClipDir > 0.5 && vWorldPos.y < uClipY) discard;
  if (uClipDir < -0.5 && vWorldPos.y > uClipY) discard;

  vec3 N = normalize(vNormal);
  vec3 L = normalize(uSunDir);
  vec3 V = normalize(uCamPos - vWorldPos);

  vec3 baseCol = vColor;
  float specPow = uSpecPower;
  float specStr = 0.85;
  float rimScale = 0.24;
  vec3 rimColor = uSkyHoriz;

  float uprightBoard = 0.0;
  float isPad = 0.0;
  if (uMaterialType > 0.5 && uMaterialType < 1.5) {
    // True matte weathered coastal basalt/limestone with 3-octave triplanar crag bump (zero origami plastic shine!)
    float strata = sin(vWorldPos.y * 5.2 + rockNoise(vWorldPos * vec3(1.1, 2.2, 1.1)) * 3.5) * 0.5 + 0.5;
    float crack = 1.0 - abs(rockNoise(vWorldPos * vec3(2.4, 4.6, 2.4)) * 2.0 - 1.0);
    float microTex = rockNoise(vWorldPos * 14.5) * 0.55 + rockNoise(vWorldPos * 31.0) * 0.45;
    float eps1 = 0.09;
    float gx1 = rockNoise((vWorldPos + vec3(eps1, 0.0, 0.0)) * 3.4) - rockNoise((vWorldPos - vec3(eps1, 0.0, 0.0)) * 3.4);
    float gy1 = rockNoise((vWorldPos + vec3(0.0, eps1, 0.0)) * 3.4) - rockNoise((vWorldPos - vec3(0.0, eps1, 0.0)) * 3.4);
    float gz1 = rockNoise((vWorldPos + vec3(0.0, 0.0, eps1)) * 3.4) - rockNoise((vWorldPos - vec3(0.0, 0.0, eps1)) * 3.4);
    float eps2 = 0.035;
    float gx2 = rockNoise((vWorldPos + vec3(eps2, 0.0, 0.0)) * 10.5) - rockNoise((vWorldPos - vec3(eps2, 0.0, 0.0)) * 10.5);
    float gy2 = rockNoise((vWorldPos + vec3(0.0, eps2, 0.0)) * 10.5) - rockNoise((vWorldPos - vec3(0.0, eps2, 0.0)) * 10.5);
    float gz2 = rockNoise((vWorldPos + vec3(0.0, 0.0, eps2)) * 10.5) - rockNoise((vWorldPos - vec3(0.0, 0.0, eps2)) * 10.5);
    N = normalize(N - vec3(gx1, gy1, gz1) * 0.65 - vec3(gx2, gy2, gz2) * 0.42);

    // Crisp high-frequency micro-granite/basalt detail so close-up near-misses stay razor sharp
    float fineGrain = rockNoise(vWorldPos * 28.0) * 0.55 + rockNoise(vWorldPos * 58.0) * 0.45;
    float creviceShade = mix(0.56, 1.06, smoothstep(0.14, 0.64, crack));
    baseCol = baseCol * (0.82 + strata * 0.26 + (microTex - 0.5) * 0.14 + (fineGrain - 0.5) * 0.18) * creviceShade;

    float heightAboveWater = vWorldPos.y - uWaterY;
    float mossMask = smoothstep(0.50, 0.88, N.y) * smoothstep(0.85, 2.2, heightAboveWater) * smoothstep(0.38, 0.74, strata);
    baseCol = mix(baseCol, vec3(0.19, 0.27, 0.14), mossMask * 0.54);

    // Reserve glossy wet sheen strictly to the 0..1.35m wave-splash zone; lift wet rock so Storm cliffs stay slate-charcoal, never #040507 void!
    float wetness = 1.0 - smoothstep(0.02, 1.45, heightAboveWater);
    baseCol *= mix(1.0, 0.72, wetness);
    specPow = mix(8.0, 48.0, wetness);
    specStr = mix(0.05, 0.52, wetness);
    rimScale = mix(0.10, 0.28, wetness);
  } else if (uMaterialType > 1.5 && uMaterialType < 2.5) {
    // Sun-bleached weathered coastal driftwood/cedar planks with bevel highlights & live cast shadows
    float plankId = floor((vWorldPos.z + 2.44) / -0.42);
    float plankFrac = fract((vWorldPos.z + 2.44) / -0.42);
    float pSeed = fract(sin(plankId * 12.9898 + 4.1414) * 43758.5453);
    float pOffX = pSeed * 7.3;

    float grainLong = rockNoise(vec3(vWorldPos.x * 0.85 + pOffX, vWorldPos.y * 3.0, vWorldPos.z * 22.0));
    float grainFine = rockNoise(vec3(vWorldPos.x * 3.2 + pOffX, vWorldPos.y * 6.0, vWorldPos.z * 54.0));
    float plankStreak = sin((vWorldPos.z + pSeed * 0.37) * 64.0 + grainLong * 5.6) * 0.5 + 0.5;
    float dryCrack = smoothstep(0.84, 0.96, rockNoise(vec3(vWorldPos.x * 1.45 + pOffX, vWorldPos.y * 2.0, vWorldPos.z * 38.0)));
    float knot = smoothstep(0.76, 0.93, rockNoise(vec3(vWorldPos.x * 1.7 + pOffX, vWorldPos.y * 2.2, vWorldPos.z * 2.4)));
    float woodTone = grainLong * 0.42 + grainFine * 0.28 + plankStreak * 0.30;

    // Alternating weathered driftwood highs & warm cedar heartwood lows
    vec3 darkCedar = baseCol * vec3(0.56, 0.50, 0.45);
    vec3 litDrift = mix(baseCol * vec3(1.18, 1.12, 1.02), baseCol * vec3(1.12, 1.14, 1.16), pSeed * 0.42);
    baseCol = mix(darkCedar, litDrift, woodTone);
    baseCol *= (1.0 - knot * 0.32) * (1.0 - dryCrack * 0.28);

    // Subtle salt-bleached edge highlight near outer plank margins + dark plank-gap AO
    if (N.y > 0.7) {
      float edgeDist = min(plankFrac, 1.0 - plankFrac);
      float saltBleach = smoothstep(0.22, 0.06, edgeDist) * smoothstep(0.0, 0.07, edgeDist);
      float bevelCatch = exp(-pow((edgeDist - 0.075) / 0.025, 2.0));
      float gapAO = smoothstep(0.0, 0.085, edgeDist);
      baseCol = mix(baseCol, baseCol * vec3(1.12, 1.11, 1.08), saltBleach * 0.35 + bevelCatch * 0.16);
      baseCol *= mix(0.46, 1.0, gapAO);
    }

    float gBump = (grainFine - 0.5) * 0.26 + (plankStreak - 0.5) * 0.14;
    N = normalize(N + vec3(0.0, 0.0, gBump));

    if (N.y > 0.7) {
      vec2 shadDir = -L.xz / max(L.y, 0.25);
      vec2 shadNorm = normalize(shadDir);
      vec2 shadSide = vec2(-shadNorm.y, shadNorm.x);
      float coolShade = 0.0;

      // Directional shadows from twin rear bollards and coiled mooring rope
      for (int bi = 0; bi < 2; bi++) {
        vec2 bBase = vec2(bi == 0 ? -2.4 : 2.4, -7.85);
        vec2 relB = vWorldPos.xz - bBase;
        float bAlong = dot(relB, shadNorm);
        float bPerp = abs(dot(relB, shadSide));
        float bBaseAO = exp(-dot(relB, relB) * 5.2);
        float bCast = smoothstep(-0.08, 0.15, bAlong) * smoothstep(1.85, 1.05, bAlong) *
          (1.0 - smoothstep(0.18, 0.36 + bAlong * 0.08, bPerp));
        coolShade = max(coolShade, max(bBaseAO * 0.52, bCast * 0.42));
      }
      vec2 rBase = vec2(1.72, -7.12);
      float rDist = length(vWorldPos.xz - rBase);
      coolShade = max(coolShade, exp(-rDist * rDist * 3.8) * 0.38);

      // Grounded contact AO + live animated directional cast shadow of surfer & surfboard
      if (uHeroShadow.w > 0.01) {
        float heroZ = uHeroShadow.y;
        float swayX = uHeroShadow.z;
        float breath = uHeroShadowMeta.w;
        float footLX = uHeroShadowMeta.x;
        float footRX = uHeroShadowMeta.y;
        float boardTX = uHeroShadowMeta.z;

        vec2 dFL = (vWorldPos.xz - vec2(footLX, heroZ + 0.015)) * vec2(6.4, 7.2);
        vec2 dFR = (vWorldPos.xz - vec2(footRX, heroZ + 0.015)) * vec2(6.4, 7.2);
        vec2 dBT = (vWorldPos.xz - vec2(boardTX, heroZ - 0.08)) * vec2(6.0, 7.0);
        float contactAO = max(max(exp(-dot(dFL, dFL)), exp(-dot(dFR, dFR))), exp(-dot(dBT, dBT)));
        // Tight dark ambient-occlusion contact crease right underneath barefoot soles & board tail
        vec2 dFLT = (vWorldPos.xz - vec2(footLX, heroZ + 0.01)) * vec2(11.5, 16.0);
        vec2 dFRT = (vWorldPos.xz - vec2(footRX, heroZ + 0.01)) * vec2(11.5, 16.0);
        vec2 dBTT = (vWorldPos.xz - vec2(boardTX, heroZ - 0.08)) * vec2(12.0, 16.0);
        float tightCrease = max(max(exp(-dot(dFLT, dFLT)), exp(-dot(dFRT, dFRT))), exp(-dot(dBTT, dBTT)));
        coolShade = max(coolShade, max(contactAO * 0.64, tightCrease * 0.84) * uHeroShadow.w);

        // Projected body + surfboard silhouette shadow stretching forward along sun ray
        vec2 relH = vWorldPos.xz - vec2(uHeroShadow.x, heroZ);
        float tRay = dot(relH, shadNorm);
        if (tRay > -0.18 && tRay < 4.6) {
          float pen = 0.06 + tRay * 0.055;
          float hNorm = clamp(tRay / 3.85, 0.0, 1.0);
          float dynShift = swayX * smoothstep(0.0, 0.72, hNorm);

          // Left & right legs converging into hips/torso/shoulders + head
          float legLOff = footLX - uHeroShadow.x;
          float legROff = footRX - uHeroShadow.x;
          float legTarget = mix(legLOff, 0.04, smoothstep(0.0, 0.45, hNorm));
          float legRTarget = mix(legROff, 0.14, smoothstep(0.0, 0.45, hNorm));
          float xNow = dot(relH, shadSide) - dynShift;
          float sLegL = (1.0 - smoothstep(0.06, 0.06 + pen, abs(xNow - legTarget))) * smoothstep(0.55, 0.35, hNorm);
          float sLegR = (1.0 - smoothstep(0.06, 0.06 + pen, abs(xNow - legRTarget))) * smoothstep(0.55, 0.35, hNorm);
          float torsoW = mix(0.20, 0.27 + breath * 0.016, smoothstep(0.32, 0.68, hNorm));
          float sTorso = (1.0 - smoothstep(torsoW * 0.78, torsoW + pen, abs(xNow - 0.09))) *
            smoothstep(0.28, 0.42, hNorm) * smoothstep(0.86, 0.74, hNorm);
          float sHead = (1.0 - smoothstep(0.11, 0.11 + pen * 1.15, length(vec2(xNow - 0.09, (hNorm - 0.87) * 2.2))));
          float boardW = 0.16 * (1.0 - 0.55 * pow(clamp(hNorm, 0.0, 1.0), 2.0));
          float sBoard = (1.0 - smoothstep(boardW * 0.72, boardW + pen, abs((dot(relH, shadSide) - swayX * 0.45 * hNorm) - (boardTX - uHeroShadow.x)))) *
            smoothstep(0.95, 0.76, hNorm);

          float castAlpha = clamp(max(max(max(sLegL, sLegR), max(sTorso, sHead)), sBoard), 0.0, 1.0);
          castAlpha *= smoothstep(-0.10, 0.08, tRay) * smoothstep(4.5, 2.2, tRay);
          coolShade = max(coolShade, castAlpha * 0.46 * uHeroShadow.w);
        }
      }

      // Cool sky-lit coastal shadow tint (never pitch-black #000)
      vec3 shadowTint = mix(vec3(0.42, 0.48, 0.58), vec3(0.28, 0.32, 0.40), uStormMix);
      baseCol = mix(baseCol, baseCol * shadowTint, clamp(coolShade, 0.0, 0.68));
    }

    float heightAboveWater = vWorldPos.y - uWaterY;
    float wetness = 1.0 - smoothstep(0.05, 1.45, heightAboveWater);
    baseCol *= mix(1.0, 0.42, wetness);
    if (N.y < 0.5) baseCol = max(baseCol, vec3(0.095, 0.080, 0.068));
    specPow = mix(16.0, 90.0, wetness);
    specStr = mix(0.11, 0.78, wetness);
    rimScale = mix(0.05, 0.24, wetness);
  } else if (uMaterialType > 2.5 && uMaterialType < 3.5) {
    // Clean glossy waxed fiberglass surfboard (domed clearcoat highlight + upright coastal key light + diamond-groove EVA pad!)
    uprightBoard = smoothstep(0.32, 0.78, abs(N.z));
    float cMax = max(baseCol.r, max(baseCol.g, baseCol.b));
    float cMin = min(baseCol.r, min(baseCol.g, baseCol.b));
    isPad = (cMax < 0.132 || (uprightBoard > 0.3 && cMax > 0.21 && cMax < 0.34 && (cMax - cMin) < 0.09)) ? 1.0 : 0.0;
    float wetFilm = clamp(uBoardWetness, 0.0, 1.0);
    if (isPad > 0.5) {
      float d1 = abs(fract((vWorldPos.x + vWorldPos.y) * 34.0) - 0.5);
      float d2 = abs(fract((vWorldPos.x - vWorldPos.y) * 34.0) - 0.5);
      float diamond = smoothstep(0.14, 0.40, min(d1, d2));
      float dGradX = fract((vWorldPos.x + vWorldPos.y) * 34.0) - 0.5;
      float dGradY = fract((vWorldPos.x - vWorldPos.y) * 34.0) - 0.5;
      N = normalize(N + vec3(dGradX * 0.22, dGradY * 0.22, 0.0));
      baseCol *= mix(0.62, 1.24, diamond);
      specPow = 24.0;
      specStr = 0.20;
      rimScale = 0.08;
    } else {
      float waxBump = rockNoise(vWorldPos * 105.0) * 0.55 + rockNoise(vWorldPos * 195.0) * 0.45;
      N = normalize(N + vec3((waxBump - 0.5) * 0.048, 0.0, (waxBump - 0.5) * 0.048));
      specPow = mix(130.0, 220.0, wetFilm);
      specStr = mix(1.45, 1.95, wetFilm);
      rimScale = mix(0.28, 0.38, wetFilm);
    }
    float skyLum = dot(uSkyHoriz, vec3(0.299, 0.587, 0.114));
    rimColor = mix(vec3(skyLum * 1.06, skyLum * 1.08, skyLum * 1.12), uSunColor * 0.96, 0.28);
  } else if (uMaterialType > 3.5 && uMaterialType < 4.5) {
    // Distant atmospheric volcanic coastal islands (soft muted sunlit ridges wrapped in Rayleigh coastal mist)
    float ridgeTex = rockNoise(vWorldPos * 0.055) * 0.6 + rockNoise(vWorldPos * 0.14) * 0.4;
    baseCol *= (0.86 + ridgeTex * 0.26);
    specPow = 8.0;
    specStr = 0.02;
    rimScale = 0.05;
  } else if (uMaterialType > 4.5) {
    // Weathered nautical maritime channel buoys with selective glowing solar-amber Fresnel lanterns
    float rustWear = rockNoise(vWorldPos * 6.5) * 0.55 + rockNoise(vWorldPos * 16.0) * 0.45;
    baseCol *= (0.84 + rustWear * 0.28);
    float heightAboveWater = vWorldPos.y - uWaterY;
    float wetness = 1.0 - smoothstep(0.0, 0.95, heightAboveWater);
    baseCol *= mix(1.0, 0.64, wetness);
    specPow = mix(24.0, 88.0, wetness);
    specStr = mix(0.22, 0.75, wetness);
    rimScale = mix(0.10, 0.26, wetness);
  }

  vec3 boardKeyL = normalize(vec3(0.42, 0.58, 0.69));
  vec3 effL = normalize(mix(L, boardKeyL, uprightBoard));
  float diff = max(dot(N, effL), 0.0);
  float hemi = N.y * 0.5 + 0.5;
  vec3 hemiSky = (uMaterialType > 2.5 && uMaterialType < 3.5)
    ? vec3(dot(uSkyHoriz, vec3(0.32, 0.55, 0.13)) * 0.54)
    : (uMaterialType > 1.5 && uMaterialType < 2.5 ? mix(vec3(0.36, 0.32, 0.28), uSkyHoriz * 0.44, 0.50) : uSkyHoriz * 0.48);
  vec3 ambient = (uMaterialType > 0.5 && uMaterialType < 1.5)
    ? mix(vec3(0.20, 0.25, 0.31), uSkyHoriz * 0.62, hemi)
    : mix(vec3(0.11, 0.14, 0.19), hemiSky, hemi) * mix(1.0, 0.78, uStormMix);
  if (uprightBoard > 0.01) {
    vec3 boardAmbient = mix(vec3(0.30, 0.33, 0.37), vec3(0.58, 0.63, 0.68), hemi);
    ambient = mix(ambient, boardAmbient, uprightBoard);
  }

  vec3 H = normalize(effL + V);
  float spec = pow(max(dot(N, H), 1e-4), specPow) * specStr;
  float NdotV = max(dot(N, V), 0.0);
  float rim = pow(max(1.0 - NdotV, 1e-4), 3.4) * rimScale;

  vec3 col = baseCol * (ambient + uSunColor * diff * mix(1.14, 0.76, uStormMix)) + uSunColor * spec + rimColor * rim;
  if (uprightBoard > 0.01 && isPad < 0.5) {
    // Glossy clearcoat fiberglass sun streak & subtle domed rail reflection
    float clearcoat = pow(max(dot(reflect(-V, N), normalize(vec3(0.35, 0.72, 0.58))), 0.0), 34.0) * 0.38;
    float domeGrad = smoothstep(-0.35, 0.55, N.x * 0.55 + N.y * 0.45);
    col = col * (0.86 + domeGrad * 0.28) + uSunColor * clearcoat * uprightBoard;
  }
  col += baseCol * uEmissive;

  // Selective warm solar-amber lighthouse beacon pulse on nautical buoy lanterns only
  if (uMaterialType > 4.5 && vColor.r > 0.85 && vColor.g > 0.58 && vColor.b < 0.42) {
    float beacon = 0.72 + 0.28 * sin(uTime * 4.2 + vWorldPos.z * 0.2);
    col += vec3(1.45, 0.92, 0.32) * beacon * (0.95 + uStormMix * 0.65);
  }

  // Mood-coherent submerged attenuation & optical caustics (skip islands & camera-space surfboard)
  bool canSubmerge = uFoamFade < 0.5 && !(uMaterialType > 2.5 && uMaterialType < 4.5);
  if (canSubmerge && vWorldPos.y < uWaterY) {
    float subDepth = uWaterY - vWorldPos.y;
    float sunFacing = max(dot(N, L), 0.18) * (0.45 + 0.55 * max(N.y, 0.0));
    float caustVis = (1.0 - uStormMix * 0.78) * sunFacing * exp(-subDepth * 0.35);
    vec3 caustCol = evalMeshCaustics(vWorldPos.xz + L.xz * subDepth * 0.45, uTime, subDepth);
    vec3 subTint = mix(uDeepWater * 1.45, uShallowWater * 0.72, 0.42);
    float subAtten = exp(-subDepth * ((uMaterialType > 1.5 && uMaterialType < 2.5) ? 0.18 : 0.42));
    col = mix(subTint * (0.50 + 0.50 * max(N.y, 0.0)), col, subAtten);
    vec3 caustTint = mix(uSunColor * 0.92, uShallowWater * 1.65 + uSunColor * 0.35, 0.32);
    col += caustTint * caustCol * caustVis * 0.75;
  }

  float dist = length(uCamPos - vWorldPos);
  float fog = smoothstep(80.0, 315.0, dist);
  if (uMaterialType > 3.5 && uMaterialType < 4.5) {
    // Heavy authentic Rayleigh coastal aerial perspective so far islands sit naturally in horizon mist
    float islandHaze = clamp(0.68 + smoothstep(230.0, 360.0, dist) * 0.20 + uStormMix * 0.12, 0.68, 0.92);
    vec3 mistCol = mix(uFogColor, uSkyHoriz, 0.55);
    col = mix(col, mistCol, islandHaze);
  } else if (uMaterialType > 0.5 && uMaterialType < 1.5) {
    float rockFog = smoothstep(42.0, 215.0, dist);
    col = mix(col, uFogColor, rockFog * (0.68 + uStormMix * 0.22));
  } else {
    col = mix(col, uFogColor, fog);
  }
  col = clamp((col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14), 0.0, 1.0);

  float alpha = 1.0;
  if (uFoamFade > 0.5) {
    alpha = smoothstep(0.76, 0.98, vColor.r) * 0.78 * (1.0 - fog);
  }
  fragColor = vec4(col, alpha);
}`;
