// Pure WebGL2 Underwater World Module:
// Razor-sharp Dual-Layer Optical Caustics, Procedural Caribbean Seabed Shader & Grid,
// and Sleek Tropical Reef Fish / Barracuda School Mesh (zero external dependencies)

// --- 1. Dual-Layer Animated Optical Caustics GLSL ES 3.00 Helper ---
export const CAUSTICS_GLSL = `
vec2 causticHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Crisp cellular Voronoi border distance (F2 - F1) with animated orbiting cell seeds.
// Forms thin polygonal optical cusp filaments framing clear darker basins (no blurry blobs).
float causticCellWeb(vec2 p, float t) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;

  for (int oy = -1; oy <= 1; oy++) {
    for (int ox = -1; ox <= 1; ox++) {
      vec2 g = vec2(float(ox), float(oy));
      vec2 rnd = causticHash22(n + g);
      vec2 seed = g + 0.5 + 0.34 * sin(t + 6.2831853 * rnd);
      vec2 diff = seed - f;
      float d = dot(diff, diff);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }

  float edge = sqrt(max(0.0, d2)) - sqrt(max(0.0, d1));
  float razorCore = exp(-edge * 17.5);
  float crispHalo = exp(-edge * 6.8) * 0.24;
  float triplePinch = pow(max(0.0, 1.0 - edge * 4.2), 7.0) * 0.55;
  return razorCore + crispHalo + triplePinch;
}

float evalCaustics(vec2 xz, float t, float depth) {
  // Domain-warp sampling coordinates along the ocean swell directions so filaments dance with waves
  float sw1 = xz.y * 0.085 + t * 2.1 + xz.x * 0.015;
  float sw2 = xz.x * 0.11 - xz.y * 0.055 + t * 1.65;
  float sw3 = xz.x * 0.24 + xz.y * 0.19 - t * 2.9;
  vec2 swellWarp = vec2(
    sin(sw2) * 0.19 + cos(sw3) * 0.09,
    cos(sw1) * 0.21 + sin(sw3 * 1.15) * 0.08
  );

  // Layer 1: Primary sunlit swell caustic web (~1.6m cell span)
  vec2 p1 = xz * 0.62 + vec2(t * 0.11, -t * 0.19) + swellWarp;
  float w1 = causticCellWeb(p1, t * 1.25);

  // Layer 2: Rotated higher-frequency capillary interference web (~0.92m cell span)
  mat2 rot = mat2(0.766, -0.643, 0.643, 0.766);
  vec2 p2 = (rot * xz) * 1.08 + vec2(-t * 0.16, -t * 0.13) + swellWarp * 1.25;
  float w2 = causticCellWeb(p2, t * 1.68 + 2.4);

  // Combine webs with nonlinear optical hotspot boost where refracted wave cusps intersect
  float web = w1 * 0.68 + w2 * 0.56 + w1 * w2 * 1.05;

  // Subtle broad traveling focus band synchronized with overhead swells
  float swellFocus = 0.78 + 0.34 * pow(max(0.0, 0.5 + 0.5 * sin(sw1 + 0.65 * sin(sw2))), 4.0);

  // Smooth exponential attenuation with water depth (bright in sunlit shallows, gently softened in deep troughs)
  float d = max(0.0, depth);
  float depthAtten = exp(-d * 0.20);

  // Soft surface ramp so ultra-shallow troughs avoid hard clipping while 1.5-3.5m stays razor bright
  float shallowFocus = mix(0.84, 1.12, smoothstep(0.05, 1.35, d));

  return min(web * swellFocus * shallowFocus, 2.2) * depthAtten;
}
`;

// --- 2. Procedural Seabed Vertex & Fragment Shaders ---
export const SEABED_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aGrid;

uniform mat4 uVP;
uniform float uPlayerX;
uniform float uPlayerZ;
uniform float uTime;
uniform float uIsTitle;
uniform float uIntensity;

out vec3 vWorldPos;
out vec3 vNormal;
out float vDepth;
out float vReefMask;

float sbVertHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float sbVertNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(sbVertHash(i + vec2(0.0, 0.0)), sbVertHash(i + vec2(1.0, 0.0)), u.x),
    mix(sbVertHash(i + vec2(0.0, 1.0)), sbVertHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float sbVertFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * sbVertNoise(p);
    p = rot * p * 2.04 + vec2(11.3, 6.7);
    a *= 0.5;
  }
  return v;
}

// Returns vec2(heightY, reefMask)
vec2 evalSeabed(float wx, float wz, float isTitle) {
  vec2 p = vec2(wx, wz);

  if (isTitle > 0.5) {
    // Sunlit shallow Caribbean sandy shoal beneath and flanking the narrow cedar pier
    // Water column depth: ~1.55m to 3.4m right around the pier so golden sand & caustics shine clearly
    vec2 boxDelta = max(abs(vec2(wx, wz + 6.0)) - vec2(12.2, 8.2), vec2(0.0));
    float boxDist = length(boxDelta);
    float shoalPlateau = 1.0 - smoothstep(0.0, 28.0, boxDist);

    float nBroad = sbVertFbm(p * 0.042 + vec2(4.1, -2.7));
    float nDetail = sbVertNoise(p * 0.125 + vec2(-3.2, 5.1));
    float sandWaves = sin(wx * 0.19 + wz * 0.14 + nBroad * 2.4) * 0.28;
    float shoalY = -2.15 + sandWaves + (nDetail - 0.5) * 0.52;

    float farDist = max(0.0, -wz - 14.0) * 0.78 + max(0.0, abs(wx) - 13.0) * 0.38;
    float terraceStep = smoothstep(8.0, 15.0, farDist) * 1.45 + smoothstep(22.0, 34.0, farDist) * 1.85;
    float horizonY = -13.5 - (1.0 - nBroad) * 1.8 + terraceStep * 0.25 + (nDetail - 0.5) * 1.2;

    float ld = (farDist - 12.0) / 8.0;
    float ledgeBoost = exp(-ld * ld) * 0.85;
    float y = mix(horizonY, shoalY, shoalPlateau);
    y += ledgeBoost * (nBroad - 0.38) * 1.4;
    y = clamp(y, -15.6, -1.55);

    float underPierClear = 1.0 - smoothstep(1.8, 5.2, max(abs(wx) - 2.2, abs(wz + 5.6) - 2.4));
    float reefNoise = sbVertFbm(p * 0.088 + vec2(8.7, 2.3));
    float flankBand = smoothstep(1.0, 9.0, boxDist) * (1.0 - smoothstep(26.0, 52.0, boxDist));
    float shelfReef = smoothstep(0.46, 0.72, reefNoise + flankBand * 0.28);
    float patchL = exp(-dot((p - vec2(-6.8, -8.5)) / vec2(3.6, 3.0), (p - vec2(-6.8, -8.5)) / vec2(3.6, 3.0)));
    float patchR = exp(-dot((p - vec2(6.8, -8.2)) / vec2(3.5, 2.9), (p - vec2(6.8, -8.2)) / vec2(3.5, 2.9)));
    float patchMid = exp(-dot((p - vec2(2.2, -16.5)) / vec2(4.6, 3.0), (p - vec2(2.2, -16.5)) / vec2(4.6, 3.0)));
    float reefMask = clamp(max(shelfReef, max(patchL, max(patchR, patchMid)) * 0.92) * (1.0 - underPierClear * 0.92), 0.0, 1.0);

    y += reefMask * (0.24 + 0.28 * nDetail) * smoothstep(-10.0, -3.2, y);
    y = min(y, -1.45);
    return vec2(y, reefMask);
  }

  // Gameplay ocean floor: alternating shallow sunlit Caribbean coral sandbars (1.6m-3.6m below waves)
  // and deep sapphire ocean trenches (11m-19m below waves)
  float nWarp = sbVertFbm(p * 0.011 + vec2(-7.3, 3.9));
  vec2 warped = p + vec2(nWarp - 0.5, sbVertNoise(p * 0.014 + vec2(5.2, -4.1)) - 0.5) * 26.0;

  float macroA = sin(warped.y * 0.058 + 0.95 + sin(warped.x * 0.030) * 1.15);
  float macroB = cos(warped.x * 0.039 - warped.y * 0.026 + 0.45);
  float nMid = sbVertFbm(warped * 0.024 + vec2(2.4, -8.1));
  float nFine = sbVertNoise(p * 0.095 + vec2(-1.7, 6.4));

  float barField = smoothstep(-0.36, 0.42, macroA * 0.56 + macroB * 0.34 + (nMid - 0.5) * 1.15);

  float sandbarY = -2.35 + (nMid - 0.5) * 1.35 + (nFine - 0.5) * 0.55;
  float trenchY = -14.8 - (1.0 - nMid) * 3.4 + (nFine - 0.5) * 1.35;
  float y = mix(trenchY, sandbarY, barField);

  float rimFactor = smoothstep(0.28, 0.58, barField) * (1.0 - smoothstep(0.76, 0.96, barField));
  float reefNoise = sbVertFbm(p * 0.068 + vec2(12.3, -5.8));
  float reefMask = clamp(smoothstep(0.45, 0.72, reefNoise + rimFactor * 0.36), 0.0, 1.0);

  y += reefMask * (0.28 + 0.32 * nFine) * smoothstep(-10.5, -3.5, y);
  y = clamp(y, -19.2, -1.55);
  return vec2(y, reefMask);
}

