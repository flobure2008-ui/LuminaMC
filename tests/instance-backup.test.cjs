const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { backupInstanceDirectory, restoreInstanceDirectory } = require('../electron/instance-backup.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lumina-backup-fixture-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const instances = path.join(root, 'instances');
  const source = path.join(instances, 'original');
  const backups = path.join(root, 'backups');
  await Promise.all([fs.mkdir(source, { recursive: true }), fs.mkdir(backups)]);
  const metadata = { id: 'original', name: 'Mon monde • 42', mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.0', installed: true, isInstalled: true, javaPath: 'C:/previous/java.exe', customVersionId: 'old-loader-1', installedSignature: 'old', path: 'old' };
  await fs.writeFile(path.join(source, 'instance.json'), JSON.stringify(metadata));
  return { root, instances, source, backups, metadata };
}

test('back up and restore worlds, screenshots, settings and mods without changing the source', async t => {
  const { root, instances, source, backups, metadata } = await fixture(t);
  const files = ['saves/World/level.dat','screenshots/capture.png','config/options.txt','mods/content.jar'];
  for (const [i, file] of files.entries()) {
    await fs.mkdir(path.dirname(path.join(source, file)), { recursive: true });
    await fs.writeFile(path.join(source, file), Buffer.from([i, 42, 0, 255]));
  }
  const backup = await backupInstanceDirectory(instances, 'original', backups);
  const id = await restoreInstanceDirectory(instances, backup);
  assert.notEqual(id, 'original');
  for (const file of files) {
    const original = await fs.readFile(path.join(source, file));
    assert.deepEqual(await fs.readFile(path.join(backup, file)), original);
    assert.deepEqual(await fs.readFile(path.join(instances, id, file)), original);
  }
  const meta = JSON.parse(await fs.readFile(path.join(instances, id, 'instance.json'), 'utf8'));
  assert.equal(meta.name, metadata.name);
  assert.equal(meta.installed, false);
  assert.ok(Number.isFinite(Date.parse(meta.restoredAt)));
  assert.equal(meta.javaPath, '');
  assert.equal(meta.customVersionId, undefined);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(source, 'instance.json'), 'utf8')), metadata);
  assert.equal((await fs.readdir(root)).some(name => name.startsWith('.luminamc')), false);
  assert.deepEqual(await fs.readdir(backups), [path.basename(backup)]);
});

test('rejects invalid restore metadata without exposing a partial instance', async t => {
  const { instances, backups, metadata } = await fixture(t);
  await fs.writeFile(path.join(backups, 'instance.json'), JSON.stringify({ ...metadata, loader: 'unknown' }));
  await assert.rejects(restoreInstanceDirectory(instances, backups), /instance valide/);
  assert.deepEqual(await fs.readdir(instances), ['original']);
});

test('rejects backup destinations inside the instance and restore sources containing the instances folder', async t => {
  const { root, instances, source } = await fixture(t);
  await assert.rejects(backupInstanceDirectory(instances, 'original', source), /en dehors/);
  await assert.rejects(restoreInstanceDirectory(instances, root), /en dehors/);
  assert.deepEqual(await fs.readdir(instances), ['original']);
});
