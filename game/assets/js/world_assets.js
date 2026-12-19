// Pure WebGL2 2026 Photorealistic Procedural World Assets
// Interleaved [pos3, norm3, col3], outward CCW winding, Uint16/Uint32 indices, zero dependencies.

import { buildSurfProfile } from './rock_surf.js';

// --- Shared Geometry & Math Utilities ---

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function noise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x, y, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x * freq, y * freq);
    norm += amp;
    freq *= 2.07;
    amp *= 0.5;
  }
  return sum / norm;
}

function ridged2(x, y, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(noise2(x * freq, y * freq) * 2.0 - 1.0);
    sum += amp * n * n;
    norm += amp;
    freq *= 2.13;
    amp *= 0.5;
  }
  return sum / norm;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpColor(a, b, t) {
  const k = clamp(t, 0, 1);
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k
  ];
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function normalize3(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function cross3(ax, ay, az, bx, by, bz) {
  return [
    ay * bz - az * by,
    az * bx - ax * bz,
    ax * by - ay * bx
  ];
}

function computeSmoothNormals(pos, idx) {
  const norm = new Float32Array(pos.length);
  for (let i = 0; i < idx.length; i += 3) {
    const ia = idx[i] * 3;
    const ib = idx[i + 1] * 3;
    const ic = idx[i + 2] * 3;
    const ax = pos[ia], ay = pos[ia + 1], az = pos[ia + 2];
    const ux = pos[ib] - ax, uy = pos[ib + 1] - ay, uz = pos[ib + 2] - az;
    const vx = pos[ic] - ax, vy = pos[ic + 1] - ay, vz = pos[ic + 2] - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    norm[ia] += nx; norm[ia + 1] += ny; norm[ia + 2] += nz;
    norm[ib] += nx; norm[ib + 1] += ny; norm[ib + 2] += nz;
    norm[ic] += nx; norm[ic + 1] += ny; norm[ic + 2] += nz;
  }
  for (let i = 0; i < norm.length; i += 3) {
    const l = Math.hypot(norm[i], norm[i + 1], norm[i + 2]) || 1;
    norm[i] /= l; norm[i + 1] /= l; norm[i + 2] /= l;
  }
  return norm;
}

function createMeshVAO(gl, positions, normals, colors, indices) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const vertCount = positions.length / 3;
  const interleaved = new Float32Array(vertCount * 9);
  for (let i = 0; i < vertCount; i++) {
    const b = i * 9;
    const p = i * 3;
    interleaved[b + 0] = positions[p + 0];
    interleaved[b + 1] = positions[p + 1];
    interleaved[b + 2] = positions[p + 2];
    interleaved[b + 3] = normals[p + 0];
    interleaved[b + 4] = normals[p + 1];
    interleaved[b + 5] = normals[p + 2];
    interleaved[b + 6] = colors[p + 0];
    interleaved[b + 7] = colors[p + 1];
    interleaved[b + 8] = colors[p + 2];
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

  const useUint32 = vertCount > 65535;
  const indexArray = useUint32 ? new Uint32Array(indices) : new Uint16Array(indices);
  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexArray, gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return {
    vao,
    count: indices.length,
    indexType: useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT
  };
}

// Push a quad with explicit per-vertex normals (outward CCW order: p0, p1, p2, p3).
function pushQuad(pos, norm, col, idx, p0, p1, p2, p3, n0, n1, n2, n3, c0, c1, c2, c3) {
  const base = pos.length / 3;
  pos.push(
    p0[0], p0[1], p0[2],
    p1[0], p1[1], p1[2],
    p2[0], p2[1], p2[2],
    p3[0], p3[1], p3[2]
  );
  norm.push(
    n0[0], n0[1], n0[2],
    n1[0], n1[1], n1[2],
    n2[0], n2[1], n2[2],
    n3[0], n3[1], n3[2]
  );
  col.push(
    c0[0], c0[1], c0[2],
    c1[0], c1[1], c1[2],
    c2[0], c2[1], c2[2],
    c3[0], c3[1], c3[2]
  );
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

// Double-sided thin organic blade strip/quad with independent opposite normals (never cancels to 0).
function pushDoubleSidedTri(pos, norm, col, idx, a, b, c, ca, cb, cc) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const [nx, ny, nz] = normalize3(...cross3(ux, uy, uz, vx, vy, vz));

  const f = pos.length / 3;
  pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  col.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  idx.push(f, f + 1, f + 2);

  const bk = pos.length / 3;
  pos.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
  norm.push(-nx, -ny, -nz, -nx, -ny, -nz, -nx, -ny, -nz);
  col.push(ca[0], ca[1], ca[2], cc[0], cc[1], cc[2], cb[0], cb[1], cb[2]);
  idx.push(bk, bk + 1, bk + 2);
}

function appendBox(pos, norm, col, idx, cx, cy, cz, sx, sy, sz, tint, rotX = 0, rotY = 0, rotZ = 0) {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const cosX = Math.cos(rotX), sinX = Math.sin(rotX);
  const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
  const cosZ = Math.cos(rotZ), sinZ = Math.sin(rotZ);

  const xf = (x, y, z) => {
    const x1 = x * cosZ - y * sinZ;
    const y1 = x * sinZ + y * cosZ;
    const z1 = z;
    const y2 = y1 * cosX - z1 * sinX;
    const z2 = y1 * sinX + z1 * cosX;
    const x3 = x1 * cosY + z2 * sinY;
    const z3 = -x1 * sinY + z2 * cosY;
    return [cx + x3, cy + y2, cz + z3];
  };
  const rn = (x, y, z) => {
    const x1 = x * cosZ - y * sinZ;
    const y1 = x * sinZ + y * cosZ;
    const y2 = y1 * cosX - z * sinX;
    const z2 = y1 * sinX + z * cosX;
    const x3 = x1 * cosY + z2 * sinY;
    const z3 = -x1 * sinY + z2 * cosY;
    return normalize3(x3, y2, z3);
  };

  const faces = [
    { n: [0, 1, 0], v: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]], shade: 1.05 },
    { n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]], shade: 0.62 },
    { n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]], shade: 0.92 },
    { n: [0, 0, -1], v: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]], shade: 0.86 },
    { n: [1, 0, 0], v: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]], shade: 0.90 },
    { n: [-1, 0, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]], shade: 0.82 }
  ];

  for (const f of faces) {
    const nrm = rn(f.n[0], f.n[1], f.n[2]);
    const c = [tint[0] * f.shade, tint[1] * f.shade, tint[2] * f.shade];
    pushQuad(
      pos, norm, col, idx,
      xf(...f.v[0]), xf(...f.v[1]), xf(...f.v[2]), xf(...f.v[3]),
      nrm, nrm, nrm, nrm,
      c, c, c, c
    );
  }
}

function appendTaperedCylinder(pos, norm, col, idx, cx, yBot, yTop, cz, rBot, rTop, segs, tintBot, tintTop = tintBot, capTop = true, capBot = false) {
  const h = yTop - yBot;
  const slopeR = rBot - rTop;
  const nLen = Math.hypot(h, slopeR) || 1;
  const nyBase = slopeR / nLen;
  const nrBase = h / nLen;

  const sideBase = pos.length / 3;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    pos.push(cx + ca * rBot, yBot, cz + sa * rBot);
    norm.push(ca * nrBase, nyBase, sa * nrBase);
    col.push(tintBot[0], tintBot[1], tintBot[2]);

    pos.push(cx + ca * rTop, yTop, cz + sa * rTop);
    norm.push(ca * nrBase, nyBase, sa * nrBase);
    col.push(tintTop[0], tintTop[1], tintTop[2]);
  }
  for (let i = 0; i < segs; i++) {
    const a = sideBase + i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    idx.push(a, b, c, b, d, c);
  }

  if (capTop && rTop > 0.001) {
    const tc = pos.length / 3;
    pos.push(cx, yTop, cz);
    norm.push(0, 1, 0);
    col.push(tintTop[0] * 1.06, tintTop[1] * 1.06, tintTop[2] * 1.06);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pos.push(cx + Math.cos(a) * rTop, yTop, cz + Math.sin(a) * rTop);
      norm.push(0, 1, 0);
      col.push(tintTop[0] * 1.03, tintTop[1] * 1.03, tintTop[2] * 1.03);
    }
    for (let i = 0; i < segs; i++) {
      idx.push(tc, tc + 1 + i + 1, tc + 1 + i);
    }
  }

  if (capBot && rBot > 0.001) {
    const bc = pos.length / 3;
    pos.push(cx, yBot, cz);
    norm.push(0, -1, 0);
    col.push(tintBot[0] * 0.68, tintBot[1] * 0.68, tintBot[2] * 0.68);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pos.push(cx + Math.cos(a) * rBot, yBot, cz + Math.sin(a) * rBot);
      norm.push(0, -1, 0);
      col.push(tintBot[0] * 0.66, tintBot[1] * 0.66, tintBot[2] * 0.66);
    }
    for (let i = 0; i < segs; i++) {
      idx.push(bc, bc + 1 + i, bc + 1 + i + 1);
    }
  }
}

function appendTubeSegment(pos, norm, col, idx, pA, pB, rA, rB, segs, tint) {
  const dx = pB[0] - pA[0], dy = pB[1] - pA[1], dz = pB[2] - pA[2];
  const len = Math.hypot(dx, dy, dz) || 1;
  const tx = dx / len, ty = dy / len, tz = dz / len;
  const up = Math.abs(ty) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const ux0 = cross3(up[0], up[1], up[2], tx, ty, tz);
  const uDir = normalize3(ux0[0], ux0[1], ux0[2]);
  const vDir = cross3(tx, ty, tz, uDir[0], uDir[1], uDir[2]);

  const base = pos.length / 3;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const nx = uDir[0] * ca + vDir[0] * sa;
    const ny = uDir[1] * ca + vDir[1] * sa;
    const nz = uDir[2] * ca + vDir[2] * sa;
    pos.push(pA[0] + nx * rA, pA[1] + ny * rA, pA[2] + nz * rA);
    norm.push(nx, ny, nz);
    col.push(tint[0] * 0.92, tint[1] * 0.92, tint[2] * 0.92);

    pos.push(pB[0] + nx * rB, pB[1] + ny * rB, pB[2] + nz * rB);
    norm.push(nx, ny, nz);
    col.push(tint[0], tint[1], tint[2]);
  }
  for (let i = 0; i < segs; i++) {
    const a = base + i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    idx.push(a, c, b, b, c, d);
  }
}

