// Pure WebGL2 GLB 2.0 Skeletal + Morph Target Renderer for Ride on Waters
// Loads real rigged 3D surfers (brock.glb, marcus.glb, maya.glb) with 53-bone GPU skinning,
// real 3D eyelid Blink morph targets, warm Skin SSS wrap shading, glossy corneal eye highlights,
// two-pass alpha-strand hair, live coastal caustic bounce light, and 3D surfboard rail grip sync.

export const HERO_ANCHOR = {
  x: 0.08,
  y: 2.655,
  z: -4.15,
  scale: 1.48
};

const SKINNED_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in uvec4 aJoints;
layout(location = 4) in vec4 aWeights;
layout(location = 5) in vec3 aBlinkPos;

uniform mat4 uVP;
uniform mat4 uModel;
uniform mat4 uBones[64];
uniform float uHasSkin;
uniform float uBlink;

out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec2 vUv;

void main() {
  vec3 localPos = aPos + aBlinkPos * uBlink;
  vec4 p = vec4(localPos, 1.0);
  vec3 n = aNorm;

  if (uHasSkin > 0.5) {
    float wSum = aWeights.x + aWeights.y + aWeights.z + aWeights.w;
    vec4 w = wSum > 1e-4 ? aWeights / wSum : vec4(1.0, 0.0, 0.0, 0.0);
    mat4 skinMat =
      w.x * uBones[min(aJoints.x, 63u)] +
      w.y * uBones[min(aJoints.y, 63u)] +
      w.z * uBones[min(aJoints.z, 63u)] +
      w.w * uBones[min(aJoints.w, 63u)];
    p = skinMat * p;
    n = mat3(skinMat) * n;
  }

  vec4 wp = uModel * p;
  vWorldPos = wp.xyz;
  vWorldNorm = normalize(mat3(uModel) * n);
  vUv = aUv;
  gl_Position = uVP * wp;
}`;

const SKINNED_FS = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform vec4 uBaseColor;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyHoriz;
uniform vec3 uFogColor;
uniform float uTime;
uniform float uRoughness;
uniform float uMatKind;    // 0=skin, 1=cloth/wetsuit, 2=eye, 3=hair, 4=teeth
uniform float uAlphaMode;  // 0=opaque, 1=hair cutout pass, 2=hair wispy blend pass
uniform float uIsReflection;

float evalCaustic(vec2 p, float t) {
  vec2 p1 = p * 1.9 + vec2(t * 0.55, -t * 0.38);
  vec2 p2 = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.4 + vec2(-t * 0.42, t * 0.61);
  float w1 = abs(sin(p1.x + sin(p1.y * 1.3 + t * 0.9)) * cos(p1.y + cos(p1.x * 1.2 - t * 0.7)));
  float w2 = abs(sin(p2.x + cos(p2.y * 1.4 - t * 0.85)) * cos(p2.y + sin(p2.x * 1.1 + t * 0.65)));
  float r1 = clamp(1.0 - w1, 0.0, 1.0);
  float r2 = clamp(1.0 - w2, 0.0, 1.0);
  return clamp((pow(r1, 4.0) + pow(r2, 4.0)) * 0.55, 0.0, 1.25);
}

vec3 srgbToLinear(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

vec3 acesToneMap(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec4 tex = texture(uTex, vUv);
  float alpha = tex.a * uBaseColor.a;

  if (uAlphaMode > 0.5 && uAlphaMode < 1.5) {
    if (alpha < 0.38) discard;
    alpha = 1.0;
  } else if (uAlphaMode > 1.5) {
    if (alpha <= 0.04 || alpha >= 0.38) discard;
    alpha = smoothstep(0.04, 0.38, alpha) * 0.72;
  }

  vec3 base = srgbToLinear(tex.rgb * uBaseColor.rgb);
  vec3 N = normalize(vWorldNorm);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorldPos);
  // Warm coastal key sun slightly front-3/4 so faces & muscles sculpt cleanly in daylight
  vec3 L = normalize(vec3(0.42, 0.58, 0.69));
  vec3 Lback = normalize(uSunDir);
  vec3 H = normalize(L + V);

  float NdotL = dot(N, L);
  float NdotV = max(dot(N, V), 0.0);
  float NdotH = max(dot(N, H), 0.0);
  float hemi = N.y * 0.5 + 0.5;

  // Sky-dome hemisphere ambient + subtle warm pier bounce from below
  vec3 ambientSky = mix(vec3(0.24, 0.21, 0.18), uSkyHoriz * 0.62, hemi);
  vec3 col = vec3(0.0);

  if (uMatKind < 0.5) {
    // Skin: Natural Subsurface Scattering (SSS) wrap lighting + micro-pore grain + luminance-adaptive coastal fill
    float pore = sin(vWorldPos.x * 240.0 + vWorldPos.z * 190.0) * cos(vWorldPos.y * 230.0) * 0.015;
    float wrap = clamp((NdotL + 0.38) / 1.38, 0.0, 1.0);
    float sssBand = exp(-pow((NdotL + 0.08) / 0.34, 2.0));
    vec3 sssTint = vec3(0.76, 0.26, 0.17);
    float diff = max(NdotL, 0.0);
    float specPow = mix(90.0, 22.0, clamp(uRoughness, 0.0, 1.0));
    float spec = pow(NdotH, specPow) * 0.15 * diff;
    float upRim = smoothstep(-0.30, 0.22, N.y);
    float rim = pow(max(1.0 - NdotV, 0.0), 3.4) * 0.24 * upRim;
    float backRim = pow(max(dot(V, -Lback), 0.0), 3.2) * pow(max(1.0 - NdotV, 0.0), 2.2) * 0.26 * upRim;
    float skinLum = dot(base, vec3(0.299, 0.587, 0.114));
    float darkLift = smoothstep(0.16, 0.035, skinLum);
    vec3 frontSkyFill = mix(uSkyHoriz, uSunColor, 0.35) * max(N.z * 0.5 + 0.5, 0.0) * darkLift * 0.055;
    col = base * (1.0 + pore) * (ambientSky * (0.92 + darkLift * 0.38) + uSunColor * (mix(diff, wrap, 0.55) * 1.12 + sssTint * sssBand * 0.15))
      + frontSkyFill
      + uSunColor * spec
      + mix(uSkyHoriz, uSunColor, 0.55) * (rim + backRim);
  } else if (uMatKind < 1.5) {
    // Cloth / Neoprene wetsuit / Boardshorts: true matte athletic 3/2mm neoprene (zero glossy chest spots!)
    float weave = sin(vWorldPos.x * 165.0) * sin(vWorldPos.y * 165.0) * 0.015;
    float diff = max(NdotL, 0.0) * (1.0 + weave);
    float specPow = mix(42.0, 12.0, clamp(uRoughness, 0.0, 1.0));
    float spec = pow(NdotH, specPow) * (uRoughness < 0.55 ? 0.14 : 0.028) * diff;
    float rim = pow(max(1.0 - NdotV, 0.0), 3.4) * 0.12 * smoothstep(-0.2, 0.3, N.y);
    col = base * (ambientSky * 0.92 + uSunColor * diff * 1.08) + uSunColor * spec + uSkyHoriz * rim;
  } else if (uMatKind < 2.5) {
    // Eyes: glossy wet corneal GGX highlight catching sky & tropical sun
    float diff = clamp(NdotL * 0.65 + 0.45, 0.0, 1.0);
    float spec = pow(NdotH, 320.0) * 1.85 + pow(NdotH, 48.0) * 0.22;
    col = base * (ambientSky * 0.85 + uSunColor * diff * 0.95) + vec3(1.15, 1.12, 1.05) * spec;
  } else if (uMatKind < 3.5) {
    // Hair: natural hair-tinted sunlit anisotropic sheen + soft sunlit crown rim (no silver temple streak!)
    float diff = clamp((NdotL + 0.35) / 1.35, 0.0, 1.0);
    float sinTH = max(sin(acos(clamp(dot(N, H), -1.0, 1.0))), 0.0);
    float hairBand = pow(sinTH, 22.0) * 0.095;
    float crownSun = smoothstep(0.35, 0.88, N.y) * 0.14;
    float backRim = pow(max(1.0 - NdotV, 0.0), 3.0) * 0.20 * smoothstep(-0.15, 0.35, N.y);
    vec3 sheenTint = mix(base * 2.4, uSunColor, 0.36);
    col = base * (ambientSky * 0.90 + uSunColor * diff * 1.08) + sheenTint * (hairBand + crownSun + backRim * 0.50);
  } else {
    float diff = max(NdotL, 0.0);
    col = base * (ambientSky + uSunColor * diff * 0.95);
  }

  // Live animated turquoise ocean caustic bounce light shimmering up across lower legs & shins
  float heightAbovePier = vWorldPos.y - 2.655;
  float lowMask = smoothstep(1.65, 0.05, heightAbovePier);
  float caust = evalCaustic(vec2(vWorldPos.x * 1.5, vWorldPos.y * 1.2), uTime);
  col += vec3(0.04, 0.20, 0.24) * caust * lowMask * 0.22;

  if (uIsReflection > 0.5) {
    col *= 0.86;
    alpha *= 0.65;
  }

  col = acesToneMap(col);
  fragColor = vec4(col, alpha);
}`;

