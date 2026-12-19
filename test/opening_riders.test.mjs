import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const folder = new URL('../game/assets/riders/', import.meta.url);
const read = name => readFileSync(new URL(name, folder));
const riders = JSON.parse(read('riders_meta.json'));

for (const id of ['brock', 'marcus', 'maya']) {
  test(`${id} has a self-contained animated model and a matching selector portrait`, () => {
    const file = read(`${id}.glb`);
    assert.equal(file.toString('ascii', 0, 4), 'glTF');
    assert.equal(file.readUInt32LE(8), file.byteLength);
    assert.equal(riders[id].glbBytes, file.byteLength);
    const end = 20 + file.readUInt32LE(12);
    const data = JSON.parse(file.subarray(20, end));
    const bin = file.subarray(end + 8);
    assert.equal(bin.length, data.buffers[0].byteLength);
    for (const view of data.bufferViews) {
      assert.ok((view.byteOffset ?? 0) + view.byteLength <= bin.length);
    }

    assert.equal(data.skins[0].joints.length, 53);
    assert.ok(data.animations[0].channels.some(c => data.nodes[c.target.node].name === 'head'));
    const body = data.meshes.find(mesh => mesh.name === 'base').primitives[0];
    assert.ok(data.accessors[body.targets[0].POSITION].sparse.count > 0);
    const visibility = data.accessors[body.attributes.COLOR_0];
    assert.equal(visibility.normalized, true);

    let vertices = 0;
    for (const mesh of data.meshes) {
      for (const { attributes, indices } of mesh.primitives) {
        const count = data.accessors[attributes.POSITION].count;
        vertices += count;
        for (const index of Object.values(attributes)) {
          assert.equal(data.accessors[index].count, count, mesh.name);
        }
        const idx = data.accessors[indices];
        const view = data.bufferViews[idx.bufferView];
        const Type = idx.componentType === 5125 ? Uint32Array : Uint16Array;
        const start = bin.byteOffset + (view.byteOffset ?? 0) + (idx.byteOffset ?? 0);
        assert.ok(new Type(bin.buffer, start, idx.count).every(n => n < count), mesh.name);
      }
    }
    assert.equal(vertices, riders[id].verts);

    for (const image of data.images) {
      const start = data.bufferViews[image.bufferView].byteOffset ?? 0;
      assert.equal(bin.toString('ascii', start + 8, start + 12), 'WEBP');
    }
    assert.equal(read(`${id}-thumb.webp`).toString('ascii', 8, 12), 'WEBP');
  });
}
