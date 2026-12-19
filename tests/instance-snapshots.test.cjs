const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createSnapshot, listSnapshots, rollbackSnapshot } = require('../electron/instance-snapshots.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lumina-snapshots-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const instances = path.join(root, 'instances');
  const snapshots = path.join(root, 'backups');
  const instance = path.join(instances, 'test');
  await fs.mkdir(path.join(instance, 'saves', 'world'), { recursive: true });
  await fs.writeFile(path.join(instance, 'instance.json'), JSON.stringify({ id: 'test', name: 'Test', mcVersion: '1.21.1', loader: 'fabric' }));
  const world = path.join(instance, 'saves', 'world', 'level.dat');
  await fs.writeFile(world, 'original');
  return { instances, snapshots, instance, world };
}

test('rollback restores files and retains the replaced state as a backup', async t => {
  const { instances, snapshots, instance, world } = await fixture(t);
  const first = await createSnapshot(instances, snapshots, 'test', 'configuration-change');
  await fs.writeFile(world, 'new state');
  await rollbackSnapshot(instances, snapshots, 'test', first.id);
  assert.equal(await fs.readFile(world, 'utf8'), 'original');
  const meta = JSON.parse(await fs.readFile(path.join(instance, 'instance.json'), 'utf8'));
  assert.ok(meta.rolledBackAt);
  const history = await listSnapshots(snapshots, 'test');
  assert.equal(history.length, 2);
  const safety = history.find(item => item.reason === 'before-rollback');
  assert.ok(safety);
  await rollbackSnapshot(instances, snapshots, 'test', safety.id);
  assert.equal(await fs.readFile(world, 'utf8'), 'new state');
});

test('invalid or incomplete snapshots leave the current instance intact', async t => {
  const { instances, snapshots, world } = await fixture(t);
  await assert.rejects(rollbackSnapshot(instances, snapshots, 'test', '../bad'));
  const first = await createSnapshot(instances, snapshots, 'test');
  await fs.writeFile(path.join(snapshots, 'test', first.id, 'instance', 'instance.json'), '{}');
  await assert.rejects(rollbackSnapshot(instances, snapshots, 'test', first.id));
  assert.equal(await fs.readFile(world, 'utf8'), 'original');
  assert.equal((await listSnapshots(snapshots, 'test')).length, 1);
});
