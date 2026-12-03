const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readInstanceCounts, startupSummary } = require('../electron/instance-counts.cjs');

test('startup summary keeps launch metadata without sending content records or misleading counts', () => {
  const instance = {
    id: 'my-instance', path: '/games/my-instance', isInstalled: true,
    minRamMb: 2048, installedMeta: { 'local.jar': { title: 'Local' } }, counts: { mods: 1 },
  };
  assert.deepEqual(startupSummary(instance),
    { id: 'my-instance', path: '/games/my-instance', isInstalled: true, minRamMb: 2048 });
  assert.equal(instance.installedMeta['local.jar'].title, 'Local');
});

test('deferred read counts existing content, does not create missing folders, and limits concurrency', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lumina-deferred-counts-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const base = path.join(root, 'test');
  for (const dir of ['mods', 'saves/world', 'screenshots']) {
    await fs.mkdir(path.join(base, dir), { recursive: true });
  }
  for (const file of ['mods/one.jar', 'mods/two.JAR.DISABLED', 'mods/skip.txt', 'saves/skip.txt', 'screenshots/one.PNG']) {
    await fs.writeFile(path.join(base, file), 'fixture');
  }
  let pending = 0;
  let max = 0;
  const readdir = async (...args) => {
    pending += 1;
    max = Math.max(max, pending);
    try { return await fs.readdir(...args); } finally { pending -= 1; }
  };
  const out = await readInstanceCounts(root, { readdir });
  assert.deepEqual(out.test, { mods: 2, shaders: 0, resourcepacks: 0, datapacks: 0, worlds: 1, screenshots: 1 });
  await assert.rejects(fs.stat(path.join(base, 'shaderpacks')), { code: 'ENOENT' });
  assert.equal(max, 1);
});
