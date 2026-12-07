'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const { repairInstance, MANIFEST_URL } = require('../electron/instance-repair.cjs');

const version = '1.99.1';
const verUrl = 'https://piston-meta.mojang.com/testing/version.json';
const indexUrl = 'https://piston-meta.mojang.com/testing/index.json';
const clientUrl = 'https://piston-data.mojang.com/testing/client.jar';
const libUrl = 'https://libraries.minecraft.net/testing/good.jar';
const loaderLibUrl = 'https://maven.fabricmc.net/test/fabric/1.1.1/fabric-1.1.1.jar';
const sha = bytes => crypto.createHash('sha1').update(bytes).digest('hex');
const bytes = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));

async function setup(t, files = null) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumina-repair-test-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'minecraft_shared');
  const user = path.join(temp, 'instances', 'fixture');
  const preserve = ['saves/world/level.dat', 'screenshots/a.png', 'config/settings.cfg', 'mods/user.jar', 'options.txt'];
  const write = async (parent, rel, data) => {
    const file = path.join(parent, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
  };
  await fs.mkdir(root);
  for (const name of preserve) await write(user, name, bytes('user-custom: ' + name));

  const client = bytes('official client');
  const library = bytes('official library');
  const object = bytes('official object');
  const objectHash = sha(object);
  const objectRel = 'assets/objects/' + objectHash.slice(0, 2) + '/' + objectHash;
  const objectUrl = 'https://resources.download.minecraft.net/' + objectHash.slice(0, 2) + '/' + objectHash;
  const list = bytes({ objects: { 'icons/official.png': { hash: objectHash, size: object.length } } });
  const result = bytes({
    id: version,
    downloads: { client: { url: clientUrl, size: client.length, sha1: sha(client) } },
    assetIndex: { id: 'fixture', url: indexUrl, sha1: sha(list), size: list.length },
    libraries: [{ name: 'testing:good:1.0', downloads: { artifact: { url: libUrl, path: 'testing/good.jar', sha1: sha(library), size: library.length } } }],
  });
  const served = new Map([
    [MANIFEST_URL, bytes({ versions: [{ id: version, url: verUrl, sha1: sha(result) }] })],
    [verUrl, result], [indexUrl, list], [clientUrl, client], [libUrl, library], [objectUrl, object],
  ]);
  if (files) for (const [url, contents] of files) served.set(url, contents);
  const requests = [];
  const overrides = new Map();
  const instance = { id: 'fixture', mcVersion: version, loader: 'vanilla' };
  const expectedFiles = {
    ['versions/' + version + '/' + version + '.json']: result,
    ['versions/' + version + '/' + version + '.jar']: client,
    'assets/indexes/fixture.json': list,
    'libraries/testing/good.jar': library,
    [objectRel]: object,
  };
  const fetchImpl = async (url, opts) => {
    requests.push(url);
    assert.equal(opts.redirect, 'manual');
    if (overrides.has(url)) return overrides.get(url)(opts);
    const contents = served.get(url);
    return contents ? new Response(contents) : new Response(null, { status: 404 });
  };
  const progress = [];
  function run(signal) {
    return repairInstance({
      root, instance, fetchImpl, signal, onProgress: event => progress.push(event),
      resolveLibraryArtifacts: lib => [lib.downloads?.artifact || lib.fixture].filter(Boolean).map(a => ({ relPath: a.path, url: a.url, isNative: Boolean(a.isNative) })),
    });
  }
  async function noStaging() {
    const files = await fs.readdir(root, { recursive: true });
    assert.ok(!files.some(name => name.endsWith('.part')));
  }
  async function safeUserData() {
    for (const name of preserve) assert.deepEqual(await fs.readFile(path.join(user, name)), bytes('user-custom: ' + name));
  }
  return { root, user, instance, client, library, objectUrl, objectRel, expectedFiles,
    write, served, overrides, requests, progress, run, noStaging, safeUserData };
}

