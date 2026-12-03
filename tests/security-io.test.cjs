const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { publishFileSync, writeJsonSync, publicVersion, requestUrl } = require('../electron/security-io.cjs');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumina-security-io-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('replacing JSON preserves the document format and removes staging files', (t) => {
  const dir = tempDir(t);
  const target = path.join(dir, 'config.json');
  assert.equal(writeJsonSync(target, { settings: {} }), true);
  assert.equal(writeJsonSync(target, { settings: { volume: 95 } }), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), { settings: { volume: 95 } });
  assert.deepEqual(fs.readdirSync(dir), ['config.json']);
});

test('exclusive publication preserves pre-existing bytes', (t) => {
  const dir = tempDir(t);
  const target = path.join(dir, 'test.bin');
  assert.equal(publishFileSync(target, Buffer.from([1, 2, 3]), { createOnly: true }), true);
  assert.equal(publishFileSync(target, Buffer.from([4, 5]), { createOnly: true }), false);
  assert.deepEqual(fs.readFileSync(target), Buffer.from([1, 2, 3]));
  assert.deepEqual(fs.readdirSync(dir), ['test.bin']);
});

test('a failed replacement cleans up its temporary directory', (t) => {
  const dir = tempDir(t);
  const target = path.join(dir, 'existing-directory');
  fs.mkdirSync(target);
  assert.throws(() => writeJsonSync(target, { settings: {} }));
  assert.deepEqual(fs.readdirSync(dir), ['existing-directory']);
});

test('version validation preserves releases, snapshots, and loader qualifiers', () => {
  for (const version of ['1.21.1', '26.1-snapshot-5', '25w35a', '21.1.1-beta', '0.16.10+build.1']) {
    assert.equal(publicVersion(version), version);
  }
  for (const input of ['', 'a version', '1\n', 'x'.repeat(81), 123, null]) {
    assert.throws(() => publicVersion(input), /Invalid Minecraft or loader version/);
  }
});

test('origin restrictions allow the intended HTTPS service and reject unrelated services', () => {
  const origin = 'https://api.curseforge.com';
  const base = requestUrl(origin + '/v1/mods/123/files', origin);
  assert.equal(requestUrl(new URL('/v1/mods/456/files', base), origin).origin, origin);
  assert.throws(() => requestUrl('https://example.com/', origin), /Unexpected origin or protocol/);
  assert.throws(() => requestUrl('http://api.curseforge.com/', origin), /Unexpected origin or protocol/);
});
