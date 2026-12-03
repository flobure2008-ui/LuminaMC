const fs = require('node:fs/promises');
const path = require('node:path');

const folders = [
  ['mods', 'mods', ['.jar', '.jar.disabled']],
  ['shaders', 'shaderpacks', ['.zip', '.zip.disabled']],
  ['resourcepacks', 'resourcepacks', ['.zip', '.zip.disabled']],
  ['datapacks', 'datapacks', ['.zip', '.zip.disabled']],
  ['worlds', 'saves', null],
  ['screenshots', 'screenshots', ['.png', '.jpg', '.jpeg']],
];

function startupSummary(instance) {
  const { installedMeta, counts, ...summary } = instance;
  return summary;
}

async function readInstanceCounts(base, { readdir = fs.readdir } = {}) {
  const entries = await readdir(base, { withFileTypes: true });
  const result = Object.create(null);
  // One directory read at a time: do not flood the disk or thread pool after startup.
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const counts = {};
    for (const [key, folder, extensions] of folders) {
      const dir = path.join(base, entry.name, folder);
      try {
        const children = await (extensions ? readdir(dir) : readdir(dir, { withFileTypes: true }));
        counts[key] = extensions
          ? children.filter((name) => {
              const lower = name.toLowerCase();
              return extensions.some((extension) => lower.endsWith(extension));
            }).length
          : children.filter((child) => child.isDirectory()).length;
      } catch {
        counts[key] = 0;
      }
    }
    result[entry.name] = counts;
  }
  return result;
}

module.exports = { readInstanceCounts, startupSummary };