function appendTorus(pos, norm, col, idx, cx, cy, cz, R, r, majorSegs, minorSegs, tintFn) {
  const base = pos.length / 3;
  for (let i = 0; i <= majorSegs; i++) {
    const u = (i / majorSegs) * Math.PI * 2;
    const cu = Math.cos(u), su = Math.sin(u);
    for (let j = 0; j <= minorSegs; j++) {
      const v = (j / minorSegs) * Math.PI * 2;
      const cv = Math.cos(v), sv = Math.sin(v);
      const nx = cu * cv;
      const ny = sv;
      const nz = su * cv;
      pos.push(cx + (R + r * cv) * cu, cy + r * sv, cz + (R + r * cv) * su);
      norm.push(nx, ny, nz);
      const c = typeof tintFn === 'function' ? tintFn(u, v) : tintFn;
      col.push(c[0], c[1], c[2]);
    }
  }
  const stride = minorSegs + 1;
  for (let i = 0; i < majorSegs; i++) {
    for (let j = 0; j < minorSegs; j++) {
      const a = base + i * stride + j;
      const b = a + 1;
      const c = base + (i + 1) * stride + j;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
}

// =========================================================================
// 1. Sculpted 3D Shortboard Surfboard (18 stations x 22-vertex closed hull)
//    + Dedicated hard-split color band strips (zero bleeding across tris!)
// =========================================================================

export const BOARD_PALETTES = {
  brock: {
    deck: [0.135, 0.145, 0.175],
    stripe: [0.96, 0.45, 0.10],
    pinline: [0.86, 0.25, 0.09],
    rail: [0.125, 0.135, 0.165],
    bottom: [0.11, 0.12, 0.15],
    pad: [0.058, 0.062, 0.075],
    padGroove: [0.036, 0.039, 0.048],
    hasGap: true
  },
  marcus: {
    deck: [0.082, 0.21, 0.47],
    stripe: [0.98, 0.78, 0.22],
    pinline: [0.95, 0.67, 0.16],
    rail: [0.076, 0.19, 0.43],
    bottom: [0.07, 0.17, 0.39],
    pad: [0.055, 0.072, 0.125],
    padGroove: [0.035, 0.046, 0.082],
    hasGap: true
  },
  maya: {
    deck: [0.97, 0.96, 0.94],
    stripe: [0.90, 0.30, 0.40],
    pinline: [0.16, 0.66, 0.64],
    rail: [0.97, 0.96, 0.94],
    bottom: [0.935, 0.925, 0.905],
    pad: [0.24, 0.27, 0.31],
    padGroove: [0.16, 0.18, 0.22],
    hasGap: true
  }
};

// Evaluate smooth cross-section surface coordinates for a given surfboard station.
function evalBoardDeckY(sl, un) {
  const a = Math.abs(un);
  // Subtle wide crowned dome curving into thick rounded 60/40 fiberglass rail shoulder
  const dome = Math.max(0, 1.0 - Math.pow(a / 1.0, 2.35));
  return sl.rocker + sl.t * (0.14 + 0.56 * dome);
}

function evalBoardBottomY(sl, un) {
  const a = Math.abs(un);
  // Slight hydrodynamic center vee + subtle rail tuck curve
  const vee = (1.0 - a) * 0.014 * (sl.t / 0.075);
  const tuck = Math.pow(a, 3.2) * sl.t * 0.28;
  return sl.rocker - sl.t * 0.32 - vee + tuck;
}

// Compute the 22-vertex closed perimeter ring at station sl (tail -> nose CCW looking down -Z).
function evalBoardPerimeter(sl) {
  const w = sl.w;
  const deckXs = [-0.90, -0.74, -0.54, -0.34, -0.14, 0.0, 0.14, 0.34, 0.54, 0.74, 0.90];
  const pts = [];

  for (const un of deckXs) {
    pts.push([un * w, evalBoardDeckY(sl, un), sl.z]);
  }
  const yRShoulder = evalBoardDeckY(sl, 0.90);
  const yRTuck = evalBoardBottomY(sl, 0.88);
  const yRMid = yRShoulder * 0.54 + yRTuck * 0.46;

  // Right thick rounded fiberglass rail (3 vertices)
  pts.push([0.975 * w, lerp(yRShoulder, yRMid, 0.48), sl.z]);
  pts.push([1.000 * w, yRMid, sl.z]);
  pts.push([0.945 * w, lerp(yRMid, yRTuck, 0.72), sl.z]);

  // Bottom hull with slight vee (5 vertices, right -> left)
  const botXs = [0.68, 0.34, 0.0, -0.34, -0.68];
  for (const un of botXs) {
    pts.push([un * w, evalBoardBottomY(sl, un), sl.z]);
  }

  // Left thick rounded fiberglass rail (3 vertices)
  pts.push([-0.945 * w, lerp(yRMid, yRTuck, 0.72), sl.z]);
  pts.push([-1.000 * w, yRMid, sl.z]);
  pts.push([-0.975 * w, lerp(yRShoulder, yRMid, 0.48), sl.z]);

  return pts; // exactly 22 vertices around closed cross-section
}

function evalBoardDeckNormal(sl, prevSl, nextSl, un) {
  const epsU = 0.02;
  const uL = clamp(un - epsU, -0.96, 0.96);
  const uR = clamp(un + epsU, -0.96, 0.96);
  const tx = (uR - uL) * sl.w;
  const ty = evalBoardDeckY(sl, uR) - evalBoardDeckY(sl, uL);

  const dz = nextSl.z - prevSl.z;
  const dyZ = evalBoardDeckY(nextSl, un) - evalBoardDeckY(prevSl, un);
  const dxZ = (nextSl.w - prevSl.w) * un;

  // (tangent along +X) x (tangent along -Z) points UP (+Y) — wait: (+1,0,0) x (0,0,-1) = (0,+1,0)
  return normalize3(...cross3(tx, ty, 0, dxZ, dyZ, dz));
}

export function buildSurfboardMesh(gl, palette = BOARD_PALETTES.brock) {
  const pal = {
    ...BOARD_PALETTES.brock,
    ...palette
  };

  // 18 authentic shortboard longitudinal stations from tail (+0.55) to rounded nose tip (-1.92)
  const rawStations = [
    { z: 0.55, w: 0.265, t: 0.044 }, // smooth rounded squash tail tip
    { z: 0.51, w: 0.312, t: 0.047 },
    { z: 0.46, w: 0.352, t: 0.050 },
    { z: 0.39, w: 0.396, t: 0.053 },
    { z: 0.32, w: 0.432, t: 0.056 },
    { z: 0.19, w: 0.485, t: 0.062 },
    { z: 0.02, w: 0.525, t: 0.067 },
    { z: -0.16, w: 0.550, t: 0.072 },
    { z: -0.34, w: 0.562, t: 0.076 },
    { z: -0.52, w: 0.565, t: 0.078 }, // wide point slightly forward of center
    { z: -0.70, w: 0.556, t: 0.076 },
    { z: -0.88, w: 0.535, t: 0.073 },
    { z: -1.06, w: 0.502, t: 0.068 },
    { z: -1.24, w: 0.456, t: 0.062 },
    { z: -1.40, w: 0.396, t: 0.055 },
    { z: -1.55, w: 0.320, t: 0.048 },
    { z: -1.68, w: 0.232, t: 0.040 },
    { z: -1.79, w: 0.142, t: 0.031 },
    { z: -1.87, w: 0.068, t: 0.022 },
    { z: -1.92, w: 0.016, t: 0.013 } // graceful rounded nose tip
  ];

  // Progressive shortboard nose rocker + subtle tail kick
  const stations = rawStations.map(st => {
    const noseT = clamp((-st.z - 0.36) / 1.56, 0, 1);
    const tailT = clamp((st.z - 0.10) / 0.45, 0, 1);
    const rocker = Math.pow(noseT, 2.15) * 0.175 + Math.pow(tailT, 1.9) * 0.024;
    return { ...st, rocker };
  });

  // Compute reference smooth normals on the welded 18 x 22 closed hull for seamless fiberglass rails
  const perimPts = stations.map(evalBoardPerimeter);
  const P = 22;
  const hullPos = [];
  const hullIdx = [];
  for (let s = 0; s < stations.length; s++) {
    for (let p = 0; p < P; p++) {
      const pt = perimPts[s][p];
      hullPos.push(pt[0], pt[1], pt[2]);
    }
  }
  for (let s = 0; s < stations.length - 1; s++) {
    for (let p = 0; p < P; p++) {
      const n = (p + 1) % P;
      const a = s * P + p;
      const b = s * P + n;
      const c = (s + 1) * P + p;
      const d = (s + 1) * P + n;
      // Walking left->right across top deck (+X) and tail->nose (-Z): (b-a)x(c-a) = +Y outward!
      hullIdx.push(a, b, c, b, d, c);
    }
  }
  const smoothHullNorm = computeSmoothNormals(hullPos, hullIdx);

  const getSmoothNorm = (s, p) => {
    const k = (s * P + p) * 3;
    return [smoothHullNorm[k], smoothHullNorm[k + 1], smoothHullNorm[k + 2]];
  };

  // Final output buffers with dedicated hard-split color band edges (zero interpolation bleed!)
  const pos = [];
  const norm = [];
  const col = [];
  const idx = [];

  // 1. Emit thick rounded rails + bottom hull directly from the 22-vertex cross-section (indices 10..22..0)
  //    Left rail: 19->20->21->0, Right rail: 10->11->12->13, Bottom: 13->14->15->16->17->18->19
  const sideSegments = [
    { from: 10, to: 11, color: pal.rail },
    { from: 11, to: 12, color: pal.rail },
    { from: 12, to: 13, color: pal.rail },
    { from: 13, to: 14, color: pal.bottom },
    { from: 14, to: 15, color: pal.bottom },
    { from: 15, to: 16, color: pal.bottom },
    { from: 16, to: 17, color: pal.bottom },
    { from: 17, to: 18, color: pal.bottom },
    { from: 18, to: 19, color: pal.bottom },
    { from: 19, to: 20, color: pal.rail },
    { from: 20, to: 21, color: pal.rail },
    { from: 21, to: 0, color: pal.rail }
  ];

  for (let s = 0; s < stations.length - 1; s++) {
    for (const seg of sideSegments) {
      const a = perimPts[s][seg.from];
      const b = perimPts[s][seg.to];
      const c = perimPts[s + 1][seg.from];
      const d = perimPts[s + 1][seg.to];
      const na = getSmoothNorm(s, seg.from);
      const nb = getSmoothNorm(s, seg.to);
      const nc = getSmoothNorm(s + 1, seg.from);
      const nd = getSmoothNorm(s + 1, seg.to);
      pushQuad(pos, norm, col, idx, a, b, d, c, na, nb, nd, nc, seg.color, seg.color, seg.color, seg.color);
    }
  }

  // 2. Emit top deck (spanning exact outer rail deck shoulders -0.90 .. +0.90)
  //    as dedicated flat-color longitudinal bands matching smooth fiberglass dome curvature!
  const deckBands = [
    { u0: -0.90, u1: -0.62, c: pal.deck },
    { u0: -0.62, u1: -0.34, c: pal.deck },
    { u0: -0.34, u1: -0.118, c: pal.deck },
    { u0: -0.118, u1: -0.084, c: pal.pinline },
    { u0: -0.084, u1: -0.056, c: pal.hasGap ? pal.deck : pal.pinline },
    { u0: -0.056, u1: 0.0, c: pal.stripe },
    { u0: 0.0, u1: 0.056, c: pal.stripe },
    { u0: 0.056, u1: 0.084, c: pal.hasGap ? pal.deck : pal.pinline },
    { u0: 0.084, u1: 0.118, c: pal.pinline },
    { u0: 0.118, u1: 0.34, c: pal.deck },
    { u0: 0.34, u1: 0.62, c: pal.deck },
    { u0: 0.62, u1: 0.90, c: pal.deck }
  ];

  for (let s = 0; s < stations.length - 1; s++) {
    const sl0 = stations[s];
    const sl1 = stations[s + 1];
    const p0 = stations[Math.max(0, s - 1)];
    const n0 = stations[Math.min(stations.length - 1, s + 1)];
    const p1 = stations[s];
    const n1 = stations[Math.min(stations.length - 1, s + 2)];

    for (const band of deckBands) {
      const a = [band.u0 * sl0.w, evalBoardDeckY(sl0, band.u0), sl0.z];
      const b = [band.u1 * sl0.w, evalBoardDeckY(sl0, band.u1), sl0.z];
      const c = [band.u0 * sl1.w, evalBoardDeckY(sl1, band.u0), sl1.z];
      const d = [band.u1 * sl1.w, evalBoardDeckY(sl1, band.u1), sl1.z];
      const na = evalBoardDeckNormal(sl0, p0, n0, band.u0);
      const nb = evalBoardDeckNormal(sl0, p0, n0, band.u1);
      const nc = evalBoardDeckNormal(sl1, p1, n1, band.u0);
      const nd = evalBoardDeckNormal(sl1, p1, n1, band.u1);
      // Outward +Y winding: (b - a) = +X, (d - a) = +X - Z -> cross = +Y!
      pushQuad(pos, norm, col, idx, a, b, d, c, na, nb, nd, nc, band.c, band.c, band.c, band.c);
    }
  }

  // 3. Textured EVA tail traction pad with crisp raised bevels & center arch bar (rear stations 0..7)
  const padMaxSlice = 7; // z = +0.55 to -0.16
  const padCols = [-0.56, -0.34, -0.16, 0.0, 0.16, 0.34, 0.56];
  const padLift = 0.0085;
  for (let s = 0; s < padMaxSlice; s++) {
    const sl0 = stations[s];
    const sl1 = stations[s + 1];
    const p0 = stations[Math.max(0, s - 1)];
    const n0 = stations[Math.min(stations.length - 1, s + 1)];
    const p1 = stations[s];
    const n1 = stations[Math.min(stations.length - 1, s + 2)];
    const kick0 = s === 0 ? 0.024 : s === 1 ? 0.008 : 0.0;
    const kick1 = s + 1 === 1 ? 0.008 : 0.0;
    const taper0 = s === 0 ? 0.88 : 1.0;
    const taper1 = s + 1 === padMaxSlice ? 0.86 : 1.0;

    for (let k = 0; k < padCols.length - 1; k++) {
      const u0a = padCols[k] * taper0;
      const u1a = padCols[k + 1] * taper0;
      const u0b = padCols[k] * taper1;
      const u1b = padCols[k + 1] * taper1;
      const uMid = Math.abs((padCols[k] + padCols[k + 1]) * 0.5);
      const arch0 = uMid < 0.17 ? 0.004 : 0.0;
      const arch1 = (s + 1 === padMaxSlice) ? 0.0 : arch0;

      const cPad = pal.pad;
      const a = [u0a * sl0.w, evalBoardDeckY(sl0, u0a) + padLift + kick0 + arch0, sl0.z];
      const b = [u1a * sl0.w, evalBoardDeckY(sl0, u1a) + padLift + kick0 + arch0, sl0.z];
      const c = [u0b * sl1.w, evalBoardDeckY(sl1, u0b) + padLift + kick1 + arch1, sl1.z];
      const d = [u1b * sl1.w, evalBoardDeckY(sl1, u1b) + padLift + kick1 + arch1, sl1.z];
      const na = evalBoardDeckNormal(sl0, p0, n0, u0a);
      const nb = evalBoardDeckNormal(sl0, p0, n0, u1a);
      const nc = evalBoardDeckNormal(sl1, p1, n1, u0b);
      const nd = evalBoardDeckNormal(sl1, p1, n1, u1b);
      pushQuad(pos, norm, col, idx, a, b, d, c, na, nb, nd, nc, cPad, cPad, cPad, cPad);
    }

    // Crisp left/right outer pad edge walls so the traction pad has real thickness
    for (const side of [-1, 1]) {
      const uEdge0 = side * 0.56 * taper0;
      const uEdge1 = side * 0.56 * taper1;
      const pTop0 = [uEdge0 * sl0.w, evalBoardDeckY(sl0, uEdge0) + padLift + kick0, sl0.z];
      const pBot0 = [uEdge0 * sl0.w, evalBoardDeckY(sl0, uEdge0), sl0.z];
      const pTop1 = [uEdge1 * sl1.w, evalBoardDeckY(sl1, uEdge1) + padLift + kick1, sl1.z];
      const pBot1 = [uEdge1 * sl1.w, evalBoardDeckY(sl1, uEdge1), sl1.z];
      const sideN = normalize3(side, 0.25, 0);
      if (side > 0) {
        pushQuad(pos, norm, col, idx, pBot0, pBot1, pTop1, pTop0, sideN, sideN, sideN, sideN, pal.padGroove, pal.padGroove, pal.padGroove, pal.padGroove);
      } else {
        pushQuad(pos, norm, col, idx, pBot1, pBot0, pTop0, pTop1, sideN, sideN, sideN, sideN, pal.padGroove, pal.padGroove, pal.padGroove, pal.padGroove);
      }
    }
  }

  // Front bevel of traction pad (facing nose -Z)
  {
    const slF = stations[padMaxSlice];
    const nFront = normalize3(0, 0.35, -1);
    for (let k = 0; k < padCols.length - 1; k++) {
      const u0 = padCols[k] * 0.86;
      const u1 = padCols[k + 1] * 0.86;
      const a = [u0 * slF.w, evalBoardDeckY(slF, u0), slF.z];
      const b = [u1 * slF.w, evalBoardDeckY(slF, u1), slF.z];
      const c = [u0 * slF.w, evalBoardDeckY(slF, u0) + padLift, slF.z];
      const d = [u1 * slF.w, evalBoardDeckY(slF, u1) + padLift, slF.z];
      pushQuad(pos, norm, col, idx, b, a, c, d, nFront, nFront, nFront, nFront, pal.padGroove, pal.padGroove, pal.padGroove, pal.padGroove);
    }
  }

  // 4. Watertight rounded tail end cap (+Z normal) and nose tip cap (-Z normal)
  const capRing = (sIdx, zSign, tint) => {
    const sl = stations[sIdx];
    const ring = perimPts[sIdx];
    const cy = (evalBoardDeckY(sl, 0) + evalBoardBottomY(sl, 0)) * 0.5;
    const center = [0, cy, sl.z + zSign * (zSign > 0 ? 0.012 : 0.014)];
    const cn = [0, 0.08, zSign];
    const base = pos.length / 3;
    pos.push(center[0], center[1], center[2]);
    norm.push(cn[0], cn[1], cn[2]);
    col.push(tint[0], tint[1], tint[2]);
    for (let p = 0; p < P; p++) {
      const pt = ring[p];
      const rn = normalize3((pt[0] / Math.max(sl.w, 0.01)) * 0.45, (pt[1] - cy) * 3.0, zSign);
      pos.push(pt[0], pt[1], pt[2]);
      norm.push(rn[0], rn[1], rn[2]);
      col.push(tint[0], tint[1], tint[2]);
    }
    for (let p = 0; p < P; p++) {
      const next = (p + 1) % P;
      if (zSign > 0) {
        idx.push(base, base + 1 + next, base + 1 + p);
      } else {
        idx.push(base, base + 1 + p, base + 1 + next);
      }
    }
  };
  capRing(0, 1, pal.rail);
  capRing(stations.length - 1, -1, pal.rail);

  // 5. Sculpted 3D fiberglass rear thruster fins (center + canted twin side fins)
  const finColor = [0.13, 0.15, 0.18];
  const finEdge = pal.pinline || [0.22, 0.24, 0.28];
  const addThrusterFin = (xBase, zLead, zTrail, depth, cantRad) => {
    const scX = Math.sin(cantRad);
    const scY = Math.cos(cantRad);
    const zMid = (zLead + zTrail) * 0.5;
    const slRef = stations.reduce((best, st) => (Math.abs(st.z - zMid) < Math.abs(best.z - zMid) ? st : best), stations[1]);
    const yHull = evalBoardBottomY(slRef, clamp(xBase / Math.max(slRef.w, 0.05), -0.9, 0.9)) + 0.008;
    const thick = 0.011;
    const tipX = xBase + scX * depth;
    const tipY = yHull - scY * depth;
    const zTip = zTrail + 0.045;
    const zLeadMid = lerp(zLead, zTip, 0.48);
    const yLeadMid = lerp(yHull, tipY, 0.50);
    const xLeadMid = lerp(xBase, tipX, 0.50);
    const zTrailMid = lerp(zTrail, zTip + 0.015, 0.52);
    const yTrailMid = lerp(yHull, tipY, 0.48);
    const xTrailMid = lerp(xBase, tipX, 0.48);

    // Build closed left/right foil faces + rounded leading/trailing strip
    const l0 = [xBase - thick * 0.5, yHull, zLead];
    const l1 = [xBase - thick * 0.4, yHull, zTrail];
    const l2 = [xTrailMid - thick * 0.28, yTrailMid, zTrailMid];
    const l3 = [tipX - thick * 0.12, tipY, zTip];
    const l4 = [xLeadMid - thick * 0.30, yLeadMid, zLeadMid];

    const r0 = [xBase + thick * 0.5, yHull, zLead];
    const r1 = [xBase + thick * 0.4, yHull, zTrail];
    const r2 = [xTrailMid + thick * 0.28, yTrailMid, zTrailMid];
    const r3 = [tipX + thick * 0.12, tipY, zTip];
    const r4 = [xLeadMid + thick * 0.30, yLeadMid, zLeadMid];

    const nL = normalize3(-scY, -scX, 0);
    const nR = normalize3(scY, scX, 0);
    pushQuad(pos, norm, col, idx, l0, l4, l2, l1, nL, nL, nL, nL, finColor, finColor, finColor, finColor);
    pushQuad(pos, norm, col, idx, l4, l3, l2, l4, nL, nL, nL, nL, finColor, finColor, finColor, finColor);
    pushQuad(pos, norm, col, idx, r1, r2, r4, r0, nR, nR, nR, nR, finColor, finColor, finColor, finColor);
    pushQuad(pos, norm, col, idx, r4, r2, r3, r4, nR, nR, nR, nR, finColor, finColor, finColor, finColor);

    const nLead = normalize3(0, -0.45, -0.89);
    const nTrail = normalize3(0, -0.25, 0.97);
    pushQuad(pos, norm, col, idx, l0, r0, r4, l4, nLead, nLead, nLead, nLead, finEdge, finEdge, finEdge, finEdge);
    pushQuad(pos, norm, col, idx, l4, r4, r3, l3, nLead, nLead, nLead, nLead, finEdge, finEdge, finEdge, finEdge);
    pushQuad(pos, norm, col, idx, r1, l1, l2, r2, nTrail, nTrail, nTrail, nTrail, finEdge, finEdge, finEdge, finEdge);
    pushQuad(pos, norm, col, idx, r2, l2, l3, r3, nTrail, nTrail, nTrail, nTrail, finEdge, finEdge, finEdge, finEdge);
  };
  addThrusterFin(0.0, 0.26, 0.44, 0.115, 0.0);
  addThrusterFin(-0.165, 0.06, 0.24, 0.105, -0.087);
  addThrusterFin(0.165, 0.06, 0.24, 0.105, 0.087);

  return createMeshVAO(gl, pos, norm, col, idx);
}

// =========================================================================
// 2. Seabed-Anchored Organic Coastal Rocks (-9.0m skirts, 30x13 res)
//    { sea_stack, boulder_shelf, reef_cluster, sea_arch }
// =========================================================================

function basaltColorAt(yNorm, yWorld, ang, seed, isFlatTop) {
  const strata = 0.5 + 0.5 * Math.sin(yWorld * 2.8 + noise2(ang * 2.0 + seed, yWorld * 0.9) * 3.2);
  const subTint = [0.14, 0.16, 0.15];
  const wetBasalt = [0.22, 0.21, 0.20];
  const midBasalt = lerpColor([0.30, 0.28, 0.25], [0.39, 0.35, 0.30], strata);
  const mossTop = [0.26, 0.33, 0.21];
  const lichen = [0.38, 0.39, 0.32];

  let c;
  if (yWorld < -1.0) {
    c = lerpColor(subTint, wetBasalt, smoothstep(-7.5, -1.0, yWorld));
  } else if (yWorld < 0.95) {
    c = lerpColor(wetBasalt, midBasalt, smoothstep(-1.0, 0.95, yWorld));
  } else {
    c = midBasalt;
  }

  const vegNoise = fbm2(Math.cos(ang) * 2.4 + seed, Math.sin(ang) * 2.4 + yNorm * 3.0, 3);
  if (yWorld > 1.0 && (isFlatTop || yNorm > 0.72)) {
    const mossMix = smoothstep(0.35, 0.75, vegNoise) * smoothstep(1.0, 2.2, yWorld);
    c = lerpColor(c, mossNoiseColor(vegNoise, mossTop, lichen), mossMix * (isFlatTop ? 0.65 : 0.42));
  }

  const shade = 0.86 + 0.22 * yNorm + 0.08 * Math.cos(ang * 3.0 + seed);
  return [c[0] * shade, c[1] * shade, c[2] * shade];
}

function mossNoiseColor(v, moss, lichen) {
  return lerpColor(moss, lichen, smoothstep(0.55, 0.85, v));
}

function appendOrganicRockColumn(pos, col, idx, {
  offsetX = 0,
  offsetZ = 0,
  height = 3.2,
  baseR = 1.4,
  scaleX = 1.0,
  scaleZ = 1.0,
  tiltX = 0,
  tiltZ = 0,
  flatTop = 0.0,
  undercut = 0.06,
  seed = 1.0,
  segs = 30
}) {
  const baseIdx = pos.length / 3;

  // Deep anchored coastal rings plunging continuously from seabed (-14.0m) through intertidal notch to peak.
  const yNotch = Math.min(0.36, height * 0.16);
  const ringProfile = [
    { y: -14.0, rMul: 1.65, shelf: 0.0 },
    { y: -9.0, rMul: 1.48, shelf: 0.0 },
    { y: -6.2, rMul: 1.32, shelf: 0.0 },
    { y: -3.6, rMul: 1.15, shelf: 0.02 },
    { y: -1.6, rMul: 1.03, shelf: 0.0 },
    { y: -0.35, rMul: 0.96, shelf: -undercut * 0.6 },
    { y: yNotch, rMul: 0.92, shelf: -undercut },                   // wave-cut intertidal surge notch
    { y: Math.max(yNotch + 0.08, height * 0.28), rMul: 0.96, shelf: 0.08 }, // coastal strata ledge
    { y: height * 0.43, rMul: 0.81, shelf: 0.05 },
    { y: height * 0.58, rMul: 0.67 + flatTop * 0.14, shelf: 0.06 },
    { y: height * 0.72, rMul: 0.52 + flatTop * 0.22, shelf: 0.03 },
    { y: height * 0.85, rMul: 0.37 + flatTop * 0.28, shelf: 0.04 },
    { y: height * 0.95, rMul: 0.21 + flatTop * 0.30, shelf: 0.0 },
    { y: height, rMul: 0.06 + flatTop * 0.24, shelf: 0.0 }
  ];

  for (let r = 0; r < ringProfile.length; r++) {
    const rp = ringProfile[r];
    const t = r / (ringProfile.length - 1);
    const strataStep = 1.0 + rp.shelf + 0.045 * Math.sin(rp.y * 3.1 + seed * 1.7);

    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const crag = fbm2(ca * 1.85 + seed * 1.3 + r * 0.14, sa * 1.85 - seed * 0.9 + rp.y * 0.22, 4);
      const jag =
        0.78 +
        0.28 * crag +
        0.13 * Math.sin(ang * 3.0 + r * 0.55 + seed) +
        0.08 * Math.cos(ang * 5.0 - r * 0.70 + seed * 1.4) +
        0.045 * Math.sin(ang * 8.0 + r * 0.95 + seed * 0.6);

      const rad = baseR * rp.rMul * strataStep * jag;
      const px = offsetX + ca * rad * scaleX + tiltX * t;
      const py = rp.y + (r === 0 ? 0 : (0.045 * Math.sin(ang * 4.0 + seed) + 0.06 * (crag - 0.5)) * (r >= 10 ? 0.5 : Math.min(0.65, height * 0.25)));
      const pz = offsetZ + sa * rad * scaleZ + tiltZ * t;
      pos.push(px, py, pz);

      const c = basaltColorAt(t, py, ang, seed, flatTop > 0.25 && r >= 10);
      col.push(c[0], c[1], c[2]);
    }
  }

  for (let r = 0; r < ringProfile.length - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      const a = baseIdx + r * segs + s;
      const b = baseIdx + r * segs + next;
      const c = baseIdx + (r + 1) * segs + s;
      const d = baseIdx + (r + 1) * segs + next;
      idx.push(a, c, b, b, c, d);
    }
  }

  // Watertight craggy cap at peak so overhead views never reveal an open hole
  const topRingStart = baseIdx + (ringProfile.length - 1) * segs;
  const topCenterIdx = pos.length / 3;
  pos.push(offsetX + tiltX, height + (flatTop > 0.2 ? 0.04 : 0.12), offsetZ + tiltZ);
  const topCol = basaltColorAt(1.0, height, 0, seed, flatTop > 0.2);
  col.push(topCol[0], topCol[1], topCol[2]);
  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    idx.push(topCenterIdx, topRingStart + next, topRingStart + s);
  }
}

