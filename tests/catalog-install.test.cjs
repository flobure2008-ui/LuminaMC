const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { selectModrinthVersion, selectCurseForgeFile, downloadModpackFiles } = require('../electron/catalog-install.cjs');

const fabric = { id: 'fabric', game_versions: ['1.21'], loaders: ['fabric'] };
const forge = { id: 'forge', game_versions: ['1.21'], loaders: ['forge'] };
const otherGame = { ...fabric, id: 'old', game_versions: ['1.20'] };
test('Modrinth mods and datapacks retain the instance compatibility filters', () => {
  const instance = { mcVersion: '1.21', loader: 'fabric' };
  assert.equal(selectModrinthVersion([forge, otherGame, fabric], instance, 'mod'), fabric);
  assert.equal(selectModrinthVersion([fabric], { ...instance, loader: 'vanilla' }, 'mod'), undefined);
  assert.equal(selectModrinthVersion([otherGame], instance, 'datapack'), undefined);
  assert.equal(selectModrinthVersion([otherGame], instance, 'resourcepack'), otherGame);
});

test('CurseForge only selects an official downloadable result for the game version', () => {
  const right = { gameVersions: ['1.21'], downloadUrl: 'https://cdn.modrinth.com/mod' };
  assert.equal(selectCurseForgeFile([{ ...right, gameVersions: ['1.20'] }, { ...right, downloadUrl: null }, right], '1.21'), right);
  assert.equal(selectCurseForgeFile([], '1.21'), undefined);
});

const bytes = Buffer.from('mod file fixture');
const required = {
  path: 'mods/example.jar',
  downloads: ['https://cdn.modrinth.com/mod'],
  fileSize: bytes.length,
  hashes: { sha1: createHash('sha1').update(bytes).digest('hex') },
};
const run = async (fn) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lumina-catalog-test-'));
  try { await fn(directory); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
};

test('pack file is installed only after size and hash verification', () => run(async (directory) => {
  await downloadModpackFiles([required], directory, { fetchImpl: async () => new Response(bytes) });
  assert.deepEqual(await fs.readFile(path.join(directory, required.path)), bytes);
}));

test('pack rejects an unavailable or corrupt required file and does not leave a partial on disk', () => run(async (directory) => {
  await assert.rejects(downloadModpackFiles([required], directory, { fetchImpl: async () => new Response(null, {status: 404}) }));
  await assert.rejects(downloadModpackFiles([required], directory, { fetchImpl: async () => new Response(Buffer.alloc(bytes.length)) }));
  assert.deepEqual(await fs.readdir(path.join(directory, 'mods')), []);
}));

test('pack may skip unavailable optional and server-only files but retries a declared mirror', () => run(async (directory) => {
  const file = { ...required, downloads: ['https://cdn.modrinth.com/first', 'https://cdn.modrinth.com/mod'] };
  const optional = { ...required, path: 'mods/optional.jar', env: {client: 'optional'}, downloads: [] };
  const server = { ...required, path: 'mods/server.jar', env: {client: 'unsupported'} };
  const visited = [];
  await downloadModpackFiles([file, optional, server], directory, { fetchImpl: async (url) => {
    visited.push(url);
    return url.endsWith('/mod') ? new Response(bytes) : new Response(null, {status: 503});
  }});
  assert.equal(visited.length, 2);
  assert.deepEqual(await fs.readdir(path.join(directory, 'mods')), ['example.jar']);
}));