test('repair checks official metadata, repairs missing/corrupt files and leaves user data alone', { timeout: 5000 }, async t => {
  const f = await setup(t);
  await f.write(f.root, 'libraries/testing/good.jar', f.library);
  await f.write(f.root, f.objectRel, bytes('wrong hash'));
  const repaired = await f.run();
  assert.equal(repaired.status, 'verified');
  assert.equal(repaired.repaired, 4);
  assert.equal(repaired.verified, 1);
  assert.equal(repaired.failed, 0);
  assert.equal(f.requests.filter(url => url === libUrl).length, 0, 'valid file must not be downloaded or replaced');
  for (const [file, contents] of Object.entries(f.expectedFiles)) assert.deepEqual(await fs.readFile(path.join(f.root, file)), contents);
  const retry = await f.run();
  assert.equal(retry.status, 'verified');
  assert.equal(retry.verified, 5);
  assert.equal(retry.repaired, 0);
  assert.ok(f.progress.some(event => event.stage === 'files' && event.total === event.completed));
  await f.safeUserData();
  await f.noStaging();
});

test('wrong checksum and failed downloads do not overwrite existing files or publish replacements', { timeout: 5000 }, async t => {
  const f = await setup(t);
  const old = bytes('previous bad');
  const target = 'versions/' + version + '/' + version + '.jar';
  await f.write(f.root, target, old);
  f.served.set(clientUrl, Buffer.alloc(f.client.length, 0x78));
  f.overrides.set(libUrl, () => new Response(null, { status: 503 }));
  const result = await f.run();
  assert.equal(result.status, 'failed');
  assert.equal(result.failed, 2);
  assert.ok(result.issues.some(entry => entry.code === 'checksum'));
  assert.ok(result.issues.some(entry => entry.code === 'network'));
  assert.deepEqual(await fs.readFile(path.join(f.root, target)), old);
  await assert.rejects(fs.stat(path.join(f.root, 'libraries/testing/good.jar')), { code: 'ENOENT' });
  await f.safeUserData();
  await f.noStaging();
});

test('retries a transient network failure before repairing the missing client', { timeout: 5000 }, async t => {
  const f = await setup(t);
  let attempts = 0;
  f.overrides.set(clientUrl, () => ++attempts === 1
    ? new Response(null, { status: 503 })
    : new Response(f.client));
  const result = await f.run();
  assert.equal(result.status, 'verified');
  assert.equal(attempts, 2);
  assert.deepEqual(await fs.readFile(path.join(f.root, 'versions', version, version + '.jar')), f.client);
  await f.noStaging();
});

test('cancellation during streaming closes and deletes staged data', { timeout: 5000 }, async t => {
  const f = await setup(t);
  const controller = new AbortController();
  f.overrides.set(clientUrl, () => new Response(new ReadableStream({
    start(writer) { writer.enqueue(bytes('first')); setTimeout(() => controller.abort(), 50); },
    cancel() {},
  })));
  const result = await f.run(controller.signal);
  assert.equal(result.status, 'canceled');
  await assert.rejects(fs.stat(path.join(f.root, 'versions', version, version + '.jar')), { code: 'ENOENT' });
  await f.safeUserData();
  await f.noStaging();
});

test('Fabric uses official source and Maven hashes; unsupported libraries are reported, not installed', { timeout: 5000 }, async t => {
  const f = await setup(t);
  Object.assign(f.instance, { loader: 'fabric', loaderVersion: '1.1.1', customVersionId: 'fabric-loader-1.1.1-' + version });
  const profileUrl = 'https://meta.fabricmc.net/v2/versions/loader/' + version + '/1.1.1/profile/json';
  const unavailable = 'https://maven.fabricmc.net/test/no-checksum.jar';
  f.served.set(profileUrl, bytes({
    id: f.instance.customVersionId, inheritsFrom: version,
    libraries: [
      { name: 'test:fabric:1.1.1', fixture: { path: 'test/fabric/1.1.1/fabric-1.1.1.jar', url: loaderLibUrl } },
      { name: 'test:unavailable:1.1.1', fixture: { path: 'test/no-checksum.jar', url: unavailable } },
    ],
  }));
  f.served.set(loaderLibUrl, bytes('fabric shim'));
  f.served.set(loaderLibUrl + '.sha1', bytes(sha(bytes('fabric shim'))));
  const result = await f.run();
  assert.equal(result.status, 'incomplete');
  assert.equal(result.unverified, 1);
  assert.ok(!f.requests.includes(unavailable));
  assert.deepEqual(await fs.readFile(path.join(f.root, 'libraries/test/fabric/1.1.1/fabric-1.1.1.jar')), bytes('fabric shim'));
  await f.safeUserData();
  await f.noStaging();
});

