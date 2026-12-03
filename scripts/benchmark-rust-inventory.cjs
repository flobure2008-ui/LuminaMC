const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { promisify } = require('node:util');
const { RUST_PREVIEW_MIN_FILES, readInventory, readNodeInventory } = require('../electron/inventory.cjs');

const name = process.platform === 'win32' ? 'luminamc-inventory.exe' : 'luminamc-inventory';
const binary = path.resolve(__dirname, '../experiments/rust-inventory/target/release', name);
const run = promisify(execFile);

async function benchmark(size) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumina-inventory-bench-'));
  try {
    for (let i = 0; i < size; i += 1) {
      fs.writeFileSync(path.join(temp, `${String(i).padStart(6, '0')}.jar`), 'benchmark');
    }
    const times = { node: [], rust: [], preview: [] };
    for (let i = 0; i < 23; i += 1) {
      let nodeRows;
      let rustRows;
      let previewRows;
      let executed = false;
      for (const kind of i % 2 ? ['node', 'rust', 'preview'] : ['preview', 'rust', 'node']) {
        const start = performance.now();
        if (kind === 'node') nodeRows = readNodeInventory(temp, 'jar');
        else if (kind === 'preview') previewRows = await readInventory(temp, 'jar', { binary, minRustFiles: RUST_PREVIEW_MIN_FILES });
        else rustRows = await readInventory(temp, 'jar', { binary, execute: async (...args) => {
          const result = await run(...args);
          executed = true;
          return result;
        } });
        if (i >= 2) times[kind].push(performance.now() - start);
      }
      assert.equal(executed, true, 'Rust helper did not complete successfully');
      assert.deepEqual(rustRows, nodeRows);
      assert.deepEqual(previewRows, nodeRows);
    }
    const summarize = (values) => {
      values.sort((a, b) => a - b);
      return { medianMs: +values[10].toFixed(2), p95Ms: +values[19].toFixed(2) };
    };
    return { files: size, node: summarize(times.node), rust: summarize(times.rust), preview: summarize(times.preview) };
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

(async () => {
  fs.accessSync(binary, fs.constants.R_OK);
  for (const size of [100, 10000]) console.log(JSON.stringify(await benchmark(size)));
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
