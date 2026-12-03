const assert = require('node:assert/strict');
const test = require('node:test');
const { getUpdateInfo } = require('../electron/updater.cjs');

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
