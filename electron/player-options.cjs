const fs = require('fs');
const path = require('path');

function normalizeInstanceTags(tags) {
  if (!Array.isArray(tags) || tags.length > 8 || tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.trim().length > 24)) {
    throw new Error('Utilisez jusqu’à 8 étiquettes de 24 caractères maximum.');
  }
  return [...new Set(tags.map(tag => tag.trim()))];
}

async function contentSize(root) {
  let bytes = 0;
  for (const folder of ['mods', 'shaderpacks', 'resourcepacks', 'datapacks']) {
    const dir = path.join(root, folder);
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    for (const entry of entries) {
      if (entry.isFile()) bytes += (await fs.promises.stat(path.join(dir, entry.name))).size;
    }
  }
  return bytes;
}

module.exports = { normalizeInstanceTags, contentSize };
