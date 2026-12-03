const https = require('https');

const RELEASES_API = 'https://api.github.com/repos/flobure2008-ui/LuminaMC/releases?per_page=20';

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

function getUpdateInfo(currentVersion, releases) {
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
  return {
    status: updateAvailable ? 'update-available' : 'up-to-date',
    currentVersion,
    latestVersion,
    releaseUrl: `https://github.com/flobure2008-ui/LuminaMC/releases/tag/${encodeURIComponent(latest.tag_name)}`,
  };
}

function checkForUpdates(currentVersion) {
  return new Promise((resolve, reject) => {
    const request = https.get(
      RELEASES_API,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'LuminaMC-Launcher',
        },
      },
      (response) => {
        let body = '';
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
            resolve(getUpdateInfo(currentVersion, JSON.parse(body)));
          } catch (error) {
            reject(error instanceof SyntaxError ? new Error('La réponse de GitHub est invalide.') : error);
          }
        });
      },
    );
    request.setTimeout(10000, () => request.destroy(new Error('Délai de connexion à GitHub dépassé.')));
    request.on('error', reject);
  });
}

module.exports = { checkForUpdates, getUpdateInfo, hasWindowsInstallerForVersion };