export function buildAnchoredRockMeshes(gl) {
  function buildRock(pos, col, idx, origins = [0]) {
    const mesh = createMeshVAO(gl, pos, computeSmoothNormals(pos, idx), col, idx);
    mesh.surfProfiles = origins.map(x => buildSurfProfile(pos, idx, x));
    return mesh;
  }

  // 1. Hero volcanic sea stack
  const sea_stack = (() => {
    const pos = [], col = [], idx = [];
    appendOrganicRockColumn(pos, col, idx, { offsetX: 0.0, offsetZ: 0.0, height: 3.30, baseR: 1.38, scaleX: 1.05, scaleZ: 0.94, tiltX: 0.22, tiltZ: -0.10, undercut: 0.09, seed: 1.2 });
    appendOrganicRockColumn(pos, col, idx, { offsetX: -1.02, offsetZ: 0.34, height: 2.15, baseR: 0.95, scaleX: 0.96, scaleZ: 1.08, tiltX: -0.24, tiltZ: 0.12, undercut: 0.07, seed: 4.1 });
    appendOrganicRockColumn(pos, col, idx, { offsetX: 0.94, offsetZ: -0.28, height: 1.68, baseR: 0.84, scaleX: 1.04, scaleZ: 0.92, tiltX: 0.18, tiltZ: 0.20, undercut: 0.06, seed: 6.7 });
    appendOrganicRockColumn(pos, col, idx, { offsetX: 0.22, offsetZ: 0.82, height: 0.82, baseR: 0.72, scaleX: 1.15, scaleZ: 0.85, flatTop: 0.45, seed: 9.3, segs: 22 });
    return buildRock(pos, col, idx);
  })();

  // 2. Stepped coastal boulder shelf / basalt mesa
  const boulder_shelf = (() => {
    const pos = [], col = [], idx = [];
    appendOrganicRockColumn(pos, col, idx, { offsetX: 0.08, offsetZ: 0.0, height: 2.22, baseR: 1.72, scaleX: 1.22, scaleZ: 0.88, tiltX: 0.38, tiltZ: -0.06, flatTop: 0.72, undercut: 0.10, seed: 2.8 });
    appendOrganicRockColumn(pos, col, idx, { offsetX: -1.35, offsetZ: 0.18, height: 1.22, baseR: 1.08, scaleX: 1.08, scaleZ: 0.92, tiltX: -0.15, flatTop: 0.65, undercut: 0.08, seed: 5.5, segs: 24 });
    appendOrganicRockColumn(pos, col, idx, { offsetX: 1.22, offsetZ: -0.22, height: 0.94, baseR: 0.88, scaleX: 1.18, scaleZ: 0.82, flatTop: 0.52, seed: 8.1, segs: 24 });
    return buildRock(pos, col, idx);
  })();

  // 3. Barrier reef cluster
  const reef_cluster = (() => {
    const pos = [], col = [], idx = [];
    appendOrganicRockColumn(pos, col, idx, { offsetX: -1.24, offsetZ: 0.24, height: 1.48, baseR: 1.02, scaleX: 1.08, scaleZ: 0.94, tiltX: -0.28, undercut: 0.06, seed: 2.4 });
    appendOrganicRockColumn(pos, col, idx, { offsetX: 0.08, offsetZ: -0.34, height: 1.84, baseR: 1.16, scaleX: 0.96, scaleZ: 1.06, tiltZ: 0.22, undercut: 0.08, seed: 5.1 });
    appendOrganicRockColumn(pos, col, idx, { offsetX: 1.28, offsetZ: 0.16, height: 1.36, baseR: 0.94, scaleX: 1.04, scaleZ: 0.95, tiltX: 0.24, undercut: 0.07, seed: 8.7 });
    appendOrganicRockColumn(pos, col, idx, { offsetX: -0.38, offsetZ: 0.72, height: 0.86, baseR: 0.76, scaleX: 1.15, scaleZ: 0.92, flatTop: 0.42, seed: 11.4, segs: 22 });
    return buildRock(pos, col, idx);
  })();

  // 4. Massive eroded coastal sea arch with thick -9.0m anchored pillars
  const sea_arch = (() => {
    const pos = [], col = [], idx = [];
    // Left & right thick cliff pillars anchored at -9.0m, centered at ±2.7m (matches collision halfSpan)
    appendOrganicRockColumn(pos, col, idx, { offsetX: -2.72, offsetZ: 0.0, height: 2.75, baseR: 0.96, scaleX: 0.98, scaleZ: 1.38, tiltX: 0.34, flatTop: 0.38, undercut: 0.09, seed: 3.1 });
    appendOrganicRockColumn(pos, col, idx, { offsetX: 2.72, offsetZ: 0.0, height: 2.82, baseR: 0.96, scaleX: 0.98, scaleZ: 1.36, tiltX: -0.34, flatTop: 0.40, undercut: 0.09, seed: 7.4 });
    // Outer wave-break buttress shelves flanking the pillars
    appendOrganicRockColumn(pos, col, idx, { offsetX: -3.38, offsetZ: 0.18, height: 1.42, baseR: 0.74, scaleX: 1.05, scaleZ: 1.15, flatTop: 0.55, seed: 12.2, segs: 22 });
    appendOrganicRockColumn(pos, col, idx, { offsetX: 3.35, offsetZ: -0.14, height: 1.56, baseR: 0.78, scaleX: 1.05, scaleZ: 1.12, flatTop: 0.50, seed: 14.9, segs: 22 });

    // Thick craggy eroded limestone/basalt bridge arch spanning between pillars (clean 3.0m underside clearance!)
    const archBase = pos.length / 3;
    const archSegs = 28;
    const tubeSegs = 20;
    const spanX = 2.68;

    for (let i = 0; i <= archSegs; i++) {
      const s = i / archSegs; // 0 (right pillar) -> 1 (left pillar)
      const u = s * Math.PI;
      const archSin = Math.sin(u);
      const archCos = Math.cos(u);
      // Flatter eroded bridge crown, steep haunches dipping cleanly into the two pillars
      const cx = archCos * spanX;
      const cy = 0.65 + Math.pow(archSin, 0.76) * 2.95;

      // Tangent along arch curve (increasing u)
      const du = 0.01;
      const uNext = Math.min(Math.PI, u + du);
      const tx = Math.cos(uNext) * spanX - cx;
      const ty = 0.65 + Math.pow(Math.sin(uNext), 0.76) * 2.95 - cy;
      const [tnx, tny] = normalize3(-ty, tx, 0); // outward radial normal in XY plane

      // Thicker shoulders tapering into sturdy sculpted bridge keystone
      const rRadY = 0.76 + 0.34 * Math.pow(Math.abs(archCos), 1.6) + 0.14 * Math.sin(u * 4.0);
      const rRadZ = 1.05 + 0.38 * Math.pow(Math.abs(archCos), 1.4);

      for (let j = 0; j < tubeSegs; j++) {
        const v = (j / tubeSegs) * Math.PI * 2;
        const cv = Math.cos(v);
        const sv = Math.sin(v);
        const strata = 0.88 + 0.18 * fbm2(cx * 0.85 + cv * 1.4, cy * 1.2 + sv * 1.4 + 4.3, 4);
        const crag = 0.09 * Math.sin(u * 7.0 + v * 3.0) + 0.05 * Math.cos(u * 11.0 - v * 5.0);
        // Slightly flatten upper crown like natural weathered coastal caprock
        const crownFlat = (cv > 0.35 && archSin > 0.55) ? (1.0 - 0.18 * (cv - 0.35) * archSin) : 1.0;

        const px = cx + tnx * cv * rRadY * (strata + crag) * crownFlat;
        const py = cy + tny * cv * rRadY * (strata + crag) * crownFlat;
        const pz = sv * rRadZ * (strata + crag * 0.8);
        pos.push(px, py, pz);

        const c = basaltColorAt(0.55 + 0.45 * archSin, py, v, 5.7, cv > 0.45 && archSin > 0.48);
        col.push(c[0], c[1], c[2]);
      }
    }

    // Outward CCW winding along arch curve u (0 -> pi, tangent -X at crown) & v (tangent +Z at bottom):
    // (b - a) x (c - a) = (+Z) x (-X) = (-Y) on bottom, (+Y) on top!
    for (let i = 0; i < archSegs; i++) {
      for (let j = 0; j < tubeSegs; j++) {
        const n = (j + 1) % tubeSegs;
        const a = archBase + i * tubeSegs + j;
        const b = archBase + i * tubeSegs + n;
        const c = archBase + (i + 1) * tubeSegs + j;
        const d = archBase + (i + 1) * tubeSegs + n;
        idx.push(a, b, c, b, d, c);
      }
    }

    return buildRock(pos, col, idx, [-2.72, 2.72]);
  })();

  return { sea_stack, boulder_shelf, reef_cluster, sea_arch };
}

