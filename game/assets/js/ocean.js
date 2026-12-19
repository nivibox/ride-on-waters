// Pure WebGL2 2026 3-Pass Volumetric Optical Ocean Renderer
// Pass 0: Live GPU 2D Wave-Equation Ripples | Pass 1: Planar Reflection FBO (Sky + Islands + Rocks + Pier)
// Pass 2: Underwater Seabed + Caustics + Reef Fish Refraction/Depth FBO
// Pass 3: Main Scene + Volumetric Optical Ocean + 3D World-Space Water Spray/Droplets + Wet Sculpted Surfboard

import { getWaveHeight } from './wave.js';
import { MAX_SURF_ZONES, ROCK_Y_SCALE, SPOKES } from './rock_surf.js';
import { SEABED_VS, SEABED_FS, buildSeabedGrid, buildReefFishMesh } from './underwater.js';
import { createOceanDetailTextures, RippleSimulation } from './ripples.js';
import { SKY_VS, SKY_FS, OCEAN_VS, OCEAN_FS, MESH_VS, MESH_FS } from './water_shaders.js';
import { WaterSpray3D } from './spray3d.js';
import { HeroRider3D } from './hero_rider.js';
import {
  BOARD_PALETTES,
  buildSurfboardMesh,
  buildAnchoredRockMeshes,
  buildHorizonIslandsMesh,
  buildBuoyGateMesh,
  buildMarlinMesh,
  PIER_PILINGS,
  buildPierMesh
} from './world_assets.js';

function compileShader(gl, type, source) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Shader error: ${log}`);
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
    throw new Error(`Program link error: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

function cacheUniforms(gl, prog, names) {
  const out = {};
  for (const name of names) {
    out[name] = gl.getUniformLocation(prog, name);
  }
  return out;
}

// --- Matrix & Vector Math ---
export function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1.0 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0
  ]);
}

function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function mat4Invert(m) {
  const out = new Float32Array(16);
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return out;
  det = 1.0 / det;

  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return out;
}

function mat4FromCamera(pos, pitch, roll, yaw = 0) {
  const cp = Math.cos(-pitch), sp = Math.sin(-pitch);
  const cr = Math.cos(-roll), sr = Math.sin(-roll);
  const cy = Math.cos(-yaw), sy = Math.sin(-yaw);

  const rx = new Float32Array([
    1, 0, 0, 0,
    0, cp, sp, 0,
    0, -sp, cp, 0,
    0, 0, 0, 1
  ]);
  const rz = new Float32Array([
    cr, sr, 0, 0,
    -sr, cr, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1
  ]);
  const ry = new Float32Array([
    cy, 0, -sy, 0,
    0, 1, 0, 0,
    sy, 0, cy, 0,
    0, 0, 0, 1
  ]);
  const tr = new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    -pos[0], -pos[1], -pos[2], 1
  ]);

  return mat4Multiply(rz, mat4Multiply(rx, mat4Multiply(ry, tr)));
}

function mat4Model(pos, rx = 0, ry = 0, rz = 0, scale = [1, 1, 1]) {
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  const rotY = new Float32Array([
    cy, 0, -sy, 0,
    0, 1, 0, 0,
    sy, 0, cy, 0,
    0, 0, 0, 1
  ]);
  const rotX = new Float32Array([
    1, 0, 0, 0,
    0, cx, sx, 0,
    0, -sx, cx, 0,
    0, 0, 0, 1
  ]);
  const rotZ = new Float32Array([
    cz, sz, 0, 0,
    -sz, cz, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1
  ]);
  const sc = new Float32Array([
    scale[0], 0, 0, 0,
    0, scale[1], 0, 0,
    0, 0, scale[2], 0,
    0, 0, 0, 1
  ]);
  const m = mat4Multiply(rotY, mat4Multiply(rotX, mat4Multiply(rotZ, sc)));
  m[12] = pos[0];
  m[13] = pos[1];
  m[14] = pos[2];
  return m;
}