test('Forge accounts for processor-generated files without executing the installer', { timeout: 5000 }, async t => {
  const f = await setup(t);
  Object.assign(f.instance, { loader: 'forge', loaderVersion: '1.1.1', customVersionId: version + '-forge-1.1.1' });
  const installer = 'https://maven.minecraftforge.net/net/minecraftforge/forge/' + version + '-1.1.1/forge-' + version + '-1.1.1-installer.jar';
  const lib = 'https://maven.minecraftforge.net/test/forge/official.jar';
  const libBytes = bytes('official forge library');
  const jar = new AdmZip();
  jar.addFile('install_profile.json', bytes({ processors: [{ jar: 'not executed' }] }));
  jar.addFile('version.json', bytes({ inheritsFrom: version, libraries: [
    { name: 'test:forge:1.1.1', downloads: { artifact: { path: 'test/forge/official.jar', url: lib, sha1: sha(libBytes) } } },
  ] }));
  const stored = jar.toBuffer();
  f.served.set(installer + '.sha1', bytes(sha(stored)));
  f.served.set(installer, stored);
  f.served.set(lib, libBytes);
  const result = await f.run();
  assert.equal(result.status, 'incomplete');
  assert.ok(result.issues.some(entry => entry.code === 'generatedLoaderFiles'));
  assert.deepEqual(await fs.readFile(path.join(f.root, 'libraries/test/forge/official.jar')), libBytes);
  await f.safeUserData();
  await f.noStaging();
});


test('Quilt resolves the installed profile version instead of choosing the latest loader', { timeout: 5000 }, async t => {
  const f = await setup(t);
  Object.assign(f.instance, { loader: 'quilt', loaderVersion: 'latest', customVersionId: 'quilt-loader-1.6.1-' + version });
  const profile = 'https://meta.quiltmc.org/v3/versions/loader/' + version + '/1.6.1/profile/json';
  f.served.set(profile, bytes({ id:'quilt-official-profile', inheritsFrom: version, libraries: [] }));
  const result = await f.run();
  assert.equal(result.status, 'verified');
  assert.ok(f.requests.includes(profile));
  const file = path.join(f.root, 'versions', f.instance.customVersionId, f.instance.customVersionId + '.json');
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).id, f.instance.customVersionId);
  await f.safeUserData();
  await f.noStaging();
});

test('NeoForge takes embedded files from the checksum-verified installer without running it', { timeout: 5000 }, async t => {
  const f = await setup(t);
  Object.assign(f.instance, { loader: 'neoforge', loaderVersion: '99.1.1', customVersionId: 'neoforge-99.1.1' });
  const installer = 'https://maven.neoforged.net/releases/net/neoforged/neoforge/99.1.1/neoforge-99.1.1-installer.jar';
  const jar = new AdmZip();
  jar.addFile('install_profile.json', bytes({ processors: [{ jar: 'not executed' }] }));
  jar.addFile('version.json', bytes({ inheritsFrom: version, libraries: [
    { name: 'test:neoforge:99.1.1', downloads: { artifact: { path: 'test/neoforge/embedded.jar', url: '' } } },
  ] }));
  const member = bytes('official embedded artifact');
  jar.addFile('maven/test/neoforge/embedded.jar', member);
  const stored = jar.toBuffer();
  f.served.set(installer + '.sha1', bytes(sha(stored)));
  f.served.set(installer, stored);
  const result = await f.run();
  assert.equal(result.status, 'incomplete');
  assert.equal(result.failed, 0);
  assert.ok(result.issues.some(entry => entry.code === 'generatedLoaderFiles'));
  assert.deepEqual(await fs.readFile(path.join(f.root, 'libraries/test/neoforge/embedded.jar')), member);
  assert.ok(!f.requests.some(url => url.endsWith('/embedded.jar')));
  await f.safeUserData();
  await f.noStaging();
});

test('mismatched asset-index hash stops asset downloads without losing existing metadata', { timeout: 5000 }, async t => {
  const f = await setup(t);
  const original = bytes('old asset index kept until a valid replacement');
  await f.write(f.root, 'assets/indexes/fixture.json', original);
  f.served.set(indexUrl, Buffer.alloc(f.expectedFiles['assets/indexes/fixture.json'].length, 0x78));
  const result = await f.run();
  assert.equal(result.status, 'failed');
  assert.ok(result.issues.some(entry => entry.code === 'checksum' && entry.target === 'assets/indexes/fixture.json'));
  assert.ok(!f.requests.includes(f.objectUrl));
  assert.deepEqual(await fs.readFile(path.join(f.root, 'assets/indexes/fixture.json')), original);
  await f.safeUserData();
  await f.noStaging();
});


