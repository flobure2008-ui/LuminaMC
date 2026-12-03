const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

async function installDownload(url, destination, { signal, sha1, size, onProgress, fetchImpl = globalThis.fetch } = {}) {
  const requestSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(180000)]);
  requestSignal.throwIfAborted();
  const temp = destination + '.' + randomUUID() + '.part';
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const handle = await fs.open(temp, 'wx');
  try {
    const response = await fetchImpl(url, { signal: requestSignal });
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Le téléchargement a échoué (HTTP ${response.status}).`);
    }
    const declared = Number(response.headers.get('content-length')) || 0;
    const total = size || (response.headers.get('content-encoding') ? 0 : declared);
    const hash = sha1 ? createHash('sha1') : undefined;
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
    if (hash && hash.digest('hex') !== sha1.toLowerCase()) throw new Error('L’empreinte du fichier téléchargé ne correspond pas.');
    requestSignal.throwIfAborted();
    await fs.rename(temp, destination);
    return destination;
  } finally {
    await handle.close();
    await fs.rm(temp, { force: true });
  }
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

async function installManifest(url, signal) {
  const request = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  const response = await globalThis.fetch(url, { signal: request });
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
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('Le catalogue Minecraft est invalide.'); }
}

module.exports = { installDownload, runInstallPool, installManifest };
