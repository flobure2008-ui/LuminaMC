const assert = require('node:assert/strict');
const test = require('node:test');
const http = require('node:http');
const https = require('node:https');
const { checkForUpdates, getUpdateInfo } = require('../electron/updater.cjs');

const windowsRelease = (tag, flags = {}) => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  assets: [{ name: `LuminaMC-Setup-${tag.replace(/^v/, '')}.exe` }],
  ...flags,
});

test('reports the current installed version when it matches the latest Windows release', () => {
  const result = getUpdateInfo('1.0.0', [windowsRelease('v1.0.0')]);

  assert.deepEqual(result, {
    status: 'up-to-date',
    currentVersion: '1.0.0',
    latestVersion: '1.0.0',
    releaseUrl: 'https://github.com/flobure2008-ui/LuminaMC/releases/tag/v1.0.0',
  });
});

test('offers a future stable Windows installer when its semantic version is newer', () => {
  const result = getUpdateInfo('1.0.0', [windowsRelease('v1.0.1')]);

  assert.equal(result.status, 'update-available');
  assert.equal(result.latestVersion, '1.0.1');
  assert.equal(result.releaseUrl, 'https://github.com/flobure2008-ui/LuminaMC/releases/tag/v1.0.1');
});

test('chooses the highest compatible Windows release and ignores a newer Linux-only release', () => {
  const releases = [
    { tag_name: 'linux-version', draft: false, prerelease: false, assets: [{ name: 'LuminaMC-1.0.2.AppImage' }] },
    windowsRelease('v1.0.1'),
    windowsRelease('v1.0.3'),
  ];

  const result = getUpdateInfo('1.0.0', releases);

  assert.equal(result.status, 'update-available');
  assert.equal(result.latestVersion, '1.0.3');
  assert.equal(result.releaseUrl, 'https://github.com/flobure2008-ui/LuminaMC/releases/tag/v1.0.3');
});

test('ignores draft and prerelease builds', () => {
  const releases = [
    windowsRelease('v1.0.5', { draft: true }),
    windowsRelease('v1.0.4', { prerelease: true }),
    windowsRelease('v1.0.0'),
  ];

  const result = getUpdateInfo('1.0.0', releases);

  assert.equal(result.status, 'up-to-date');
  assert.equal(result.latestVersion, '1.0.0');
});

test('reports unavailable when the Windows installer version does not match its tag', () => {
  const releases = [{
    tag_name: 'v1.0.1',
    draft: false,
    prerelease: false,
    assets: [{ name: 'LuminaMC-Setup-1.0.0.exe' }],
  }];

  assert.deepEqual(getUpdateInfo('1.0.0', releases), {
    status: 'unavailable',
    currentVersion: '1.0.0',
    latestVersion: null,
    releaseUrl: null,
  });
});

test('rejects malformed release data and non-semantic version tags', () => {
  assert.throws(() => getUpdateInfo('1.0.0', null), /liste des versions/);
  assert.equal(getUpdateInfo('1.0.0', [windowsRelease('linux-version')]).status, 'unavailable');
});

test('only includes a matching installer checksum in the download lookup', () => {
  const digest = 'sha256:' + '0'.repeat(64);
  const release = windowsRelease('v1.0.1', {
    assets: [
      { name: 'LuminaMC-Portable-1.0.1.exe', digest: 'sha256:' + '1'.repeat(64) },
      { name: 'LuminaMC-Setup-1.0.1.exe', digest },
    ],
  });
  assert.equal(getUpdateInfo('1.0.0', [release]).assetDigest, undefined);
  assert.equal(getUpdateInfo('1.0.0', [release], true).assetDigest, digest);
});

test('rejects an interrupted release response and can retry', { timeout: 3000 }, async (t) => {
  let interrupted = true;
  const server = http.createServer((_req, res) => {
    if (interrupted) {
      res.writeHead(200, { 'Content-Length': 1024 });
      res.write('[{');
      setTimeout(() => res.destroy(), 30);
      return;
    }
    res.end(JSON.stringify([windowsRelease('v1.0.1')]));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  t.mock.method(https, 'get', (_url, options, callback) =>
    http.get('http://127.0.0.1:' + server.address().port, options, callback),
  );
  await assert.rejects(checkForUpdates('1.0.0'), /Connexion à GitHub interrompue/);
  interrupted = false;
  assert.equal((await checkForUpdates('1.0.0')).latestVersion, '1.0.1');
});
