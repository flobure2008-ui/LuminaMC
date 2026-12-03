const { installDownload, runInstallPool } = require('./install-download.cjs');
const { resolveContainedPath } = require('./path-utils.cjs');

function selectModrinthVersion(versions, { mcVersion, loader }, projectType) {
  return (Array.isArray(versions) ? versions : []).find((version) =>
    (projectType === 'shader' || projectType === 'resourcepack' || version?.game_versions?.includes(mcVersion))
    && (projectType !== 'mod' || (loader && loader !== 'vanilla' && version?.loaders?.includes(loader))));
}

function selectCurseForgeFile(files, mcVersion) {
  return (Array.isArray(files) ? files : []).find((file) => file?.gameVersions?.includes(mcVersion) && file.downloadUrl);
}

function modpackFileOptions(file) {
  if (!file || typeof file.path !== 'string' || !Number.isSafeInteger(file.fileSize) || file.fileSize <= 0 ||
      !/^[a-f0-9]{40}$/i.test(file.hashes?.sha1 || '') || !Array.isArray(file.downloads)) {
    throw new Error('Un fichier du modpack est manquant ou invalide.');
  }
  const downloads = file.downloads.map((value) => {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new Error('Source HTTPS requise pour un fichier du modpack.');
    }
    return url.href;
  });
  if (!downloads.length) throw new Error('Aucun téléchargement disponible pour un fichier requis du modpack.');
  return { downloads, sha1: file.hashes.sha1, size: file.fileSize };
}

async function downloadModpackFiles(files, staging, { signal, onProgress, fetchImpl } = {}) {
  if (!Array.isArray(files)) throw new Error('Liste des fichiers du modpack invalide.');
  const activeSignal = signal || new AbortController().signal;
  const required = files.filter((file) => file?.env?.client !== 'unsupported');
  const targets = new Set();
  for (const file of required) {
    const target = resolveContainedPath(staging, file?.path);
    const key = process.platform === 'win32' ? target.toLowerCase() : target;
    if (targets.has(key)) throw new Error('Deux fichiers du modpack utilisent le même chemin.');
    targets.add(key);
  }
  let completed = 0;
  await runInstallPool(required, 6, activeSignal, async (file) => {
    try {
      const { downloads, sha1, size } = modpackFileOptions(file);
      const target = resolveContainedPath(staging, file.path);
      let failure;
      for (const url of downloads) {
        try {
          await installDownload(url, target, { signal: activeSignal, sha1, size, fetchImpl, source: 'modpack' });
          return;
        } catch (error) {
          activeSignal.throwIfAborted();
          failure = error;
        }
      }
      throw failure;
    } catch (error) {
      if (file?.env?.client !== 'optional') throw error;
      activeSignal.throwIfAborted();
    } finally { onProgress?.(++completed, required.length); }
  });
}

module.exports = { selectModrinthVersion, selectCurseForgeFile, modpackFileOptions, downloadModpackFiles };
