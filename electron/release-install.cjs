const fs = require('node:fs/promises');
const { constants, createWriteStream } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024;
const prefix = '.lumina-update-';

async function stageVerifiedInstaller(root, snapshot) {
  const { path: downloadedPath, size, version, digest } = snapshot;
  const valid = Number.isSafeInteger(size) && size > 0 && size <= MAX_INSTALLER_BYTES
    && /^\d+\.\d+\.\d+$/.test(version) && /^sha256:[a-f0-9]{64}$/i.test(digest);
  if (!valid) throw new Error('Aucun installateur GitHub vérifié n’est disponible.');

  const directory = await fs.mkdtemp(path.join(root, prefix));
  const destination = path.join(directory, 'LuminaMC-Setup-' + version + '.exe');
  let file;
  try {
    file = await fs.open(downloadedPath, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW || 0));
    const stat = await file.stat();
    if (!stat.isFile() || stat.size !== size) throw new Error('Le fichier de mise à jour a changé. Téléchargez-le à nouveau.');
    let consumed = 0;
    const hash = createHash('sha256');
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        consumed += chunk.length;
        if (consumed > size) return callback(new Error('Le fichier de mise à jour a changé. Téléchargez-le à nouveau.'));
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(file.createReadStream(), meter, createWriteStream(destination, { flags: 'wx', mode: 0o600 }));
    if (consumed !== size || 'sha256:' + hash.digest('hex') !== digest.toLowerCase()) {
      throw new Error('Le fichier de mise à jour a changé. Téléchargez-le à nouveau.');
    }
    return { directory, path: destination };
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  } finally { await file?.close().catch(() => {}); }
}

async function cleanOldInstallerStaging(root) {
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
    const directory = path.join(root, entry.name);
    const stat = await fs.lstat(directory).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    if (stat?.isDirectory() && Date.now() - stat.mtimeMs > 24 * 60 * 60 * 1000) {
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
}

module.exports = { stageVerifiedInstaller, cleanOldInstallerStaging, MAX_INSTALLER_BYTES };
