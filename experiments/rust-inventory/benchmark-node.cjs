// Standalone baseline: the same inventory fields and filters as the Rust CLI.
// This is not an Electron startup benchmark.
const { readdirSync, lstatSync } = require('node:fs');
const { extname, join } = require('node:path');
const [dir, extension] = process.argv.slice(2);
if (!dir || !['jar', 'zip'].includes(extension)) throw new Error('Expected directory and jar|zip');
const lines = [];
for (const entry of readdirSync(dir, { withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const fileName = entry.name;
  const enabled = !fileName.endsWith('.disabled');
  const cleanFileName = enabled ? fileName : fileName.slice(0, -9);
  if (extname(cleanFileName).toLowerCase() !== '.' + extension) continue;
  const metadata = lstatSync(join(dir, fileName));
  const sizeBytes = metadata.size;
  lines.push(JSON.stringify({ fileName, cleanFileName, enabled, sizeBytes }));
}
if (lines.length > 0) process.stdout.write(lines.join('\n') + '\n');
