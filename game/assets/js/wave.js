export function getWaveHeight(x, z, t, intensity = 1) {
  const w1 = 2.65 * intensity * Math.sin(z * 0.085 + t * 2.1 + x * 0.015);
  const w2 = 1.15 * intensity * Math.sin(x * 0.11 - z * 0.055 + t * 1.65);
  const w3 = 0.42 * intensity * Math.sin(x * 0.24 + z * 0.19 - t * 2.9);
  const w4 = 0.16 * intensity * Math.cos(x * 0.48 - z * 0.37 + t * 3.8);
  return w1 + w2 + w3 + w4;
}

export function getWaveSlope(x, z, t, intensity = 1) {
  const p1 = z * 0.085 + t * 2.1 + x * 0.015;
  const p2 = x * 0.11 - z * 0.055 + t * 1.65;
  const p3 = x * 0.24 + z * 0.19 - t * 2.9;
  const p4 = x * 0.48 - z * 0.37 + t * 3.8;

  const dhdx =
    2.65 * intensity * 0.015 * Math.cos(p1) +
    1.15 * intensity * 0.11 * Math.cos(p2) +
    0.42 * intensity * 0.24 * Math.cos(p3) -
    0.16 * intensity * 0.48 * Math.sin(p4);

  const dhdz =
    2.65 * intensity * 0.085 * Math.cos(p1) -
    1.15 * intensity * 0.055 * Math.cos(p2) +
    0.42 * intensity * 0.19 * Math.cos(p3) +
    0.16 * intensity * 0.37 * Math.sin(p4);

  return { dhdx, dhdz };
}

export function getWaveNormal(x, z, t, intensity = 1) {
  const { dhdx, dhdz } = getWaveSlope(x, z, t, intensity);
  const len = Math.hypot(-dhdx, 1, -dhdz) || 1;
  return [-dhdx / len, 1 / len, -dhdz / len];
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerp3(c1, c2, t) {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}

function normalize3(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

const TROPICAL = {
  skyTop: [0.06, 0.38, 0.86],
  skyHoriz: [0.56, 0.84, 1.0],
  sunColor: [1.05, 0.97, 0.85],
  sunDir: [0.22, 0.46, -0.86],
  deepWater: [0.005, 0.042, 0.098],
  shallowWater: [0.022, 0.36, 0.38],
  absorption: [0.42, 0.10, 0.042],
  scatter: [0.010, 0.108, 0.155],
  foamColor: [0.97, 0.99, 1.0],
  fogColor: [0.56, 0.82, 0.96]
};

const SUNSET = {
  skyTop: [0.06, 0.14, 0.36],
  skyHoriz: [0.86, 0.48, 0.32],
  sunColor: [1.08, 0.72, 0.40],
  sunDir: [0.32, 0.22, -0.92],
  deepWater: [0.028, 0.082, 0.106],
  shallowWater: [0.18, 0.34, 0.26],
  absorption: [0.25, 0.115, 0.140],
  scatter: [0.058, 0.132, 0.122],
  foamColor: [0.98, 0.87, 0.76],
  fogColor: [0.82, 0.50, 0.36]
};

const STORM = {
  skyTop: [0.06, 0.09, 0.15],
  skyHoriz: [0.22, 0.28, 0.36],
  sunColor: [0.76, 0.84, 0.94],
  sunDir: [-0.24, 0.30, -0.92],
  deepWater: [0.016, 0.054, 0.080],
  shallowWater: [0.065, 0.21, 0.22],
  absorption: [0.36, 0.165, 0.140],
  scatter: [0.026, 0.094, 0.112],
  foamColor: [0.76, 0.83, 0.88],
  fogColor: [0.22, 0.28, 0.36]
};

export function getMoodColors(progress) {
  const p = Math.max(0, Math.min(1, progress));
  let a = TROPICAL;
  let b = SUNSET;
  let t = 0;

  if (p < 0.45) {
    a = TROPICAL;
    b = SUNSET;
    t = p / 0.45;
  } else {
    a = SUNSET;
    b = STORM;
    t = (p - 0.45) / 0.55;
  }
  const s = t * t * (3 - 2 * t);

  return {
    skyTop: lerp3(a.skyTop, b.skyTop, s),
    skyHoriz: lerp3(a.skyHoriz, b.skyHoriz, s),
    sunColor: lerp3(a.sunColor, b.sunColor, s),
    sunDir: normalize3(lerp3(a.sunDir, b.sunDir, s)),
    deepWater: lerp3(a.deepWater, b.deepWater, s),
    shallowWater: lerp3(a.shallowWater, b.shallowWater, s),
    absorption: lerp3(a.absorption, b.absorption, s),
    scatter: lerp3(a.scatter, b.scatter, s),
    foamColor: lerp3(a.foamColor, b.foamColor, s),
    fogColor: lerp3(a.fogColor, b.fogColor, s),
    stormMix: p > 0.55 ? (p - 0.55) / 0.45 : 0
  };
}
