'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifest = path.join(root, 'src-rust', 'Cargo.toml');
const result = spawnSync('cargo', ['build', '--manifest-path', manifest, '--release'], {
  cwd: root,
  stdio: 'inherit',
});

if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);

const libraryName = process.platform === 'win32'
  ? 'luminamc_core.dll'
  : process.platform === 'darwin'
    ? 'libluminamc_core.dylib'
    : 'libluminamc_core.so';
const source = path.join(root, 'src-rust', 'target', 'release', libraryName);
const destinationDirectory = path.join(root, 'native');
const destination = path.join(destinationDirectory, 'luminamc_core.node');

fs.mkdirSync(destinationDirectory, { recursive: true });
fs.copyFileSync(source, destination);
process.stdout.write(`Built native Rust core: ${path.relative(root, destination)}\n`);
