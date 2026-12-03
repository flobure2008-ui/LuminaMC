const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readInventory, readNodeInventory } = require('../electron/inventory.cjs');

const binary = path.resolve(__dirname, '../experiments/rust-inventory/target/release',
  process.platform === 'win32' ? 'luminamc-inventory.exe' : 'luminamc-inventory');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumina-rust-parity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ['z.JAR', 'café.jar', 'disabled.jar.disabled', 'caps.jar.DISABLED', '.jar', 'skip.zip']) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, name);
    fs.utimesSync(file, 1700000000.3218, 1700000000.3218);
  }
  return dir;
}

test('disabled experiment never invokes a process', async (t) => {
  const dir = fixture(t);
  let spawns = 0;
  const rows = await readInventory(dir, 'jar', { execute: () => { spawns++; } });
  assert.equal(spawns, 0);
  assert.deepEqual(rows, readNodeInventory(dir, 'jar'));
});

test('missing helper and invalid output fall back to the full Node inventory', async (t) => {
  const dir = fixture(t);
  let spawns = 0;
  const expected = readNodeInventory(dir, 'jar');
  assert.deepEqual(await readInventory(dir, 'jar', { binary: path.join(dir, 'missing-executable') }), expected);
  for (const stdout of ['bad JSON\n', '{"fileName":"bad.jar"}\n', 'unfinished']) {
    const execute = async (_file, args, options) => {
      spawns++;
      assert.deepEqual(args, [dir, 'jar']);
      assert.equal(options.timeout, 3000);
      assert.equal(options.maxBuffer, 8 * 1024 * 1024);
      return { stdout };
    };
    assert.deepEqual(await readInventory(dir, 'jar', { binary, execute }), expected);
  }
  assert.equal(spawns, 3);
});

const skip = process.env.LUMINAMC_TEST_RUST_INVENTORY !== '1' ? 'opt-in native build test' : false;
test('native inventory matches Node for Unicode, disabled files and modification times', { skip }, async (t) => {
  const { execFile } = require('node:child_process');
  const { promisify } = require('node:util');
  const run = promisify(execFile);
  const dir = fixture(t);
  let verified = false;
  const execute = async (...args) => {
    const result = await run(...args);
    assert.ok(result.stdout.includes('modifiedMs'));
    verified = true;
    return result;
  };
  assert.deepEqual(await readInventory(dir, 'jar', { binary, execute }), readNodeInventory(dir, 'jar'));
  assert.equal(verified, true);
});

test('matching directories and links keep the old launcher behavior', { skip }, async (t) => {
  const dir = fixture(t);
  fs.mkdirSync(path.join(dir, 'folder.jar'));
  if (process.platform !== 'win32') fs.symlinkSync('z.JAR', path.join(dir, 'alias.jar'));
  const r = require('node:child_process').spawnSync(binary, [dir, 'jar'], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(await readInventory(dir, 'jar', { binary }), readNodeInventory(dir, 'jar'));
});

test('the installed stable launcher cannot select the preview sidecar', () => {
  const { resolveInventoryBinary } = require('../electron/inventory.cjs');
  for (const [platform, name] of [['win32', 'luminamc-inventory.exe'], ['linux', 'luminamc-inventory']]) {
    const options = { platform, isPackaged: true, isPreview: false, resourcesPath: '/opt/lumina', appPath: '/repo' };
    assert.equal(resolveInventoryBinary({ ...options, flag: '1' }), undefined);
    assert.equal(resolveInventoryBinary({ ...options, isPreview: true }), path.join('/opt/lumina', 'rust-preview', name));
    assert.equal(resolveInventoryBinary({ ...options, isPreview: true, flag: '0' }), undefined);
    assert.equal(resolveInventoryBinary({ ...options, isPackaged: false, flag: '1' }),
      path.join('/repo', 'experiments', 'rust-inventory', 'target', 'release', name));
  }
});

test('concurrent mod requests share work but finished or rejected reads are not cached', async () => {
  const { createModInventoryReader } = require('../electron/inventory.cjs');
  let calls = 0;
  let finish;
  const read = createModInventoryReader({}, () => {
    calls += 1;
    return new Promise((resolve, reject) => { finish = { resolve, reject }; });
  });
  const a = read('same');
  const b = read('same');
  assert.equal(a, b);
  await Promise.resolve();
  assert.equal(calls, 1);
  finish.reject(new Error('read failed'));
  await assert.rejects(a, /read failed/);
  const c = read('same');
  await Promise.resolve();
  assert.equal(calls, 2);
  finish.resolve([]);
  assert.deepEqual(await c, []);
  const d = read('same');
  await Promise.resolve();
  assert.equal(calls, 3);
  finish.resolve([]);
  assert.deepEqual(await d, []);
});

test('adaptive preview skips the helper for a small folder, but uses Rust at the cutoff', async (t) => {
  const dir = fixture(t);
  let spawns = 0;
  const execute = async () => { spawns += 1; return { stdout: 'malformed' }; };
  const expected = readNodeInventory(dir, 'jar');
  assert.deepEqual(await readInventory(dir, 'jar', { binary, execute, minRustFiles: expected.length + 1 }), expected);
  assert.equal(spawns, 0);
  assert.deepEqual(await readInventory(dir, 'jar', { binary, execute, minRustFiles: expected.length }), expected);
  assert.equal(spawns, 1);
});
