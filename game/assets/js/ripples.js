// GPU Ripple Simulation + Dual-Phase Phillips IFFT Ocean Detail (pure WebGL2)

const GRAVITY = 9.81;
const MAX_IMPULSES = 8;
const SECOND_PHASE_TIME = 1.65;

const SIM_VS = `#version 300 es
out vec2 vUv;

void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}
`;

const SIM_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPrevTex;
uniform vec2 uTexelSize;
uniform vec2 uUvShift;
uniform vec2 uWindowCenter;
uniform float uWorldSpan;
uniform float uWaveSpeed;
uniform float uDamping;
uniform float uHeightDecay;
uniform float uSlopeScale;
uniform int uImpulseCount;
uniform vec4 uImpulses[${MAX_IMPULSES}];

vec2 sampleState(vec2 uv) {
  vec2 edge = min(uv, 1.0 - uv);
  float inBounds = smoothstep(0.0, 0.012, min(edge.x, edge.y));
  vec2 state = texture(uPrevTex, clamp(uv, 0.0, 1.0)).rg * 2.0 - 1.0;
  return state * inBounds;
}

void main() {
  vec2 prevUv = vUv + uUvShift;
  vec2 c = sampleState(prevUv);
  float h = c.r;
  float prevH = c.g;

  float hL = sampleState(prevUv + vec2(-uTexelSize.x, 0.0)).r;
  float hR = sampleState(prevUv + vec2(uTexelSize.x, 0.0)).r;
  float hD = sampleState(prevUv + vec2(0.0, -uTexelSize.y)).r;
  float hU = sampleState(prevUv + vec2(0.0, uTexelSize.y)).r;

  // 2D damped 5-point Laplacian wave equation (CFL stable for c <= 0.7071)
  float lap = (hL + hR + hD + hU) - 4.0 * h;
  float vel = (h - prevH) * uDamping;
  float nextH = (h + vel + (uWaveSpeed * uWaveSpeed) * lap) * uHeightDecay;

  // Central-difference slopes aligned to world +X / +Z
  float dhdx = (hR - hL) * uSlopeScale;
  float dhdz = (hU - hD) * uSlopeScale;

  // Stamp world-space Gaussian impulses + matching instantaneous slope
  if (uImpulseCount > 0) {
    vec2 worldXZ = uWindowCenter + (vUv - 0.5) * uWorldSpan;
    float twoTexelWorld = 2.0 * uWorldSpan * uTexelSize.x;
    for (int i = 0; i < ${MAX_IMPULSES}; i++) {
      if (i >= uImpulseCount) break;
      vec4 imp = uImpulses[i];
      float r = max(imp.z, 0.05);
      float invR2 = 1.0 / (r * r);
      vec2 dVec = worldXZ - imp.xy;
      float d2 = dot(dVec, dVec);
      if (d2 < r * r * 9.0) {
        float g = imp.w * exp(-d2 * invR2);
        nextH += g;
        vec2 dgWorld = (-2.0 * dVec * invR2) * g;
        dhdx += dgWorld.x * twoTexelWorld * uSlopeScale;
        dhdz += dgWorld.y * twoTexelWorld * uSlopeScale;
      }
    }
  }

  // Absorbing border sponge so ripples never reflect off the simulation window
  float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float borderMask = smoothstep(0.0, 0.055, edgeDist);

  float outH = clamp(nextH * borderMask, -1.0, 1.0);
  float outPrevH = clamp(h * borderMask, -1.0, 1.0);
  float outDhdx = clamp(dhdx * borderMask, -1.0, 1.0);
  float outDhdz = clamp(dhdz * borderMask, -1.0, 1.0);

  fragColor = vec4(outH, outPrevH, outDhdx, outDhdz) * 0.5 + 0.5;
}
`;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fft1D(re, im, n, invert) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tmp = re[i];
      re[i] = re[j];
      re[j] = tmp;
      tmp = im[i];
      im[i] = im[j];
      im[j] = tmp;
    }
  }

  const sign = invert ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2.0 * Math.PI * sign) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    const half = len >> 1;

    for (let i = 0; i < n; i += len) {
      let wRe = 1.0;
      let wIm = 0.0;
      for (let j = 0; j < half; j++) {
        const idxA = i + j;
        const idxB = idxA + half;
        const uRe = re[idxA];
        const uIm = im[idxA];
        const vRe = re[idxB] * wRe - im[idxB] * wIm;
        const vIm = re[idxB] * wIm + im[idxB] * wRe;
        re[idxA] = uRe + vRe;
        im[idxA] = uIm + vIm;
        re[idxB] = uRe - vRe;
        im[idxB] = uIm - vIm;

        const nextRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextRe;
      }
    }
  }

  if (invert) {
    const invN = 1.0 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

function ifft2D(re, im, n) {
  const lineRe = new Float32Array(n);
  const lineIm = new Float32Array(n);

  for (let y = 0; y < n; y++) {
    const off = y * n;
    for (let x = 0; x < n; x++) {
      lineRe[x] = re[off + x];
      lineIm[x] = im[off + x];
    }
    fft1D(lineRe, lineIm, n, true);
    for (let x = 0; x < n; x++) {
      re[off + x] = lineRe[x];
      im[off + x] = lineIm[x];
    }
  }

  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      const idx = y * n + x;
      lineRe[y] = re[idx];
      lineIm[y] = im[idx];
    }
    fft1D(lineRe, lineIm, n, true);
    for (let y = 0; y < n; y++) {
      const idx = y * n + x;
      re[idx] = lineRe[y];
      im[idx] = lineIm[y];
    }
  }
}

function synthesizePhillipsPhase(h0Re, h0Im, n, domainL, timeSec) {
  const size = n * n;
  const hRe = new Float32Array(size);
  const hIm = new Float32Array(size);
  const sxRe = new Float32Array(size);
  const sxIm = new Float32Array(size);
  const szRe = new Float32Array(size);
  const szIm = new Float32Array(size);
  const halfN = n >> 1;
  const dk = (2.0 * Math.PI) / domainL;
  const mask = n - 1;

  for (let m = 0; m < n; m++) {
    const mNeg = (n - m) & mask;
    const kzIdx = m < halfN ? m : m - n;
    const kz = dk * kzIdx;
    const kzSlope = m === halfN ? 0.0 : kz;
    const rowOff = m * n;
    const negRowOff = mNeg * n;

    for (let nIdx = 0; nIdx < n; nIdx++) {
      const nNeg = (n - nIdx) & mask;
      const kxIdx = nIdx < halfN ? nIdx : nIdx - n;
      const kx = dk * kxIdx;
      const kxSlope = nIdx === halfN ? 0.0 : kx;

      const idx = rowOff + nIdx;
      const negIdx = negRowOff + nNeg;

      const k = Math.hypot(kx, kz);
      const omega = Math.sqrt(GRAVITY * k);
      const cosWt = Math.cos(omega * timeSec);
      const sinWt = Math.sin(omega * timeSec);

      // h(k, t) = 0.5 * (h0(k) * e^(i*w*t) + conj(h0(-k)) * e^(-i*w*t))
      // Strictly Hermitian-symmetric for every wavevector and timestamp.
      const h0r = h0Re[idx];
      const h0i = h0Im[idx];
      const hNegR = h0Re[negIdx];
      const hNegI = h0Im[negIdx];

      const hr = 0.5 * (h0r * cosWt - h0i * sinWt + (hNegR * cosWt - hNegI * sinWt));
      const hi = 0.5 * (h0r * sinWt + h0i * cosWt - (hNegR * sinWt + hNegI * cosWt));

      hRe[idx] = hr;
      hIm[idx] = hi;

      // Exact spectral gradients: i * k * H(k, t)
      sxRe[idx] = -kxSlope * hi;
      sxIm[idx] = kxSlope * hr;
      szRe[idx] = -kzSlope * hi;
      szIm[idx] = kzSlope * hr;
    }
  }

  ifft2D(hRe, hIm, n);
  ifft2D(sxRe, sxIm, n);
  ifft2D(szRe, szIm, n);

  let maxSlope = 1e-5;
  let maxH = 1e-5;
  for (let i = 0; i < size; i++) {
    const absSx = Math.abs(sxRe[i]);
    const absSz = Math.abs(szRe[i]);
    const absH = Math.abs(hRe[i]);
    if (absSx > maxSlope) maxSlope = absSx;
    if (absSz > maxSlope) maxSlope = absSz;
    if (absH > maxH) maxH = absH;
  }

  return { h: hRe, sx: sxRe, sz: szRe, maxSlope, maxH };
}

function buildVoronoiRidgeMap(n, cells, sharpness, seed) {
  const rng = mulberry32(seed);
  const pts = new Float32Array(cells * cells * 2);
  for (let i = 0; i < cells * cells; i++) {
    pts[i * 2] = 0.12 + rng() * 0.76;
    pts[i * 2 + 1] = 0.12 + rng() * 0.76;
  }

  const out = new Float32Array(n * n);
  const invN = 1.0 / n;

  for (let y = 0; y < n; y++) {
    const gy = y * invN * cells;
    const iy = Math.floor(gy);
    const rowOff = y * n;

    for (let x = 0; x < n; x++) {
      const gx = x * invN * cells;
      const ix = Math.floor(gx);
      let d1Sq = 99.0;
      let d2Sq = 99.0;

      for (let oy = -1; oy <= 1; oy++) {
        const cy = ((iy + oy) % cells + cells) % cells;
        const cyOff = cy * cells;
        for (let ox = -1; ox <= 1; ox++) {
          const cx = ((ix + ox) % cells + cells) % cells;
          const pIdx = (cyOff + cx) * 2;
          const dx = ix + ox + pts[pIdx] - gx;
          const dy = iy + oy + pts[pIdx + 1] - gy;
          const dSq = dx * dx + dy * dy;
          if (dSq < d1Sq) {
            d2Sq = d1Sq;
            d1Sq = dSq;
          } else if (dSq < d2Sq) {
            d2Sq = dSq;
          }
        }
      }

      const edge = Math.sqrt(d2Sq) - Math.sqrt(d1Sq);
      out[rowOff + x] = Math.exp(-edge * sharpness);
    }
  }

  return out;
}

function packAndUploadDetailTexture(gl, n, field, maxSlope, maxH, foamLayers, shifts, anisoExt) {
  const { coarse, mid, fine } = foamLayers;
  const { cx, cy, mx, my, fx, fy, phaseGrain } = shifts;
  const invSlope = 1.0 / (maxSlope * 1.05);
  const invH = 1.0 / (maxH * 1.05);
  const pixels = new Uint8Array(n * n * 4);
  const twoPi = 2.0 * Math.PI;
  const invN = 1.0 / n;
  const mask = n - 1;

  for (let y = 0; y < n; y++) {
    const v = y * invN;
    const rowOff = y * n;
    const cRow = ((y + cy) & mask) * n;
    const mRow = ((y + my) & mask) * n;
    const fRow = ((y + fy) & mask) * n;

    for (let x = 0; x < n; x++) {
      const u = x * invN;
      const i = rowOff + x;

      const sx = Math.max(-1.0, Math.min(1.0, field.sx[i] * invSlope));
      const sz = Math.max(-1.0, Math.min(1.0, field.sz[i] * invSlope));
      const hh = Math.max(-1.0, Math.min(1.0, field.h[i] * invH));

      const rCoarse = coarse[cRow + ((x + cx) & mask)];
      const rMid = mid[mRow + ((x + mx) & mask)];
      const rFine = fine[fRow + ((x + fx) & mask)];

      // Seamless tileable bubble grain (integer harmonics across [0, 1))
      const g1 = 0.5 + 0.5 * Math.sin(twoPi * (u * 11.0 + v * 5.0) + phaseGrain + hh * 2.2);
      const g2 = 0.5 + 0.5 * Math.cos(twoPi * (u * 7.0 - v * 13.0) - phaseGrain * 0.7 - hh * 1.6);
      const grain = g1 * g2;

      const rawWeb = rCoarse * 0.50 + rMid * 0.30 + rFine * 0.24;
      const lace = Math.min(1.0, Math.max(0.0, (rawWeb - 0.10) / 0.80));
      const crestLift = Math.max(0.0, hh) * 0.08;
      const foamWeb = Math.min(1.0, Math.max(0.0, Math.pow(lace, 1.35) * 0.90 + grain * 0.14 + crestLift));

      const p = i * 4;
      pixels[p + 0] = Math.round((sx * 0.5 + 0.5) * 255);
      pixels[p + 1] = Math.round((sz * 0.5 + 0.5) * 255);
      pixels[p + 2] = Math.round((hh * 0.5 + 0.5) * 255);
      pixels[p + 3] = Math.round(foamWeb * 255);
    }
  }

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);

  if (anisoExt) {
    const maxAniso = gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
    gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, maxAniso));
  }

  return tex;
}

export function createOceanDetailTextures(gl, N = 256) {
  if (N < 2 || (N & (N - 1)) !== 0) {
    throw new Error(`createOceanDetailTextures requires a power-of-two size, got ${N}`);
  }

  const rng = mulberry32(42197);
  const gauss = () => {
    const u1 = Math.max(1e-7, rng());
    const u2 = rng();
    const r = Math.sqrt(-2.0 * Math.log(u1));
    const theta = 2.0 * Math.PI * u2;
    return [r * Math.cos(theta), r * Math.sin(theta)];
  };

  const domainL = 18.0;
  const windSpeed = 13.5;
  const maxWaveLen = (windSpeed * windSpeed) / GRAVITY;
  const maxWaveLen2 = maxWaveLen * maxWaveLen;
  const dampLen2 = 0.08 * 0.08;
  const windLen = Math.hypot(0.34, -0.94);
  const windX = 0.34 / windLen;
  const windZ = -0.94 / windLen;
  const amp = 0.022;
  const halfN = N >> 1;
  const dk = (2.0 * Math.PI) / domainL;

  const h0Re = new Float32Array(N * N);
  const h0Im = new Float32Array(N * N);

  for (let m = 0; m < N; m++) {
    const kzIdx = m < halfN ? m : m - N;
    const kz = dk * kzIdx;
    const rowOff = m * N;

    for (let nIdx = 0; nIdx < N; nIdx++) {
      const kxIdx = nIdx < halfN ? nIdx : nIdx - N;
      const kx = dk * kxIdx;
      const k2 = kx * kx + kz * kz;
      if (k2 < 1e-6) continue;

      const k = Math.sqrt(k2);
      const kDotW = (kx / k) * windX + (kz / k) * windZ;
      const phillips =
        amp *
        (Math.exp(-1.0 / (k2 * maxWaveLen2)) / (k2 * k2)) *
        (kDotW * kDotW) *
        Math.exp(-k2 * dampLen2);

      const [g1, g2] = gauss();
      const s = Math.sqrt(phillips * 0.5);
      const idx = rowOff + nIdx;
      h0Re[idx] = g1 * s;
      h0Im[idx] = g2 * s;
    }
  }

  // Dual dispersion-evolved phases share one global scale so cross-fading never pulses.
  const phaseA = synthesizePhillipsPhase(h0Re, h0Im, N, domainL, 0.0);
  const phaseB = synthesizePhillipsPhase(h0Re, h0Im, N, domainL, SECOND_PHASE_TIME);
  const sharedMaxSlope = Math.max(phaseA.maxSlope, phaseB.maxSlope);
  const sharedMaxH = Math.max(phaseA.maxH, phaseB.maxH);

  // Precompute tileable multi-scale Voronoi ridge webs once, then layer with independent wrapped offsets.
  const foamLayers = {
    coarse: buildVoronoiRidgeMap(N, 10, 5.4, 9101),
    mid: buildVoronoiRidgeMap(N, 22, 6.2, 5209),
    fine: buildVoronoiRidgeMap(N, 42, 7.0, 3377),
  };

  const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D);
  const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');

  const texA = packAndUploadDetailTexture(
    gl,
    N,
    phaseA,
    sharedMaxSlope,
    sharedMaxH,
    foamLayers,
    { cx: 0, cy: 0, mx: Math.round(N * 0.38), my: Math.round(N * 0.21), fx: Math.round(N * 0.67), fy: Math.round(N * 0.78), phaseGrain: 0.0 },
    anisoExt
  );
  const texB = packAndUploadDetailTexture(
    gl,
    N,
    phaseB,
    sharedMaxSlope,
    sharedMaxH,
    foamLayers,
    { cx: Math.round(N * 0.16), cy: Math.round(N * 0.64), mx: Math.round(N * 0.75), my: Math.round(N * 0.07), fx: Math.round(N * 0.28), fy: Math.round(N * 0.44), phaseGrain: 2.1 },
    anisoExt
  );

  gl.bindTexture(gl.TEXTURE_2D, prevTex);
  return { texA, texB };
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(`RippleSimulation shader compile failed:\n${log}`);
  }
  return shader;
}

function createProgram(gl, vsSource, fsSource) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'Unknown program link error';
    gl.deleteProgram(program);
    throw new Error(`RippleSimulation program link failed:\n${log}`);
  }
  return program;
}

function allocatePingPong(gl, size, useFloat) {
  const internalFormat = useFloat ? gl.RGBA16F : gl.RGBA8;
  const type = useFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  const initData = useFloat ? null : new Uint8Array(size * size * 4).fill(128);
  const textures = [];
  const fbos = [];

  for (let i = 0; i < 2; i++) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, size, size, 0, gl.RGBA, type, initData);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      for (let j = 0; j < textures.length; j++) {
        gl.deleteFramebuffer(fbos[j]);
        gl.deleteTexture(textures[j]);
      }
      return null;
    }

    if (useFloat) {
      gl.clearColor(0.5, 0.5, 0.5, 0.5);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    textures.push(tex);
    fbos.push(fbo);
  }

  return { textures, fbos };
}

export class RippleSimulation {
  constructor(gl, size = 256, worldSpan = 26.0) {
    this.gl = gl;
    this.size = size;
    this.worldSpan = worldSpan;
    this.centerX = 0;
    this.centerZ = 0;
    this._texelWorld = worldSpan / size;
    this._readIdx = 0;
    this._initialized = false;
    this._impulseData = new Float32Array(MAX_IMPULSES * 4);

    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const prevClearColor = gl.getParameter(gl.COLOR_CLEAR_VALUE);
    const prevViewport = gl.getParameter(gl.VIEWPORT);
    gl.viewport(0, 0, size, size);

    const canTryFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
    let pair = null;
    let isFloat = false;

    if (canTryFloat) {
      pair = allocatePingPong(gl, size, true);
      if (pair) isFloat = true;
    }

    if (!pair) {
      pair = allocatePingPong(gl, size, false);
    }

    gl.clearColor(prevClearColor[0], prevClearColor[1], prevClearColor[2], prevClearColor[3]);
    gl.viewport(prevViewport[0], prevViewport[1], prevViewport[2], prevViewport[3]);
    gl.bindTexture(gl.TEXTURE_2D, prevTex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (!pair) {
      throw new Error('RippleSimulation failed to allocate complete RGBA16F or RGBA8 framebuffers');
    }

    this.isFloat = isFloat;
    this.textures = pair.textures;
    this.fbos = pair.fbos;

    this.program = createProgram(gl, SIM_VS, SIM_FS);
    this.vao = gl.createVertexArray();

    this.uPrevTex = gl.getUniformLocation(this.program, 'uPrevTex');
    this.uTexelSize = gl.getUniformLocation(this.program, 'uTexelSize');
    this.uUvShift = gl.getUniformLocation(this.program, 'uUvShift');
    this.uWindowCenter = gl.getUniformLocation(this.program, 'uWindowCenter');
    this.uWorldSpan = gl.getUniformLocation(this.program, 'uWorldSpan');
    this.uWaveSpeed = gl.getUniformLocation(this.program, 'uWaveSpeed');
    this.uDamping = gl.getUniformLocation(this.program, 'uDamping');
    this.uHeightDecay = gl.getUniformLocation(this.program, 'uHeightDecay');
    this.uSlopeScale = gl.getUniformLocation(this.program, 'uSlopeScale');
    this.uImpulseCount = gl.getUniformLocation(this.program, 'uImpulseCount');
    this.uImpulses = gl.getUniformLocation(this.program, 'uImpulses[0]');

    this.waveSpeed = 0.36;
    this.damping = 0.984;
    this.heightDecay = 0.996;
    this.slopeScale = 1.8;
  }

  step(dt, centerX, centerZ, impulses = []) {
    const gl = this.gl;
    const texelWorld = this._texelWorld;

    // Snap window center to exact texel boundaries to eliminate bilinear blur while scrolling
    const snappedX = Math.round(centerX / texelWorld) * texelWorld;
    const snappedZ = Math.round(centerZ / texelWorld) * texelWorld;

    let shiftU = 0.0;
    let shiftV = 0.0;
    if (this._initialized) {
      shiftU = (snappedX - this.centerX) / this.worldSpan;
      shiftV = (snappedZ - this.centerZ) / this.worldSpan;
    } else {
      this._initialized = true;
    }

    this.centerX = snappedX;
    this.centerZ = snappedZ;

    const impulseCount = Math.min(MAX_IMPULSES, impulses ? impulses.length : 0);
    for (let i = 0; i < impulseCount; i++) {
      const imp = impulses[i];
      const base = i * 4;
      if (Array.isArray(imp)) {
        this._impulseData[base + 0] = imp[0] ?? 0;
        this._impulseData[base + 1] = imp[1] ?? 0;
        this._impulseData[base + 2] = imp[2] ?? 0.35;
        this._impulseData[base + 3] = imp[3] ?? 0;
      } else {
        this._impulseData[base + 0] = imp.x ?? 0;
        this._impulseData[base + 1] = imp.z ?? 0;
        this._impulseData[base + 2] = imp.radius ?? imp.r ?? 0.35;
        this._impulseData[base + 3] = imp.strength ?? imp.s ?? 0;
      }
    }

    const clampedDt = Math.max(0.0, Math.min(0.05, dt || 0.016));
    const substeps = clampedDt > 0.022 ? 2 : 1;

    // Save minimal GL state
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM);
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const prevActiveTex = gl.getParameter(gl.ACTIVE_TEXTURE);
    const prevViewport = gl.getParameter(gl.VIEWPORT);
    const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
    const prevCullFace = gl.isEnabled(gl.CULL_FACE);
    const prevBlend = gl.isEnabled(gl.BLEND);

    gl.activeTexture(gl.TEXTURE0);
    const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, this.size, this.size);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    const invSize = 1.0 / this.size;
    gl.uniform1i(this.uPrevTex, 0);
    gl.uniform2f(this.uTexelSize, invSize, invSize);
    gl.uniform2f(this.uWindowCenter, this.centerX, this.centerZ);
    gl.uniform1f(this.uWorldSpan, this.worldSpan);
    gl.uniform1f(this.uWaveSpeed, this.waveSpeed);
    gl.uniform1f(this.uDamping, this.damping);
    gl.uniform1f(this.uHeightDecay, this.heightDecay);
    gl.uniform1f(this.uSlopeScale, this.slopeScale);

    if (impulseCount > 0) {
      gl.uniform4fv(this.uImpulses, this._impulseData);
    }

    for (let s = 0; s < substeps; s++) {
      const readIdx = this._readIdx;
      const writeIdx = 1 - readIdx;

      // Apply world scroll shift and impulses only on the first substep.
      gl.uniform2f(this.uUvShift, s === 0 ? shiftU : 0.0, s === 0 ? shiftV : 0.0);
      gl.uniform1i(this.uImpulseCount, s === 0 ? impulseCount : 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[writeIdx]);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[readIdx]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      this._readIdx = writeIdx;
    }

    // Restore GL state and leave default framebuffer bound
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    gl.activeTexture(prevActiveTex);
    gl.bindVertexArray(prevVao);
    gl.useProgram(prevProgram);
    gl.viewport(prevViewport[0], prevViewport[1], prevViewport[2], prevViewport[3]);

    if (prevDepthTest) gl.enable(gl.DEPTH_TEST);
    if (prevCullFace) gl.enable(gl.CULL_FACE);
    if (prevBlend) gl.enable(gl.BLEND);
  }

  getTexture() {
    return this.textures[this._readIdx];
  }

  getWindow() {
    return new Float32Array([this.centerX, this.centerZ, 1.0 / this.worldSpan, 1.0]);
  }

  dispose() {
    const gl = this.gl;
    for (let i = 0; i < 2; i++) {
      if (this.fbos[i]) gl.deleteFramebuffer(this.fbos[i]);
      if (this.textures[i]) gl.deleteTexture(this.textures[i]);
    }
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.program) gl.deleteProgram(this.program);
  }
}
