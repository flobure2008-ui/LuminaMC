const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readScreenshotPreviews } = require('../electron/screenshot-gallery.cjs');

async function gallery(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumina-gallery-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('returns no images if the gallery has not been created', async (t) => {
  const dir = await gallery(t);
  assert.deepEqual(await readScreenshotPreviews(path.join(dir, 'missing'), assert.fail), []);
});

test('only previews 30 newest image files and processes them serially', async (t) => {
  const dir = await gallery(t);
  for (let i = 0; i < 32; i++) {
    const file = path.join(dir, `shot-${i}.png`);
    await fs.writeFile(file, 'original payload');
    await fs.utimes(file, 1700000000 + i, 1700000000 + i);
  }
  await fs.writeFile(path.join(dir, 'notes.txt'), 'ignore');
  let active = 0;
  let calls = 0;
  const shots = await readScreenshotPreviews(dir, async (file, size) => {
    assert.equal(++active, 1);
    calls++;
    assert.deepEqual(size, { width: 400, height: 240 });
    assert.match(file, /\.png$/);
    await new Promise(setImmediate);
    active--;
    return Buffer.from('small preview');
  });
  assert.equal(calls, 30);
  assert.equal(shots.length, 30);
  assert.equal(shots[0].fileName, 'shot-31.png');
  assert.equal(shots.at(-1).fileName, 'shot-2.png');
  assert.equal(shots[0].dataUrl, 'data:image/jpeg;base64,c21hbGwgcHJldmlldw==');
});

test('preserves gallery entries without sending oversized or unreadable image data', async (t) => {
  const dir = await gallery(t);
  const large = path.join(dir, 'large.png');
  await fs.writeFile(large, '');
  await fs.truncate(large, 16 * 1024 * 1024 + 1);
  await fs.writeFile(path.join(dir, 'invalid.png'), '');
  await fs.writeFile(path.join(dir, 'big-preview.jpg'), '');
  const called = [];
  const shots = await readScreenshotPreviews(dir, async (file) => {
    called.push(path.basename(file));
    if (file.endsWith('invalid.png')) throw new Error('test decoder failure');
    return Buffer.alloc(128 * 1024 + 1);
  });
  assert.deepEqual(called.sort(), ['big-preview.jpg', 'invalid.png']);
  assert.equal(shots.length, 3);
  assert.ok(shots.every((shot) => shot.dataUrl === ''));
});
