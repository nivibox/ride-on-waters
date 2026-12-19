import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAnchoredRockMeshes } from '../game/assets/js/world_assets.js';
import { updateRockSurf } from '../game/assets/js/rock_surf.js';
import { getWaveHeight } from '../game/assets/js/wave.js';
import { WaterSpray3D } from '../game/assets/js/spray3d.js';

// Use the game's actual mesh generator, omitting only WebGL buffer uploads.
const meshes = buildAnchoredRockMeshes({
  createVertexArray() {}, bindVertexArray() {}, createBuffer() {}, bindBuffer() {},
  bufferData() {}, enableVertexAttribArray() {}, vertexAttribPointer() {}
});
const dt = 1 / 60;

function simulate(kind, start, { distance = 12, y = 0.2, storm = 0 } = {}) {
  const rock = { x: 0, z: -48, y, rotY: 0.12, scale: 1.35 };
  const hits = [];
  const spray = { emitRockCrash: hit => hits.push(hit) };
  for (let frame = 0; frame < 30; frame++) {
    const time = start + frame * dt;
    updateRockSurf(rock, meshes[kind].surfProfiles, spray, dt, time, 0.79, storm, distance);
  }
  return { rock, hits };
}

test('all four formations receive spray on a rising wave, even below mean sea level', () => {
  for (const kind of Object.keys(meshes)) {
    const { rock, hits } = simulate(kind, 1.5);
    assert.ok(getWaveHeight(rock.x, rock.z, 2, 0.79) < 0);
    assert.ok(hits.some(hit => hit.y < 0), kind);
    assert.ok(hits.every(hit => Object.values(hit).every(Number.isFinite)));
    assert.equal(rock.y, 0.2);
    assert.ok(rock.surf.every(zone => zone.reach > 0 && zone.ripple));
  }
});

test('the rotated arch has two separate impact sites and an open passage', () => {
  const { rock, hits } = simulate('sea_arch', 1.5);
  const [left, right] = rock.surf;
  assert.equal(rock.surf.length, 2);
  assert.ok(left.z > rock.z && right.z < rock.z);
  assert.ok(Math.abs(Math.hypot(left.x - right.x, left.z - right.z) - 5.44 * rock.scale) < 1e-6);
  assert.ok(hits.some(hit => hit.x < 0) && hits.some(hit => hit.x > 0));
  assert.ok(hits.every(hit => Math.abs(hit.x) > 1.5));
});

test('a strong incoming swell produces more and higher-energy bursts than ebb', () => {
  const rising = simulate('sea_stack', 1.65).hits;
  const falling = simulate('sea_stack', 3.15).hits;
  assert.ok(rising.length > falling.length);
  assert.ok(Math.max(...rising.map(hit => hit.power)) > Math.max(...falling.map(hit => hit.power)));
  assert.ok(simulate('sea_stack', 1.65, { storm: 1 }).hits.some(hit => hit.power > 1));
});

test('submerged and distant obstacles do not emit airborne spray', () => {
  const submerged = simulate('reef_cluster', 2, { y: -7 });
  assert.equal(submerged.rock.surf[0].reach, 0);
  assert.equal(submerged.hits.length, 0);
  const distant = simulate('sea_stack', 1.5, { distance: 90 });
  assert.equal(distant.hits.length, 0);
  assert.ok(distant.rock.surf[0].reach > 0);
});

test('a stationary waterline stays stable near a shelf edge', () => {
  const rock = { x: 0, z: -48, y: 0.2, rotY: 0.3, scale: 1.45 };
  const update = () => updateRockSurf(rock, meshes.reef_cluster.surfProfiles, { emitRockCrash() {} }, dt, 8.9, 1.5, 1, 20);
  update();
  const first = rock.surf[0].radii.slice();
  update();
  assert.deepEqual(rock.surf[0].radii, first);
});

test('a busy particle pool keeps the breaking sheet and sheds extra droplets', () => {
  const hit = simulate('sea_stack', 1.65).hits[0];
  const burstSize = count => {
    let n = 0;
    const pool = { _aliveCount: count, _surfSeed: 42, _spawn() { n++; } };
    WaterSpray3D.prototype.emitRockCrash.call(pool, hit);
    return n;
  };
  assert.ok(burstSize(0) > 1);
  assert.equal(burstSize(2500), 1);
});