// =========================================================================
// 3. Distant Volcanic Tropical Horizon Islands (5 majestic landmasses)
//    Placed at radius 245m-310m, -105°..+105° forward arc, peaks 18m-46m
// =========================================================================

export function buildHorizonIslandsMesh(gl) {
  const pos = [];
  const col = [];
  const idx = [];

  // 4 low, wide, natural rolling coastal island headlands (6:1–10:1 wide-to-tall, ZERO pointy green cones!)
  const islands = [
    // Far-west long misty headland
    { angleDeg: -74, dist: 305, len: 185, depth: 82, peakH: 17, rotOffset: 0.16, seed: 1.4, secondPeak: { u: -0.46, h: 0.78, w: 0.44 } },
    // Left sweeping coastal island chain (low rolling volcanic ridge)
    { angleDeg: -42, dist: 292, len: 190, depth: 86, peakH: 21, rotOffset: 0.10, seed: 4.8, secondPeak: { u: 0.42, h: 0.82, w: 0.46 } },
    // Distant low far-horizon islet off-center
    { angleDeg: -14, dist: 332, len: 115, depth: 56, peakH: 10.5, rotOffset: -0.04, seed: 7.9, secondPeak: { u: 0.36, h: 0.68, w: 0.45 } },
    // Right sweeping coastal volcanic ridge
    { angleDeg: 44, dist: 298, len: 195, depth: 84, peakH: 19.5, rotOffset: -0.14, seed: 11.2, secondPeak: { u: -0.40, h: 0.76, w: 0.48 } }
  ];

  const angSegs = 48;
  const radRings = 16;

  for (const isl of islands) {
    const baseIdx = pos.length / 3;
    const theta = (isl.angleDeg * Math.PI) / 180;
    const cx = Math.sin(theta) * isl.dist;
    const cz = -Math.cos(theta) * isl.dist;
    const yaw = -theta + isl.rotOffset;
    const cyaw = Math.cos(yaw);
    const syaw = Math.sin(yaw);

    const halfLen = isl.len * 0.5;
    const halfDep = isl.depth * 0.5;

    const evalIslandY = (lx, lz, ca, sa, rt) => {
      const uLen = clamp(lx / Math.max(halfLen, 1), -1.5, 1.5);
      const vDep = clamp(lz / Math.max(halfDep, 1), -1.5, 1.5);

      // Broad, gentle multi-shoulder rolling volcanic ridges (never a sharp central needle cone!)
      const dMain = Math.hypot((uLen + 0.18) * 0.85, vDep * 1.15);
      const peakMain = Math.exp(-dMain * dMain * 1.55);

      const sp = isl.secondPeak;
      const dSec = Math.hypot((uLen - sp.u) / Math.max(sp.w, 0.24), vDep * 1.18);
      const peakSec = Math.exp(-dSec * dSec * 1.45) * sp.h;

      const dThird = Math.hypot((uLen + 0.56) * 1.15, vDep * 1.25);
      const peakThird = Math.exp(-dThird * dThird * 1.75) * 0.52;

      const flute = ridged2(ca * 2.8 + isl.seed * 1.1, sa * 2.8 + rt * 1.4 - isl.seed, 3);
      const crag = fbm2(lx * 0.032 + isl.seed, lz * 0.032 - isl.seed, 3);
      const ridgeRelief = clamp(0.68 + 0.22 * flute + 0.14 * crag, 0.58, 1.0);

      const baseShape = Math.max(peakMain, Math.max(peakSec, peakThird));
      if (rt > 0.90) {
        const subT = smoothstep(0.90, 1.0, rt);
        const shoreY = Math.max(0.0, (baseShape * ridgeRelief - 0.12) * isl.peakH * 0.30);
        return lerp(shoreY, -6.5, subT);
      }
      const elevRaw = clamp(baseShape * ridgeRelief * (1.0 - Math.pow(rt / 0.96, 2.6)), 0, 1);
      return Math.pow(elevRaw, 0.78) * isl.peakH - (rt > 0.80 ? smoothstep(0.80, 0.94, rt) * 2.0 : 0);
    };

    for (let r = 0; r < radRings; r++) {
      const rt = r / (radRings - 1);
      const radCurve = lerp(0.045, 1.0, Math.pow(rt, 0.90));

      for (let s = 0; s < angSegs; s++) {
        const ang = (s / angSegs) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);

        const coastWarp =
          0.86 +
          0.20 * fbm2(ca * 1.6 + isl.seed, sa * 1.6 - isl.seed * 0.7, 3) +
          0.10 * Math.sin(ang * 3.0 + isl.seed);

        const lx = ca * halfLen * radCurve * coastWarp;
        const lz = sa * halfDep * radCurve * coastWarp;
        const y = evalIslandY(lx, lz, ca, sa, rt);

        const wx = cx + lx * cyaw - lz * syaw;
        const wz = cz + lx * syaw + lz * cyaw;
        pos.push(wx, y, wz);

        // Muted atmospheric coastal palette (slate-olive vegetation + coastal limestone/basalt cliffs + pale cove sand)
        const flute = ridged2(ca * 2.8 + isl.seed * 1.1, sa * 2.8 + rt * 1.4 - isl.seed, 3);
        const crag = fbm2(lx * 0.032 + isl.seed, lz * 0.032 - isl.seed, 3);
        const hNorm = clamp(y / isl.peakH, 0, 1);
        const coveMask = smoothstep(0.32, 0.70, fbm2(ang * 2.4 + isl.seed, 3.1, 2));

        const deepBasalt = [0.16, 0.19, 0.21];
        const dryCliff = [0.30, 0.29, 0.27];
        const sandCove = [0.68, 0.63, 0.52];
        const mutedOlive = [0.16, 0.23, 0.19];
        const sunlitSlope = [0.22, 0.28, 0.22];
        const ridgeRock = [0.28, 0.30, 0.31];

        let c;
        if (y < -0.3) {
          c = deepBasalt;
        } else if (y < 1.8) {
          c = lerpColor(deepBasalt, lerpColor(dryCliff, sandCove, coveMask * 0.75), smoothstep(-0.3, 1.4, y));
        } else if (y < 5.5) {
          c = lerpColor(dryCliff, mutedOlive, smoothstep(2.0, 5.4, y));
        } else {
          const ridgeSun = smoothstep(0.30, 0.78, flute * 0.65 + crag * 0.35);
          c = lerpColor(mutedOlive, sunlitSlope, ridgeSun);
          c = lerpColor(c, ridgeRock, smoothstep(0.68, 0.96, hNorm) * 0.55);
        }

        col.push(c[0], c[1], c[2]);
      }
    }

    for (let r = 0; r < radRings - 1; r++) {
      for (let s = 0; s < angSegs; s++) {
        const next = (s + 1) % angSegs;
        const a = baseIdx + r * angSegs + s;
        const b = baseIdx + r * angSegs + next;
        const c = baseIdx + (r + 1) * angSegs + s;
        const d = baseIdx + (r + 1) * angSegs + next;
        idx.push(a, b, c, b, d, c);
      }
    }

    const apexIdx = pos.length / 3;
    const apexY = evalIslandY(0, 0, 1, 0, 0);
    pos.push(cx, apexY, cz);
    col.push(0.24, 0.28, 0.26);
    for (let s = 0; s < angSegs; s++) {
      const next = (s + 1) % angSegs;
      idx.push(apexIdx, baseIdx + next, baseIdx + s);
    }
  }

  const norm = computeSmoothNormals(pos, idx);
  return createMeshVAO(gl, pos, norm, col, idx);
}

