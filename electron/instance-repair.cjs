'use strict';

const fs = require('node:fs');
const io = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const AdmZip = require('adm-zip');
const { resolveContainedPath } = require('./path-utils.cjs');

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const ASSETS_BASE = 'https://resources.download.minecraft.net/';
const MOJANG_LIBRARIES = 'https://libraries.minecraft.net/';
const MAX_METADATA = 64 * 1024 * 1024;
const MAX_BINARY = 256 * 1024 * 1024;
const SHA1 = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const ALLOWED_HOSTS = new Set([
  'piston-meta.mojang.com', 'piston-data.mojang.com', 'launchermeta.mojang.com',
  'launcher.mojang.com', 'libraries.minecraft.net', 'resources.download.minecraft.net',
  'meta.fabricmc.net', 'maven.fabricmc.net', 'meta.quiltmc.org', 'maven.quiltmc.org',
  'maven.minecraftforge.net', 'maven.neoforged.net', 'repo.maven.apache.org', 'repo1.maven.org',
]);
const LOADER_BASE = {
  fabric: 'https://maven.fabricmc.net/',
  quilt: 'https://maven.quiltmc.org/repository/release/',
  forge: 'https://maven.minecraftforge.net/',
  neoforge: 'https://maven.neoforged.net/releases/',
};

function repairError(code) {
  return Object.assign(new Error(code), { code });
}

function cleanId(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._+-]{0,159}$/i.test(value);
}

function approvedUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw repairError('invalidMetadata'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !ALLOWED_HOSTS.has(url.hostname)) {
    throw repairError('untrustedSource');
  }
  return url.href;
}

function safeRel(value) {
  if (typeof value !== 'string' || value.length > 420 || value.includes('\\') ||
    value.split('/').some(part => !/^[a-z0-9_][a-z0-9._+@~-]*$/i.test(part) ||
      /[. ]$/.test(part) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))) {
    throw repairError('unsafePath');
  }
  return value;
}

function fingerprint(metadata) {
  if (SHA256.test(metadata?.sha256 || '')) return { algorithm: 'sha256', value: metadata.sha256.toLowerCase() };
  if (SHA1.test(metadata?.sha1 || '')) return { algorithm: 'sha1', value: metadata.sha1.toLowerCase() };
  return null;
}

function bytesMatch(bytes, expected) {
  return crypto.createHash(expected.algorithm).update(bytes).digest('hex') === expected.value;
}

function sizeOf(metadata) {
  return Number.isSafeInteger(metadata?.size) && metadata.size >= 0 ? metadata.size : null;
}

function parseJson(bytes) {
  try {
    const data = JSON.parse(bytes.toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch { throw repairError('invalidMetadata'); }
}

async function fetchOfficial(value, fetchImpl, signal) {
  const request = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
  let url = approvedUrl(value);
  for (let redirects = 0; redirects < 5; redirects += 1) {
    request.throwIfAborted();
    let response;
    try {
      response = await fetchImpl(url, { signal: request, redirect: 'manual' });
    } catch (error) {
      signal.throwIfAborted();
      throw repairError('network');
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location) throw repairError('network');
      url = approvedUrl(new URL(location, url));
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw repairError(response.status === 404 ? 'notFound' : 'network');
    }
    return { response, request };
  }
  throw repairError('network');
}

async function fetchBytes(value, fetchImpl, signal, limit = MAX_METADATA) {
  const { response, request } = await fetchOfficial(value, fetchImpl, signal);
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of response.body) {
      request.throwIfAborted();
      size += chunk.length;
      if (size > limit) throw repairError('size');
      chunks.push(Buffer.from(chunk));
    }
  } catch (error) {
    signal.throwIfAborted();
    throw error?.code === 'size' ? error : repairError('network');
  }
  return Buffer.concat(chunks, size);
}

