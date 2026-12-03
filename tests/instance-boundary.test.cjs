const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');
const { instanceKey, publicVersion, instanceDirectory, instanceMetadata, officialFetch } = require('../electron/instance-boundary.cjs');

test('existing launcher instance names and official version formats are accepted', () => {
  for (const id of ['fixture-1', 'import_copy', '-1234']) assert.equal(instanceKey(id), id);
  for (const id of ['26.3', '1.21.1', '1.21.10-pre1', '23w12a', '0.27.1+build.2']) assert.equal(publicVersion(id), id);
  assert.throws(() => instanceKey(''), /Instance/);
  assert.throws(() => instanceKey('NUL'), /Instance/);
  assert.throws(() => publicVersion('version name'), /Version/);
  assert.throws(() => publicVersion('1.21.'), /Version/);
});

test('instance paths accept only regular directories and regular metadata', (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumina-boundary-'));
  t.after(() => fs.rmSync(temp, { force: true, recursive: true }));
  const root = path.join(temp, 'instances');
  const normal = path.join(root, 'fixture');
  fs.mkdirSync(normal, { recursive: true });
  const metadata = path.join(normal, 'instance.json');
  fs.writeFileSync(metadata, '{}');
  fs.writeFileSync(path.join(root, 'plain-file'), 'not a directory');
  fs.symlinkSync(normal, path.join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(instanceDirectory(root, 'fixture'), normal);
  assert.equal(instanceMetadata(normal), metadata);
  assert.equal(instanceDirectory(root, 'new-instance', true), path.join(root, 'new-instance'));
  assert.throws(() => instanceDirectory(root, 'plain-file'), /Instance/);
  assert.throws(() => instanceDirectory(root, 'linked'), /Instance/);
  fs.rmSync(metadata);
  fs.mkdirSync(metadata);
  assert.throws(() => instanceMetadata(normal), /Instance/);
});

test('official loader downloads reject other origins and disable redirects at fetch', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (...args) => { calls.push(args); return new Response('ok'); });
  const get = officialFetch('https://meta.fabricmc.net');
  await get('https://meta.fabricmc.net/v2/versions/loader/1.21.1');
  assert.equal(calls[0][1].redirect, 'error');
  assert.throws(() => get('https://example.com/versions'), /Source officielle/);
  assert.throws(() => get('http://meta.fabricmc.net/v2/versions/loader/1.21.1'), /Source officielle/);
  assert.equal(calls.length, 1);
});
