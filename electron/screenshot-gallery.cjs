const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_PREVIEWS = 30;
const MAX_INPUT_BYTES = 16 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 128 * 1024;
const PREVIEW_SIZE = { width: 400, height: 240 };

async function readScreenshotPreviews(directory, makePreview) {
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }

  const shots = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/\.(png|jpe?g)$/i.test(entry.name)) continue;
    const file = path.join(directory, entry.name);
    try {
      const stat = await fs.lstat(file);
      if (stat.isFile()) shots.push({ file, fileName: entry.name, stat });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  shots.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs || a.fileName.localeCompare(b.fileName));
  const previews = [];
  // Decode one file at a time and never send original image bytes to the renderer.
  for (const shot of shots.slice(0, MAX_PREVIEWS)) {
    let dataUrl = '';
    if (shot.stat.size <= MAX_INPUT_BYTES) {
      try {
        const bytes = await makePreview(shot.file, PREVIEW_SIZE);
        if (Buffer.isBuffer(bytes) && bytes.length && bytes.length <= MAX_PREVIEW_BYTES) {
          dataUrl = `data:image/jpeg;base64,${bytes.toString('base64')}`;
        }
      } catch {
        // Keep a gallery entry for unreadable images; originals are still in the folder.
      }
    }
    previews.push({ fileName: shot.fileName, path: shot.file, createdAt: shot.stat.mtime.toISOString(), dataUrl });
  }
  return previews;
}

module.exports = { readScreenshotPreviews };
