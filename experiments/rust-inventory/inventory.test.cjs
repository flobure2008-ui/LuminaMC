const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const binary = path.resolve(__dirname, 'target', 'release',
  process.platform === 'win32' ? 'luminamc-inventory.exe' : 'luminamc-inventory');

test('inventories enabled and disabled mods, skips folders and unrelated files', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumina-inventory-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'café.JAR'), 'abc');
  fs.writeFileSync(path.join(dir, 'inactive.jar.disabled'), '');
  fs.writeFileSync(path.join(dir, 'other.zip'), 'abc');
  fs.mkdirSync(path.join(dir, 'folder.jar'));
  if (process.platform !== 'win32') {
    fs.symlinkSync('café.JAR', path.join(dir, 'alias.jar'));
  }
  const run = spawnSync(binary, [dir, 'jar'], { encoding: 'utf8' });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  const rows = new Map(run.stdout.trim().split('\n').map(line => {
    const row = JSON.parse(line);
    return [row.fileName, row];
  }));
  assert.equal(rows.size, 2);
  assert.deepEqual(rows.get('café.JAR'), {
    fileName: 'café.JAR', cleanFileName: 'café.JAR', enabled: true, sizeBytes: 3,
  });
  assert.deepEqual(rows.get('inactive.jar.disabled'), {
    fileName: 'inactive.jar.disabled', cleanFileName: 'inactive.jar', enabled: false, sizeBytes: 0,
  });
  const zip = spawnSync(binary, [dir, 'zip'], { encoding: 'utf8' });
  assert.equal(zip.status, 0, zip.stderr);
  assert.equal(JSON.parse(zip.stdout).fileName, 'other.zip');

  for (const args of [[path.join(dir, 'missing'), 'jar'], [dir, 'exe'], [dir, 'jar', 'extra']]) {
    const failure = spawnSync(binary, args, { encoding: 'utf8' });
    assert.equal(failure.status, 1, failure.stderr);
    assert.equal(failure.stdout, '');
  }
});
