const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { fabricLikeProfile, requireLoaderVersion, installedLoaderProfileId } = require('../electron/loader-profile.cjs');

const selected = { loader: 'fabric', loaderVersion: '0.16.14', mcVersion: '1.21.1' };
const fixture = {
  id: 'remote-id',
  inheritsFrom: '1.21.1',
  mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
  libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.14', url: 'https://maven.fabricmc.net/' }],
  arguments: { game: [], jvm: ['ignored-provider-flag'] },
};

test('rebuilds the official loader profile using an app-owned ID and known keys', () => {
  const validated = fabricLikeProfile(fixture, selected);
  assert.equal(validated.id, 'fabric-loader-0.16.14-1.21.1');
  assert.equal(validated.mainClass, fixture.mainClass);
  assert.deepEqual(validated.arguments, { game: [] });
  assert.deepEqual(validated.libraries, fixture.libraries);
  assert.notEqual(validated.libraries, fixture.libraries);
});

test('rejects invalid provider metadata without allowing arbitrary launch settings', () => {
  assert.throws(() => fabricLikeProfile({ ...fixture, inheritsFrom: '1.21' }, selected));
  assert.throws(() => fabricLikeProfile({ ...fixture, mainClass: 'org.example.Placeholder' }, selected));
  assert.throws(() => fabricLikeProfile({ ...fixture, arguments: { game: ['placeholder'] } }, selected));
  assert.throws(() => fabricLikeProfile({ ...fixture, libraries: [{ ...fixture.libraries[0], url: 'https://example.test/' }] }, selected));
  assert.throws(() => requireLoaderVersion('latest'));
});

test('records only the exact profile identifier found in the local versions directory', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lumina-local-profile-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const id = '1.21.1-forge-52.1.0';
  const directory = path.join(root, id);
  fs.mkdirSync(directory);
  assert.equal(installedLoaderProfileId(root, id), null);
  fs.writeFileSync(path.join(directory, id + '.json'), '{}');
  assert.equal(installedLoaderProfileId(root, id), id);
  assert.equal(installedLoaderProfileId(root, '1.21.1-forge-52.1.1'), null);
});