async function lstatOrMissing(file) {
  try { return await io.lstat(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function cachePath(root, rel, create) {
  const parts = safeRel(rel).split('/');
  const target = resolveContainedPath(root, rel);
  let current = root;
  for (const dir of ['', ...parts.slice(0, -1)]) {
    if (dir) current = path.join(current, dir);
    let status = await lstatOrMissing(current);
    if (!status && create) {
      try { await io.mkdir(current); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      status = await io.lstat(current);
    }
    if (!status) return target;
    if (status.isSymbolicLink() || !status.isDirectory()) throw repairError('unsafePath');
  }
  const stat = await lstatOrMissing(target);
  if (stat && (stat.isSymbolicLink() || !stat.isFile())) throw repairError('unsafePath');
  return target;
}

async function currentMatches(target, expected, size, signal) {
  const stat = await lstatOrMissing(target);
  if (!stat) return false;
  if (!stat.isFile() || stat.isSymbolicLink()) throw repairError('unsafePath');
  if (size !== null && stat.size !== size) return false;
  const hash = crypto.createHash(expected.algorithm);
  for await (const chunk of fs.createReadStream(target, { signal })) hash.update(chunk);
  return hash.digest('hex') === expected.value;
}

async function publishVerified(root, rel, write, signal, expected = null, size = null) {
  const target = await cachePath(root, rel, true);
  const part = target + '.repair-' + crypto.randomUUID() + '.part';
  const file = await io.open(part, 'wx', 0o600);
  try {
    await write(file);
    await file.close();
    signal.throwIfAborted();
    await cachePath(root, rel, false);
    if (expected && await currentMatches(target, expected, size, signal)) return false;
    signal.throwIfAborted();
    await io.rename(part, target);
    return true;
  } finally {
    try { await file.close(); } finally { await io.rm(part, { force: true }); }
  }
}

function readEmbedded(entry) {
  if (entry.isDirectory || entry.header.size > MAX_BINARY) throw repairError('size');
  const bytes = entry.getData();
  if (bytes.length > MAX_BINARY) throw repairError('size');
  return bytes;
}

async function repairBinary(root, item, expected, fetchImpl, signal, embedded = null) {
  const target = await cachePath(root, item.rel, false);
  if (await currentMatches(target, expected, item.size, signal)) return false;
  if (embedded) {
    if (item.size !== null && embedded.length !== item.size) throw repairError('size');
    if (!bytesMatch(embedded, expected)) throw repairError('checksum');
    return publishVerified(root, item.rel, file => file.writeFile(embedded, { signal }), signal, expected, item.size);
  }
  if (!item.url) throw repairError('notDownloadable');
  return publishVerified(root, item.rel, async (file) => {
    const { response, request } = await fetchOfficial(item.url, fetchImpl, signal);
    const hash = crypto.createHash(expected.algorithm);
    let length = 0;
    const meter = new Transform({
      transform(chunk, _encoding, done) {
        length += chunk.length;
        if (length > MAX_BINARY || (item.size !== null && length > item.size)) return done(repairError('size'));
        hash.update(chunk);
        done(null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(response.body), meter, file.createWriteStream(), { signal: request });
    } catch (error) {
      signal.throwIfAborted();
      if (error.code === 'size') throw error;
      throw repairError(error?.syscall && error?.code !== 'ECONNRESET' ? 'filesystem' : 'network');
    }
    if (item.size !== null && length !== item.size) throw repairError('size');
    if (hash.digest('hex') !== expected.value) throw repairError('checksum');
  }, signal, expected, item.size);
}

async function verifyMetadata(url, expected, size, fetchImpl, signal) {
  const incoming = await fetchBytes(url, fetchImpl, signal);
  if (size !== null && incoming.length !== size) throw repairError('size');
  if (expected && !bytesMatch(incoming, expected)) throw repairError('checksum');
  const data = parseJson(incoming);
  return { incoming, data };
}

function equivalentJson(a, b) {
  const valid = value => value !== null && typeof value === 'object';
  if (!valid(a) || !valid(b)) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.keys(a);
  const right = Object.keys(b);
  return left.length === right.length && left.every(key => Object.hasOwn(b, key) && equivalentJson(a[key], b[key]));
}

async function installMetadata(root, rel, trusted, signal, compareParsed) {
  const target = await cachePath(root, rel, false);
  const stat = await lstatOrMissing(target);
  if (stat && stat.size <= MAX_METADATA) {
    const current = await io.readFile(target, { signal });
    if (current.equals(trusted.incoming)) return false;
    if (compareParsed) {
      try { if (equivalentJson(parseJson(current), trusted.data)) return false; }
      catch (error) { if (error.code !== 'invalidMetadata') throw error; }
    }
  }
  return publishVerified(root, rel, file => file.writeFile(trusted.incoming, { signal }), signal);
}

function item(rel, entry, url = entry?.url, sidecar = false) {
  return { rel: safeRel(rel), url, expected: fingerprint(entry), size: sizeOf(entry), sidecar };
}

async function sidecarHash(value, fetchImpl, signal) {
  const url = new URL(approvedUrl(value));
  if (url.search || url.hash) return null;
  try {
    const raw = (await fetchBytes(url.href + '.sha1', fetchImpl, signal, 4096)).toString('utf8').trim();
    const m = raw.match(/^([a-f0-9]{40})(?:[ \t]+[^\r\n]+)?$/i);
    return m ? { algorithm: 'sha1', value: m[1].toLowerCase() } : null;
  } catch (error) {
    if (error.code === 'notFound') return null;
    throw error;
  }
}

function selectedLoader(instance) {
  const loader = instance.loader || 'vanilla';
  const base = instance.mcVersion;
  if (loader === 'vanilla') return { loader };
  if (!Object.hasOwn(LOADER_BASE, loader)) throw repairError('unknownLoader');
  const fabricLike = loader === 'fabric' || loader === 'quilt';
  const prefix = fabricLike ? loader + '-loader-' : loader === 'forge' ? base + '-forge-' : 'neoforge-';
  const suffix = fabricLike ? '-' + base : '';
  const installed = instance.customVersionId;
  let version = instance.loaderVersion;
  if (installed) {
    if (!cleanId(installed) || !installed.startsWith(prefix) || !installed.endsWith(suffix)) {
      throw repairError('unknownLoader');
    }
    const installedVersion = installed.slice(prefix.length, suffix ? -suffix.length : undefined);
    if (version && version !== 'latest' && version !== installedVersion) throw repairError('unknownLoader');
    version = installedVersion;
  }
  if (!cleanId(version) || version === 'latest') throw repairError('unknownLoader');
  return { loader, version, id: prefix + version + suffix, installed: Boolean(installed) };
}

function zipJson(jar, name) {
  const entry = jar.getEntry(name);
  if (!entry || entry.isDirectory || entry.header.size > MAX_METADATA) throw repairError('invalidMetadata');
  const bytes = entry.getData();
  if (bytes.length > MAX_METADATA) throw repairError('size');
  return parseJson(bytes);
}

async function trustedLoader(instance, selected, fetchImpl, signal) {
  const { mcVersion } = instance;
  const { loader, version, id } = selected;
  if (loader === 'fabric' || loader === 'quilt') {
    const endpoint = loader === 'fabric' ? 'https://meta.fabricmc.net/v2/' : 'https://meta.quiltmc.org/v3/';
    const url = endpoint + 'versions/loader/' + encodeURIComponent(mcVersion) + '/' + encodeURIComponent(version) + '/profile/json';
    const data = parseJson(await fetchBytes(url, fetchImpl, signal));
    if (data.inheritsFrom !== mcVersion || !Array.isArray(data.libraries)) throw repairError('invalidMetadata');
    data.id = id; // match the installed launcher profile filename, including Quilt's suffix
    return { data, incoming: Buffer.from(JSON.stringify(data, null, 2)), derived: false };
  }
  const coordinate = loader === 'forge' ? mcVersion + '-' + version : version;
  const group = loader === 'forge' ? 'net/minecraftforge/forge' : 'net/neoforged/neoforge';
  const base = LOADER_BASE[loader] + group + '/' + encodeURIComponent(coordinate) + '/';
  const url = base + (loader === 'forge' ? 'forge-' : 'neoforge-') + encodeURIComponent(coordinate) + '-installer.jar';
  const expected = await sidecarHash(url, fetchImpl, signal);
  if (!expected) return null;
  const bytes = await fetchBytes(url, fetchImpl, signal);
  if (!bytesMatch(bytes, expected)) throw repairError('checksum');
  const jar = new AdmZip(bytes);
  const spec = zipJson(jar, 'install_profile.json');
  const data = spec.versionInfo || zipJson(jar, 'version.json');
  if (data.inheritsFrom !== mcVersion || !Array.isArray(data.libraries)) throw repairError('invalidMetadata');
  data.id = id;
  return { data, incoming: Buffer.from(JSON.stringify(data, null, 2)), jar, derived: Boolean(spec.processors?.length) };
}

/** Verify and repair only the launcher-owned shared Minecraft cache. */
async function repairInstance({ root, instance, signal = new AbortController().signal, fetchImpl = globalThis.fetch, resolveLibraryArtifacts, onProgress = () => {} }) {
  const result = { status: 'failed', verified: 0, repaired: 0, unverified: 0, failed: 0, issues: [] };
  const nativeArchives = [];
  const jnaArchives = [];
  let stage = 'metadata';
  let completed = 0;
  let total = 0;
  let lastReport = 0;
  const progress = (force = false) => {
    if (force || Date.now() - lastReport >= 150) {
      lastReport = Date.now();
      try {
        onProgress({ stage, completed, total, verified: result.verified, repaired: result.repaired, failed: result.failed, unverified: result.unverified });
      } catch { /* a closed progress view must not stop file cleanup */ }
    }
  };
  const issue = (kind, code, target) => {
    result[kind] += 1;
    if (result.issues.length < 60) result.issues.push({ kind, code, target });
  };
  const errorCode = error => ['checksum','size','network','notFound','untrustedSource','unsafePath','invalidMetadata','notDownloadable','unknownLoader'].includes(error?.code)
    ? error.code : 'filesystem';
  const reportMatch = replaced => result[replaced ? 'repaired' : 'verified'] += 1;
  try {
    signal.throwIfAborted();
    if (!cleanId(instance.mcVersion)) throw repairError('invalidMetadata');
    progress(true);
    const manifest = parseJson(await fetchBytes(MANIFEST_URL, fetchImpl, signal));
    const versionEntry = manifest.versions?.find?.(entry => entry?.id === instance.mcVersion);
    if (!versionEntry?.url) throw repairError('invalidMetadata');
    const versionName = instance.mcVersion;
    const versionPath = 'versions/' + versionName + '/' + versionName + '.json';
    const versionHash = fingerprint(versionEntry);
    const version = await verifyMetadata(versionEntry.url, versionHash, sizeOf(versionEntry), fetchImpl, signal);
    if (version.data.id !== instance.mcVersion) throw repairError('invalidMetadata');
    if (versionHash) reportMatch(await installMetadata(root, versionPath, version, signal, true));
    else issue('unverified', 'missingHash', versionPath);

    const queue = new Map();
    const conflicts = new Set();
    function add(entry) {
      const key = process.platform === 'win32' ? entry.rel.toLowerCase() : entry.rel;
      if (conflicts.has(key)) return;
      const previous = queue.get(key);
      if (previous?.expected && entry.expected && (previous.expected.value !== entry.expected.value || previous.expected.algorithm !== entry.expected.algorithm)) {
        queue.delete(key);
        conflicts.add(key);
        issue('failed', 'conflictingMetadata', entry.rel);
      } else if (!previous) {
        queue.set(key, entry);
      } else {
        // A second metadata entry may supply a URL, but it must not discard a published hash.
        queue.set(key, {
          ...previous,
          expected: previous.expected || entry.expected,
          size: previous.size ?? entry.size,
          url: previous.url || entry.url,
          embedded: previous.embedded || entry.embedded,
          sidecar: previous.sidecar || entry.sidecar,
          native: previous.native || entry.native,
        });
      }
    }
    function addLibraries(libraries, defaultRepo, loader, installerJar = null) {
      if (!Array.isArray(libraries)) return;
      for (const library of libraries) {
        for (const art of resolveLibraryArtifacts(library, defaultRepo)) {
          const download = [library.downloads?.artifact, ...Object.values(library.downloads?.classifiers || {})]
            .find(candidate => candidate?.path === art.relPath);
          const url = download && Object.hasOwn(download, 'url') && !download.url ? null : art.url;
          try {
            const entry = item('libraries/' + art.relPath, download, url, Boolean(loader));
            // The Windows launcher targets x64. Other architectures can contain DLLs
            // with identical names but different contents; never extract them here.
            entry.native = art.isNative === true && !/natives-windows-(?:arm64|x86)(?:[.@/-]|$)/i.test(art.relPath);
            if (!url && installerJar) entry.embedded = installerJar.getEntry('maven/' + art.relPath);
            add(entry);
          }
          catch (error) { issue('failed', errorCode(error), 'libraries'); }
        }
      }
    }

    const client = version.data.downloads?.client;
    const clientPath = 'versions/' + versionName + '/' + versionName + '.jar';
    add(item(clientPath, client));
    addLibraries(version.data.libraries, MOJANG_LIBRARIES, false);

    if (instance.loader && instance.loader !== 'vanilla') {
      stage = 'loader';
      progress(true);
      try {
        const picked = selectedLoader(instance);
        const loaderPath = 'versions/' + picked.id + '/' + picked.id + '.json';
        if (!picked.installed) issue('unverified', 'loaderAssociation', picked.id);
        const profile = await trustedLoader(instance, picked, fetchImpl, signal);
        if (!profile) issue('unverified', 'missingHash', loaderPath);
        else {
          reportMatch(await installMetadata(root, loaderPath, profile, signal, true));
          addLibraries(profile.data.libraries, LOADER_BASE[picked.loader], true, profile.jar);
          if (profile.derived) issue('unverified', 'generatedLoaderFiles', picked.id);
        }
      } catch (error) {
        signal.throwIfAborted();
        issue(error.code === 'unknownLoader' ? 'unverified' : 'failed', errorCode(error), instance.loader);
      }
    }

    stage = 'assetsIndex';
    progress(true);
    const index = version.data.assetIndex;
    if (!cleanId(index?.id) || !index?.url) issue('unverified', 'missingIndex', 'assets/indexes');
    else {
      const rel = 'assets/indexes/' + index.id + '.json';
      try {
        const expected = fingerprint(index);
        const indexData = await verifyMetadata(index.url, expected, sizeOf(index), fetchImpl, signal);
        if (!indexData.data.objects || Array.isArray(indexData.data.objects) || typeof indexData.data.objects !== 'object') {
          throw repairError('invalidMetadata');
        }
        if (expected) reportMatch(await installMetadata(root, rel, indexData, signal, false));
        else issue('unverified', 'missingHash', rel);
        // An older version may need per-instance resource copies. Never modify those user-facing directories.
        if (indexData.data.virtual || indexData.data.map_to_resources || ['legacy', 'pre-1.6'].includes(index.id)) {
          issue('unverified', 'legacyAssetCopies', 'assets/objects');
        }
        for (const object of Object.values(indexData.data.objects)) {
          if (!object || !SHA1.test(object.hash || '')) { issue('failed', 'invalidMetadata', rel); continue; }
          const hash = object.hash.toLowerCase();
          const name = hash.slice(0, 2) + '/' + hash;
          add(item('assets/objects/' + name, { sha1: hash, size: object.size }, ASSETS_BASE + name));
        }
      } catch (error) {
        signal.throwIfAborted();
        issue('failed', errorCode(error), rel);
      }
    }

    stage = 'files';
    const entries = [...queue.values()];
    total = entries.length;
    progress(true);
    async function worker() {
      while (!signal.aborted) {
        const index = cursor++;
        if (index >= entries.length) return;
        const entry = entries[index];
        try {
          const embedded = entry.embedded ? readEmbedded(entry.embedded) : null;
          // Embedded artifacts inherit trust from the checksummed official installer archive.
          const expected = entry.expected || (embedded
            ? { algorithm: 'sha256', value: crypto.createHash('sha256').update(embedded).digest('hex') }
            : entry.sidecar && entry.url ? await sidecarHash(entry.url, fetchImpl, signal) : null);
          if (!expected) issue('unverified', 'missingHash', entry.rel);
          else {
            let replaced;
            try {
              replaced = await repairBinary(root, entry, expected, fetchImpl, signal, embedded);
            } catch (error) {
              // Retry a transient network failure once; integrity and filesystem
              // failures must still be reported without bypassing verification.
              if (error.code !== 'network' || signal.aborted) throw error;
              replaced = await repairBinary(root, entry, expected, fetchImpl, signal, embedded);
            }
            reportMatch(replaced);
            if (entry.native) nativeArchives.push({ entry, expected });
            if (/^libraries\/net\/java\/dev\/jna\/jna\/[^/]+\/jna-[^/]+\.jar$/i.test(entry.rel)) jnaArchives.push({ entry, expected });
          }
        } catch (error) {
          if (!signal.aborted) issue('failed', errorCode(error), entry.rel);
        } finally {
          completed += 1;
          progress();
        }
      }
    }
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(8, total) }, worker));
    signal.throwIfAborted();
    progress(true);
    if (nativeArchives.length) {
      stage = 'natives';
      total = 0;
      completed = 0;
      progress(true);
      const nativeFiles = new Map();
      const ambiguous = new Set();
      const jnaDigests = new Set();
      let extractedBytes = 0;
      for (const { entry, expected } of jnaArchives) {
        try {
          const target = await cachePath(root, entry.rel, false);
          if ((await io.stat(target)).size > MAX_BINARY) continue;
          const archive = await io.readFile(target, { signal });
          if (!bytesMatch(archive, expected)) continue;
          const dll = new AdmZip(archive).getEntry('com/sun/jna/win32-x86-64/jnidispatch.dll');
          if (dll) jnaDigests.add(crypto.createHash('sha256').update(readEmbedded(dll)).digest('hex'));
        } catch (error) { signal.throwIfAborted(); }
      }
      for (const { entry, expected } of nativeArchives.sort((a, b) => a.entry.rel.localeCompare(b.entry.rel))) {
        signal.throwIfAborted();
        try {
          const target = await cachePath(root, entry.rel, false);
          const stat = await io.stat(target);
          if (stat.size > MAX_BINARY) throw repairError('size');
          const archive = await io.readFile(target, { signal });
          if (!bytesMatch(archive, expected)) throw repairError('checksum');
          const dlls = new AdmZip(archive).getEntries().filter(member => !member.isDirectory && /\.dll$/i.test(member.entryName));
          if (!dlls.length) issue('unverified', 'nativeArchiveEmpty', entry.rel);
          if (dlls.length > 512) throw repairError('size');
          for (const dll of dlls) {
            const name = safeRel(path.posix.basename(dll.entryName));
            const key = name.toLowerCase();
            if (ambiguous.has(key)) continue;
            extractedBytes += dll.header.size;
            if (extractedBytes > 192 * 1024 * 1024) throw repairError('size');
            const bytes = readEmbedded(dll);
            const value = crypto.createHash('sha256').update(bytes).digest('hex');
            const old = nativeFiles.get(key);
            if (old && old.digest.value !== value) {
              nativeFiles.delete(key);
              ambiguous.add(key);
              issue('failed', 'conflictingMetadata', 'natives/' + versionName + '/' + name);
            } else if (!old) nativeFiles.set(key, { name, bytes, digest: { algorithm: 'sha256', value } });
          }
        } catch (error) {
          signal.throwIfAborted();
          issue('failed', errorCode(error), entry.rel);
        }
      }
      total = nativeFiles.size * 2;
      progress(true);
      for (const { name, bytes, digest } of nativeFiles.values()) {
        for (const directory of ['natives/' + versionName + '/', 'natives/' + versionName + '/java/']) {
          const rel = directory + name;
          try {
            const target = await cachePath(root, rel, false);
            if (await currentMatches(target, digest, bytes.length, signal)) reportMatch(false);
            else reportMatch(await publishVerified(root, rel, (file) => file.writeFile(bytes, { signal }), signal, digest, bytes.length));
          } catch (error) {
            signal.throwIfAborted();
            issue('failed', errorCode(error), rel);
          }
          completed += 1;
          progress();
        }
      }
      for (const directory of ['natives/' + versionName + '/', 'natives/' + versionName + '/java/']) {
        try {
          const target = await cachePath(root, directory + '_repair-sentinel', false);
          const files = await io.readdir(path.dirname(target), { withFileTypes: true });
          for (const file of files) {
            const key = file.name.toLowerCase();
            if (key.endsWith('.dll') && !nativeFiles.has(key) && !ambiguous.has(key)) {
              const rel = directory + file.name;
              let verifiedJna = false;
              if (/^jna[0-9]+\.dll$/i.test(file.name) && jnaDigests.size) {
                const candidate = await cachePath(root, rel, false);
                const stat = await io.lstat(candidate);
                if (stat.size <= MAX_BINARY) {
                  const bytes = await io.readFile(candidate, { signal });
                  verifiedJna = jnaDigests.has(crypto.createHash('sha256').update(bytes).digest('hex'));
                }
              }
              if (verifiedJna) result.verified += 1;
              else issue('unverified', 'unknownNative', rel);
            }
          }
        } catch (error) {
          if (error.code !== 'ENOENT') issue('failed', errorCode(error), directory);
        }
      }
      signal.throwIfAborted();
      progress(true);
    }
    result.status = result.failed ? 'failed' : result.unverified ? 'incomplete' : 'verified';
    return result;
  } catch (error) {
    if (signal.aborted) result.status = 'canceled';
    else issue('failed', errorCode(error), stage);
    return result;
  }
}

module.exports = { repairInstance, MANIFEST_URL };