test('verifies extracted DLLs against a checksummed Windows native archive', { timeout: 5000 }, async t => {
  const f = await setup(t);
  const nativeUrl = 'https://libraries.minecraft.net/testing/natives-windows.jar';
  const dll = bytes('official native DLL bytes, not a real executable');
  const archive = new AdmZip();
  archive.addFile('native-fixture.dll', dll);
  const source = archive.toBuffer();
  const versionJson = JSON.parse(f.served.get(verUrl));
  versionJson.libraries.push({ name: 'testing:native:1.0', downloads: { artifact: {
    path: 'testing/natives-windows.jar', url: nativeUrl, isNative: true, size: source.length, sha1: sha(source),
  } } });
  const jna = new AdmZip();
  jna.addFile('com/sun/jna/win32-x86-64/jnidispatch.dll', bytes('verified jna'));
  const jnaSource = jna.toBuffer();
  const jnaUrl = 'https://libraries.minecraft.net/net/java/dev/jna/jna/5.14.0/jna-5.14.0.jar';
  versionJson.libraries.push({ downloads: { artifact: {
    path: 'net/java/dev/jna/jna/5.14.0/jna-5.14.0.jar', url: jnaUrl, size: jnaSource.length, sha1: sha(jnaSource),
  } } });
  const manifest = bytes(versionJson);
  f.served.set(verUrl, manifest);
  f.served.set(MANIFEST_URL, bytes({ versions: [{ id: version, url: verUrl, sha1: sha(manifest) }] }));
  f.served.set(nativeUrl, source);
  f.served.set(jnaUrl, jnaSource);
  await f.write(f.root, 'natives/' + version + '/native-fixture.dll', bytes('bad DLL'));
  await f.write(f.root, 'natives/' + version + '/jna123.dll', bytes('verified jna'));
  await f.write(f.root, 'natives/' + version + '/jna456.dll', bytes('unexpected jna'));
  await f.write(f.root, 'natives/' + version + '/other.dll', bytes('unknown DLL preserved'));
  const result = await f.run();
  assert.equal(result.status, 'incomplete');
  assert.deepEqual(result.issues.map(issue => issue.code), ['unknownNative', 'unknownNative']);
  assert.ok(result.issues.some(issue => issue.target.endsWith('jna456.dll')));
  assert.ok(!result.issues.some(issue => issue.target.endsWith('jna123.dll')));
  assert.deepEqual(await fs.readFile(path.join(f.root, 'natives', version, 'native-fixture.dll')), dll);
  assert.deepEqual(await fs.readFile(path.join(f.root, 'natives', version, 'java', 'native-fixture.dll')), dll);
  assert.deepEqual(await fs.readFile(path.join(f.root, 'natives', version, 'other.dll')), bytes('unknown DLL preserved'));
  await f.safeUserData();
  await f.noStaging();
});

test('repair extracts x64 natives without confusing them with x86 or ARM archives', { timeout: 5000 }, async t => {
  const f = await setup(t);
  const versionJson = JSON.parse(f.served.get(verUrl));
  for (const [suffix, content] of [['', 'x64'], ['-x86', 'x86'], ['-arm64', 'arm64']]) {
    const archive = new AdmZip();
    archive.addFile('native-fixture.dll', bytes(content));
    const data = archive.toBuffer();
    const name = 'natives-windows' + suffix + '.jar';
    const url = 'https://libraries.minecraft.net/testing/' + name;
    versionJson.libraries.push({ downloads: { artifact: {
      path: 'testing/' + name, url, isNative: true, size: data.length, sha1: sha(data),
    } } });
    f.served.set(url, data);
  }
  const manifest = bytes(versionJson);
  f.served.set(verUrl, manifest);
  f.served.set(MANIFEST_URL, bytes({ versions: [{ id: version, url: verUrl, sha1: sha(manifest) }] }));
  const result = await f.run();
  assert.equal(result.status, 'verified');
  assert.deepEqual(await fs.readFile(path.join(f.root, 'natives', version, 'native-fixture.dll')), bytes('x64'));
  assert.ok(!result.issues.some(issue => issue.code === 'conflictingMetadata'));
  await f.safeUserData();
});