function buildOceanGrid(gl, nx = 220, nz = 180) {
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
      indices[q++] = a; indices[q++] = b; indices[q++] = c;
      indices[q++] = b; indices[q++] = d; indices[q++] = c;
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

const REEF_SCHOOL = Array.from({ length: 12 }, (_, i) => ({
  seed: i * 1.73 + 0.5,
  offsetX: ((i % 4) - 1.5) * 3.8 + Math.sin(i * 2.1) * 1.2,
  offsetZ: -5.5 - (i % 6) * 3.1,
  depth: -1.75 - (i % 3) * 0.45,
  speed: 1.4 + (i % 4) * 0.35,
  scale: 0.42 + (i % 3) * 0.14
}));

export class OceanRenderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) {
      throw new Error('WebGL2 unavailable');
    }
    this.gl = gl;

    this.skyProg = createProgram(gl, SKY_VS, SKY_FS);
    this.seabedProg = createProgram(gl, SEABED_VS, SEABED_FS);
    this.oceanProg = createProgram(gl, OCEAN_VS, OCEAN_FS);
    this.meshProg = createProgram(gl, MESH_VS, MESH_FS);

    this.uSky = cacheUniforms(gl, this.skyProg, [
      'uInvVP', 'uSkyTop', 'uSkyHoriz', 'uSunColor', 'uSunDir', 'uTime', 'uStormMix', 'uLightning'
    ]);
    this.uSeabed = cacheUniforms(gl, this.seabedProg, [
      'uVP', 'uPlayerX', 'uPlayerZ', 'uTime', 'uIsTitle', 'uIntensity',
      'uSunDir', 'uSunColor', 'uDeepWater', 'uShallowWater', 'uFogColor', 'uCamPos', 'uStormMix'
    ]);
    this.uOcean = cacheUniforms(gl, this.oceanProg, [
      'uVP', 'uReflVP', 'uTime', 'uPlayerZ', 'uPlayerX', 'uIntensity',
      'uCamPos', 'uStormMix', 'uLightning',
      'uSkyTop', 'uSkyHoriz', 'uSunColor', 'uSunDir',
      'uDeepWater', 'uShallowWater', 'uFoamColor', 'uFogColor',
      'uAbsorption', 'uScatter', 'uNearFar', 'uFlow',
      'uOceanDetailTexA', 'uOceanDetailTexB',
      'uRefractColorTex', 'uRefractDepthTex', 'uReflectTex',
      'uRippleTex', 'uRippleWin',
      'uWakeActive', 'uCarve', 'uSpeed', 'uSplashPulse',
      'uRockCollars', 'uRockRadii', 'uRockSurge'
    ]);
    this.uMesh = cacheUniforms(gl, this.meshProg, [
      'uVP', 'uModel', 'uFishBend', 'uTime',
      'uCamPos', 'uSunDir', 'uSunColor', 'uSkyHoriz', 'uFogColor',
      'uDeepWater', 'uShallowWater',
      'uSpecPower', 'uEmissive', 'uFoamFade', 'uMaterialType', 'uWaterY',
      'uClipY', 'uClipDir', 'uStormMix', 'uBoardWetness',
      'uHeroShadow', 'uHeroShadowMeta'
    ]);

    this.skyVao = gl.createVertexArray();
    const { texA, texB } = createOceanDetailTextures(gl, 256);
    this.oceanDetailTexA = texA;
    this.oceanDetailTexB = texB;
    this.ripples = new RippleSimulation(gl, 256, 26.0);
    this.spray = new WaterSpray3D(gl);
    this.heroRider = new HeroRider3D(gl);

    this.oceanGrid = buildOceanGrid(gl, 220, 180);
    this.seabedGrid = buildSeabedGrid(gl, 130, 110);
    this.reefFishMesh = buildReefFishMesh(gl);

    this.rockMeshes = buildAnchoredRockMeshes(gl);
    this.islandsMesh = buildHorizonIslandsMesh(gl);
    this.fishMesh = buildMarlinMesh(gl);
    this.gateMesh = buildBuoyGateMesh(gl);
    this.boardMeshes = {
      brock: buildSurfboardMesh(gl, BOARD_PALETTES.brock),
      marcus: buildSurfboardMesh(gl, BOARD_PALETTES.marcus),
      maya: buildSurfboardMesh(gl, BOARD_PALETTES.maya)
    };
    this.pierMesh = buildPierMesh(gl);

    this.fboWidth = 0;
    this.fboHeight = 0;
    this.refractFbo = null;
    this.refractColorTex = null;
    this.refractDepthTex = null;
    this.reflectFbo = null;
    this.reflectColorTex = null;
    this.reflectDepthRb = null;
    this.reflWidth = 0;
    this.reflHeight = 0;
    this.rockCollarsBuf = new Float32Array(4 * MAX_SURF_ZONES);
    this.rockSurgeBuf = new Float32Array(4 * MAX_SURF_ZONES);
    this.rockRadiiBuf = new Float32Array(SPOKES * MAX_SURF_ZONES);
    this.nearFarBuf = new Float32Array([0.2, 380.0]);
  }

  ensureFbos(width, height) {
    const w = Math.max(1, width | 0);
    const h = Math.max(1, height | 0);
    if (this.fboWidth === w && this.fboHeight === h && this.refractFbo && this.reflectFbo) {
      return;
    }
    const gl = this.gl;
    if (this.refractFbo) gl.deleteFramebuffer(this.refractFbo);
    if (this.refractColorTex) gl.deleteTexture(this.refractColorTex);
    if (this.refractDepthTex) gl.deleteTexture(this.refractDepthTex);
    if (this.reflectFbo) gl.deleteFramebuffer(this.reflectFbo);
    if (this.reflectColorTex) gl.deleteTexture(this.reflectColorTex);
    if (this.reflectDepthRb) gl.deleteRenderbuffer(this.reflectDepthRb);

    // 1. Full-res Underwater Refraction Color + DEPTH_COMPONENT24 Depth Texture FBO
    this.refractColorTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.refractColorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.refractDepthTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.refractDepthTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.refractFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.refractFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.refractColorTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.refractDepthTex, 0);

    // 2. Half-res Planar Reflection FBO
    const rw = Math.max(1, w >> 1);
    const rh = Math.max(1, h >> 1);
    this.reflectColorTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.reflectColorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, rw, rh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.reflectDepthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.reflectDepthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, rw, rh);

    this.reflectFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.reflectFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.reflectColorTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.reflectDepthRb);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    this.fboWidth = w;
    this.fboHeight = h;
    this.reflWidth = rw;
    this.reflHeight = rh;
  }

  drawSky(invVP, mood, time, lightning) {
    const gl = this.gl;
    const u = this.uSky;
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.skyProg);
    gl.bindVertexArray(this.skyVao);
    gl.uniformMatrix4fv(u.uInvVP, false, invVP);
    gl.uniform3fv(u.uSkyTop, mood.skyTop);
    gl.uniform3fv(u.uSkyHoriz, mood.skyHoriz);
    gl.uniform3fv(u.uSunColor, mood.sunColor);
    gl.uniform3fv(u.uSunDir, mood.sunDir);
    gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uStormMix, mood.stormMix);
    gl.uniform1f(u.uLightning, lightning);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
  }

  drawSeabed(vp, camPos, playerX, playerZ, time, isTitle, intensity, mood) {
    const gl = this.gl;
    const u = this.uSeabed;
    gl.enable(gl.CULL_FACE);
    gl.useProgram(this.seabedProg);
    gl.bindVertexArray(this.seabedGrid.vao);
    gl.uniformMatrix4fv(u.uVP, false, vp);
    gl.uniform1f(u.uPlayerX, playerX);
    gl.uniform1f(u.uPlayerZ, playerZ);
    gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uIsTitle, isTitle ? 1.0 : 0.0);
    gl.uniform1f(u.uIntensity, intensity);
    gl.uniform3fv(u.uSunDir, mood.sunDir);
    gl.uniform3fv(u.uSunColor, mood.sunColor);
    gl.uniform3fv(u.uDeepWater, mood.deepWater);
    gl.uniform3fv(u.uShallowWater, mood.shallowWater);
    gl.uniform3fv(u.uFogColor, mood.fogColor);
    gl.uniform3fv(u.uCamPos, camPos);
    gl.uniform1f(u.uStormMix, mood.stormMix);
    gl.drawElements(gl.TRIANGLES, this.seabedGrid.count, this.seabedGrid.indexType, 0);
  }

  drawWorldMeshes({
    vp,
    camPos,
    mood,
    time,
    intensity,
    obstacles,
    pierState,
    playerX,
    playerZ,
    isTitle,
    clipY,
    clipDir,
    includeReefFish,
    includeIslands
  }) {
    const gl = this.gl;
    const u = this.uMesh;
    gl.enable(gl.CULL_FACE);
    gl.useProgram(this.meshProg);
    gl.uniformMatrix4fv(u.uVP, false, vp);
    gl.uniform3fv(u.uCamPos, camPos);
    gl.uniform3fv(u.uSunDir, mood.sunDir);
    gl.uniform3fv(u.uSunColor, mood.sunColor);
    gl.uniform3fv(u.uSkyHoriz, mood.skyHoriz);
    gl.uniform3fv(u.uFogColor, mood.fogColor);
    gl.uniform3fv(u.uDeepWater, mood.deepWater);
    gl.uniform3fv(u.uShallowWater, mood.shallowWater);
    gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uFoamFade, 0);
    gl.uniform1f(u.uMaterialType, 0);
    gl.uniform1f(u.uWaterY, 0);
    gl.uniform1f(u.uClipY, clipY);
    gl.uniform1f(u.uClipDir, clipDir);
    gl.uniform1f(u.uStormMix, mood.stormMix);
    gl.uniform1f(u.uBoardWetness, 0.45);
    if (isTitle) {
      const sh = this.heroRider.getShadowUniforms(pierState.riderId);
      gl.uniform4fv(u.uHeroShadow, sh.heroShadow);
      gl.uniform4fv(u.uHeroShadowMeta, sh.heroShadowMeta);
    } else {
      gl.uniform4f(u.uHeroShadow, 0, 0, 0, 0);
      gl.uniform4f(u.uHeroShadowMeta, 0, 0, 0, 0);
    }

    // Distant volcanic tropical horizon islands (rendered in Pass 1 reflections & Pass 3 main)
    if (includeIslands) {
      const ix = isTitle ? 0 : playerX;
      const iz = isTitle ? 0 : playerZ;
      const islandModel = mat4Model([ix, -0.4, iz], 0, 0, 0, [1, 1, 1]);
      gl.uniformMatrix4fv(u.uModel, false, islandModel);
      gl.uniform1f(u.uFishBend, 0);
      gl.uniform1f(u.uMaterialType, 4);
      gl.uniform1f(u.uWaterY, -99.0);
      gl.uniform1f(u.uSpecPower, 8);
      gl.uniform1f(u.uEmissive, 0);
      gl.bindVertexArray(this.islandsMesh.vao);
      gl.drawElements(gl.TRIANGLES, this.islandsMesh.count, this.islandsMesh.indexType, 0);
      gl.uniform1f(u.uMaterialType, 0);
    }

    // Underwater reef fish schools cruising strictly below the live wave surface (Pass 2 refraction only!)
    if (includeReefFish) {
      gl.bindVertexArray(this.reefFishMesh.vao);
      gl.uniform1f(u.uFishBend, 0.14);
      gl.uniform1f(u.uSpecPower, 72);
      gl.uniform1f(u.uEmissive, 0.0);
      for (const rf of REEF_SCHOOL) {
        const ang = time * 0.35 * rf.speed + rf.seed;
        const fx = (isTitle ? 0 : playerX) + rf.offsetX + Math.sin(ang) * 2.8;
        const fz = (isTitle ? 0 : playerZ) + rf.offsetZ + Math.cos(ang * 0.7) * 1.8;
        const dx = Math.cos(ang) * 2.8 * 0.35 * rf.speed;
        const dz = -Math.sin(ang * 0.7) * 1.8 * 0.245 * rf.speed;
        const yaw = Math.atan2(dx, dz);
        const localWaterY = getWaveHeight(fx, fz, time, intensity);
        const fy = localWaterY + rf.depth - 0.35 + Math.sin(time * 1.4 + rf.seed) * 0.16;
        gl.uniform1f(u.uWaterY, localWaterY);
        const model = mat4Model([fx, fy, fz], 0, yaw, 0, [rf.scale, rf.scale, rf.scale]);
        gl.uniformMatrix4fv(u.uModel, false, model);
        gl.drawElements(gl.TRIANGLES, this.reefFishMesh.count, gl.UNSIGNED_SHORT, 0);
      }
      gl.uniform1f(u.uFishBend, 0);
    }

    for (const ob of obstacles) {
      if (ob.type === 'rock') {
        const mesh = this.rockMeshes[ob.rockKind] || this.rockMeshes.sea_stack;
        const model = mat4Model([ob.x, ob.y, ob.z], 0, ob.rotY, 0, [ob.scale, ob.scale * ROCK_Y_SCALE, ob.scale]);
        gl.uniformMatrix4fv(u.uModel, false, model);
        gl.uniform1f(u.uFishBend, 0);
        gl.uniform1f(u.uMaterialType, 1);
        gl.uniform1f(u.uWaterY, ob.waterY);
        gl.uniform1f(u.uSpecPower, 32);
        gl.uniform1f(u.uEmissive, 0);
        gl.bindVertexArray(mesh.vao);
        gl.drawElements(gl.TRIANGLES, mesh.count, mesh.indexType, 0);
        gl.uniform1f(u.uMaterialType, 0);
      } else if (ob.type === 'fish') {
        const model = mat4Model([ob.x, ob.y, ob.z], ob.pitch, ob.yaw, ob.roll, [ob.scale, ob.scale, ob.scale]);
        gl.uniformMatrix4fv(u.uModel, false, model);
        gl.uniform1f(u.uFishBend, 0.16);
        gl.uniform1f(u.uSpecPower, 110);
        gl.uniform1f(u.uEmissive, 0.02);
        gl.uniform1f(u.uWaterY, ob.waterY ?? 0.0);
        gl.bindVertexArray(this.fishMesh.vao);
        gl.drawElements(gl.TRIANGLES, this.fishMesh.count, this.fishMesh.indexType, 0);
      } else if (ob.type === 'gate' && !ob.collected) {
        const buoyPitch = Math.sin(time * 2.1 + ob.z * 0.17) * 0.12;
        const buoyRoll = Math.cos(time * 1.7 + ob.x * 0.21) * 0.14;
        const model = mat4Model([ob.x, ob.waterY - 0.10, ob.z], buoyPitch, 0, buoyRoll, [1.0, 1.0, 1.0]);
        gl.uniformMatrix4fv(u.uModel, false, model);
        gl.uniform1f(u.uFishBend, 0);
        gl.uniform1f(u.uMaterialType, 5);
        gl.uniform1f(u.uSpecPower, 48);
        gl.uniform1f(u.uEmissive, 0.0);
        gl.uniform1f(u.uWaterY, ob.waterY);
        gl.bindVertexArray(this.gateMesh.vao);
        gl.drawElements(gl.TRIANGLES, this.gateMesh.count, this.gateMesh.indexType, 0);
        gl.uniform1f(u.uMaterialType, 0);
      }
    }

    if (pierState && pierState.visible) {
      const pierModel = mat4Model([pierState.x, pierState.y, pierState.z], 0, 0, 0, [1, 1, 1]);
      gl.uniformMatrix4fv(u.uModel, false, pierModel);
      gl.uniform1f(u.uFishBend, 0);
      gl.uniform1f(u.uMaterialType, 2);
      gl.uniform1f(u.uWaterY, pierState.waterY);
      gl.uniform1f(u.uSpecPower, 24);
      gl.uniform1f(u.uEmissive, 0);
      gl.bindVertexArray(this.pierMesh.vao);
      gl.drawElements(gl.TRIANGLES, this.pierMesh.count, this.pierMesh.indexType, 0);
      gl.uniform1f(u.uMaterialType, 0);
    }
  }

  drawHeroBoard(vp, camPos, mood, time, riderId) {
    const gl = this.gl;
    const um = this.uMesh;
    const boardModel = this.heroRider.getBoardModelMatrix(riderId);
    const boardMesh = this.boardMeshes[riderId] || this.boardMeshes.brock;
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.useProgram(this.meshProg);
    gl.uniformMatrix4fv(um.uVP, false, vp);
    gl.uniformMatrix4fv(um.uModel, false, boardModel);
    gl.uniform3fv(um.uCamPos, camPos);
    gl.uniform3fv(um.uSunDir, mood.sunDir);
    gl.uniform3fv(um.uSunColor, mood.sunColor);
    gl.uniform3fv(um.uSkyHoriz, mood.skyHoriz);
    gl.uniform3fv(um.uFogColor, mood.fogColor);
    gl.uniform3fv(um.uDeepWater, mood.deepWater);
    gl.uniform3fv(um.uShallowWater, mood.shallowWater);
    gl.uniform1f(um.uTime, time);
    gl.uniform1f(um.uClipY, 0);
    gl.uniform1f(um.uClipDir, 0);
    gl.uniform1f(um.uStormMix, mood.stormMix);
    gl.uniform1f(um.uFoamFade, 0);
    gl.uniform1f(um.uMaterialType, 3);
    gl.uniform1f(um.uWaterY, -99.0);
    gl.uniform1f(um.uBoardWetness, 0.42);
    gl.uniform1f(um.uFishBend, 0);
    gl.uniform1f(um.uSpecPower, 220);
    gl.uniform1f(um.uEmissive, 0.02);
    gl.bindVertexArray(boardMesh.vao);
    gl.drawElements(gl.TRIANGLES, boardMesh.count, boardMesh.indexType, 0);
  }

  render({
    width,
    height,
    dt = 0.016,
    time,
    intensity,
    mood,
    camPos,
    camPitch,
    camRoll,
    camYaw = 0,
    fovDeg,
    playerX,
    playerZ,
    flow,
    lightning,
    boardState,
    pierState,
    wakeState,
    obstacles
  }) {
    const gl = this.gl;
    this.ensureFbos(width, height);

    const isTitle = Boolean(pierState && pierState.visible);
    const wake = wakeState || { active: 0, carve: 0, speed: 25, splashPulse: 0 };

    // --- Step 0: Advance Live GPU 2D Wave-Equation Ripple Simulation ---
    const impulses = [];
    if (isTitle) {
      for (let i = 0; i < PIER_PILINGS.length; i++) {
        const [px, pz] = PIER_PILINGS[i];
        const pulse = Math.sin(time * 3.1 + i * 1.57) * 0.18;
        impulses.push({ x: px, z: pz, radius: 0.78, strength: pulse });
      }
      this.ripples.step(dt, 0, -5.8, impulses);
    } else {
      const carveSign = Math.max(-1, Math.min(1, wake.carve / 14));
      if (wake.active > 0.5) {
        impulses.push({ x: playerX - 0.42, z: playerZ - 1.95, radius: 0.68, strength: 0.22 + Math.max(0, -carveSign) * 0.18 });
        impulses.push({ x: playerX + 0.42, z: playerZ - 1.95, radius: 0.68, strength: 0.22 + Math.max(0, carveSign) * 0.18 });
        impulses.push({ x: playerX, z: playerZ - 1.25, radius: 0.85, strength: -0.15 });
      }
      if (wake.splashPulse > 0.25) {
        impulses.push({ x: playerX, z: playerZ - 1.6, radius: 1.65, strength: wake.splashPulse * 0.42 });
      }
      for (const ob of obstacles) {
        if (impulses.length >= 8) break;
        const dz = ob.z - playerZ;
        const dx = ob.x - playerX;
        if (ob.type === 'rock' && Math.abs(dz) < 12 && Math.abs(dx) < 12) {
          for (const zone of ob.surf || []) {
            if (zone.ripple && impulses.length < 8) {
              impulses.push(zone.ripple);
              zone.ripple = null;
            }
          }
        } else if (ob.type === 'fish' && ob.breachTriggered && Math.abs(dz) < 13 && Math.abs(dx) < 12) {
          impulses.push({ x: ob.x, z: ob.z, radius: 0.95, strength: 0.26 });
        }
      }
      this.ripples.step(dt, playerX, playerZ - 3.5, impulses);
    }

    const aspect = width / Math.max(1, height);
    const proj = mat4Perspective((fovDeg * Math.PI) / 180, aspect, 0.2, 380);
    const view = mat4FromCamera(camPos, camPitch, camRoll, camYaw);
    const invView = mat4Invert(view);
    const vp = mat4Multiply(proj, view);
    const invVP = mat4Invert(vp);

    const camRight = [invView[0], invView[1], invView[2]];
    const camUp = [invView[4], invView[5], invView[6]];

    // Mirrored camera across average ocean plane y = refPlaneY
    const refPlaneY = isTitle ? (pierState.waterY * 0.35) : 0.0;
    const reflCamPos = [camPos[0], 2.0 * refPlaneY - camPos[1], camPos[2]];
    const reflView = mat4FromCamera(reflCamPos, -camPitch, -camRoll, camYaw);
    const reflVP = mat4Multiply(proj, reflView);
    const reflInvVP = mat4Invert(reflVP);

    // --- Pass 1: Half-Res Planar Reflection FBO (Sky + Islands + Above-Water Rocks, Buoys, Pier, Fish) ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.reflectFbo);
    gl.viewport(0, 0, this.reflWidth, this.reflHeight);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(mood.fogColor[0], mood.fogColor[1], mood.fogColor[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.drawSky(reflInvVP, mood, time, lightning);
    this.drawWorldMeshes({
      vp: reflVP,
      camPos: reflCamPos,
      mood,
      time,
      intensity,
      obstacles,
      pierState,
      playerX,
      playerZ,
      isTitle,
      clipY: refPlaneY - 0.35,
      clipDir: 1.0,
      includeReefFish: false,
      includeIslands: true
    });
    if (isTitle) {
      this.heroRider.render({ vp: reflVP, camPos: reflCamPos, mood, time, riderId: pierState.riderId, isReflection: true });
      this.drawHeroBoard(reflVP, reflCamPos, mood, time, pierState.riderId);
    }

    // --- Pass 2: Full-Res Underwater Refraction + Depth Texture FBO ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.refractFbo);
    gl.viewport(0, 0, width, height);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(mood.fogColor[0], mood.fogColor[1], mood.fogColor[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.drawSky(invVP, mood, time, lightning);
    this.drawSeabed(vp, camPos, playerX, playerZ, time, isTitle, intensity, mood);
    this.drawWorldMeshes({
      vp,
      camPos,
      mood,
      time,
      intensity,
      obstacles,
      pierState,
      playerX,
      playerZ,
      isTitle,
      clipY: 0,
      clipDir: 0,
      includeReefFish: true,
      includeIslands: false
    });

    // --- Pass 3: Main Screen Framebuffer ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(mood.fogColor[0], mood.fogColor[1], mood.fogColor[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    this.drawSky(invVP, mood, time, lightning);
    this.drawSeabed(vp, camPos, playerX, playerZ, time, isTitle, intensity, mood);
    this.drawWorldMeshes({
      vp,
      camPos,
      mood,
      time,
      intensity,
      obstacles,
      pierState,
      playerX,
      playerZ,
      isTitle,
      clipY: 0,
      clipDir: 0,
      includeReefFish: false,
      includeIslands: true
    });
    if (isTitle) {
      this.heroRider.render({ vp: reflVP, camPos: reflCamPos, mood, time, riderId: pierState.riderId, isReflection: true });
      this.drawHeroBoard(reflVP, reflCamPos, mood, time, pierState.riderId);
    }

    // Render 2026 Volumetric Optical Water Surface
    const uo = this.uOcean;
    gl.enable(gl.CULL_FACE);
    gl.useProgram(this.oceanProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.oceanDetailTexA);
    gl.uniform1i(uo.uOceanDetailTexA, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.oceanDetailTexB);
    gl.uniform1i(uo.uOceanDetailTexB, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.refractColorTex);
    gl.uniform1i(uo.uRefractColorTex, 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.refractDepthTex);
    gl.uniform1i(uo.uRefractDepthTex, 3);

    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.reflectColorTex);
    gl.uniform1i(uo.uReflectTex, 4);

    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.ripples.getTexture());
    gl.uniform1i(uo.uRippleTex, 5);

    gl.bindVertexArray(this.oceanGrid.vao);
    gl.uniformMatrix4fv(uo.uVP, false, vp);
    gl.uniformMatrix4fv(uo.uReflVP, false, reflVP);
    gl.uniform1f(uo.uTime, time);
    gl.uniform1f(uo.uPlayerZ, playerZ);
    gl.uniform1f(uo.uPlayerX, playerX);
    gl.uniform1f(uo.uIntensity, intensity);
    gl.uniform1f(uo.uStormMix, mood.stormMix);
    gl.uniform1f(uo.uLightning, lightning);
    gl.uniform3fv(uo.uCamPos, camPos);
    gl.uniform3fv(uo.uSkyTop, mood.skyTop);
    gl.uniform3fv(uo.uSkyHoriz, mood.skyHoriz);
    gl.uniform3fv(uo.uSunColor, mood.sunColor);
    gl.uniform3fv(uo.uSunDir, mood.sunDir);
    gl.uniform3fv(uo.uDeepWater, mood.deepWater);
    gl.uniform3fv(uo.uShallowWater, mood.shallowWater);
    gl.uniform3fv(uo.uFoamColor, mood.foamColor);
    gl.uniform3fv(uo.uFogColor, mood.fogColor);
    gl.uniform3fv(uo.uAbsorption, mood.absorption);
    gl.uniform3fv(uo.uScatter, mood.scatter);
    gl.uniform2fv(uo.uNearFar, this.nearFarBuf);
    gl.uniform1f(uo.uFlow, flow);
    gl.uniform4fv(uo.uRippleWin, this.ripples.getWindow());
    gl.uniform1f(uo.uWakeActive, wake.active);
    gl.uniform1f(uo.uCarve, wake.carve);
    gl.uniform1f(uo.uSpeed, wake.speed);
    gl.uniform1f(uo.uSplashPulse, wake.splashPulse);

    this.rockCollarsBuf.fill(0);
    let zoneIndex = 0;
    if (!isTitle) {
      for (const ob of obstacles) {
        if (!ob.surf || ob.z - playerZ > 6) continue;
        for (const zone of ob.surf) {
          if (zoneIndex === MAX_SURF_ZONES) break;
          if (zone.reach <= 0) continue;
          const j = zoneIndex * 4;
          this.rockCollarsBuf[j] = zone.x;
          this.rockCollarsBuf[j + 1] = zone.z;
          this.rockCollarsBuf[j + 2] = ob.rotY;
          this.rockCollarsBuf[j + 3] = zone.reach;
          this.rockSurgeBuf[j] = zone.nx;
          this.rockSurgeBuf[j + 1] = zone.nz;
          this.rockSurgeBuf[j + 2] = zone.energy;
          this.rockSurgeBuf[j + 3] = Math.min(1, (110 + ob.z - playerZ) / 25);
          this.rockRadiiBuf.set(zone.radii, zoneIndex * SPOKES);
          zoneIndex++;
        }
      }
    }
    gl.uniform4fv(uo.uRockCollars, this.rockCollarsBuf);
    gl.uniform4fv(uo.uRockSurge, this.rockSurgeBuf);
    gl.uniform4fv(uo.uRockRadii, this.rockRadiiBuf);
    gl.drawElements(gl.TRIANGLES, this.oceanGrid.count, this.oceanGrid.indexType, 0);

    // Unbind FBO textures cleanly before next frame
    for (let unit = 2; unit <= 5; unit++) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.activeTexture(gl.TEXTURE0);

    // 3D World-Space Water Spray, Flying Droplets, Rooster-Tail Carve Sheets, Rock Plumes & Storm Rain
    // Rendered with full scene depth buffer intact so rock plumes & wave spray depth-test accurately!
    this.spray.render({ vp, camRight, camUp, camPos, mood, time, lightning });

    // Living 3D rigged WebGL2 surfer + upright sculpted 3D fiberglass surfboard on the coastal pier
    if (isTitle) {
      this.heroRider.render({ vp, camPos, mood, time, riderId: pierState.riderId, isReflection: false });
      this.drawHeroBoard(vp, camPos, mood, time, pierState.riderId);
    }

    // First-person Sculpted Wet Surfboard Bow (clear depth first so foreground wave crests never swallow the board)
    if (boardState.visible) {
      const um = this.uMesh;
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(this.meshProg);
      gl.enable(gl.CULL_FACE);
      gl.uniformMatrix4fv(um.uVP, false, vp);
      gl.uniform3fv(um.uCamPos, camPos);
      gl.uniform3fv(um.uSunDir, mood.sunDir);
      gl.uniform3fv(um.uSunColor, mood.sunColor);
      gl.uniform3fv(um.uSkyHoriz, mood.skyHoriz);
      gl.uniform3fv(um.uFogColor, mood.fogColor);
      gl.uniform3fv(um.uDeepWater, mood.deepWater);
      gl.uniform3fv(um.uShallowWater, mood.shallowWater);
      gl.uniform1f(um.uTime, time);
      gl.uniform1f(um.uClipY, 0);
      gl.uniform1f(um.uClipDir, 0);
      gl.uniform1f(um.uStormMix, mood.stormMix);
      gl.uniform1f(um.uFoamFade, 0);
      gl.uniform1f(um.uMaterialType, 3);
      gl.uniform1f(um.uWaterY, -99.0);
      gl.uniform1f(um.uBoardWetness, boardState.wetness ?? 0.55);

      const boardLocal = mat4Model(
        [boardState.offsetX, boardState.offsetY, boardState.offsetZ],
        boardState.pitch,
        boardState.yaw,
        boardState.roll,
        [1, 1, 1]
      );
      const boardWorld = mat4Multiply(invView, boardLocal);
      gl.uniformMatrix4fv(um.uModel, false, boardWorld);
      gl.uniform1f(um.uFishBend, 0);
      gl.uniform1f(um.uSpecPower, 240);
      gl.uniform1f(um.uEmissive, 0.02);
      const boardMesh = this.boardMeshes[boardState.riderId] || this.boardMeshes.brock;
      gl.bindVertexArray(boardMesh.vao);
      gl.drawElements(gl.TRIANGLES, boardMesh.count, boardMesh.indexType, 0);
    }

    gl.bindVertexArray(null);
  }
}
