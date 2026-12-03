const fs = require('node:fs/promises');
const path = require('node:path');
const { constants } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const GAME_SOURCES = new Set([
  'https://piston-meta.mojang.com', 'https://piston-data.mojang.com',
  'https://launchermeta.mojang.com', 'https://launcher.mojang.com',
  'https://libraries.minecraft.net', 'https://resources.download.minecraft.net',
  'https://meta.fabricmc.net', 'https://maven.fabricmc.net',
  'https://meta.quiltmc.org', 'https://maven.quiltmc.org',
  'https://maven.minecraftforge.net', 'https://maven.neoforged.net',
  'https://repo.maven.apache.org', 'https://repo1.maven.org',
]);
const CATALOG_SOURCES = new Set([
  'https://cdn.modrinth.com', 'https://edge.forgecdn.net',
  'https://mediafilez.forgecdn.net', 'https://media.forgecdn.net',
]);
const MODPACK_SOURCES = new Set([
  'https://cdn.modrinth.com', 'https://github.com',
  'https://raw.githubusercontent.com', 'https://gitlab.com',
]);
const GITHUB_ASSET_SOURCES = new Set([
  'https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com',
  'https://github-releases.githubusercontent.com',
]);
const redirectCodes = new Set([301, 302, 303, 307, 308]);

