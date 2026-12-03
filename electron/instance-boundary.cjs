const fs = require('node:fs');
const path = require('node:path');
const reserved = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;

function instanceKey(value) {
  if (typeof value !== 'string' || value.length > 160 || !/^[a-z0-9_-]+$/i.test(value) || reserved.test(value)) {
    throw new Error('Instance introuvable.');
  }
  return value;
}

function publicVersion(value) {
  if (typeof value !== 'string' || value.length > 160 || !/^[a-z0-9][a-z0-9._+\-]*$/i.test(value) ||
      value.includes('..') || value.endsWith('.') || reserved.test(value)) {
    throw new Error('Version Minecraft ou du modloader invalide.');
  }
  return value;
}

function noLink(pathname, kind, missing = false) {
  const stat = fs.lstatSync(pathname, { throwIfNoEntry: false });
  if (!stat && missing) return pathname;
  if (!stat || !(kind === 'file' ? stat.isFile() : stat.isDirectory())) throw new Error('Instance introuvable.');
  return pathname;
}

function instanceDirectory(root, id, missing = false) {
  return noLink(path.join(noLink(root, 'directory'), instanceKey(id)), 'directory', missing);
}

function instanceMetadata(dir) {
  return noLink(path.join(dir, 'instance.json'), 'file');
}

function officialFetch(origin) {
  return (value, options = {}) => {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password) {
      throw new Error('Source officielle du modloader requise.');
    }
    return globalThis.fetch(url.href, { ...options, redirect: 'error' });
  };
}

module.exports = { instanceKey, publicVersion, instanceDirectory, instanceMetadata, officialFetch };
