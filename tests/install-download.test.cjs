const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createHash } = require('node:crypto');
const { installDownload, runInstallPool } = require('../electron/install-download.cjs');

const bytes = Buffer.from('official fixture bytes');
const sha1 = createHash('sha1').update(bytes).digest('hex');
async function sandbox(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumina-install-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('failed install check preserves old file, successful verified retry publishes replacement', async t => {
  const dir = await sandbox(t), file = path.join(dir,'client.jar');
  await fs.writeFile(file, 'previous contents');
  const url = 'https://piston-data.mojang.com/client.jar';
  await assert.rejects(installDownload(url, file, { sha1, fetchImpl: async () => new Response('wrong') }), /empreinte/);
  assert.equal(await fs.readFile(file,'utf8'), 'previous contents');
  assert.deepEqual(await fs.readdir(dir), ['client.jar']);
  await installDownload(url, file, { sha1, size: bytes.length, fetchImpl: async () => new Response(bytes) });
  assert.deepEqual(await fs.readFile(file), bytes);
  assert.deepEqual(await fs.readdir(dir), ['client.jar']);
});

test('cancel after progress, keep other files, stop dispatching downloads, and remove partials', async t => {
  const dir = await sandbox(t);
  const controller = new AbortController();
  const names = ['client.jar','library.jar','asset'];
  await fs.writeFile(path.join(dir,'world.dat'),'preserve');
  const attempted=[];
  await assert.rejects(runInstallPool(names, 1, controller.signal, async name => {
    attempted.push(name);
    await installDownload('https://piston-data.mojang.com/file',path.join(dir,name),{
      signal: controller.signal, size: 2,
      fetchImpl: async () => new Response(new ReadableStream({ start(c) { c.enqueue(Uint8Array.of(42)); } })),
      onProgress(){controller.abort();},
    });
  }), { name: 'AbortError' });
  assert.deepEqual(attempted,['client.jar']);
  assert.deepEqual(await fs.readdir(dir),['world.dat']);
  assert.equal(await fs.readFile(path.join(dir,'world.dat'),'utf8'),'preserve');
});

test('installer uses only the approved provider and checks each redirect before fetching', async t => {
  const dir = await sandbox(t), file = path.join(dir,'client.jar');
  const seen = [];
  const fetchImpl = async (url, options) => {
    seen.push(url);
    assert.equal(options.redirect, 'manual');
    return Response.redirect('https://example.invalid/client.jar');
  };
  await assert.rejects(installDownload('https://example.invalid/client.jar', file, { fetchImpl }), /non autoris/);
  assert.deepEqual(seen, []);
  await assert.rejects(installDownload('https://piston-data.mojang.com/client.jar', file, { fetchImpl }), /non autoris/);
  assert.deepEqual(seen, ['https://piston-data.mojang.com/client.jar']);
  assert.deepEqual(await fs.readdir(dir), []);
});

test('Java runtime follows an approved GitHub CDN redirect and verifies the download', async t => {
  const dir = await sandbox(t), file = path.join(dir,'runtime.zip');
  const sourceUrl = 'https://github.com/adoptium/temurin21-binaries/releases/download/v1/runtime.zip';
  const cdn = 'https://release-assets.githubusercontent.com/runtime.zip';
  const seen = [];
  await installDownload(sourceUrl, file, {
    source: 'java',
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
    fetchImpl: async (url, options) => {
      seen.push(url);
      assert.equal(options.redirect, 'manual');
      return url === sourceUrl ? Response.redirect(cdn) : new Response(bytes);
    },
  });
  assert.deepEqual(seen, [sourceUrl, cdn]);
  assert.deepEqual(await fs.readFile(file), bytes);
});
