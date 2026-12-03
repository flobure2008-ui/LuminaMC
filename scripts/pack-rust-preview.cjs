const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { extractFile } = require('@electron/asar');
const { build, Platform } = require('electron-builder');
const pkg = require('../package.json');

async function main() {
  const [version = '1.1.0-alpha.1', format, ...rest] = process.argv.slice(2);
  if (rest.length || (format !== undefined && format !== '--linux-portable')) {
    throw new Error('Usage: node scripts/pack-rust-preview.cjs [alpha-version] [--linux-portable]');
  }
  const linuxPortable = format === '--linux-portable';
  if (linuxPortable && process.platform !== 'linux') throw new Error('Linux portable packages require a Linux host.');
  if (!/^\d+\.\d+\.\d+-alpha\.\d+$/.test(version)) throw new Error('Expected an alpha version, for example 1.1.0-alpha.1');
  if (process.arch !== 'x64' || !['win32', 'linux'].includes(process.platform)) {
    throw new Error('Build the preview natively on Windows x64 or Linux x64.');
  }
  const exe = process.platform === 'win32' ? 'luminamc-inventory.exe' : 'luminamc-inventory';
  const helperTarget = linuxPortable ? 'x86_64-unknown-linux-musl/release' : 'release';
  const helper = path.resolve(__dirname, '../experiments/rust-inventory/target', helperTarget, exe);
  const output = linuxPortable ? 'release-rust-preview-portable' : 'release-rust-preview';
  const artifactName = 'LuminaMC-Rust-Preview-${version}-${arch}.${ext}';
  // Take one snapshot; do not check and reopen the mutable build output.
  const helperBytes = fs.readFileSync(helper);
  const platform = process.platform === 'win32' ? Platform.WINDOWS : Platform.LINUX;
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'luminamc-preview-'));
  const stagedHelper = path.join(staging, exe);
  try {
    fs.writeFileSync(stagedHelper, helperBytes, { flag: 'wx', mode: 0o755 });
    await build({
      targets: platform.createTarget(linuxPortable ? ['dir', 'AppImage', 'tar.gz'] : 'dir'),
      publish: 'never',
      config: {
        ...pkg.build,
        appId: 'com.luminamc.rustpreview',
        productName: 'LuminaMC Rust Preview',
        executableName: 'luminamc-rust-preview',
        linux: { ...pkg.build.linux, executableName: 'luminamc-rust-preview' },
        publish: null,
        directories: { ...pkg.build.directories, output },
        ...(linuxPortable ? { artifactName, appImage: { ...pkg.build.appImage, artifactName } } : {}),
        extraMetadata: { version, luminaRustPreview: true },
        extraResources: [...(pkg.build.extraResources || []), { from: stagedHelper, to: `rust-preview/${exe}` }],
      },
    });
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  const dir = path.join(output, process.platform === 'win32' ? 'win-unpacked' : 'linux-unpacked');
  const resources = path.join(dir, 'resources');
  const embedded = JSON.parse(extractFile(path.join(resources, 'app.asar'), 'package.json'));
  if (embedded.version !== version || embedded.luminaRustPreview !== true) {
    throw new Error('Packaged preview metadata does not match the requested alpha.');
  }
  if (fs.existsSync(path.join(resources, 'app-update.yml'))) {
    throw new Error('The preview unexpectedly contains an updater feed.');
  }
  if (!fs.readFileSync(path.join(resources, 'rust-preview', exe)).equals(helperBytes)) {
    throw new Error('Packaged helper does not match the native executable.');
  }
  if (process.platform === 'linux') {
    fs.accessSync(path.join(dir, 'luminamc-rust-preview'), fs.constants.X_OK);
    fs.accessSync(path.join(resources, 'rust-preview', exe), fs.constants.X_OK);
  }
  if (linuxPortable) {
    for (const [arch, ext] of [['x86_64', 'AppImage'], ['x64', 'tar.gz']]) {
      const file = path.join(output, `LuminaMC-Rust-Preview-${version}-${arch}.${ext}`);
      if (fs.statSync(file).size === 0) throw new Error(`Empty portable artifact: ${file}`);
    }
  }
  console.log(`Verified ${version} and its isolated native helper in ${dir}.`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