// --- Minimal Matrix / Quaternion Math ---
function mat4Identity(out) {
  out.fill(0);
  out[0] = 1; out[5] = 1; out[10] = 1; out[15] = 1;
  return out;
}

function mat4Multiply(out, a, b) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4 + 0], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    out[c * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function mat4FromTRS(out, t, r, s) {
  const x = r[0], y = r[1], z = r[2], w = r[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const sx = s[0], sy = s[1], sz = s[2];
  out[0] = (1 - (yy + zz)) * sx;
  out[1] = (xy + wz) * sx;
  out[2] = (xz - wy) * sx;
  out[3] = 0;
  out[4] = (xy - wz) * sy;
  out[5] = (1 - (xx + zz)) * sy;
  out[6] = (yz + wx) * sy;
  out[7] = 0;
  out[8] = (xz + wy) * sz;
  out[9] = (yz - wx) * sz;
  out[10] = (1 - (xx + yy)) * sz;
  out[11] = 0;
  out[12] = t[0];
  out[13] = t[1];
  out[14] = t[2];
  out[15] = 1;
  return out;
}

function quatSlerp(out, a, b, t) {
  let ax = a[0], ay = a[1], az = a[2], aw = a[3];
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let cosom = ax * bx + ay * by + az * bz + aw * bw;
  if (cosom < 0) {
    cosom = -cosom;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  let s0, s1;
  if (1.0 - cosom > 1e-6) {
    const omega = Math.acos(Math.min(1, cosom));
    const sinom = Math.sin(omega);
    s0 = Math.sin((1.0 - t) * omega) / sinom;
    s1 = Math.sin(t * omega) / sinom;
  } else {
    s0 = 1.0 - t;
    s1 = t;
  }
  out[0] = s0 * ax + s1 * bx;
  out[1] = s0 * ay + s1 * by;
  out[2] = s0 * az + s1 * bz;
  out[3] = s0 * aw + s1 * bw;
  return out;
}

function quatFromEulerYXZ(out, yaw, pitch) {
  const hy = yaw * 0.5, hp = pitch * 0.5;
  const cy = Math.cos(hy), sy = Math.sin(hy);
  const cp = Math.cos(hp), sp = Math.sin(hp);
  out[0] = cy * sp;
  out[1] = sy * cp;
  out[2] = -sy * sp;
  out[3] = cy * cp;
  return out;
}

function quatMul(out, a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  out[0] = ax * bw + aw * bx + ay * bz - az * by;
  out[1] = ay * bw + aw * by + az * bx - ax * bz;
  out[2] = az * bw + aw * bz + ax * by - ay * bx;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}

const COMP_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function getAccessorView(gltf, binBuffer, accIdx) {
  const acc = gltf.accessors[accIdx];
  const compCount = TYPE_COUNT[acc.type];
  const len = acc.count * compCount;
  const cType = acc.componentType;
  let arr;
  let bv = null;
  let byteOffset = 0;

  if (acc.bufferView !== undefined) {
    bv = gltf.bufferViews[acc.bufferView];
    byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    if (cType === 5126) arr = new Float32Array(binBuffer, byteOffset, len);
    else if (cType === 5123) arr = new Uint16Array(binBuffer, byteOffset, len);
    else if (cType === 5125) arr = new Uint32Array(binBuffer, byteOffset, len);
    else if (cType === 5121) arr = new Uint8Array(binBuffer, byteOffset, len);
    else arr = new Int8Array(binBuffer, byteOffset, len);
  } else {
    // Sparse-only accessor (e.g. glTF Blink morph target deltas)
    if (cType === 5126) arr = new Float32Array(len);
    else if (cType === 5123) arr = new Uint16Array(len);
    else if (cType === 5125) arr = new Uint32Array(len);
    else if (cType === 5121) arr = new Uint8Array(len);
    else arr = new Int8Array(len);
  }

  if (acc.sparse) {
    // Clone so we never mutate the underlying shared GLB buffer
    if (acc.bufferView !== undefined) arr = arr.slice();
    const sp = acc.sparse;
    const iBv = gltf.bufferViews[sp.indices.bufferView];
    const iOff = (iBv.byteOffset || 0) + (sp.indices.byteOffset || 0);
    const iType = sp.indices.componentType;
    const idxs = iType === 5125
      ? new Uint32Array(binBuffer, iOff, sp.count)
      : iType === 5123
        ? new Uint16Array(binBuffer, iOff, sp.count)
        : new Uint8Array(binBuffer, iOff, sp.count);
    const vBv = gltf.bufferViews[sp.values.bufferView];
    const vOff = (vBv.byteOffset || 0) + (sp.values.byteOffset || 0);
    const vals = cType === 5126
      ? new Float32Array(binBuffer, vOff, sp.count * compCount)
      : new Uint16Array(binBuffer, vOff, sp.count * compCount);
    for (let i = 0; i < sp.count; i++) {
      const dst = idxs[i] * compCount;
      const src = i * compCount;
      for (let k = 0; k < compCount; k++) arr[dst + k] = vals[src + k];
    }
  }

  return { acc, bv, arr, compCount, byteOffset };
}

function classifyMaterial(name = '') {
  const n = name.toLowerCase();
  if (n.includes('eye') && !n.includes('brow') && !n.includes('lash')) return 2;
  if (n.includes('hair') || n.includes('brow') || n.includes('lash')) return 3;
  if (n.includes('teeth')) return 4;
  if (n.includes('cloth') || n.includes('vest') || n.includes('shorts') || n.includes('rashguard') || n.includes('wetsuit')) return 1;
  return 0;
}

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Hero3D shader error: ${log}`);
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
    throw new Error(`Hero3D program link error: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

export class HeroRider3D {
  constructor(gl) {
    this.gl = gl;
    this.prog = createProgram(gl, SKINNED_VS, SKINNED_FS);
    this.anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
    this.maxAniso = this.anisoExt
      ? Math.min(8, gl.getParameter(this.anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT))
      : 1;

    const names = [
      'uVP', 'uModel', 'uBones', 'uHasSkin', 'uBlink',
      'uTex', 'uBaseColor', 'uCamPos', 'uSunDir', 'uSunColor',
      'uSkyHoriz', 'uFogColor', 'uTime', 'uRoughness',
      'uMatKind', 'uAlphaMode', 'uIsReflection'
    ];
    this.u = {};
    for (const n of names) {
      this.u[n] = gl.getUniformLocation(this.prog, n);
    }

    // 1x1 white fallback texture for solid-color materials (teeth, etc.)
    this.whiteTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.whiteTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.bindTexture(gl.TEXTURE_2D, null);

    this.models = {};
    this.meta = {};
    this.readyMap = { brock: false, marcus: false, maya: false };
    this.riderId = 'brock';

    this.boneMats = new Float32Array(64 * 16);
    this.tmpLocal = new Float32Array(16);
    this.tmpLookQ = new Float32Array(4);
    this.tmpQ = new Float32Array(4);
    this.tmpModel = new Float32Array(16);

    this.animTime = 0;
    this.timeOverride = null;
    this.pointerX = 0;
    this.pointerY = 0;
    this.blink = 0;
    this.blinkOverride = null;
    this.blinkTimer = 2.6;
    this.blinkProgress = -1;
    this.doubleBlinkPending = false;
    this.curPelvisX = 0;
    this.curBoardTilt = 0;

    this.loadMetaAndRiders();
  }

  async loadMetaAndRiders() {
    try {
      const mRes = await fetch('./assets/riders/riders_meta.json');
      if (mRes.ok) this.meta = await mRes.json();
    } catch {}
    for (const id of ['brock', 'marcus', 'maya']) {
      this.loadGlb(id).catch(err => console.error(`Failed loading ${id}.glb:`, err));
    }
  }

  async loadGlb(id) {
    const gl = this.gl;
    const res = await fetch(`./assets/riders/${id}.glb`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arrayBuf = await res.arrayBuffer();
    const view = new DataView(arrayBuf);
    if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Invalid GLB magic');

    const jsonLen = view.getUint32(12, true);
    const jsonBytes = new Uint8Array(arrayBuf, 20, jsonLen);
    const gltf = JSON.parse(new TextDecoder().decode(jsonBytes));
    const binOffset = 20 + jsonLen + 8;
    const binBuffer = arrayBuf.slice(binOffset);

    // 1. Decode embedded textures via createImageBitmap
    const textures = [];
    if (gltf.images) {
      for (let i = 0; i < gltf.images.length; i++) {
        const imgDef = gltf.images[i];
        const bv = gltf.bufferViews[imgDef.bufferView];
        const bytes = new Uint8Array(binBuffer, bv.byteOffset || 0, bv.byteLength);
        const blob = new Blob([bytes], { type: imgDef.mimeType || 'image/webp' });
        const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        if (this.anisoExt && this.maxAniso > 1) {
          gl.texParameterf(gl.TEXTURE_2D, this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, this.maxAniso);
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
        bmp.close();
        textures.push(tex);
      }
    }

    // 2. Materials
    const materials = (gltf.materials || []).map(m => {
      const pbr = m.pbrMetallicRoughness || {};
      const texInfo = pbr.baseColorTexture;
      const texDef = texInfo !== undefined ? gltf.textures[texInfo.index] : null;
      const texIdx = texDef
        ? (texDef.source !== undefined ? texDef.source : (texDef.extensions?.EXT_texture_webp?.source ?? -1))
        : -1;
      return {
        name: m.name || '',
        kind: classifyMaterial(m.name),
        baseColor: pbr.baseColorFactor || [1, 1, 1, 1],
        roughness: pbr.roughnessFactor !== undefined ? pbr.roughnessFactor : 0.6,
        tex: texIdx >= 0 ? textures[texIdx] : this.whiteTex
      };
    });

    // 3. Build VAOs per mesh primitive
    const meshes = (gltf.meshes || []).map(mesh => {
      const prims = mesh.primitives.map(prim => {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const attr = prim.attributes;

        const uploadAttr = (loc, accIdx, isInt = false) => {
          if (accIdx === undefined) return;
          const { acc, bv, arr, compCount } = getAccessorView(gltf, binBuffer, accIdx);
          const buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          if (acc.sparse || !bv) {
            gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(loc);
            if (isInt) gl.vertexAttribIPointer(loc, compCount, acc.componentType, 0, 0);
            else gl.vertexAttribPointer(loc, compCount, acc.componentType, Boolean(acc.normalized), 0, 0);
          } else {
            const raw = new Uint8Array(binBuffer, (bv.byteOffset || 0) + (acc.byteOffset || 0), acc.count * compCount * COMP_BYTES[acc.componentType]);
            gl.bufferData(gl.ARRAY_BUFFER, raw, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(loc);
            if (isInt) {
              gl.vertexAttribIPointer(loc, compCount, acc.componentType, bv.byteStride || 0, 0);
            } else {
              const norm = acc.componentType === 5121 || acc.componentType === 5123 ? Boolean(acc.normalized) : false;
              gl.vertexAttribPointer(loc, compCount, acc.componentType, norm, bv.byteStride || 0, 0);
            }
          }
        };

        uploadAttr(0, attr.POSITION, false);
        uploadAttr(1, attr.NORMAL, false);
        uploadAttr(2, attr.TEXCOORD_0, false);

        const hasSkin = attr.JOINTS_0 !== undefined && attr.WEIGHTS_0 !== undefined;
        if (hasSkin) {
          uploadAttr(3, attr.JOINTS_0, true);
          uploadAttr(4, attr.WEIGHTS_0, false);
        } else {
          gl.disableVertexAttribArray(3);
          gl.vertexAttribI4ui(3, 0, 0, 0, 0);
          gl.disableVertexAttribArray(4);
          gl.vertexAttrib4f(4, 1, 0, 0, 0);
        }

        // Real 3D eyelid Blink morph target delta
        const morphTarget = prim.targets && prim.targets[0];
        if (morphTarget && morphTarget.POSITION !== undefined) {
          uploadAttr(5, morphTarget.POSITION, false);
        } else {
          gl.disableVertexAttribArray(5);
          gl.vertexAttrib3f(5, 0, 0, 0);
        }

        let count = 0;
        let indexType = gl.UNSIGNED_SHORT;
        if (prim.indices !== undefined) {
          const { acc, bv } = getAccessorView(gltf, binBuffer, prim.indices);
          const raw = new Uint8Array(binBuffer, (bv.byteOffset || 0) + (acc.byteOffset || 0), acc.count * COMP_BYTES[acc.componentType]);
          const ebo = gl.createBuffer();
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, raw, gl.STATIC_DRAW);
          count = acc.count;
          indexType = acc.componentType;
        }
        gl.bindVertexArray(null);

        const mat = prim.material !== undefined ? materials[prim.material] : {
          kind: 0, baseColor: [1, 1, 1, 1], roughness: 0.6, tex: this.whiteTex
        };
        return { vao, count, indexType, hasSkin, mat };
      });
      return { prims };
    });

    // 4. Scene graph nodes + parent links + skin
    const nodes = (gltf.nodes || []).map((n, idx) => ({
      idx,
      name: n.name || '',
      mesh: n.mesh,
      skin: n.skin,
      children: n.children || [],
      parent: -1,
      restT: n.translation ? new Float32Array(n.translation) : new Float32Array([0, 0, 0]),
      restR: n.rotation ? new Float32Array(n.rotation) : new Float32Array([0, 0, 0, 1]),
      restS: n.scale ? new Float32Array(n.scale) : new Float32Array([1, 1, 1]),
      t: n.translation ? new Float32Array(n.translation) : new Float32Array([0, 0, 0]),
      r: n.rotation ? new Float32Array(n.rotation) : new Float32Array([0, 0, 0, 1]),
      s: n.scale ? new Float32Array(n.scale) : new Float32Array([1, 1, 1]),
      world: mat4Identity(new Float32Array(16))
    }));
    const roots = [];
    for (const n of nodes) {
      for (const c of n.children) nodes[c].parent = n.idx;
    }
    for (const n of nodes) {
      if (n.parent === -1) roots.push(n.idx);
    }

    const skinDef = gltf.skins && gltf.skins[0];
    let skin = null;
    if (skinDef) {
      const ibmView = getAccessorView(gltf, binBuffer, skinDef.inverseBindMatrices);
      const ibms = [];
      for (let i = 0; i < skinDef.joints.length; i++) {
        ibms.push(new Float32Array(ibmView.arr.buffer, ibmView.arr.byteOffset + i * 64, 16));
      }
      skin = { joints: skinDef.joints, ibms };
    }

    // 5. Animation channels (idle loop)
    let anim = null;
    if (gltf.animations && gltf.animations[0]) {
      const a = gltf.animations[0];
      let duration = 0;
      const channels = a.channels.map(ch => {
        const samp = a.samplers[ch.sampler];
        const inView = getAccessorView(gltf, binBuffer, samp.input);
        const outView = getAccessorView(gltf, binBuffer, samp.output);
        const times = inView.arr;
        if (times.length && times[times.length - 1] > duration) {
          duration = times[times.length - 1];
        }
        return {
          node: ch.target.node,
          path: ch.target.path,
          times,
          values: outView.arr,
          compCount: outView.compCount
        };
      });
      anim = { duration: Math.max(0.1, duration), channels };
    }

    // Index named bones for interactive look-at & surfboard sync
    const nodeByName = {};
    for (const n of nodes) nodeByName[n.name] = n.idx;

    const skinnedPrims = [];
    for (const n of nodes) {
      if (n.mesh !== undefined) {
        for (const pr of meshes[n.mesh].prims) {
          skinnedPrims.push(pr);
        }
      }
    }

    this.models[id] = {
      nodes,
      roots,
      skin,
      anim,
      nodeByName,
      skinnedPrims
    };
    this.readyMap[id] = true;
  }

  setRider(id) {
    if (id === 'brock' || id === 'marcus' || id === 'maya') {
      this.riderId = id;
    }
  }

  setBlinkOverride(val) {
    if (val === null || val === undefined || Number.isNaN(val)) {
      this.blinkOverride = null;
    } else {
      this.blinkOverride = Math.max(0, Math.min(1, Number(val)));
    }
  }

  setTimeOverride(sec) {
    if (sec === null || sec === undefined || Number.isNaN(sec)) {
      this.timeOverride = null;
    } else {
      this.timeOverride = Number(sec);
    }
  }

  isReady(id = this.riderId) {
    return Boolean(this.readyMap[id]);
  }

  update(dt, _globalTime, pointerX = 0, pointerY = 0) {
    this.animTime += dt;
    const pLerp = 1.0 - Math.exp(-dt * 4.5);
    this.pointerX += (pointerX - this.pointerX) * pLerp;
    this.pointerY += (pointerY - this.pointerY) * pLerp;

    if (this.blinkOverride !== null) {
      this.blink = this.blinkOverride;
    } else if (this.blinkProgress >= 0) {
      this.blinkProgress += dt / 0.16;
      if (this.blinkProgress >= 1.0) {
        this.blinkProgress = -1;
        this.blink = 0;
        if (this.doubleBlinkPending) {
          this.doubleBlinkPending = false;
          this.blinkTimer = 0.25;
        } else {
          this.blinkTimer = 3.2 + Math.random() * 2.0;
          this.doubleBlinkPending = Math.random() < 0.22;
        }
      } else {
        const p = this.blinkProgress;
        this.blink = p < 0.42 ? p / 0.42 : 1.0 - (p - 0.42) / 0.58;
        this.blink = this.blink * this.blink * (3.0 - 2.0 * this.blink);
      }
    } else {
      this.blink = 0;
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) this.blinkProgress = 0;
    }
  }

  evaluatePose(model, t) {
    const { nodes, roots, skin, anim, nodeByName } = model;
    for (const n of nodes) {
      n.t.set(n.restT);
      n.r.set(n.restR);
      n.s.set(n.restS);
    }

    if (anim && t >= 0) {
      const localT = ((t % anim.duration) + anim.duration) % anim.duration;
      for (const ch of anim.channels) {
        const node = nodes[ch.node];
        if (!node) continue;
        const times = ch.times;
        const vals = ch.values;
        if (times.length === 0) continue;

        let i0 = 0;
        let i1 = 0;
        let f = 0;
        if (localT <= times[0]) {
          i0 = i1 = 0;
        } else if (localT >= times[times.length - 1]) {
          i0 = i1 = times.length - 1;
        } else {
          // Binary search keyframe bracket
          let lo = 0, hi = times.length - 1;
          while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (times[mid] <= localT) lo = mid;
            else hi = mid;
          }
          i0 = lo;
          i1 = hi;
          const span = times[i1] - times[i0];
          f = span > 1e-6 ? (localT - times[i0]) / span : 0;
        }

        if (ch.path === 'translation') {
          const o0 = i0 * 3, o1 = i1 * 3;
          node.t[0] = vals[o0] + (vals[o1] - vals[o0]) * f;
          node.t[1] = vals[o0 + 1] + (vals[o1 + 1] - vals[o0 + 1]) * f;
          node.t[2] = vals[o0 + 2] + (vals[o1 + 2] - vals[o0 + 2]) * f;
        } else if (ch.path === 'scale') {
          const o0 = i0 * 3, o1 = i1 * 3;
          node.s[0] = vals[o0] + (vals[o1] - vals[o0]) * f;
          node.s[1] = vals[o0 + 1] + (vals[o1 + 1] - vals[o0 + 1]) * f;
          node.s[2] = vals[o0 + 2] + (vals[o1 + 2] - vals[o0 + 2]) * f;
        } else if (ch.path === 'rotation') {
          const o0 = i0 * 4, o1 = i1 * 4;
          quatSlerp(
            node.r,
            [vals[o0], vals[o0 + 1], vals[o0 + 2], vals[o0 + 3]],
            [vals[o1], vals[o1 + 1], vals[o1 + 2], vals[o1 + 3]],
            f
          );
        }
      }
    }

    // Subtle real-time interactive 3D head/neck look-at following cursor
    if (Math.abs(this.pointerX) > 0.002 || Math.abs(this.pointerY) > 0.002) {
      const neckIdx = nodeByName.neck_01;
      const headIdx = nodeByName.head;
      if (neckIdx !== undefined) {
        quatFromEulerYXZ(this.tmpLookQ, this.pointerX * 0.14, this.pointerY * 0.06);
        quatMul(this.tmpQ, this.tmpLookQ, nodes[neckIdx].r);
        nodes[neckIdx].r.set(this.tmpQ);
      }
      if (headIdx !== undefined) {
        quatFromEulerYXZ(this.tmpLookQ, this.pointerX * 0.24, this.pointerY * 0.10);
        quatMul(this.tmpQ, this.tmpLookQ, nodes[headIdx].r);
        nodes[headIdx].r.set(this.tmpQ);
      }
    }

    const updateWorld = (idx, parentMat) => {
      const n = nodes[idx];
      mat4FromTRS(this.tmpLocal, n.t, n.r, n.s);
      if (parentMat) mat4Multiply(n.world, parentMat, this.tmpLocal);
      else n.world.set(this.tmpLocal);
      for (const c of n.children) updateWorld(c, n.world);
    };
    for (const rIdx of roots) updateWorld(rIdx, null);

    if (skin) {
      const count = Math.min(64, skin.joints.length);
      for (let i = 0; i < count; i++) {
        const jIdx = skin.joints[i];
        const dst = this.boneMats.subarray(i * 16, i * 16 + 16);
        mat4Multiply(dst, nodes[jIdx].world, skin.ibms[i]);
      }
    }

    const pelvisIdx = nodeByName.pelvis;
    this.curPelvisX = pelvisIdx !== undefined ? nodes[pelvisIdx].world[12] * HERO_ANCHOR.scale : 0;
    const ph = ((t % 8.0) / 8.0) * Math.PI * 2;
    this.curBoardTilt = (Math.sin(ph + 0.35) * 1.9 + 0.35 * Math.sin(ph * 2.0)) * (Math.PI / 180);
  }

  getRiderScale(riderId = this.riderId) {
    const m = this.meta[riderId];
    if (!m || !m.nativeHeight) return HERO_ANCHOR.scale;
    return ((m.targetHeight || 1.84) / m.nativeHeight) * 1.44;
  }

  getRiderYOffset(riderId = this.riderId) {
    const m = this.meta[riderId];
    const sc = this.getRiderScale(riderId);
    return (m && m.yOffset ? m.yOffset : 0) * sc;
  }

  getBoardModelMatrix(riderId = this.riderId) {
    const m = this.meta[riderId] || {
      boardTail: [-0.44, 0.0, 0.08],
      boardScale: 0.80
    };
    const sc = 1.44;
    const tailX = HERO_ANCHOR.x + (m.boardTail[0] - 0.058) * sc;
    const tailY = HERO_ANCHOR.y + 0.02;
    const tailZ = HERO_ANCHOR.z + (m.boardTail[2] + 0.080) * sc;

    // Compose R = Rz(tilt) * Ry(yaw) * Rx(+90deg) * Scale(sX, sY, sZ)
    // Negative ~14 deg yaw shows sculpted 3D rounded rail thickness, domed clearcoat deck, and peeking rear fin!
    const tilt = this.curBoardTilt;
    const ry = -0.24;
    const sX = 0.42 * sc;   // sleek ~0.35m half-width shortboard
    const sY = 0.50 * sc;   // authentic thickness
    const sZ = 0.72 * sc;   // ~1.8m height upright

    const mRx = new Float32Array([
      1, 0, 0, 0,
      0, 0, 1, 0,
      0, -1, 0, 0,
      0, 0, 0, 1
    ]);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const mRy = new Float32Array([
      cy, 0, -sy, 0,
      0, 1, 0, 0,
      sy, 0, cy, 0,
      0, 0, 0, 1
    ]);
    const cz = Math.cos(tilt), sz = Math.sin(tilt);
    const mRz = new Float32Array([
      cz, sz, 0, 0,
      -sz, cz, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1
    ]);
    const mS = new Float32Array([
      sX, 0, 0, 0,
      0, sY, 0, 0,
      0, 0, sZ, 0,
      0, 0, 0, 1
    ]);

    const t1 = new Float32Array(16);
    const t2 = new Float32Array(16);
    const out = new Float32Array(16);
    mat4Multiply(t1, mRz, mRy);
    mat4Multiply(t2, t1, mRx);
    mat4Multiply(out, t2, mS);

    // Anchor local tail station (0, 0, +0.55) exactly at (tailX, tailY, tailZ)
    out[12] = tailX - out[8] * 0.55;
    out[13] = tailY - out[9] * 0.55;
    out[14] = tailZ - out[10] * 0.55;
    out[15] = 1;
    return out;
  }

  getShadowUniforms(riderId = this.riderId) {
    const m = this.meta[riderId] || { boardTail: [-0.46, 0.0, 0.07] };
    const sc = 1.44;
    const active = this.readyMap[riderId] ? 1.0 : 0.0;
    return {
      heroShadow: [HERO_ANCHOR.x, HERO_ANCHOR.z, this.curPelvisX * 0.85, active],
      heroShadowMeta: [
        HERO_ANCHOR.x - 0.155 * sc,
        HERO_ANCHOR.x + 0.175 * sc,
        HERO_ANCHOR.x + m.boardTail[0] * sc,
        0.5 + 0.5 * Math.sin(this.animTime * 1.56)
      ]
    };
  }

  getDebugState() {
    return {
      riderId: this.riderId,
      ready: Boolean(this.readyMap[this.riderId]),
      animTime: Number((this.timeOverride !== null ? this.timeOverride : this.animTime).toFixed(3)),
      pelvisX: Number(this.curPelvisX.toFixed(3)),
      boardTiltDeg: Number((this.curBoardTilt * 180 / Math.PI).toFixed(2)),
      blink: Number(this.blink.toFixed(3))
    };
  }

  render({ vp, camPos, mood, time, riderId = this.riderId, isReflection = false }) {
    const id = (riderId === 'brock' || riderId === 'marcus' || riderId === 'maya') ? riderId : 'brock';
    const model = this.models[id];
    if (!model || !this.readyMap[id]) return;

    const evalT = this.timeOverride !== null ? this.timeOverride : this.animTime;
    this.evaluatePose(model, evalT);

    const gl = this.gl;
    const u = this.u;
    const sc = this.getRiderScale(id);
    const yOff = this.getRiderYOffset(id);
    mat4Identity(this.tmpModel);
    this.tmpModel[0] = sc;
    this.tmpModel[5] = sc;
    this.tmpModel[10] = sc;
    this.tmpModel[12] = HERO_ANCHOR.x;
    this.tmpModel[13] = HERO_ANCHOR.y + yOff;
    this.tmpModel[14] = HERO_ANCHOR.z;

    gl.useProgram(this.prog);
    gl.enable(gl.DEPTH_TEST);
    gl.uniformMatrix4fv(u.uVP, false, vp);
    gl.uniformMatrix4fv(u.uModel, false, this.tmpModel);
    gl.uniformMatrix4fv(u.uBones, false, this.boneMats);
    gl.uniform3fv(u.uCamPos, camPos);
    gl.uniform3fv(u.uSunDir, mood.sunDir);
    gl.uniform3fv(u.uSunColor, mood.sunColor);
    gl.uniform3fv(u.uSkyHoriz, mood.skyHoriz);
    gl.uniform3fv(u.uFogColor, mood.fogColor);
    gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uBlink, this.blink);
    gl.uniform1f(u.uIsReflection, isReflection ? 1.0 : 0.0);

    const drawPrim = (pr, alphaMode) => {
      gl.uniform1f(u.uHasSkin, pr.hasSkin ? 1.0 : 0.0);
      gl.uniform1f(u.uMatKind, pr.mat.kind);
      gl.uniform1f(u.uAlphaMode, alphaMode);
      gl.uniform1f(u.uRoughness, pr.mat.roughness);
      gl.uniform4fv(u.uBaseColor, pr.mat.baseColor);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, pr.mat.tex);
      gl.uniform1i(u.uTex, 0);
      gl.bindVertexArray(pr.vao);
      gl.drawElements(gl.TRIANGLES, pr.count, pr.indexType, 0);
    };

    // Pass A: Opaque body, surfwear, eyes, teeth & cutout core hair
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    for (const pr of model.skinnedPrims) {
      if (pr.mat.kind === 3) drawPrim(pr, 1.0);
      else drawPrim(pr, 0.0);
    }

    // Pass B: Soft wispy alpha-blended hair edge strands
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const pr of model.skinnedPrims) {
      if (pr.mat.kind === 3) drawPrim(pr, 2.0);
    }

    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindVertexArray(null);
  }
}
