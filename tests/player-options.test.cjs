const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { normalizeInstanceTags, contentSize } = require('../electron/player-options.cjs');

test('tags are trimmed, deduplicated and bounded', () => {
  assert.deepEqual(normalizeInstanceTags([' Survival ', 'Creative', 'Survival']), ['Survival', 'Creative']);
  assert.deepEqual(normalizeInstanceTags([]), []);
  assert.throws(() => normalizeInstanceTags(['']));
  assert.throws(() => normalizeInstanceTags(['x'.repeat(25)]));
  assert.throws(() => normalizeInstanceTags(Array(9).fill('tag')));
});

test('content size counts files in content folders only', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lumina-player-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  assert.equal(await contentSize(root), 0);
  for (const [folder, name, size] of [['mods', 'mod.jar', 12], ['shaderpacks', 'pack.zip', 8], ['saves', 'world.dat', 100]]) {
    await fs.mkdir(path.join(root, folder));
    await fs.writeFile(path.join(root, folder, name), Buffer.alloc(size));
  }
  await fs.mkdir(path.join(root, 'mods', 'nested'));
  await fs.writeFile(path.join(root, 'mods', 'nested', 'ignored'), Buffer.alloc(20));
  assert.equal(await contentSize(root), 20);
});