// =========================================================================
// 4. Photorealistic Twin Weathered Maritime Channel Buoys (±2.4m apart)
//    Port (left) emerald green can-buoy | Starboard (right) signal red nun-buoy
// =========================================================================

function appendMaritimeBuoy(pos, norm, col, idx, cx, isPort) {
  const hullPaint = isPort ? [0.10, 0.42, 0.25] : [0.72, 0.16, 0.12];
  const hullWeath = isPort ? [0.14, 0.48, 0.30] : [0.64, 0.20, 0.14];
  const towerPaint = isPort ? [0.13, 0.44, 0.28] : [0.74, 0.19, 0.14];
  const darkIron = [0.18, 0.19, 0.20];
  const rustTrim = [0.34, 0.18, 0.12];
  const saltBand = [0.85, 0.86, 0.82];
  const fouledBase = [0.11, 0.14, 0.11];
  const amberGlass = [1.0, 0.80, 0.32];
  const beaconCap = [0.22, 0.22, 0.24];
  const flagBase = [0.92, 0.90, 0.84];
  const flagStripe = isPort ? [0.10, 0.46, 0.27] : [0.78, 0.16, 0.12];

  const segs = 20;

  // 1. Submerged weighted counter-ballast skirt (down to -1.85m so buoy stays seated in troughs)
  appendTaperedCylinder(pos, norm, col, idx, cx, -1.85, -0.36, 0, 0.30, 0.56, segs, fouledBase, fouledBase, false, true);

  // 2. Lower hull wet marine-growth band (-0.36 .. +0.06)
  appendTaperedCylinder(pos, norm, col, idx, cx, -0.36, 0.06, 0, 0.56, 0.58, segs, fouledBase, [0.18, 0.20, 0.18], false, false);

  // 3. Crisp white salt-crust & seafoam waterline ring (+0.06 .. +0.25)
  appendTaperedCylinder(pos, norm, col, idx, cx, 0.06, 0.25, 0, 0.585, 0.585, segs, saltBand, [0.78, 0.80, 0.76], false, false);

  // 4. Heavy painted cylindrical steel float drum (+0.25 .. +0.74)
  appendTaperedCylinder(pos, norm, col, idx, cx, 0.25, 0.74, 0, 0.58, 0.57, segs, hullWeath, hullPaint, true, false);

  // 5. Rubber/steel rubbing-strake fender belt ringing midsection
  appendTorus(pos, norm, col, idx, cx, 0.48, 0, 0.59, 0.048, segs, 8, () => darkIron);
  // Subtle rust-weathered rim lip at top of drum
  appendTorus(pos, norm, col, idx, cx, 0.74, 0, 0.56, 0.032, segs, 7, (u) => (Math.sin(u * 5.0) > 0.35 ? rustTrim : darkIron));

  // 6. Tapered conical deck crown (+0.74 .. +1.06)
  appendTaperedCylinder(pos, norm, col, idx, cx, 0.74, 1.06, 0, 0.54, 0.39, segs, hullPaint, hullWeath, true, false);

  // 4 bolted lifting-eye lugs on deck edge
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const lx = cx + Math.cos(a) * 0.46;
    const lz = Math.sin(a) * 0.46;
    appendBox(pos, norm, col, idx, lx, 0.86, lz, 0.06, 0.14, 0.10, rustTrim, 0, -a, 0);
  }

  // 7. Open 4-leg weathered steel lattice tower (+1.04 .. +2.90)
  const y0 = 1.04, y1 = 1.66, y2 = 2.28, y3 = 2.90;
  const r0 = 0.36, r1 = 0.29, r2 = 0.23, r3 = 0.175;
  const cornerAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];

  const ptAt = (ang, rad, y) => [cx + Math.cos(ang) * rad, y, Math.sin(ang) * rad];

  // Vertical corner legs + horizontal ring frames + X cross-bracing struts
  for (let i = 0; i < 4; i++) {
    const a = cornerAngles[i];
    const b = cornerAngles[(i + 1) % 4];
    const pA0 = ptAt(a, r0, y0), pA3 = ptAt(a, r3, y3);
    appendTubeSegment(pos, norm, col, idx, pA0, pA3, 0.030, 0.024, 6, towerPaint);

    // Horizontal rings at mid levels
    appendTubeSegment(pos, norm, col, idx, ptAt(a, r1, y1), ptAt(b, r1, y1), 0.020, 0.020, 6, towerPaint);
    appendTubeSegment(pos, norm, col, idx, ptAt(a, r2, y2), ptAt(b, r2, y2), 0.018, 0.018, 6, towerPaint);

    // Diagonal cross-braces on lower & mid bays
    appendTubeSegment(pos, norm, col, idx, ptAt(a, r0, y0), ptAt(b, r1, y1), 0.015, 0.015, 5, i % 2 === 0 ? towerPaint : rustTrim);
    appendTubeSegment(pos, norm, col, idx, ptAt(b, r0, y0), ptAt(a, r1, y1), 0.015, 0.015, 5, towerPaint);
    appendTubeSegment(pos, norm, col, idx, ptAt(a, r1, y1), ptAt(b, r2, y2), 0.014, 0.014, 5, towerPaint);
    appendTubeSegment(pos, norm, col, idx, ptAt(b, r1, y1), ptAt(a, r2, y2), 0.014, 0.014, 5, towerPaint);
    appendTubeSegment(pos, norm, col, idx, ptAt(a, r2, y2), ptAt(b, r3, y3), 0.013, 0.013, 5, towerPaint);
  }

  // Daymark collar (green can band on port, red conical nun collar on starboard)
  if (isPort) {
    appendTaperedCylinder(pos, norm, col, idx, cx, 2.34, 2.74, 0, 0.24, 0.24, 12, hullPaint, hullWeath, true, true);
  } else {
    appendTaperedCylinder(pos, norm, col, idx, cx, 2.34, 2.78, 0, 0.27, 0.14, 12, hullPaint, hullWeath, true, true);
  }

  // 8. Circular service platform + solar-amber Fresnel lantern dome (+2.90 .. +3.32)
  appendTaperedCylinder(pos, norm, col, idx, cx, 2.88, 2.96, 0, 0.255, 0.255, 16, darkIron, darkIron, true, true);
  appendTaperedCylinder(pos, norm, col, idx, cx, 2.96, 3.07, 0, 0.135, 0.13, 14, beaconCap, beaconCap, false, false);
  // Warm glowing solar-amber lantern lens
  appendTaperedCylinder(pos, norm, col, idx, cx, 3.07, 3.24, 0, 0.115, 0.105, 14, [1.0, 0.70, 0.24], amberGlass, true, false);
  // Thin lantern guard cage cap + bird spike finial
  appendTaperedCylinder(pos, norm, col, idx, cx, 3.24, 3.31, 0, 0.125, 0.055, 14, beaconCap, beaconCap, true, false);
  appendTaperedCylinder(pos, norm, col, idx, cx, 3.31, 3.44, 0, 0.012, 0.004, 6, darkIron, darkIron, true, false);

  // 9. Fluttering nautical signal pennant flag on side mast (leeward breeze curve)
  const mastDir = isPort ? 1 : -1;
  const mx = cx + mastDir * 0.21;
  appendTubeSegment(pos, norm, col, idx, [mx, 2.26, 0.05], [mx, 3.16, 0.05], 0.014, 0.010, 6, darkIron);

  const flagSegs = 6;
  const flagLen = 0.72 * mastDir;
  const fTopBase = 3.10;
  const fBotBase = 2.66;
  for (let i = 0; i < flagSegs; i++) {
    const t0 = i / flagSegs;
    const t1 = (i + 1) / flagSegs;
    const wave0 = Math.sin(t0 * Math.PI * 1.9 + (isPort ? 0.3 : 1.4)) * 0.075 * t0;
    const wave1 = Math.sin(t1 * Math.PI * 1.9 + (isPort ? 0.3 : 1.4)) * 0.075 * t1;
    const h0 = lerp(fBotBase, fTopBase - 0.12, t0 * 0.55);
    const h1 = lerp(fBotBase, fTopBase - 0.12, t1 * 0.55);
    const top0 = lerp(fTopBase, fTopBase - 0.20, t0);
    const top1 = lerp(fTopBase, fTopBase - 0.20, t1);
    const x0 = mx + flagLen * t0;
    const x1 = mx + flagLen * t1;
    const z0 = 0.05 + wave0;
    const z1 = 0.05 + wave1;

    const cFlag = (i === 0 || i === 1 || i === 4) ? flagStripe : flagBase;
    const pBL = [x0, h0, z0];
    const pBR = [x1, h1, z1];
    const pTR = [x1, top1, z1];
    const pTL = [x0, top0, z0];
    pushDoubleSidedTri(pos, norm, col, idx, pBL, pBR, pTR, cFlag, cFlag, cFlag);
    pushDoubleSidedTri(pos, norm, col, idx, pBL, pTR, pTL, cFlag, cFlag, cFlag);
  }
}

