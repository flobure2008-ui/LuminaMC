const https = require('https');

const RELEASES_API = 'https://api.github.com/repos/flobure2008-ui/LuminaMC/releases?per_page=20';

const RELEASES_PAGE = 'https://github.com/flobure2008-ui/LuminaMC/releases';
const githubAssetOrigins = new Set([
  'https://release-assets.githubusercontent.com',
  'https://objects.githubusercontent.com',
  'https://github-releases.githubusercontent.com',
]);

function windowsReleaseAssetUrl(releaseUrl, version) {
  const match = /^https:\/\/github\.com\/flobure2008-ui\/LuminaMC\/releases\/tag\/(v?\d+\.\d+\.\d+)$/.exec(releaseUrl || '');
  if (!match || match[1].replace(/^v/, '') !== version) throw new Error('Version GitHub invalide.');
  return RELEASES_PAGE + '/download/' + match[1] + '/LuminaMC-Setup-' + version + '.exe';
}

async function fetchWindowsReleaseAsset(releaseUrl, version, { signal, fetchImpl = globalThis.fetch } = {}) {
  let target = new URL(windowsReleaseAssetUrl(releaseUrl, version));
  for (let count = 0; count <= 4; count += 1) {
    const response = await fetchImpl(target.href, { signal, redirect: 'manual' });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel().catch(() => {});
    if (!location || count === 4) throw new Error('Redirection GitHub invalide.');
    target = new URL(location, target);
    if (!githubAssetOrigins.has(target.origin) || target.username || target.password) {
      throw new Error('Redirection GitHub invalide.');
    }
  }
  throw new Error('Redirection GitHub invalide.');
}

function parseVersion(value) {
  const match = String(value || '').match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  return match ? match.slice(1, 4).map(Number) : null;
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

function hasWindowsInstallerForVersion(release, version) {
  const expectedAssetName = `LuminaMC-Setup-${version}.exe`;
  return Array.isArray(release.assets) && release.assets.some((asset) =>
    String(asset.name || '').toLowerCase() === expectedAssetName.toLowerCase(),
  );
}

function getUpdateInfo(currentVersion, releases, includeAsset = false) {
  if (!Array.isArray(releases)) throw new Error('La liste des versions GitHub est invalide.');
  const currentParts = parseVersion(currentVersion);
  const compatibleReleases = releases
    .filter((release) => !release.draft && !release.prerelease && parseVersion(release.tag_name))
    .filter((release) => hasWindowsInstallerForVersion(release, release.tag_name.replace(/^v/, '')))
    .sort((left, right) => compareVersions(parseVersion(right.tag_name), parseVersion(left.tag_name)));
  const latest = compatibleReleases[0];
  if (!latest || !currentParts) {
    return { status: 'unavailable', currentVersion, latestVersion: null, releaseUrl: null };
  }

  const latestVersion = latest.tag_name.replace(/^v/, '');
  const updateAvailable = compareVersions(parseVersion(latestVersion), currentParts) > 0;
  const result = {
    status: updateAvailable ? 'update-available' : 'up-to-date',
    currentVersion,
    latestVersion,
    releaseUrl: `https://github.com/flobure2008-ui/LuminaMC/releases/tag/${encodeURIComponent(latest.tag_name)}`,
  };
  if (includeAsset) {
    const asset = latest.assets.find((item) => String(item.name || '').toLowerCase() === `luminamc-setup-${latestVersion}.exe`.toLowerCase());
    result.assetDigest = asset.digest;
  }
  return result;
}

function checkForUpdates(currentVersion, includeAsset = false, signal) {
  return new Promise((resolve, reject) => {
    const request = https.get(
      RELEASES_API,
      {
        signal,
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'LuminaMC-Launcher',
        },
      },
      (response) => {
        let body = '';
        response.on('aborted', () => reject(new Error('Connexion à GitHub interrompue. Réessaie.')));
        response.on('error', () => reject(new Error('Connexion à GitHub interrompue. Réessaie.')));
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
          if (body.length > 1024 * 1024) request.destroy(new Error('Réponse GitHub trop volumineuse.'));
        });
        response.on('end', () => {
          if (response.statusCode !== 200) {
            reject(new Error(`GitHub a répondu avec le statut ${response.statusCode || 'inconnu'}.`));
            return;
          }
          try {
            resolve(getUpdateInfo(currentVersion, JSON.parse(body), includeAsset));
          } catch (error) {
            reject(error instanceof SyntaxError ? new Error('La réponse de GitHub est invalide.') : error);
          }
        });
      },
    );
    request.setTimeout(10000, () => request.destroy(new Error('Délai de connexion à GitHub dépassé.')));
    request.on('error', (error) => {
      if (signal?.aborted || !error.code) reject(error);
      else reject(new Error('Connexion à GitHub impossible. Réessaie.'));
    });
  });
}

module.exports = { checkForUpdates, getUpdateInfo, hasWindowsInstallerForVersion, windowsReleaseAssetUrl, fetchWindowsReleaseAsset, RELEASES_PAGE };
