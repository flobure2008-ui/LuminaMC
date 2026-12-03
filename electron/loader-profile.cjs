'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { publicVersion } = require('./instance-boundary.cjs');

const mainClasses = Object.freeze({
  fabric: ['net.fabricmc.loader.impl.launch.knot.KnotClient', 'net.fabricmc.loader.launch.knot.KnotClient'],
  quilt: ['org.quiltmc.loader.impl.launch.knot.KnotClient'],
});

const mavenRepositories = Object.freeze({
  fabric: ['https://maven.fabricmc.net/'],
  quilt: ['https://maven.quiltmc.org/repository/release/', 'https://maven.fabricmc.net/'],
});

const mavenCoordinate = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*:[A-Za-z0-9_.-]+:[A-Za-z0-9_.+-]+(?::[A-Za-z0-9_.-]+)?$/;

function invalidProfile() {
  return new Error('Version Minecraft ou du modloader invalide.');
}

function requireLoaderVersion(value) {
  const validated = publicVersion(value);
  // A concrete installed loader version is required, never a selector.
  if (validated.length > 80 || !/^[0-9][A-Za-z0-9_.+-]*$/.test(validated)) throw invalidProfile();
  return validated;
}

function fabricLikeProfile(raw, { loader, loaderVersion, mcVersion }) {
  const allowedMain = Object.hasOwn(mainClasses, loader) ? mainClasses[loader] : [];
  const repositories = Object.hasOwn(mavenRepositories, loader) ? mavenRepositories[loader] : [];
  const mainClass = allowedMain.find((name) => name === raw?.mainClass);
  const baseVersion = publicVersion(mcVersion);
  const version = requireLoaderVersion(loaderVersion);
  if (!mainClass || raw.inheritsFrom !== baseVersion || !Array.isArray(raw.libraries) ||
      !raw.libraries.length || raw.libraries.length > 256 ||
      (raw.arguments?.game != null && (!Array.isArray(raw.arguments.game) || raw.arguments.game.length !== 0))) {
    throw invalidProfile();
  }

  const libraries = raw.libraries.map((record) => {
    if (typeof record?.name !== 'string' || record.name.length > 250 ||
        !mavenCoordinate.test(record.name) || record.name.includes('..') ||
        record.name.split(':').some((part) => part.endsWith('.') || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))) {
      throw invalidProfile();
    }
    const url = repositories.find((repository) => repository === record.url);
    if (!url) throw invalidProfile();
    const library = { name: record.name, url };
    for (const [field, length] of [['sha1', 40], ['sha256', 64], ['sha512', 128]]) {
      const digest = record[field];
      if (digest == null) continue;
      if (typeof digest !== 'string' || digest.length !== length || !/^[0-9a-f]+$/i.test(digest)) throw invalidProfile();
      library[field] = digest.toLowerCase();
    }
    if (record.size != null) {
      if (!Number.isSafeInteger(record.size) || record.size < 1 || record.size > 256 * 1024 * 1024) throw invalidProfile();
      library.size = record.size;
    }
    return library;
  });

  // Rebuild only the fields this launcher consumes, not the raw service response.
  // Minecraft's own JVM and game arguments are handled separately.
  return {
    id: loader + '-loader-' + version + '-' + baseVersion,
    inheritsFrom: baseVersion,
    mainClass,
    libraries,
    arguments: { game: [] },
  };
}

function savedFabricLikeProfile(raw, { loader, customVersionId, mcVersion }) {
  const prefix = loader + '-loader-';
  const suffix = '-' + publicVersion(mcVersion);
  if (typeof customVersionId !== 'string' || !customVersionId.startsWith(prefix) ||
      !customVersionId.endsWith(suffix)) throw invalidProfile();
  const loaderVersion = customVersionId.slice(prefix.length, -suffix.length);
  return fabricLikeProfile(raw, { loader, loaderVersion, mcVersion });
}

function installedLoaderProfileId(versionsRoot, expectedId) {
  publicVersion(expectedId);
  const versions = fs.lstatSync(versionsRoot, { throwIfNoEntry: false });
  if (!versions?.isDirectory()) return null;
  const entry = fs.readdirSync(versionsRoot, { withFileTypes: true })
    .find((candidate) => candidate.isDirectory() && candidate.name === expectedId);
  if (!entry) return null;
  const candidate = path.join(versionsRoot, entry.name, entry.name + '.json');
  return fs.lstatSync(candidate, { throwIfNoEntry: false })?.isFile() ? entry.name : null;
}

module.exports = { fabricLikeProfile, savedFabricLikeProfile, requireLoaderVersion, installedLoaderProfileId };
