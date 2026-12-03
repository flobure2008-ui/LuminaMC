const fs = require('node:fs/promises');
const path = require('node:path');
const { O_RDONLY, O_NOFOLLOW } = require('node:fs').constants;
const { randomUUID } = require('node:crypto');
const { resolveContainedPath } = require('./path-utils.cjs');

const loaders = new Set(['vanilla', 'fabric', 'forge', 'neoforge', 'quilt']);
const simpleSegment = /^[a-z0-9][a-z0-9._+\-]*$/i;
const isWithin = (root, candidate) => {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
};
const copyOptions = {
  recursive: true,
  force: false,
  errorOnExist: true,
  filter: async (entry) => {
    const stat = await fs.lstat(entry);
    if (!stat.isFile() && !stat.isDirectory()) {
      throw new Error('Les liens symboliques ne sont pas pris en charge dans les sauvegardes.');
    }
    return true;
  },
};

function readRestoredMeta(raw, id) {
  let meta;
  try { meta = JSON.parse(raw); } catch { /* report invalid metadata below */ }
  if (!meta || typeof meta.name !== 'string' || !meta.name.trim() ||
      typeof meta.mcVersion !== 'string' || !simpleSegment.test(meta.mcVersion) ||
      !loaders.has(meta.loader) ||
      (meta.loaderVersion != null && typeof meta.loaderVersion !== 'string') ||
      (meta.loaderVersion && !simpleSegment.test(meta.loaderVersion))) {
    throw new Error('Cette sauvegarde ne contient pas une instance valide.');
  }
  const { path: _oldPath, javaPath: _oldJavaPath, customVersionId: _oldCustom,
    installedAt: _oldInstalled, installedSignature: _oldSignature, ...remaining } = meta;
  const now = new Date().toISOString();
  return { ...remaining, id, javaPath: '', installed: false, isInstalled: false, createdAt: now, restoredAt: now };
}

async function readInstanceMetadata(filename) {
  try {
    const handle = await fs.open(filename, O_RDONLY | (process.platform === 'win32' ? 0 : O_NOFOLLOW || 0));
    try {
      const stat = await handle.stat();
      const limit = 2 * 1024 * 1024;
      if (!stat.isFile() || stat.size > limit) throw new Error('invalid metadata file');
      const buffer = Buffer.allocUnsafe(limit + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead > limit) throw new Error('invalid metadata file');
      return buffer.toString('utf8', 0, bytesRead);
    } finally { await handle.close(); }
  } catch {
    throw new Error('Cette sauvegarde ne contient pas une instance valide.');
  }
}

async function backupInstanceDirectory(instancesPath, instanceId, pickedRoot) {
  if (typeof instanceId !== 'string' || !simpleSegment.test(instanceId)) throw new Error('Instance introuvable.');
  const instances = await fs.realpath(instancesPath);
  const localInstance = resolveContainedPath(instances, instanceId);
  if (!(await fs.lstat(localInstance)).isDirectory()) throw new Error('Instance introuvable.');
  const source = await fs.realpath(localInstance);
  if (source === instances || !isWithin(instances, source)) throw new Error('Instance introuvable.');
  const target = await fs.realpath(pickedRoot);
  if (isWithin(source, target)) throw new Error('Choisissez un dossier en dehors de l’instance.');
  const destination = path.join(target, 'LuminaMC-backup-' + randomUUID());
  const staging = await fs.mkdtemp(path.join(target, '.luminamc-backup-'));
  const contents = path.join(staging, 'instance');
  try {
    await fs.cp(source, contents, copyOptions);
    await fs.rename(contents, destination);
    return destination;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

async function restoreInstanceDirectory(instancesPath, pickedRoot) {
  const instances = await fs.realpath(instancesPath);
  const source = await fs.realpath(pickedRoot);
  if (isWithin(source, instances) || isWithin(instances, source)) {
    throw new Error('Choisissez un dossier en dehors de l’instance.');
  }
  const id = 'restored-' + randomUUID();
  const destination = resolveContainedPath(instances, id);
  readRestoredMeta(await readInstanceMetadata(path.join(source, 'instance.json')), id);
  const staging = await fs.mkdtemp(path.join(path.dirname(instances), '.luminamc-restore-'));
  const contents = path.join(staging, 'instance');
  try {
    await fs.cp(source, contents, copyOptions);
    const metaFile = path.join(contents, 'instance.json');
    const meta = readRestoredMeta(await readInstanceMetadata(metaFile), id);
    await fs.writeFile(metaFile, JSON.stringify(meta, null, 2), 'utf8');
    await fs.rename(contents, destination);
    return id;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

module.exports = { backupInstanceDirectory, restoreInstanceDirectory };
