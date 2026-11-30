const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { resolveContainedPath } = require('../electron/path-utils.cjs');

test('allows ordinary nested relative paths under the instance root', () => {
  const root = path.join(os.tmpdir(), 'lumina-instance');
  assert.equal(resolveContainedPath(root, 'config/options.txt'), path.join(root, 'config', 'options.txt'));
  assert.equal(resolveContainedPath(root, 'mods/example.jar'), path.join(root, 'mods', 'example.jar'));
});

test('rejects POSIX and Windows traversal paths', () => {
  const root = path.join(os.tmpdir(), 'lumina-instance');
  for (const candidate of ['../outside.txt', '..\\outside.txt', 'mods/../../outside.txt', 'mods\\..\\..\\outside.txt']) {
    assert.throws(() => resolveContainedPath(root, candidate), /interdit|sort du dossier/);
  }
});

test('rejects a traversal path before a filesystem write can escape the root', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'luminamc-path-check-'));
  const root = path.join(parent, 'instance');
  const outsidePath = path.join(parent, 'outside.txt');
  fs.mkdirSync(root);
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));

  assert.throws(() => {
    const target = resolveContainedPath(root, '..\\outside.txt');
    fs.writeFileSync(target, 'unexpected');
  });
  assert.equal(fs.existsSync(outsidePath), false);
});

test('rejects absolute, drive-qualified, UNC, and invalid paths', () => {
  const root = path.join(os.tmpdir(), 'lumina-instance');
  for (const candidate of ['/outside.txt', 'C:\\outside.txt', 'C:/outside.txt', '\\\\server\\share\\outside.txt', '', null]) {
    assert.throws(() => resolveContainedPath(root, candidate));
  }
});
