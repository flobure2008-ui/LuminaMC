const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const runFile = promisify(execFile);

const RUST_PREVIEW_MIN_FILES = 4096;

function listInventoryNames(dirPath, extension) {
  if (!fs.existsSync(dirPath)) return [];
  const suffix = `.${extension}`;
  return fs.readdirSync(dirPath).filter((name) => {
    const lower = name.toLowerCase();
    return lower.endsWith(suffix) || lower.endsWith(`${suffix}.disabled`);
  });
}

function readNodeInventory(dirPath, extension, names = listInventoryNames(dirPath, extension)) {
  return names.map((fileName) => {
    const stat = fs.statSync(path.join(dirPath, fileName));
    const enabled = !fileName.endsWith('.disabled');
    return {
      fileName,
      cleanFileName: enabled ? fileName : fileName.slice(0, -'.disabled'.length),
      enabled,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
    };
  });
}

function parseInventory(stdout, extension) {
  if (stdout === '') return [];
  if (!stdout.endsWith('\n')) throw new Error('Incomplete Rust inventory');
  const seen = new Set();
  return stdout.slice(0, -1).split('\n').map((line) => {
    const row = JSON.parse(line);
    if (!row || typeof row.fileName !== 'string' || /[/\\\0]/.test(row.fileName) ||
        seen.has(row.fileName) || !Number.isSafeInteger(row.sizeBytes) || row.sizeBytes < 0 ||
        !Number.isSafeInteger(row.modifiedMs)) {
      throw new Error('Invalid Rust inventory record');
    }
    const lower = row.fileName.toLowerCase();
    const suffix = `.${extension}`;
    const enabled = !row.fileName.endsWith('.disabled');
    const cleanFileName = enabled ? row.fileName : row.fileName.slice(0, -'.disabled'.length);
    if ((!lower.endsWith(suffix) && !lower.endsWith(`${suffix}.disabled`)) ||
        row.enabled !== enabled || row.cleanFileName !== cleanFileName) {
      throw new Error('Unexpected Rust inventory file name');
    }
    seen.add(row.fileName);
    return {
      fileName: row.fileName,
      cleanFileName,
      enabled,
      sizeBytes: row.sizeBytes,
      modifiedAt: new Date(row.modifiedMs).toISOString(),
    };
  }).sort((a, b) => Buffer.compare(Buffer.from(a.fileName), Buffer.from(b.fileName)));
}

async function readInventory(dirPath, extension, { binary, execute = runFile, minRustFiles = 0 } = {}) {
  if (binary && minRustFiles > 0) {
    const names = listInventoryNames(dirPath, extension);
    if (names.length < minRustFiles) return readNodeInventory(dirPath, extension, names);
  }
  if (binary) {
    try {
      const { stdout } = await execute(binary, [dirPath, extension], {
        encoding: 'utf8',
        timeout: 3000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      });
      return parseInventory(stdout, extension);
    } catch {
      // Ignore the entire Rust result on failure, never return a partial listing.
    }
  }
  return readNodeInventory(dirPath, extension);
}

function resolveInventoryBinary({ isPackaged, isPreview, appPath, resourcesPath,
    platform = process.platform, flag = process.env.LUMINAMC_RUST_INVENTORY }) {
  if (flag === '0' || (platform !== 'win32' && platform !== 'linux')) return undefined;
  const name = platform === 'win32' ? 'luminamc-inventory.exe' : 'luminamc-inventory';
  if (isPackaged) {
    return isPreview ? path.join(resourcesPath, 'rust-preview', name) : undefined;
  }
  return flag === '1' ? path.join(appPath, 'experiments', 'rust-inventory', 'target', 'release', name) : undefined;
}

function createModInventoryReader(options, read = readInventory) {
  const active = new Map();
  return (dir) => {
    const current = active.get(dir);
    if (current) return current;
    const pending = Promise.resolve().then(() => read(dir, 'jar', options))
      .finally(() => active.delete(dir));
    active.set(dir, pending);
    return pending;
  };
}

module.exports = { RUST_PREVIEW_MIN_FILES, createModInventoryReader, readInventory, readNodeInventory, resolveInventoryBinary };