export function buildBuoyGateMesh(gl) {
  const pos = [];
  const norm = [];
  const col = [];
  const idx = [];

  appendMaritimeBuoy(pos, norm, col, idx, -2.4, true);  // Port emerald-green buoy (left)
  appendMaritimeBuoy(pos, norm, col, idx, 2.4, false);  // Starboard signal-red buoy (right)

  return createMeshVAO(gl, pos, norm, col, idx);
}

// =========================================================================
// 5. Sleek Pacific Blue Marlin / Sailfish (14 slices, bill +1.65 to tail -1.35)
//    Nose along +Z so MESH_VS uFishBend flexes tail naturally in X!
// =========================================================================

export function buildMarlinMesh(gl) {
  // 14 hydrodynamic fuselage slices from sharp bill (+1.65) to caudal base (-1.06)
  const slices = [
    { z: 1.65, rx: 0.008, ry: 0.008, yo: 0.015, dorsal: [0.09, 0.11, 0.15], flank: [0.16, 0.18, 0.22], belly: [0.24, 0.26, 0.30], stripe: 0.0 },
    { z: 1.32, rx: 0.016, ry: 0.016, yo: 0.018, dorsal: [0.07, 0.11, 0.18], flank: [0.20, 0.24, 0.30], belly: [0.42, 0.45, 0.49], stripe: 0.0 },
    { z: 1.00, rx: 0.032, ry: 0.034, yo: 0.018, dorsal: [0.05, 0.12, 0.26], flank: [0.36, 0.44, 0.52], belly: [0.76, 0.80, 0.84], stripe: 0.0 },
    { z: 0.80, rx: 0.084, ry: 0.104, yo: 0.008, dorsal: [0.04, 0.13, 0.31], flank: [0.56, 0.65, 0.73], belly: [0.90, 0.92, 0.95], stripe: 0.0 },
    { z: 0.60, rx: 0.138, ry: 0.194, yo: 0.002, dorsal: [0.035, 0.135, 0.33], flank: [0.64, 0.72, 0.79], belly: [0.93, 0.95, 0.97], stripe: 0.2 },
    { z: 0.36, rx: 0.184, ry: 0.272, yo: 0.004, dorsal: [0.035, 0.145, 0.35], flank: [0.68, 0.75, 0.82], belly: [0.94, 0.96, 0.98], stripe: 1.0 },
    { z: 0.12, rx: 0.190, ry: 0.276, yo: 0.002, dorsal: [0.040, 0.155, 0.36], flank: [0.70, 0.77, 0.84], belly: [0.94, 0.96, 0.98], stripe: 0.15 },
    { z: -0.10, rx: 0.168, ry: 0.242, yo: 0.000, dorsal: [0.040, 0.150, 0.35], flank: [0.68, 0.75, 0.82], belly: [0.93, 0.95, 0.97], stripe: 0.95 },
    { z: -0.32, rx: 0.134, ry: 0.192, yo: 0.000, dorsal: [0.042, 0.145, 0.33], flank: [0.65, 0.73, 0.80], belly: [0.92, 0.94, 0.96], stripe: 0.25 },
    { z: -0.52, rx: 0.098, ry: 0.142, yo: 0.000, dorsal: [0.045, 0.140, 0.32], flank: [0.62, 0.70, 0.77], belly: [0.90, 0.92, 0.95], stripe: 0.85 },
    { z: -0.70, rx: 0.068, ry: 0.098, yo: 0.000, dorsal: [0.045, 0.130, 0.29], flank: [0.58, 0.66, 0.74], belly: [0.87, 0.90, 0.93], stripe: 0.2 },
    { z: -0.84, rx: 0.046, ry: 0.068, yo: 0.000, dorsal: [0.042, 0.120, 0.26], flank: [0.52, 0.60, 0.68], belly: [0.84, 0.87, 0.90], stripe: 0.0 },
    { z: -0.96, rx: 0.036, ry: 0.052, yo: 0.000, dorsal: [0.040, 0.105, 0.23], flank: [0.42, 0.50, 0.58], belly: [0.76, 0.80, 0.84], stripe: 0.0 },
    { z: -1.06, rx: 0.022, ry: 0.062, yo: 0.000, dorsal: [0.035, 0.092, 0.20], flank: [0.22, 0.29, 0.38], belly: [0.35, 0.42, 0.50], stripe: 0.0 }
  ];

  const segs = 16;
  const bodyPos = [];
  const bodyCol = [];
  const bodyIdx = [];

  for (let s = 0; s < slices.length; s++) {
    const sl = slices[s];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      // Compressed athletic fusiform cross-section (sharper dorsal ridge, broader muscular shoulder)
      const shoulderFlare = ca > 0 ? (1.0 - 0.14 * ca * ca) : (1.0 - 0.08 * ca * ca);
      const x = sa * sl.rx * shoulderFlare;
      const y = sl.yo + ca * sl.ry;
      bodyPos.push(x, y, sl.z);

      let c;
      if (ca >= 0) {
        // Upper lateral flank -> deep cobalt-indigo dorsal ridge
        c = lerpColor(sl.flank, sl.dorsal, Math.pow(ca, 0.72));
        // Subtle iridescent vertical pale-blue tiger bars on upper flank
        if (sl.stripe > 0.05 && ca > 0.08 && ca < 0.74) {
          const barCol = [0.48, 0.65, 0.82];
          c = lerpColor(c, barCol, sl.stripe * 0.42 * Math.sin(ca * Math.PI));
        }
      } else {
        // Lower silvery-chrome flank -> pearlescent white belly
        c = lerpColor(sl.flank, sl.belly, Math.pow(-ca, 0.65));
      }
      bodyCol.push(c[0], c[1], c[2]);
    }
  }

  // Forward-looking winding: Nose is +Z, Tail is -Z.
  // a=(s, i), b=(s, i+1), c=(s+1, i), d=(s+1, i+1).
  // At i=0 (top +Y): (b-a) = (+X), (c-a) = (-Z) -> (+X) x (-Z) = (+Y) outward!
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

  // Close bill tip & caudal base cleanly
  const tipCenter = bodyPos.length / 3;
  bodyPos.push(0, 0.015, 1.68);
  bodyCol.push(0.10, 0.12, 0.16);
  for (let i = 0; i < segs; i++) {
    bodyIdx.push(tipCenter, (i + 1) % segs, i);
  }
  const tailStart = (slices.length - 1) * segs;
  const tailCenter = bodyPos.length / 3;
  bodyPos.push(0, 0, -1.07);
  bodyCol.push(0.05, 0.11, 0.22);
  for (let i = 0; i < segs; i++) {
    bodyIdx.push(tailCenter, tailStart + i, tailStart + ((i + 1) % segs));
  }

  const bodyNorm = computeSmoothNormals(bodyPos, bodyIdx);

  // Combine smooth body + crisp independent-normal double-sided sculpted fins & eyes
  const pos = [...bodyPos];
  const norm = Array.from(bodyNorm);
  const col = [...bodyCol];
  const idx = [...bodyIdx];

  // Glossy dark marlin eyes on head flanks (left & right)
  for (const side of [-1, 1]) {
    const ex = side * 0.082;
    const ey = 0.036;
    const ez = 0.76;
    const eSegs = 10;
    const er = 0.022;
    const eBase = pos.length / 3;
    const ecNorm = normalize3(side, 0.15, 0.25);
    pos.push(ex + side * 0.008, ey, ez);
    norm.push(ecNorm[0], ecNorm[1], ecNorm[2]);
    col.push(0.03, 0.035, 0.045);
    for (let i = 0; i <= eSegs; i++) {
      const a = (i / eSegs) * Math.PI * 2;
      const en = normalize3(side, Math.cos(a) * 0.35, Math.sin(a) * 0.35);
      pos.push(ex, ey + Math.cos(a) * er, ez + Math.sin(a) * er);
      norm.push(en[0], en[1], en[2]);
      col.push(0.45, 0.42, 0.30); // subtle metallic gold eye ring
    }
    for (let i = 0; i < eSegs; i++) {
      if (side > 0) idx.push(eBase, eBase + 1 + i, eBase + 1 + i + 1);
      else idx.push(eBase, eBase + 1 + i + 1, eBase + 1 + i);
    }
  }

  // Tall dramatic swept dorsal sail fin (dark navy-indigo, realistic even in Storm!)
  const sailBase = [0.035, 0.09, 0.22];
  const sailTip = [0.055, 0.15, 0.33];
  const sailEdge = [0.028, 0.075, 0.17];
  const sailCols = [
    { zBase: 0.48, yBase: 0.22, zTop: 0.36, yTop: 0.62 },
    { zBase: 0.32, yBase: 0.26, zTop: 0.22, yTop: 0.72 },
    { zBase: 0.16, yBase: 0.27, zTop: 0.06, yTop: 0.64 },
    { zBase: -0.02, yBase: 0.24, zTop: -0.10, yTop: 0.50 },
    { zBase: -0.20, yBase: 0.20, zTop: -0.28, yTop: 0.38 },
    { zBase: -0.38, yBase: 0.16, zTop: -0.44, yTop: 0.26 },
    { zBase: -0.52, yBase: 0.12, zTop: -0.58, yTop: 0.16 }
  ];
  for (let i = 0; i < sailCols.length - 1; i++) {
    const a = sailCols[i];
    const b = sailCols[i + 1];
    const pBL = [0, a.yBase, a.zBase];
    const pBR = [0, b.yBase, b.zBase];
    const pTR = [0, b.yTop, b.zTop];
    const pTL = [0, a.yTop, a.zTop];
    const cTopA = i === 1 ? sailTip : sailEdge;
    const cTopB = i === 0 ? sailTip : sailEdge;
    pushDoubleSidedTri(pos, norm, col, idx, pBL, pBR, pTR, sailBase, sailBase, cTopB);
    pushDoubleSidedTri(pos, norm, col, idx, pBL, pTR, pTL, sailBase, cTopB, cTopA);
  }

  // Secondary rear dorsal finlet
  pushDoubleSidedTri(pos, norm, col, idx, [0, 0.085, -0.68], [0, 0.06, -0.84], [0, 0.165, -0.80], sailBase, sailBase, sailTip);

  // Swept sickle pectoral fins (left & right)
  for (const side of [-1, 1]) {
    const pRootF = [side * 0.165, -0.06, 0.44];
    const pRootR = [side * 0.145, -0.09, 0.20];
    const pMidF = [side * 0.42, -0.15, 0.26];
    const pMidR = [side * 0.34, -0.17, 0.08];
    const pTip = [side * 0.65, -0.22, -0.04];
    const cRoot = [0.07, 0.16, 0.32];
    const cTip = [0.30, 0.39, 0.48];
    pushDoubleSidedTri(pos, norm, col, idx, pRootF, pMidF, pMidR, cRoot, cRoot, cTip);
    pushDoubleSidedTri(pos, norm, col, idx, pRootF, pMidR, pRootR, cRoot, cTip, cRoot);
    pushDoubleSidedTri(pos, norm, col, idx, pMidF, pTip, pMidR, cRoot, cTip, cTip);
  }

  // Sleek ventral pelvic & anal fins
  for (const side of [-1, 1]) {
    pushDoubleSidedTri(
      pos, norm, col, idx,
      [side * 0.06, -0.17, 0.22],
      [side * 0.03, -0.15, 0.05],
      [side * 0.11, -0.34, -0.08],
      [0.74, 0.80, 0.86], [0.74, 0.80, 0.86], [0.38, 0.46, 0.56]
    );
  }
  pushDoubleSidedTri(pos, norm, col, idx, [0, -0.125, -0.50], [0, -0.07, -0.78], [0, -0.24, -0.72], [0.68, 0.76, 0.82], sailBase, sailEdge);

  // Deeply forked crescent caudal tail fin (sweeping gracefully to -1.35)
  const tailDark = [0.032, 0.085, 0.20];
  const tailMid = [0.055, 0.135, 0.29];
  const tailTipC = [0.03, 0.07, 0.16];
  const upperLobe = [
    [0, 0.015, -1.03], [0, 0.14, -1.10], [0, 0.30, -1.22], [0, 0.46, -1.35],
    [0, 0.24, -1.24], [0, 0.06, -1.13]
  ];
  pushDoubleSidedTri(pos, norm, col, idx, upperLobe[0], upperLobe[1], upperLobe[5], tailDark, tailMid, tailDark);
  pushDoubleSidedTri(pos, norm, col, idx, upperLobe[1], upperLobe[2], upperLobe[4], tailMid, tailMid, tailDark);
  pushDoubleSidedTri(pos, norm, col, idx, upperLobe[1], upperLobe[4], upperLobe[5], tailMid, tailDark, tailDark);
  pushDoubleSidedTri(pos, norm, col, idx, upperLobe[2], upperLobe[3], upperLobe[4], tailMid, tailTipC, tailDark);

  const lowerLobe = upperLobe.map(p => [p[0], -p[1], p[2]]);
  pushDoubleSidedTri(pos, norm, col, idx, lowerLobe[0], lowerLobe[5], lowerLobe[1], tailDark, tailDark, tailMid);
  pushDoubleSidedTri(pos, norm, col, idx, lowerLobe[1], lowerLobe[4], lowerLobe[2], tailMid, tailDark, tailMid);
  pushDoubleSidedTri(pos, norm, col, idx, lowerLobe[1], lowerLobe[5], lowerLobe[4], tailMid, tailDark, tailDark);
  pushDoubleSidedTri(pos, norm, col, idx, lowerLobe[2], lowerLobe[4], lowerLobe[3], tailMid, tailDark, tailTipC);

  return createMeshVAO(gl, pos, norm, col, idx);
}