function approvedDownload(value, source, redirect = false) {
  const url = new URL(value);
  let approved = false;
  switch (source) {
    case 'game': approved = GAME_SOURCES.has(url.origin); break;
    case 'catalog': approved = CATALOG_SOURCES.has(url.origin); break;
    case 'modpack':
      approved = MODPACK_SOURCES.has(url.origin) || (redirect && GITHUB_ASSET_SOURCES.has(url.origin));
      break;
    case 'java':
      approved = (url.origin === 'https://github.com' &&
        /^\/adoptium\/temurin[0-9]+-binaries\/releases\/download\//i.test(url.pathname)) ||
        (redirect && GITHUB_ASSET_SOURCES.has(url.origin));
      break;
  }
  if (!approved || url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new Error('Source de téléchargement non autorisée.');
  }
  return url.href;
}

async function fetchInstallerAsset(value, source, signal, fetchImpl) {
  let target = approvedDownload(value, source);
  for (let count = 0; count <= 4; count += 1) {
    signal.throwIfAborted();
    const response = await fetchImpl(target, { signal, redirect: 'manual' });
    if (!redirectCodes.has(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel().catch(() => {});
    if (!location || count === 4) throw new Error('Redirection de téléchargement invalide.');
    target = approvedDownload(new URL(location, target), source, true);
  }
  throw new Error('Redirection de téléchargement invalide.');
}

async function installDownload(url, destination, { signal, sha1, sha256, sha512, size, onProgress, createOnly, fetchImpl = globalThis.fetch, source = 'game' } = {}) {
  const requestSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(180000)]);
  requestSignal.throwIfAborted();
  approvedDownload(url, source);
  const temp = destination + '.' + randomUUID() + '.part';
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const handle = await fs.open(temp, 'wx');
  try {
    const response = await fetchInstallerAsset(url, source, requestSignal, fetchImpl);
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Le téléchargement a échoué (HTTP ${response.status}).`);
    }
    const declared = Number(response.headers.get('content-length')) || 0;
    const total = size || (response.headers.get('content-encoding') ? 0 : declared);
    const expectedHash = sha512 || sha256 || sha1;
    const hash = expectedHash ? createHash(sha512 ? 'sha512' : sha256 ? 'sha256' : 'sha1') : undefined;
    let bytes = 0;
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (total && bytes > total) return callback(new Error('La taille du fichier téléchargé ne correspond pas.'));
        hash?.update(chunk);
        if (total) onProgress?.({ downloadedBytes: bytes, totalBytes: total, percent: Math.min(99, Math.floor(bytes / total * 100)) });
        callback(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), meter, handle.createWriteStream(), { signal: requestSignal });
    if (!bytes || (total && bytes !== total)) throw new Error('Téléchargement incomplet.');
    if (hash && hash.digest('hex') !== expectedHash.toLowerCase()) throw new Error('L’empreinte du fichier téléchargé ne correspond pas.');
    requestSignal.throwIfAborted();
    if (createOnly) await fs.link(temp, destination);
    else await fs.rename(temp, destination);
    return destination;
  } finally {
    await handle.close();
    await fs.rm(temp, { force: true });
  }
}


async function cachedArtifactMatches(filename, { signal, sha1, size } = {}) {
  signal?.throwIfAborted();
  let handle;
  try {
    handle = await fs.open(filename, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW || 0));
    const stat = await handle.stat();
    if (!stat.isFile() || !stat.size || (size != null && stat.size !== size)) return false;
    if (!sha1) return true;
    if (!/^[0-9a-f]{40}$/i.test(sha1)) return false;
    const hash = createHash('sha1');
    const reader = handle.createReadStream({ signal });
    for await (const chunk of reader) hash.update(chunk);
    return hash.digest('hex') === sha1.toLowerCase();
  } catch (error) {
    signal?.throwIfAborted();
    if (['ENOENT', 'ELOOP'].includes(error.code)) return false;
    throw error;
  } finally { await handle?.close().catch(() => {}); }
}

async function runInstallPool(items, concurrency, signal, workerFn) {
  let index = 0;
  let failure;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!failure && !signal.aborted && index < items.length) {
      try { await workerFn(items[index++]); } catch (error) { failure ??= error; }
    }
  });
  await Promise.all(workers);
  signal.throwIfAborted();
  if (failure) throw failure;
}

async function installMetadataBytes(url, signal, fetchImpl) {
  const request = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  const response = await fetchInstallerAsset(url, 'game', request, fetchImpl);
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Impossible de récupérer le catalogue Minecraft.');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 8 * 1024 * 1024) throw new Error('Le catalogue Minecraft est trop volumineux.');
    chunks.push(chunk);
  }
  request.throwIfAborted();
  return Buffer.concat(chunks);
}

function parseInstallJson(bytes) {
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error('Le catalogue Minecraft est invalide.'); }
}

async function installManifest(url, signal, fetchImpl = globalThis.fetch) {
  return parseInstallJson(await installMetadataBytes(url, signal, fetchImpl));
}

async function installVersionMetadata(entry, signal, fetchImpl = globalThis.fetch) {
  if (typeof entry.sha1 !== 'string' || !/^[0-9a-f]{40}$/i.test(entry.sha1)) {
    throw new Error('Empreinte des métadonnées Minecraft manquante ou invalide.');
  }
  const bytes = await installMetadataBytes(entry.url, signal, fetchImpl);
  if (createHash('sha1').update(bytes).digest('hex') !== entry.sha1.toLowerCase()) {
    throw new Error('L’empreinte des métadonnées Minecraft ne correspond pas.');
  }
  const metadata = parseInstallJson(bytes);
  if (metadata?.id !== entry.id || !Array.isArray(metadata.libraries) ||
      typeof metadata.downloads?.client?.url !== 'string' || typeof metadata.assetIndex?.url !== 'string') {
    throw new Error('Les métadonnées de la version Minecraft sont invalides.');
  }
  approvedDownload(metadata.downloads.client.url, 'game');
  approvedDownload(metadata.assetIndex.url, 'game');
  return { metadata, bytes };
}

async function installForgeCatalog(signal, fetchImpl = globalThis.fetch) {
  const bytes = await installMetadataBytes(
    'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml', signal, fetchImpl
  );
  const xml = bytes.toString('utf8');
  return Array.from(xml.matchAll(/<version>\s*([a-z0-9][a-z0-9._+\-]{0,159})\s*<\/version>/gi), (match) => match[1]);
}

function selectMavenVersion(catalog, prefix, requested, allowLatest = false) {
  if (!Array.isArray(catalog)) return undefined;
  return catalog.find((version) => typeof version === 'string' && version.startsWith(prefix) &&
    (requested ? version === requested : allowLatest));
}

module.exports = {
  installDownload, runInstallPool, installManifest, installVersionMetadata,
  installForgeCatalog, selectMavenVersion, cachedArtifactMatches,
};