float sbWaveHeight(float x, float z, float t, float intensity) {
  float w1 = 2.65 * intensity * sin(z * 0.085 + t * 2.1 + x * 0.015);
  float w2 = 1.15 * intensity * sin(x * 0.11 - z * 0.055 + t * 1.65);
  float w3 = 0.42 * intensity * sin(x * 0.24 + z * 0.19 - t * 2.9);
  float w4 = 0.16 * intensity * cos(x * 0.48 - z * 0.37 + t * 3.8);
  return w1 + w2 + w3 + w4;
}

void main() {
  // Exponential Z spacing matching the ocean grid so seabed spans the entire ocean frustum
  float zNorm = aGrid.y <= 0.0 ? 0.0 : pow(aGrid.y, 2.2);
  float zDist = zNorm * 350.0 - 18.0;
  float xSpread = (aGrid.x - 0.5) * (76.0 + max(0.0, zDist) * 2.25);
  float wx = uPlayerX + xSpread;
  float wz = uPlayerZ - zDist;

  vec2 sb = evalSeabed(wx, wz, uIsTitle);
  float colDepth = max(1.45, -sb.x);
  float reefMask = sb.y;

  // Keep seabed strictly below the live wave trough at all moods/intensities (zero poke-through!)
  float localWave = sbWaveHeight(wx, wz, uTime, uIntensity);
  float wy = min(sb.x, localWave - colDepth);

  // Finite-difference upward world normal on the static terrain relief
  float eps = 0.75;
  float hL = evalSeabed(wx - eps, wz, uIsTitle).x;
  float hR = evalSeabed(wx + eps, wz, uIsTitle).x;
  float hD = evalSeabed(wx, wz - eps, uIsTitle).x;
  float hU = evalSeabed(wx, wz + eps, uIsTitle).x;
  vec3 norm = normalize(vec3(hL - hR, 2.0 * eps, hD - hU));

  vWorldPos = vec3(wx, wy, wz);
  vNormal = norm;
  vDepth = max(1.2, localWave - wy);
  vReefMask = reefMask;
  gl_Position = uVP * vec4(vWorldPos, 1.0);
}
`;

export const SEABED_FS = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormal;
in float vDepth;
in float vReefMask;

out vec4 fragColor;

uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uDeepWater;
uniform vec3 uShallowWater;
uniform vec3 uFogColor;
uniform vec3 uCamPos;
uniform float uTime;
uniform float uStormMix;

${CAUSTICS_GLSL}

float sbFragHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float sbFragNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(sbFragHash(i + vec2(0.0, 0.0)), sbFragHash(i + vec2(1.0, 0.0)), u.x),
    mix(sbFragHash(i + vec2(0.0, 1.0)), sbFragHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float sbFragFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * sbFragNoise(p);
    p = rot * p * 2.08 + vec2(9.2, 13.7);
    a *= 0.5;
  }
  return v;
}

// Asymmetric current-sculpted underwater sand wave ripples
float evalSandRipple(vec2 p, float warp) {
  float phase1 = p.y * 5.2 + p.x * 1.1 + warp;
  float crest = sin(phase1) + 0.30 * sin(2.0 * phase1 - 0.65);
  float phase2 = p.y * 9.8 - p.x * 2.9 + warp * 1.3 + 1.4;
  float crossRipple = sin(phase2) * 0.18;
  return crest * 0.72 + crossRipple;
}

// Pitted coral / limestone rock relief height
float evalReefRelief(vec2 p) {
  float plates = sbFragFbm(p * 0.78);
  float crack = 1.0 - abs(sbFragNoise(p * 2.65) * 2.0 - 1.0);
  float polyps = sbFragNoise(p * 11.5) * 0.55 + sbFragNoise(p * 24.0) * 0.45;
  return plates * 0.52 + smoothstep(0.12, 0.68, crack) * 0.30 + polyps * 0.18;
}

void main() {
  vec2 p = vWorldPos.xz;
  float dist = length(uCamPos - vWorldPos);
  vec3 N = normalize(vNormal);

  // Refracted sunlight direction (Snell's law steepens rays entering water)
  vec3 L = normalize(vec3(uSunDir.x * 0.76, max(uSunDir.y, 0.40), uSunDir.z * 0.76));

  // Crisp organic edge breakup between sunlit Caribbean sand and coral reef ledges
  float edgeBreak = (sbFragFbm(p * 0.52 + vec2(3.1, -1.9)) - 0.5) * 0.46;
  float slopeRock = smoothstep(0.12, 0.34, 1.0 - N.y) * 0.45;
  float reef = clamp(smoothstep(0.32, 0.68, vReefMask + edgeBreak + slopeRock), 0.0, 1.0);

  // Distance attenuation prevents high-frequency ripple aliasing toward the horizon
  float detailFade = 1.0 / (1.0 + dist * 0.042);

  // --- Sand wave ripples & golden-ivory Caribbean sand albedo ---
  float rippleWarp = sbFragFbm(p * 0.24) * 2.8 + sbFragNoise(p * 0.62) * 0.85;
  float rC = evalSandRipple(p, rippleWarp);
  float epsS = 0.06;
  float rX = evalSandRipple(p + vec2(epsS, 0.0), rippleWarp);
  float rZ = evalSandRipple(p + vec2(0.0, epsS), rippleWarp);
  vec3 sandN = normalize(N + vec3((rC - rX) * 2.4, 0.0, (rC - rZ) * 2.4) * detailFade);

  float sandMacro = sbFragFbm(p * 0.13 + vec2(-4.2, 7.1));
  float sandGrain = sbFragNoise(p * 26.0);
  vec3 sandBase = vec3(0.92, 0.84, 0.64);
  vec3 sandCrest = vec3(0.98, 0.92, 0.76);
  vec3 sandTrough = vec3(0.76, 0.68, 0.50);
  vec3 sandCol = mix(sandTrough, sandCrest, smoothstep(-0.85, 0.95, rC));
  sandCol = mix(sandBase, sandCol, 0.72 * detailFade + 0.15);
  sandCol *= (0.92 + 0.14 * sandMacro) * (0.95 + 0.09 * sandGrain * detailFade);

  // Clean bright coral-sand apron hugging reef ledge edges
  float apron = smoothstep(0.08, 0.34, reef) * (1.0 - smoothstep(0.38, 0.62, reef));
  sandCol = mix(sandCol, vec3(0.95, 0.89, 0.73), apron * 0.45);

  // --- Submerged coral / limestone reef patches ---
  float reefH = evalReefRelief(p);
  float epsR = 0.08;
  float reefHX = evalReefRelief(p + vec2(epsR, 0.0));
  float reefHZ = evalReefRelief(p + vec2(0.0, epsR));
  vec3 reefN = normalize(N + vec3((reefH - reefHX) * 3.8, 0.0, (reefH - reefHZ) * 3.8) * detailFade);

  float mossPatch = sbFragFbm(p * 0.95 + vec2(6.4, -3.2));
  float crack = 1.0 - abs(sbFragNoise(p * 2.65) * 2.0 - 1.0);
  float creviceAO = mix(0.46, 1.0, smoothstep(0.10, 0.56, crack));

  vec3 limestoneOchre = vec3(0.44, 0.37, 0.25);
  vec3 oliveAlgae = vec3(0.24, 0.28, 0.16);
  vec3 slateRock = vec3(0.27, 0.29, 0.28);
  vec3 coralWarm = vec3(0.50, 0.36, 0.22);

  vec3 reefCol = mix(limestoneOchre, oliveAlgae, smoothstep(0.35, 0.72, mossPatch));
  reefCol = mix(reefCol, slateRock, smoothstep(0.52, 0.82, 1.0 - reefH) * 0.58);
  // Sunlit shallow reef shelves pick up warm amber coral tones
  float shallowCoral = (1.0 - smoothstep(2.8, 8.0, vDepth)) * smoothstep(0.62, 0.88, reefH) * detailFade;
  reefCol = mix(reefCol, coralWarm, shallowCoral * 0.52);
  reefCol *= creviceAO * (0.82 + 0.32 * reefH);

  // Final blended seabed normal and albedo
  vec3 finalN = normalize(mix(sandN, reefN, reef));
  vec3 albedo = mix(sandCol, reefCol, reef);

  // --- Dual-layer animated optical caustics with shallow prismatic RGB dispersion ---
  float cG = evalCaustics(p, uTime, vDepth);
  vec3 caustics = vec3(cG);
  if (vDepth < 6.5 && dist < 52.0) {
    float prism = 0.032 * (1.0 - smoothstep(1.4, 6.5, vDepth)) * (1.0 - smoothstep(28.0, 52.0, dist));
    caustics.r = evalCaustics(p + vec2(prism, -prism * 0.45), uTime, vDepth);
    caustics.b = evalCaustics(p - vec2(prism, -prism * 0.45), uTime, vDepth);
  }

  float NdotL = max(dot(finalN, L), 0.0);
  float sunVis = 1.0 - uStormMix * 0.65;
  float causticVis = (1.0 - uStormMix * 0.72) * mix(0.28, 1.0, smoothstep(0.05, 0.65, finalN.y)) * (0.42 + 0.58 * NdotL);

  // Clean pre-ACES lighting balanced so shallow caustic webs read vividly at 0.85..1.0
  vec3 ambient = mix(vec3(0.18, 0.24, 0.27), uShallowWater * 0.28 + vec3(0.15, 0.19, 0.21), 0.42);
  ambient *= (1.0 - uStormMix * 0.28);
  vec3 directSun = uSunColor * NdotL * 0.46 * sunVis;
  vec3 col = albedo * (ambient + directSun);

  vec3 causticLight = mix(vec3(0.94, 1.0, 0.95), uSunColor * 1.12, 0.52) * caustics * causticVis;
  col += (albedo * 0.84 + vec3(0.09)) * causticLight;

  // Subtle vertical depth attenuation & horizontal underwater clarity scatter
  // (keeps shallow sand golden-warm while blending trenches and far horizon seamlessly)
  float depthFade = exp(-vDepth * 0.048);
  vec3 deepTint = uDeepWater * (1.05 + 0.25 * (1.0 - uStormMix));
  col = mix(deepTint, col, depthFade);

  float haze = 1.0 - exp(-max(0.0, dist - 10.0) * 0.011);
  vec3 waterHaze = mix(uShallowWater * 0.46, uDeepWater * 1.22, smoothstep(3.2, 12.0, vDepth));
  col = mix(col, waterHaze, clamp(haze * 0.76, 0.0, 0.86));

  // Gentle far-horizon tie-in to fog color for seamless distant ocean transitions
  float farFog = smoothstep(155.0, 325.0, dist) * 0.42;
  col = mix(col, uFogColor, farFog);

  // ACES-encode into RGBA8 so OCEAN_FS invAcesApprox reconstructs exact HDR linear light
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

// --- 3. Seabed Grid Builder ---
export function buildSeabedGrid(gl, nx = 130, nz = 110) {
  const verts = new Float32Array((nx + 1) * (nz + 1) * 2);
  let p = 0;
  for (let z = 0; z <= nz; z++) {
    for (let x = 0; x <= nx; x++) {
      verts[p++] = x / nx;
      verts[p++] = z / nz;
    }
  }

  const indices = new Uint32Array(nx * nz * 6);
  let q = 0;
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      const a = z * (nx + 1) + x;
      const b = a + 1;
      const c = a + (nx + 1);
      const d = c + 1;
      indices[q++] = a;
      indices[q++] = b;
      indices[q++] = c;
      indices[q++] = b;
      indices[q++] = d;
      indices[q++] = c;
    }
  }

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return { vao, count: indices.length, indexType: gl.UNSIGNED_INT };
}

// --- 4. Sleek Tropical Reef Fish / Barracuda School Mesh Builder ---
function computeFaceNormal(p0, p1, p2) {
  const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

function appendDoubleSidedTri(pos, norm, col, idx, p0, p1, p2, c0, c1, c2) {
  const n = computeFaceNormal(p0, p1, p2);
  // Front side (CCW)
  const b1 = pos.length / 3;
  pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
  norm.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
  col.push(c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], c2[0], c2[1], c2[2]);
  idx.push(b1, b1 + 1, b1 + 2);

  // Back side (flipped winding + inverted normal so CULL_FACE stays crisp without blackening)
  const b2 = pos.length / 3;
  pos.push(p0[0], p0[1], p0[2], p2[0], p2[1], p2[2], p1[0], p1[1], p1[2]);
  norm.push(-n[0], -n[1], -n[2], -n[0], -n[1], -n[2], -n[0], -n[1], -n[2]);
  col.push(c0[0], c0[1], c0[2], c2[0], c2[1], c2[2], c1[0], c1[1], c1[2]);
  idx.push(b2, b2 + 1, b2 + 2);
}

function createInterleavedMeshVAO(gl, positions, normals, colors, indices) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const count = positions.length / 3;
  const interleaved = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) {
    interleaved[i * 9 + 0] = positions[i * 3 + 0];
    interleaved[i * 9 + 1] = positions[i * 3 + 1];
    interleaved[i * 9 + 2] = positions[i * 3 + 2];
    interleaved[i * 9 + 3] = normals[i * 3 + 0];
    interleaved[i * 9 + 4] = normals[i * 3 + 1];
    interleaved[i * 9 + 5] = normals[i * 3 + 2];
    interleaved[i * 9 + 6] = colors[i * 3 + 0];
    interleaved[i * 9 + 7] = colors[i * 3 + 1];
    interleaved[i * 9 + 8] = colors[i * 3 + 2];
  }

  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, interleaved, gl.STATIC_DRAW);

  const stride = 9 * 4;
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 24);

  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return { vao, count: indices.length };
}

export function buildReefFishMesh(gl) {
  // Fusiform barracuda / tropical reef fish aligned along +Z (snout) -> -Z (tail)
  // so MESH_VS uFishBend animates smooth sinusoidal tail swimming automatically
  const slices = [
    { z: 1.18, rx: 0.015, ry: 0.016, top: [0.06, 0.28, 0.46], mid: [0.16, 0.42, 0.56], bot: [0.68, 0.80, 0.86], bar: 0.0 },
    { z: 0.88, rx: 0.072, ry: 0.082, top: [0.05, 0.34, 0.56], mid: [0.34, 0.72, 0.82], bot: [0.84, 0.91, 0.95], bar: 0.0 },
    { z: 0.56, rx: 0.118, ry: 0.148, top: [0.06, 0.42, 0.64], mid: [0.46, 0.84, 0.90], bot: [0.92, 0.96, 0.98], bar: 0.15 },
    { z: 0.26, rx: 0.138, ry: 0.186, top: [0.07, 0.48, 0.68], mid: [0.58, 0.88, 0.92], bot: [0.95, 0.97, 0.99], bar: 0.05 },
    { z: -0.06, rx: 0.128, ry: 0.172, top: [0.06, 0.45, 0.66], mid: [0.52, 0.86, 0.90], bot: [0.93, 0.96, 0.98], bar: 0.22 },
    { z: -0.34, rx: 0.098, ry: 0.132, top: [0.06, 0.40, 0.60], mid: [0.44, 0.80, 0.86], bot: [0.89, 0.93, 0.96], bar: 0.05 },
    { z: -0.58, rx: 0.062, ry: 0.084, top: [0.07, 0.34, 0.54], mid: [0.36, 0.72, 0.80], bot: [0.83, 0.89, 0.93], bar: 0.20 },
    { z: -0.78, rx: 0.032, ry: 0.048, top: [0.07, 0.28, 0.46], mid: [0.24, 0.58, 0.68], bot: [0.72, 0.82, 0.88], bar: 0.0 }
  ];

  const segs = 12;
  const bodyPos = [];
  const bodyCol = [];
  const bodyIdx = [];

  for (let s = 0; s < slices.length; s++) {
    const sl = slices[s];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Slight dorsal sharpening + sleek streamlined oval flank
      const x = sa * sl.rx * (ca > 0 ? 1.0 - ca * 0.12 : 1.0);
      const y = ca * sl.ry;
      bodyPos.push(x, y, sl.z);

      let r, g, b;
      if (ca >= 0) {
        const t = ca;
        r = sl.mid[0] * (1 - t) + sl.top[0] * t;
        g = sl.mid[1] * (1 - t) + sl.top[1] * t;
        b = sl.mid[2] * (1 - t) + sl.top[2] * t;
      } else {
        const t = -ca;
        r = sl.mid[0] * (1 - t) + sl.bot[0] * t;
        g = sl.mid[1] * (1 - t) + sl.bot[1] * t;
        b = sl.mid[2] * (1 - t) + sl.bot[2] * t;
      }

      // Subtle barracuda chevron dark-navy flank bars for unmistakable silhouette contrast
      if (sl.bar > 0.01 && ca > -0.15 && ca < 0.72) {
        const shade = 1.0 - sl.bar * 0.75;
        r *= shade;
        g *= shade;
        b *= shade + 0.06;
      }
      // Faint dark eye spot on head slice sides
      if (s === 1 && Math.abs(sa) > 0.75 && ca > 0.05 && ca < 0.65) {
        r = 0.04;
        g = 0.09;
        b = 0.14;
      }
      bodyCol.push(r, g, b);
    }
  }

  for (let s = 0; s < slices.length - 1; s++) {
    for (let i = 0; i < segs; i++) {
      const n = (i + 1) % segs;
      const a = s * segs + i;
      const b = s * segs + n;
      const c = (s + 1) * segs + i;
      const d = (s + 1) * segs + n;
      bodyIdx.push(a, b, c, b, d, c);
    }
  }

  // Close snout & caudal peduncle caps
  const snoutTip = bodyPos.length / 3;
  bodyPos.push(0, 0, 1.24);
  bodyCol.push(0.08, 0.30, 0.48);
  for (let i = 0; i < segs; i++) {
    const n = (i + 1) % segs;
    bodyIdx.push(snoutTip, n, i);
  }
  const tailCap = bodyPos.length / 3;
  bodyPos.push(0, 0, -0.82);
  bodyCol.push(0.08, 0.28, 0.44);
  const lastRing = (slices.length - 1) * segs;
  for (let i = 0; i < segs; i++) {
    const n = (i + 1) % segs;
    bodyIdx.push(tailCap, lastRing + i, lastRing + n);
  }

  // Smooth normals for streamlined body
  const bodyNorm = new Float32Array(bodyPos.length);
  for (let i = 0; i < bodyIdx.length; i += 3) {
    const ia = bodyIdx[i] * 3, ib = bodyIdx[i + 1] * 3, ic = bodyIdx[i + 2] * 3;
    const ax = bodyPos[ia], ay = bodyPos[ia + 1], az = bodyPos[ia + 2];
    const ux = bodyPos[ib] - ax, uy = bodyPos[ib + 1] - ay, uz = bodyPos[ib + 2] - az;
    const vx = bodyPos[ic] - ax, vy = bodyPos[ic + 1] - ay, vz = bodyPos[ic + 2] - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    bodyNorm[ia] += nx; bodyNorm[ia + 1] += ny; bodyNorm[ia + 2] += nz;
    bodyNorm[ib] += nx; bodyNorm[ib + 1] += ny; bodyNorm[ib + 2] += nz;
    bodyNorm[ic] += nx; bodyNorm[ic + 1] += ny; bodyNorm[ic + 2] += nz;
  }
  for (let i = 0; i < bodyNorm.length; i += 3) {
    const l = Math.hypot(bodyNorm[i], bodyNorm[i + 1], bodyNorm[i + 2]) || 1;
    bodyNorm[i] /= l;
    bodyNorm[i + 1] /= l;
    bodyNorm[i + 2] /= l;
  }

  const pos = bodyPos;
  const norm = Array.from(bodyNorm);
  const col = bodyCol;
  const idx = bodyIdx;

  // Crisp double-sided fins (separate front/back normals so fins catch sunlight cleanly)
  const finBaseCol = [0.10, 0.48, 0.66];
  const finTipCol = [0.18, 0.72, 0.80];
  const finDarkCol = [0.06, 0.24, 0.40];
  const finGoldTip = [0.88, 0.76, 0.28];

  // Forked crescent caudal (tail) fin (symmetric notch at z = -0.94)
  appendDoubleSidedTri(pos, norm, col, idx, [0, 0.04, -0.76], [0, 0.30, -1.24], [0, 0.0, -0.94], finBaseCol, finDarkCol, finTipCol);
  appendDoubleSidedTri(pos, norm, col, idx, [0, 0.04, -0.76], [0, 0.0, -0.94], [0, -0.04, -0.76], finBaseCol, finTipCol, finBaseCol);
  appendDoubleSidedTri(pos, norm, col, idx, [0, -0.04, -0.76], [0, 0.0, -0.94], [0, -0.30, -1.24], finBaseCol, finTipCol, finDarkCol);

  // Swept primary dorsal fin
  appendDoubleSidedTri(pos, norm, col, idx, [0, 0.16, 0.24], [0, 0.36, 0.00], [0, 0.14, -0.14], finBaseCol, finGoldTip, finBaseCol);
  appendDoubleSidedTri(pos, norm, col, idx, [0, 0.36, 0.00], [0, 0.28, -0.16], [0, 0.14, -0.14], finGoldTip, finTipCol, finBaseCol);

  // Characteristic barracuda rear dorsal finlet
  appendDoubleSidedTri(pos, norm, col, idx, [0, 0.10, -0.36], [0, 0.24, -0.52], [0, 0.08, -0.56], finBaseCol, finDarkCol, finBaseCol);

  // Swept pelvic/anal finlet
  appendDoubleSidedTri(pos, norm, col, idx, [0, -0.10, -0.34], [0, -0.08, -0.56], [0, -0.22, -0.54], finBaseCol, finBaseCol, finDarkCol);

  // Graceful swept pectoral fins (highly visible from overhead pier & surfer views)
  appendDoubleSidedTri(pos, norm, col, idx, [0.11, -0.04, 0.42], [0.38, -0.08, 0.08], [0.11, -0.06, 0.18], finBaseCol, finTipCol, finBaseCol);
  appendDoubleSidedTri(pos, norm, col, idx, [-0.11, -0.04, 0.42], [-0.11, -0.06, 0.18], [-0.38, -0.08, 0.08], finBaseCol, finBaseCol, finTipCol);

  return createInterleavedMeshVAO(gl, pos, norm, col, idx);
}