// =========================================================================
// 6. Sun-Bleached Caribbean Cedar Pier (5.8m wide, 6 deep -11m pilings,
//    cross-bracing timbers, iron bolts/cleats, coiled rope bollards)
// =========================================================================

export const PIER_PILINGS = [
  [-2.25, -3.05],
  [2.25, -3.05],
  [-2.25, -5.65],
  [2.25, -5.65],
  [-2.35, -8.05],
  [2.35, -8.05]
];

export function buildPierMesh(gl) {
  const pos = [];
  const norm = [];
  const col = [];
  const idx = [];

  const ironCol = [0.16, 0.17, 0.19];
  const darkTimber = [0.42, 0.30, 0.20];
  const braceTimber = [0.48, 0.35, 0.23];
  const ropeCol = [0.80, 0.70, 0.50];
  const ropeDark = [0.68, 0.58, 0.40];

  // 1. 14 sun-bleached weathered coastal driftwood & cedar deck planks with organic variation
  const plankPalette = [
    [0.66, 0.56, 0.44], // weathered sandy driftwood
    [0.74, 0.58, 0.42], // warm bleached cedar
    [0.60, 0.46, 0.34]  // aged honey timber
  ];
  for (let i = 0; i < 14; i++) {
    const cz = -2.65 - i * 0.42;
    const base = plankPalette[(i * 2 + (i % 3)) % plankPalette.length];
    const v = 0.88 + 0.20 * Math.sin(i * 2.7 + 0.9);
    const warm = 0.95 + 0.10 * Math.cos(i * 1.9);
    const drift = (noise2(i * 3.1, 1.7) - 0.5);
    const yJit = drift * 0.014;
    const rX = (noise2(i * 2.4, 5.2) - 0.5) * 0.016;
    const rZ = (noise2(i * 1.9, 8.6) - 0.5) * 0.008;
    const plankCol = [base[0] * v * warm, base[1] * v, base[2] * v];
    appendBox(pos, norm, col, idx, 0, -0.08 + yJit, cz, 5.8, 0.16, 0.37, plankCol, rX, 0, rZ);

    // Subtle weathered brass/iron fasteners flush along deck stringer lines
    for (const bx of [-2.25, 2.25]) {
      for (const bzOff of [-0.11, 0.11]) {
        appendBox(pos, norm, col, idx, bx, 0.005 + yJit, cz + bzOff, 0.028, 0.010, 0.028, [0.30, 0.26, 0.22]);
      }
    }
  }

  // 2. Heavy continuous timber stringer beams + transverse piling cap beams underneath
  appendBox(pos, norm, col, idx, -2.25, -0.27, -5.55, 0.34, 0.26, 5.65, darkTimber);
  appendBox(pos, norm, col, idx, 2.25, -0.27, -5.55, 0.34, 0.26, 5.65, darkTimber);
  for (const cz of [-3.05, -5.65, -8.05]) {
    appendBox(pos, norm, col, idx, 0, -0.34, cz, 5.10, 0.24, 0.28, darkTimber);
  }

  // 3. 6 deep -11.0m grounded round timber pilings (wet fouled darkening down near waterline)
  for (const [px, pz] of PIER_PILINGS) {
    appendTaperedCylinder(pos, norm, col, idx, px, -11.1, -0.10, pz, 0.26, 0.24, 14, [0.22, 0.18, 0.14], [0.54, 0.40, 0.28], true, false);
    // Iron bolt plate straps attaching piling head to stringer beam
    appendBox(pos, norm, col, idx, px + (px < 0 ? -0.23 : 0.23), -0.34, pz, 0.05, 0.22, 0.22, ironCol);
  }

  // 4. Longitudinal & transverse diagonal X-cross-bracing timbers between pilings
  const addBrace = (pA, pB) => {
    appendTubeSegment(pos, norm, col, idx, pA, pB, 0.075, 0.075, 6, braceTimber);
    // Bolted iron gusset caps at both ends
    appendBox(pos, norm, col, idx, pA[0], pA[1], pA[2], 0.14, 0.14, 0.14, ironCol);
    appendBox(pos, norm, col, idx, pB[0], pB[1], pB[2], 0.14, 0.14, 0.14, ironCol);
  };

  for (const side of [-1, 1]) {
    const xFront = side * 2.25;
    const xRear = side * 2.35;
    addBrace([xFront, -0.58, -3.05], [xFront, -2.05, -5.65]);
    addBrace([xFront, -2.05, -3.05], [xFront, -0.58, -5.65]);
    addBrace([xFront, -0.58, -5.65], [xRear, -2.05, -8.05]);
    addBrace([xFront, -2.05, -5.65], [xRear, -0.58, -8.05]);
  }
  // Transverse X-brace tying the two outer seaward pilings together
  addBrace([-2.35, -0.62, -8.05], [2.35, -2.10, -8.05]);
  addBrace([2.35, -0.62, -8.05], [-2.35, -2.10, -8.05]);

  // 5. Far edge heavy timber curb + iron mooring cleats
  appendBox(pos, norm, col, idx, 0, 0.085, -8.36, 5.8, 0.17, 0.24, [0.64, 0.48, 0.33]);
  for (const clx of [-1.15, 1.15]) {
    appendBox(pos, norm, col, idx, clx, 0.18, -8.34, 0.22, 0.025, 0.12, ironCol);
    appendBox(pos, norm, col, idx, clx - 0.06, 0.22, -8.34, 0.045, 0.075, 0.045, ironCol);
    appendBox(pos, norm, col, idx, clx + 0.06, 0.22, -8.34, 0.045, 0.075, 0.045, ironCol);
    appendBox(pos, norm, col, idx, clx, 0.26, -8.34, 0.34, 0.04, 0.055, ironCol);
  }

  // 6. Twin weathered bollards with authentic multi-turn helical rope coils
  for (const bx of [-2.4, 2.4]) {
    appendTaperedCylinder(pos, norm, col, idx, bx, 0.0, 0.78, -7.85, 0.20, 0.185, 14, [0.50, 0.37, 0.25], [0.62, 0.46, 0.32], true, false);
    // 4 stacked coiled hemp rope wraps
    for (let w = 0; w < 4; w++) {
      const ry = 0.40 + w * 0.062;
      const rc = w % 2 === 0 ? ropeCol : ropeDark;
      appendTorus(pos, norm, col, idx, bx, ry, -7.85, 0.205, 0.032, 16, 7, () => rc);
    }
    // Weathered iron cap ring on top of bollard
    appendTorus(pos, norm, col, idx, bx, 0.75, -7.85, 0.175, 0.022, 14, 6, () => ironCol);
  }

  // 7. Neatly coiled spare mooring line resting on the cedar planks near the starboard bollard
  for (let coil = 0; coil < 4; coil++) {
    const rCoil = 0.14 + coil * 0.056;
    appendTorus(pos, norm, col, idx, 1.72, 0.028 + (coil === 0 ? 0.022 : 0), -7.12, rCoil, 0.028, 20, 7, () => (coil % 2 === 0 ? ropeCol : ropeDark));
  }

  return createMeshVAO(gl, pos, norm, col, idx);
}
