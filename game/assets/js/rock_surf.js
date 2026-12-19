// Wave contact on the seabed-anchored rocks. The same outline drives spray,
// ripple impulses and the ocean material. No changes to player hit volumes.
import { getWaveHeight, getWaveSlope } from './wave.js';

export const MAX_SURF_ZONES = 8;
export const SPOKES = 16; // packed four per vec4 in the ocean shader
export const ROCK_Y_SCALE = 1.15;
const TAU = Math.PI * 2;
const BOTTOM = -6;
const ROWS = 89; // -6 to +5 in mesh space, every 12.5 cm
const ROW_STEP = 0.125;
const SEA_LEVEL = (-BOTTOM / ROW_STEP) * SPOKES;
const clamp01 = v => Math.min(1, Math.max(0, v));

// Slice the procedural mesh once at load time. For each horizontal cut, keep
// the outermost intersection with each spoke. Each arch leg has its own origin.
export function buildSurfProfile(pos, indices, originX = 0) {
  const radii = new Float32Array(ROWS * SPOKES);
  const line = new Float32Array(4);
  const cos = [], sin = [];
  for (let k = 0; k < SPOKES / 2; k++) {
    cos.push(Math.cos(k * TAU / SPOKES));
    sin.push(Math.sin(k * TAU / SPOKES));
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    if ((pos[a] + pos[b] + pos[c]) * originX < 0) continue; // opposite leg
    const lo = Math.min(pos[a + 1], pos[b + 1], pos[c + 1]);
    const hi = Math.max(pos[a + 1], pos[b + 1], pos[c + 1]);
    for (let row = Math.max(0, Math.ceil((lo - BOTTOM) / ROW_STEP)); row < ROWS; row++) {
      const y = BOTTOM + row * ROW_STEP;
      if (y >= hi) break;
      let n = 0;
      for (let j = 0; j < 3; j++) {
        const p = indices[i + j] * 3, q = indices[i + (j + 1) % 3] * 3;
        if ((pos[p + 1] > y) === (pos[q + 1] > y)) continue;
        const t = (y - pos[p + 1]) / (pos[q + 1] - pos[p + 1]);
        line[n++] = pos[p] - originX + t * (pos[q] - pos[p]);
        line[n++] = pos[p + 2] + t * (pos[q + 2] - pos[p + 2]);
      }
      const dx = line[2] - line[0], dz = line[3] - line[1];
      for (let k = 0; k < SPOKES / 2; k++) {
        const det = cos[k] * dz - sin[k] * dx;
        if (Math.abs(det) < 1e-7) continue;
        const t = (sin[k] * line[0] - cos[k] * line[1]) / det;
        if (t < 0 || t > 1) continue;
        const r = (line[0] * dz - line[1] * dx) / det;
        const index = row * SPOKES + k + (r < 0 ? SPOKES / 2 : 0);
        radii[index] = Math.max(radii[index], Math.abs(r));
      }
    }
  }
  return { originX, radii };
}

function radiusAt(profile, k, y) {
  const row = Math.max(0, (y - BOTTOM) / ROW_STEP);
  const lo = Math.floor(row);
  if (lo >= ROWS - 1) return 0;
  const i = lo * SPOKES + k;
  return profile[i] + (profile[i + SPOKES] - profile[i]) * (row - lo);
}

function createZone(rock, profile) {
  const offset = profile.originX * rock.scale;
  const x = rock.x + Math.cos(rock.rotY) * offset;
  const z = rock.z - Math.sin(rock.rotY) * offset;
  return {
    x, z, radii: new Float32Array(SPOKES), energy: 0, emission: 0,
    phase: Math.abs(Math.sin(x + z)), ripple: null,
    directions: Array.from({ length: SPOKES }, (_, k) => {
      const angle = TAU * k / SPOKES - rock.rotY;
      return { x: Math.cos(angle), z: Math.sin(angle) };
    })
  };
}

export function updateRockSurf(rock, profiles, spray, dt, time, intensity, storm, distance) {
  if (!rock.surf) rock.surf = profiles.map(profile => createZone(rock, profile));
  const detail = clamp01((68 - distance) / 40);
  for (let i = 0; i < profiles.length; i++) {
    const zone = rock.surf[i];
    const { x, z } = zone;
    const { dhdx, dhdz } = getWaveSlope(x, z, time, intensity);
    const water = getWaveHeight(x, z, time, intensity);
    const rise = (water - getWaveHeight(x, z, time - dt, intensity)) / dt;
    // The dominant swell travels towards -Z. Bias its incident face toward
    // the local uphill slope on the rising shoulder, then let the wash decay.
    const strike = clamp01(rise / 5.5);
    zone.energy = Math.max(strike, zone.energy * Math.exp(-3.4 * dt));
    const angle = Math.atan2(1 + dhdz * strike * 2, 0.17 + dhdx * strike * 3);
    zone.nx = Math.cos(angle);
    zone.nz = Math.sin(angle);
    zone.reach = 0;
    for (let k = 0; k < SPOKES; k++) {
      const dir = zone.directions[k];
      // Probe from a stable reference. Feeding the last radius back here
      // makes the edge flicker when a shelf dips in and out of the water.
      const r = profiles[i].radii[SEA_LEVEL + k] * rock.scale;
      const h = getWaveHeight(x + dir.x * r, z + dir.z * r, time, intensity);
      const localY = (h - rock.y) / (rock.scale * ROCK_Y_SCALE);
      zone.radii[k] = radiusAt(profiles[i].radii, k, localY) * rock.scale;
      zone.reach = Math.max(zone.reach, zone.radii[k]);
    }

    if (zone.reach < 0.15 || detail === 0) continue;
    zone.emission += (5 + 16 * zone.energy) * detail * dt;
    if (zone.emission < 1) continue;
    zone.emission -= 1;
    // Sweep the impact fan across the incoming face without consuming the
    // game's random stream or firing every particle from the same point.
    zone.phase = (zone.phase + 0.61803398875) % 1;
    const bearing = angle + (zone.phase - 0.5) * 2.65 + rock.rotY;
    const k = (Math.round(bearing * SPOKES / TAU) + SPOKES) % SPOKES;
    const dir = zone.directions[k];
    if (zone.radii[k] < 0.15) continue;
    const sx = x + dir.x * (zone.radii[k] + 0.08);
    const sz = z + dir.z * (zone.radii[k] + 0.08);
    const h = getWaveHeight(sx, sz, time, intensity);
    const lift = Math.max(0, (h - getWaveHeight(sx, sz, time - dt, intensity)) / dt);
    const power = (0.18 + 0.82 * zone.energy) * (1 + 0.28 * storm);
    zone.ripple = { x: sx, z: sz, radius: 0.52 + 0.33 * power, strength: 0.12 * power };
    spray.emitRockCrash({ x: sx, y: h + 0.16, z: sz, nx: dir.x, nz: dir.z, lift, power, detail });
  }
}
