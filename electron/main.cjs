const { app, BrowserWindow, ipcMain, shell, dialog: nativeDialog, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const https = require('https');
const { execFile, spawn } = require('child_process');
const openZip = (file) => new (require('adm-zip'))(file);
const { resolveContainedPath } = require('./path-utils.cjs');
const { readScreenshotPreviews } = require('./screenshot-gallery.cjs');
const { readInstanceCounts, startupSummary } = require('./instance-counts.cjs');
const { RUST_PREVIEW_MIN_FILES, createModInventoryReader, readNodeInventory, resolveInventoryBinary } = require('./inventory.cjs');
const { publishFileSync, writeJsonSync, requestUrl } = require('./security-io.cjs');
const { fabricLikeProfile, savedFabricLikeProfile, requireLoaderVersion, installedLoaderProfileId } = require('./loader-profile.cjs');
const { publicVersion, instanceDirectory, instanceMetadata, officialFetch } = require('./instance-boundary.cjs');
const { backupInstanceDirectory, restoreInstanceDirectory } = require('./instance-backup.cjs');
const {
  installDownload, runInstallPool, installManifest, installVersionMetadata,
  installForgeCatalog, selectMavenVersion, cachedArtifactMatches,
} = require('./install-download.cjs');
const { pipeline: pipelineAsync } = require('node:stream/promises');
const { Readable, Transform } = require('stream');
const { checkForUpdates, fetchWindowsReleaseAsset, RELEASES_PAGE } = require('./updater.cjs');
const { stageVerifiedInstaller, cleanOldInstallerStaging, MAX_INSTALLER_BYTES } = require('./release-install.cjs');
const { repairInstance: verifyAndRepair } = require('./instance-repair.cjs');
const { localizeDialog, setLauncherLanguage } = require('./locale.cjs');
const dialog = localizeDialog(nativeDialog);
const { normalizeOfflineUsername, generateOfflineUUID, gameAccessToken } = require('./offline-profile.cjs');
const { waitForGameSpawn, requestGameStop, gameCloseState } = require('./game-process.cjs');

// Fix Windows Chromium disk/GPU cache lock errors ("Unable to move the cache: Accès refusé (0x5)")
// Preserve permanent userData path BEFORE redirecting volatile Chromium sessionData cache
const IS_RUST_PREVIEW = app.isPackaged && /^\d+\.\d+\.\d+-alpha\.\d+$/.test(app.getVersion()) &&
  require('../package.json').luminaRustPreview === true;
if (IS_RUST_PREVIEW) {
  const previewDir = path.join(app.getPath('appData'), 'LuminaMC Rust Preview');
  fs.mkdirSync(previewDir, { recursive: true });
  app.setPath('userData', previewDir);
}
const PERMANENT_USER_DATA_DIR = app.getPath('userData');
// Electron scopes the lock to userData. Set the preview path first and leave
// fixture-supplied paths intact so separate profiles can run independently.
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
  return;
}
const rustInventoryBinary = resolveInventoryBinary({
  isPackaged: app.isPackaged, isPreview: IS_RUST_PREVIEW,
  appPath: app.getAppPath(), resourcesPath: process.resourcesPath,
});
const readModInventory = createModInventoryReader({
  binary: rustInventoryBinary,
  minRustFiles: process.env.LUMINAMC_RUST_INVENTORY === '1' ? 0 : RUST_PREVIEW_MIN_FILES,
});
try {
  if (process.platform === 'win32') {
    const volatileSessionDir = path.join(app.getPath('temp'), 'LuminaMC-Chromium-Session', `pid-${process.pid}`);
    fs.mkdirSync(volatileSessionDir, { recursive: true });
    app.setPath('sessionData', volatileSessionDir);
    app.commandLine.appendSwitch('disk-cache-dir', path.join(volatileSessionDir, 'http-cache'));
    app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
    app.commandLine.appendSwitch('disable-gpu-program-cache');
    app.commandLine.appendSwitch('disable-http-cache');
    app.setAppUserModelId(IS_RUST_PREVIEW ? 'com.luminamc.rustpreview' : 'com.luminamc.launcher');
  }
  app.commandLine.appendSwitch('log-level', '3');
} catch {}

let mainWindow = null;
const backingUpInstances = new Set();
const changingInstanceContent = new Set();
const runningGames = new Map(); // instanceId -> childProcess
const requestedGameStops = new WeakSet();

// Paths initialization
const getBaseDataDir = () => path.join(PERMANENT_USER_DATA_DIR, 'LuminaData');
const getConfigPath = () => path.join(getBaseDataDir(), 'config.json');
const getInstancesDir = () => path.join(getBaseDataDir(), 'instances');
const getSharedMcDir = () => path.join(getBaseDataDir(), 'minecraft_shared');
const getRuntimesDir = () => path.join(getBaseDataDir(), 'runtimes');
const getSkinsDir = () => path.join(getBaseDataDir(), 'skins');

// Default classic & slim base64 PNG skins (64x64 valid Minecraft skins generated programmatically if needed)
function createDefaultSkinDataUrl(primaryHex = '#6366f1', accentHex = '#22d3ee') {
  // We also provide official Mojang texture URLs or local PNGs
  return null;
}

const DEFAULT_STEVE_SKIN_URL = 'https://textures.minecraft.net/texture/31f477eb1a7beee631c2ca64d06f8f68fa93a3386d04452ab27f43acdf1b60cb';
const DEFAULT_ALEX_SKIN_URL = 'https://textures.minecraft.net/texture/67e1fd5b614b9b8b79f62f262231b9b1ef1b8197f26fb80401f2d0f6a0b7528c';

// Default CurseForge public launcher API key (user can override in settings)
const DEFAULT_CF_API_KEY = '$2a$10$bL4bIL5pUWqfcO7KQtnMReakwtfHbNKh6v1uTpKlzhwoueEJQnPnm';

function ensureDirectories() {
  [getBaseDataDir(), getInstancesDir(), getSharedMcDir(), getRuntimesDir(), getSkinsDir()].forEach((dir) => {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  });
}

function ensureInstanceFolders(instanceDir) {
  ['mods', 'shaderpacks', 'resourcepacks', 'datapacks', 'saves', 'screenshots', 'config'].forEach((sub) => {
    const p = path.join(instanceDir, sub);
    if (!fs.existsSync(p)) {
      fs.mkdirSync(p, { recursive: true });
    }
  });
}

function loadConfig() {
  ensureDirectories();
  const cfgPath = getConfigPath();
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error('Failed to read config.json:', err);
      return { settings: {}, accounts: [], activeAccountId: null, wardrobe: [] };
    }
    const defaultAccountId = 'offline-default';
    const initialConfig = {
      settings: {
        minRamMb: 2048,
        maxRamMb: 4096,
        width: 1280,
        height: 720,
        fullscreen: false,
        javaPath: '',
        jvmArgs: '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC',
        curseforgeApiKey: '',
        closeLauncherOnPlay: false,
        concurrentDownloads: 6,
        themeAccent: 'indigo', // 'indigo' | 'cyan' | 'emerald' | 'rose' | 'violet'
        glassBlur: 24,
        backgroundStyle: 'aurora',
        dataPath: getBaseDataDir(),
      },
      accounts: [
        {
          id: defaultAccountId,
          type: 'offline',
          username: 'AetherPlayer',
          uuid: generateOfflineUUID('AetherPlayer'),
          skinUrl: DEFAULT_STEVE_SKIN_URL,
          skinVariant: 'classic',
          accessToken: '0',
          createdAt: new Date().toISOString(),
        },
      ],
      activeAccountId: defaultAccountId,
      wardrobe: [
        {
          id: 'skin-steve-classic',
          name: 'Explorer Indigo (Classic)',
          variant: 'classic',
          skinUrl: DEFAULT_STEVE_SKIN_URL,
          createdAt: new Date().toISOString(),
        },
        {
          id: 'skin-alex-slim',
          name: 'Alex Slim',
          variant: 'slim',
          skinUrl: DEFAULT_ALEX_SKIN_URL,
          createdAt: new Date().toISOString(),
        },
      ],
    };
    if (writeJsonSync(cfgPath, initialConfig, { createOnly: true })) {
      seedDefaultInstances();
      return initialConfig;
    }
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
}

function saveConfig(cfg) {
  ensureDirectories();
  writeJsonSync(getConfigPath(), cfg);
}

function seedDefaultInstances() {
  const seeds = [
    {
      id: 'fabric-ultra-1-21-1',
      name: 'Sodium & Iris Shaders',
      mcVersion: '1.21.1',
      loader: 'fabric',
      loaderVersion: '0.16.10',
      icon: 'sparkles',
      accentColor: '#38bdf8',
      description: 'Instance optimisée Fabric 1.21.1 prête pour les Shaders, Sodium, Iris et packs de textures HD.',
      minRamMb: 2048,
      maxRamMb: 6144,
      jvmArgs: '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200',
      width: 1280,
      height: 720,
      fullscreen: false,
      javaPath: '',
      playtimeMinutes: 142,
      lastPlayed: new Date(Date.now() - 3600 * 1000 * 5).toISOString(),
      createdAt: new Date().toISOString(),
      installedMeta: {},
    },
    {
      id: 'neoforge-modded-1-21-1',
      name: 'NeoForge Modpack Survie+',
      mcVersion: '1.21.1',
      loader: 'neoforge',
      loaderVersion: '21.1.122',
      icon: 'flame',
      accentColor: '#f97316',
      description: 'Survie moddée sous NeoForge 1.21.1 pour gros mods techniques, dimensions et génération de monde.',
      minRamMb: 4096,
      maxRamMb: 8192,
      jvmArgs: '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200',
      width: 1280,
      height: 720,
      fullscreen: false,
      javaPath: '',
      playtimeMinutes: 64,
      lastPlayed: new Date(Date.now() - 3600 * 1000 * 28).toISOString(),
      createdAt: new Date().toISOString(),
      installedMeta: {},
    },
    {
      id: 'vanilla-latest-1-21-4',
      name: 'Vanilla Pure 1.21.4',
      mcVersion: '1.21.4',
      loader: 'vanilla',
      loaderVersion: '',
      icon: 'cube',
      accentColor: '#10b981',
      description: 'Minecraft Vanilla officiel dernière version pour multijoueur et survie classique.',
      minRamMb: 2048,
      maxRamMb: 4096,
      jvmArgs: '-XX:+UseG1GC',
      width: 1280,
      height: 720,
      fullscreen: false,
      javaPath: '',
      playtimeMinutes: 18,
      lastPlayed: null,
      createdAt: new Date().toISOString(),
      installedMeta: {},
    },
  ];

  for (const inst of seeds) {
    const instDir = path.join(getInstancesDir(), inst.id);
    if (!fs.existsSync(instDir)) {
      fs.mkdirSync(instDir, { recursive: true });
      ensureInstanceFolders(instDir);
      fs.writeFileSync(path.join(instDir, 'instance.json'), JSON.stringify(inst, null, 2), 'utf8');
    }
  }
}

function getAllInstances({ compact = false } = {}) {
  ensureDirectories();
  const base = getInstancesDir();
  const entries = fs.readdirSync(base, { withFileTypes: true });
  const list = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const metaPath = path.join(base, entry.name, 'instance.json');
      if (fs.existsSync(metaPath)) {
        try {
          const data = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
          const instDir = path.join(base, entry.name);
          if (compact) {
            data.path = instDir;
            data.isInstalled = checkInstanceReadyOnDisk(data);
            list.push(startupSummary(data));
            continue;
          }
          ensureInstanceFolders(instDir);
          // Count items in each folder
          const countFiles = (sub, exts) => {
            try {
              const p = path.join(instDir, sub);
              if (!fs.existsSync(p)) return 0;
              return fs.readdirSync(p).filter((f) => exts.some((e) => f.toLowerCase().endsWith(e))).length;
            } catch {
              return 0;
            }
          };
          data.counts = {
            mods: countFiles('mods', ['.jar', '.jar.disabled']),
            shaders: countFiles('shaderpacks', ['.zip', '.zip.disabled']),
            resourcepacks: countFiles('resourcepacks', ['.zip', '.zip.disabled']),
            datapacks: countFiles('datapacks', ['.zip', '.zip.disabled']),
            worlds: (() => {
              try {
                const sp = path.join(instDir, 'saves');
                return fs.existsSync(sp)
                  ? fs.readdirSync(sp, { withFileTypes: true }).filter((d) => d.isDirectory()).length
                  : 0;
              } catch {
                return 0;
              }
            })(),
            screenshots: countFiles('screenshots', ['.png', '.jpg', '.jpeg']),
          };
          data.path = instDir;
          data.isInstalled = checkInstanceReadyOnDisk(data);
          list.push(data);
        } catch (e) {
          console.error('Error reading instance.json in', entry.name, e);
        }
      }
    }
  }
  return list.sort((a, b) => {
    if (a.lastPlayed && b.lastPlayed) return new Date(b.lastPlayed) - new Date(a.lastPlayed);
    if (a.lastPlayed) return -1;
    if (b.lastPlayed) return 1;
    return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  });
}

function getInstanceSignature(inst) {
  return `${inst.mcVersion || '1.21.1'}:${inst.loader || 'vanilla'}:${inst.loaderVersion || ''}`;
}

function checkInstanceReadyOnDisk(inst) {
  if (!inst || !inst.installed) return false;
  if (inst.installedSignature && inst.installedSignature !== getInstanceSignature(inst)) {
    return false;
  }
  try {
    publicVersion(inst.mcVersion);
    if (inst.customVersionId) publicVersion(inst.customVersionId);
  } catch { return false; }
  const sharedRoot = getSharedMcDir();
  const verJson = path.join(sharedRoot, 'versions', inst.mcVersion, `${inst.mcVersion}.json`);
  const verJar = path.join(sharedRoot, 'versions', inst.mcVersion, `${inst.mcVersion}.jar`);
  if (!fs.existsSync(verJson) || !fs.existsSync(verJar)) {
    return false;
  }
  if (inst.customVersionId) {
    const customJson = path.join(sharedRoot, 'versions', inst.customVersionId, `${inst.customVersionId}.json`);
    if (!fs.existsSync(customJson)) return false;
  }
  return true;
}

// Helper for HTTP/HTTPS JSON fetch with redirect support
function fetchJson(url, options = {}, redirects = 0) {
  return new Promise((resolve, reject) => {
    const reqUrl = requestUrl(url, options.requiredOrigin);
    const carriesPrivateData = options.body != null || Object.keys(options.headers || {}).length > 0;
    const requiredOrigin = options.requiredOrigin || (carriesPrivateData ? reqUrl.origin : undefined);
    const reqOptions = {
      method: options.method || 'GET',
      headers: {
        'User-Agent': `LuminaMC-Launcher/${app.getVersion()} (contact@luminamc.app)`,
        Accept: 'application/json',
        ...(options.headers || {}),
      },
    };

    const req = https.request(reqUrl, reqOptions, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects >= 5) return reject(new Error('Too many JSON request redirects'));
        try {
          const nextUrl = new URL(res.headers.location, reqUrl);
          return resolve(fetchJson(nextUrl, { ...options, requiredOrigin }, redirects + 1));
        } catch (error) {
          return reject(error);
        }
      }
      res.on('error', reject);
      res.on('aborted', () => reject(new Error('Connexion interrompue.')));
      let raw = '';
      res.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 16 * 1024 * 1024) req.destroy(new Error('Réponse trop volumineuse.'));
      });
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(raw ? JSON.parse(raw) : {});
          } catch (e) {
            reject(new Error(`Invalid JSON from ${url}: ${e.message}`));
          }
        } else {
          reject(new Error(`HTTP ${res.statusCode} from ${url}: ${raw.slice(0, 250)}`));
        }
      });
    });

    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('Délai de connexion dépassé.')));
    if (options.body) {
      req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

// Create Main Electron Window
function createWindow() {
  const icoPath = path.join(__dirname, '..', 'assets', 'icon.ico');
  const pngPath = path.join(__dirname, '..', 'assets', 'icon.png');
  const resolvedIcon =
    process.platform === 'win32'
      ? fs.existsSync(icoPath)
        ? icoPath
        : fs.existsSync(pngPath)
          ? pngPath
          : undefined
      : fs.existsSync(pngPath)
        ? pngPath
        : fs.existsSync(icoPath)
          ? icoPath
          : undefined;

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1060,
    minHeight: 700,
    frame: false,
    transparent: false,
    backgroundColor: '#07090e',
    titleBarStyle: 'hidden',
    icon: resolvedIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: IS_RUST_PREVIEW || process.env.LUMINAMC_LOW_POWER === '1' ? ['--lumina-low-power'] : [],
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  const devServerUrl = 'http://localhost:5173';
  const distIndex = path.join(__dirname, '..', 'dist', 'index.html');

  if (app.isPackaged) {
    mainWindow.loadFile(distIndex).catch(() => {
      nativeDialog.showErrorBox('LuminaMC', 'Launcher files could not be loaded. Reinstall LuminaMC from its GitHub release.');
      app.quit();
    });
  } else if (process.env.LUMINA_DEV === '1') {
    mainWindow.loadURL(devServerUrl).catch(() => {
      if (fs.existsSync(distIndex)) return mainWindow.loadFile(distIndex);
    }).catch(() => {});
  } else if (fs.existsSync(distIndex)) {
    mainWindow.loadFile(distIndex).catch(() => {});
  } else {
    mainWindow.loadURL(devServerUrl).catch(() => {});
  }
}

app.whenReady().then(() => {
  if (process.platform === 'win32') {
    cleanOldInstallerStaging(getBaseDataDir()).catch(() => {});
  }
  createWindow();

  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) { createWindow(); return; }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ============================================================================
// IPC HANDLERS
// ============================================================================

// Window controls
ipcMain.handle('window:minimize', () => {
  if (mainWindow) mainWindow.minimize();
});
ipcMain.handle('window:maximize', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  }
});
ipcMain.handle('window:close', () => {
  if (mainWindow) mainWindow.close();
});

// App initial state & settings
ipcMain.handle('app:getLanguage', () => loadConfig().settings?.language === 'en' ? 'en' : 'fr');
ipcMain.handle('app:setLanguage', (_event, language) => setLauncherLanguage(language));

ipcMain.handle('app:getInitialData', async (_e, compact) => {
  const config = loadConfig();
  const instances = getAllInstances({ compact: compact === true });
  return {
    config,
    instances,
    runningInstanceIds: Array.from(runningGames.keys()),
  };
});

let pendingCounts;
ipcMain.handle('app:getInstanceCounts', () => {
  if (!pendingCounts) {
    pendingCounts = readInstanceCounts(getInstancesDir()).finally(() => { pendingCounts = undefined; });
  }
  return pendingCounts;
});

ipcMain.handle('app:saveSettings', async (_e, newSettings) => {
  const cfg = loadConfig();
  cfg.settings = { ...cfg.settings, ...newSettings };
  saveConfig(cfg);
  return cfg.settings;
});

ipcMain.handle('app:checkForUpdates', () => process.platform === 'win32' && !IS_RUST_PREVIEW
  ? checkForUpdates(app.getVersion())
  : { status: 'unsupported', currentVersion: app.getVersion(), latestVersion: null, releaseUrl: null });

let updateDownloadActive = false;
let updateDownloadController = null;
let lastDownloadedUpdate = null;
ipcMain.handle('app:downloadUpdate', async (event, expectedVersion) => {
  if (process.platform !== 'win32' || IS_RUST_PREVIEW) return { canceled: true };
  if (updateDownloadActive) throw new Error('Un téléchargement est déjà en cours.');
  updateDownloadActive = true;
  const controller = new AbortController();
  updateDownloadController = controller;
  let temporaryPath;
  try {
    const info = await checkForUpdates(app.getVersion(), true, controller.signal);
    if (info.status !== 'update-available' || !/^\d+\.\d+\.\d+$/.test(info.latestVersion)) {
      throw new Error('Aucune mise à jour disponible.');
    }
    if (info.latestVersion !== expectedVersion) return { canceled: true, refreshRequired: true };
    if (!/^sha256:[a-f0-9]{64}$/i.test(info.assetDigest || '')) throw new Error('Empreinte SHA-256 indisponible pour cette version.');
    if (controller.signal.aborted) return { canceled: true };
    const filename = `LuminaMC-Setup-${info.latestVersion}.exe`;
    const choice = await dialog.showSaveDialog(mainWindow, {
      title: 'Enregistrer la mise à jour LuminaMC',
      defaultPath: path.join(app.getPath('downloads'), filename),
      filters: [{ name: 'Installateur Windows', extensions: ['exe'] }],
    });
    if (choice.canceled || !choice.filePath || controller.signal.aborted) return { canceled: true };
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600000)]);
    let response;
    try {
      response = await fetchWindowsReleaseAsset(info.releaseUrl, info.latestVersion, { signal });
    } catch (error) {
      if (controller.signal.aborted) throw error;
      throw new Error('Connexion interrompue pendant le téléchargement. Réessaie.');
    }
    if (!response.ok || !response.body) throw new Error(`Téléchargement impossible (HTTP ${response.status}).`);
    const total = Number(response.headers.get('content-length')) || 0;
    if (total > MAX_INSTALLER_BYTES) {
      await response.body.cancel().catch(() => {});
      throw new Error('Installateur GitHub trop volumineux.');
    }
    let received = 0;
    let lastPercent;
    const hash = crypto.createHash('sha256');
    const meter = new Transform({ transform(chunk, _encoding, callback) {
      received += chunk.length;
      if (received > MAX_INSTALLER_BYTES) return callback(new Error('Installateur GitHub trop volumineux.'));
      hash.update(chunk);
      const percent = total ? Math.min(99, Math.floor(received / total * 100)) : null;
      if (percent !== lastPercent && !event.sender.isDestroyed()) {
        lastPercent = percent;
        event.sender.send('app:updateDownloadProgress', { percent });
      }
      callback(null, chunk);
    } });
    const candidate = `${choice.filePath}.${crypto.randomBytes(8).toString('hex')}.part`;
    let handle;
    try {
      handle = await fs.promises.open(candidate, 'wx');
      temporaryPath = candidate;
    } catch {
      await response.body.cancel().catch(() => {});
      throw new Error('Impossible d’enregistrer le fichier dans ce dossier. Choisis un autre emplacement.');
    }
    try {
      await pipelineAsync(Readable.fromWeb(response.body), meter, handle.createWriteStream(), { signal });
    } catch (error) {
      if (controller.signal.aborted || error.message === 'Installateur GitHub trop volumineux.') throw error;
      if (error?.syscall || ['ENOSPC', 'EACCES', 'EPERM', 'EIO'].includes(error?.code)) {
        throw new Error('Impossible d’enregistrer le fichier. Vérifie les droits et l’espace disponible.');
      }
      throw new Error('Connexion interrompue pendant le téléchargement. Réessaie.');
    } finally {
      await handle.close();
    }
    if (controller.signal.aborted) return { canceled: true };
    if (!received || (total && received !== total)) throw new Error('Téléchargement incomplet.');
    if (`sha256:${hash.digest('hex')}` !== info.assetDigest.toLowerCase()) throw new Error('L’empreinte du fichier ne correspond pas à la version publiée.');
    try {
      fs.renameSync(temporaryPath, choice.filePath);
    } catch {
      throw new Error('Impossible d’enregistrer le fichier final. Choisis un autre emplacement.');
    }
    temporaryPath = null;
    lastDownloadedUpdate = { path: choice.filePath, digest: info.assetDigest, version: info.latestVersion, size: received };
    return { canceled: false, filePath: choice.filePath };
  } catch (error) {
    if (controller.signal.aborted) return { canceled: true };
    throw error;
  } finally {
    if (temporaryPath) { try { fs.unlinkSync(temporaryPath); } catch {} }
    updateDownloadActive = false;
    updateDownloadController = null;
  }
});

ipcMain.handle('app:cancelUpdateDownload', () => { updateDownloadController?.abort(); });

ipcMain.handle('app:showDownloadedUpdate', () => {
  if (lastDownloadedUpdate && fs.existsSync(lastDownloadedUpdate.path)) shell.showItemInFolder(lastDownloadedUpdate.path);
});

ipcMain.handle('app:openOfficialReleases', () => shell.openExternal(RELEASES_PAGE));

let installingLauncherUpdate = false;
ipcMain.handle('app:installDownloadedUpdate', async () => {
  if (process.platform !== 'win32' || IS_RUST_PREVIEW || !lastDownloadedUpdate) {
    throw new Error('Aucun installateur GitHub vérifié n’est disponible.');
  }
  if (installingLauncherUpdate || updateDownloadActive) throw new Error('Une mise à jour est déjà en cours.');
  if (runningGames.size || installingInstances.size || launchingInstances.size || repairs.size) {
    throw new Error('Fermez Minecraft et attendez la fin des opérations en cours.');
  }
  installingLauncherUpdate = true;
  let staged;
  try {
    staged = await stageVerifiedInstaller(getBaseDataDir(), lastDownloadedUpdate);
    if (runningGames.size || installingInstances.size || launchingInstances.size || repairs.size) {
      throw new Error('Fermez Minecraft et attendez la fin des opérations en cours.');
    }
    const error = await shell.openPath(staged.path);
    if (error) throw new Error('Impossible d’ouvrir l’installateur GitHub.');
    // Windows can return before the installer has finished opening this file.
    // Keep the single currently staged installer until launcher startup cleanup.
    lastDownloadedUpdate = null;
  } catch (error) {
    if (staged) await fs.promises.rm(staged.directory, { recursive: true, force: true });
    throw error;
  } finally { installingLauncherUpdate = false; }
});

ipcMain.handle('app:openExternal', async (_e, url) => {
  const target = requestUrl(url);
  if (!['https://modrinth.com', 'https://www.curseforge.com', 'https://curseforge.com'].includes(target.origin)) {
    throw new Error('Lien de catalogue non pris en charge.');
  }
  await shell.openExternal(target.href);
});

ipcMain.handle('app:openPath', async (_e, targetPath) => {
  if (fs.existsSync(targetPath)) {
    await shell.openPath(targetPath);
  }
});

ipcMain.handle('app:selectFile', async (_e, options = {}) => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: options.title || 'Sélectionner un fichier',
    filters: options.filters || [{ name: 'Tous les fichiers', extensions: ['*'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('app:selectDirectory', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Sélectionner un dossier',
    properties: ['openDirectory'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

// ============================================================================
// AUTHENTICATION: MICROSOFT OAUTH + OFFLINE
// ============================================================================

ipcMain.handle('auth:loginOffline', async (_e, username) => {
  const cleanName = normalizeOfflineUsername(username);
  const uuid = generateOfflineUUID(cleanName);

  // Try to fetch real Mojang skin if premium username exists
  let skinUrl = DEFAULT_STEVE_SKIN_URL;
  let skinVariant = 'classic';
  try {
    const mojangUser = await fetchJson(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(cleanName)}`);
    if (mojangUser && mojangUser.id) {
      const profile = await fetchJson(`https://sessionserver.mojang.com/session/minecraft/profile/${mojangUser.id}`);
      const texProp = (profile.properties || []).find((p) => p.name === 'textures');
      if (texProp) {
        const decoded = JSON.parse(Buffer.from(texProp.value, 'base64').toString('utf8'));
        if (decoded?.textures?.SKIN?.url) {
          skinUrl = decoded.textures.SKIN.url;
          skinVariant = decoded.textures.SKIN?.metadata?.model === 'slim' ? 'slim' : 'classic';
        }
      }
    }
  } catch {
    // Ignore if username is not a registered Mojang account
  }

  const cfg = loadConfig();
  const existingIdx = cfg.accounts.findIndex(
    (a) => a.type === 'offline' && a.username.toLowerCase() === cleanName.toLowerCase()
  );

  const account = {
    id: existingIdx >= 0 ? cfg.accounts[existingIdx].id : `offline-${Date.now()}`,
    type: 'offline',
    username: cleanName,
    uuid,
    skinUrl,
    skinVariant,
    accessToken: '0',
    createdAt: new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    cfg.accounts[existingIdx] = account;
  } else {
    cfg.accounts.push(account);
  }
  cfg.activeAccountId = account.id;
  saveConfig(cfg);
  return { accounts: cfg.accounts, activeAccountId: cfg.activeAccountId, account };
});

ipcMain.handle('auth:loginMicrosoft', async () => {
  return new Promise((resolve, reject) => {
    const clientId = '00000000402b5328'; // Official Minecraft Xbox Live Client ID
    const redirectUri = 'https://login.live.com/oauth20_desktop.srf';
    const authUrl =
      `https://login.live.com/oauth20_authorize.srf` +
      `?client_id=${clientId}` +
      `&response_type=code` +
      `&scope=${encodeURIComponent('service::user.auth.xboxlive.com::MBI_SSL')}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&prompt=select_account`;

    const authWin = new BrowserWindow({
      width: 520,
      height: 680,
      parent: mainWindow,
      modal: true,
      title: 'Connexion Compte Microsoft — Minecraft',
      backgroundColor: '#0f172a',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    authWin.setMenuBarVisibility(false);
    let resolved = false;

    const handleRedirect = async (urlStr) => {
      if (resolved) return;
      if (!urlStr.startsWith(redirectUri)) return;

      const parsed = new URL(urlStr);
      const code = parsed.searchParams.get('code');
      const error = parsed.searchParams.get('error');

      if (error || !code) {
        resolved = true;
        authWin.close();
        return reject(new Error(error || 'Connexion Microsoft annulée.'));
      }

      resolved = true;
      authWin.close();

      try {
        // 1. Exchange code for MS Live token
        const tokenBody = new URLSearchParams({
          client_id: clientId,
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
          scope: 'service::user.auth.xboxlive.com::MBI_SSL',
        }).toString();

        const liveToken = await fetchJson('https://login.live.com/oauth20_token.srf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: tokenBody,
        });

        // 2. Authenticate with Xbox Live
        const xblRes = await fetchJson('https://user.auth.xboxlive.com/user/authenticate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: {
            Properties: {
              AuthMethod: 'RPS',
              SiteName: 'user.auth.xboxlive.com',
              RpsTicket: liveToken.access_token,
            },
            RelyingParty: 'http://auth.xboxlive.com',
            TokenType: 'JWT',
          },
        });

        const xblToken = xblRes.Token;
        const userHash = xblRes.DisplayClaims.xui[0].uhs;

        // 3. Obtain XSTS Token for Minecraft Services
        const xstsRes = await fetchJson('https://xsts.auth.xboxlive.com/xsts/authorize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: {
            Properties: {
              SandboxId: 'RETAIL',
              UserTokens: [xblToken],
            },
            RelyingParty: 'rp://api.minecraftservices.com/',
            TokenType: 'JWT',
          },
        });

        const xstsToken = xstsRes.Token;

        // 4. Authenticate with Minecraft Services
        const mcAuth = await fetchJson('https://api.minecraftservices.com/authentication/login_with_xbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: {
            identityToken: `XBL3.0 x=${userHash};${xstsToken}`,
          },
        });

        const mcAccessToken = mcAuth.access_token;

        // 5. Fetch Minecraft Profile (UUID, Username, Skins)
        const mcProfile = await fetchJson('https://api.minecraftservices.com/minecraft/profile', {
          headers: {
            Authorization: `Bearer ${mcAccessToken}`,
          },
        });

        if (!mcProfile || !mcProfile.id) {
          throw new Error('Ce compte Microsoft ne possède pas de profil Minecraft Java Edition actif.');
        }

        const formattedUuid = mcProfile.id.replace(
          /^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
          '$1-$2-$3-$4-$5'
        );

        const activeSkin = (mcProfile.skins || []).find((s) => s.state === 'ACTIVE') || mcProfile.skins?.[0];

        const cfg = loadConfig();
        const account = {
          id: `ms-${formattedUuid}`,
          type: 'microsoft',
          username: mcProfile.name,
          uuid: formattedUuid,
          skinUrl: activeSkin?.url || DEFAULT_STEVE_SKIN_URL,
          skinVariant: activeSkin?.variant?.toLowerCase() === 'slim' ? 'slim' : 'classic',
          accessToken: mcAccessToken,
          refreshToken: liveToken.refresh_token,
          createdAt: new Date().toISOString(),
        };

        const existingIdx = cfg.accounts.findIndex((a) => a.id === account.id);
        if (existingIdx >= 0) cfg.accounts[existingIdx] = account;
        else cfg.accounts.push(account);
        cfg.activeAccountId = account.id;
        saveConfig(cfg);

        resolve({ accounts: cfg.accounts, activeAccountId: cfg.activeAccountId, account });
      } catch (err) {
        reject(err);
      }
    };

    authWin.webContents.on('will-redirect', (_e, url) => handleRedirect(url));
    authWin.webContents.on('did-navigate', (_e, url) => handleRedirect(url));
    authWin.on('closed', () => {
      if (!resolved) {
        resolved = true;
        reject(new Error('Fenêtre de connexion Microsoft fermée.'));
      }
    });

    authWin.loadURL(authUrl);
  });
});

ipcMain.handle('auth:setActiveAccount', async (_e, accountId) => {
  const cfg = loadConfig();
  if (cfg.accounts.some((a) => a.id === accountId)) {
    cfg.activeAccountId = accountId;
    saveConfig(cfg);
  }
  return { accounts: cfg.accounts, activeAccountId: cfg.activeAccountId };
});

ipcMain.handle('auth:removeAccount', async (_e, accountId) => {
  const cfg = loadConfig();
  cfg.accounts = cfg.accounts.filter((a) => a.id !== accountId);
  if (cfg.activeAccountId === accountId) {
    cfg.activeAccountId = cfg.accounts[0]?.id || null;
  }
  saveConfig(cfg);
  return { accounts: cfg.accounts, activeAccountId: cfg.activeAccountId };
});

// ============================================================================
// SKIN WARDROBE & 3D SKIN MANAGEMENT
// ============================================================================

ipcMain.handle('skin:fetchPlayerSkin', async (_e, username) => {
  const clean = String(username || '').trim();
  if (!clean) throw new Error('Veuillez entrer un pseudo Minecraft.');
  const user = await fetchJson(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(clean)}`);
  if (!user || !user.id) throw new Error(`Joueur "${clean}" introuvable sur Mojang.`);

  const profile = await fetchJson(`https://sessionserver.mojang.com/session/minecraft/profile/${user.id}`);
  const texProp = (profile.properties || []).find((p) => p.name === 'textures');
  if (!texProp) throw new Error('Aucune texture trouvée pour ce joueur.');

  const decoded = JSON.parse(Buffer.from(texProp.value, 'base64').toString('utf8'));
  const skinUrl = decoded?.textures?.SKIN?.url || DEFAULT_STEVE_SKIN_URL;
  const capeUrl = decoded?.textures?.CAPE?.url || null;
  const variant = decoded?.textures?.SKIN?.metadata?.model === 'slim' ? 'slim' : 'classic';

  return {
    username: user.name,
    uuid: user.id,
    skinUrl,
    capeUrl,
    variant,
  };
});

ipcMain.handle('skin:importSkinFile', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Importer un Skin Minecraft (.png)',
    filters: [{ name: 'Skin Minecraft PNG', extensions: ['png'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  const filePath = res.filePaths[0];
  const fileName = `skin-${Date.now()}-${path.basename(filePath)}`;
  const destPath = path.join(getSkinsDir(), fileName);
  fs.copyFileSync(filePath, destPath);
  const base64 = fs.readFileSync(destPath).toString('base64');
  return {
    name: path.basename(filePath, '.png'),
    skinUrl: `data:image/png;base64,${base64}`,
    localPath: destPath,
  };
});

ipcMain.handle('skin:saveToWardrobe', async (_e, skinEntry) => {
  const cfg = loadConfig();
  const newItem = {
    id: `skin-${Date.now()}`,
    name: skinEntry.name || 'Skin Personnalisé',
    variant: skinEntry.variant || 'classic',
    skinUrl: skinEntry.skinUrl,
    capeUrl: skinEntry.capeUrl || null,
    createdAt: new Date().toISOString(),
  };
  cfg.wardrobe = [newItem, ...(cfg.wardrobe || [])];
  saveConfig(cfg);
  return cfg.wardrobe;
});

ipcMain.handle('skin:deleteFromWardrobe', async (_e, skinId) => {
  const cfg = loadConfig();
  cfg.wardrobe = (cfg.wardrobe || []).filter((s) => s.id !== skinId);
  saveConfig(cfg);
  return cfg.wardrobe;
});

ipcMain.handle('skin:applySkin', async (_e, { skinUrl, variant }) => {
  const cfg = loadConfig();
  const activeAcc = cfg.accounts.find((a) => a.id === cfg.activeAccountId);
  if (!activeAcc) throw new Error('Aucun compte actif sélectionné.');

  activeAcc.skinUrl = skinUrl;
  activeAcc.skinVariant = variant || 'classic';

  // If Microsoft account and remote URL, try uploading to official Minecraft API
  if (activeAcc.type === 'microsoft' && activeAcc.accessToken && skinUrl.startsWith('http')) {
    try {
      await fetchJson('https://api.minecraftservices.com/minecraft/profile/skins', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${activeAcc.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: {
          variant: variant === 'slim' ? 'slim' : 'classic',
          url: skinUrl,
        },
      });
    } catch (err) {
      console.warn('Could not sync skin to Mojang API (applied locally):', err.message);
    }
  }

  saveConfig(cfg);
  return { accounts: cfg.accounts, activeAccountId: cfg.activeAccountId };
});

// ============================================================================
// MINECRAFT & LOADER VERSIONS CATALOG
// ============================================================================

let cachedMcVersions = null;

ipcMain.handle('mc:getVersions', async () => {
  if (cachedMcVersions) return cachedMcVersions;
  try {
    const manifest = await fetchJson('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
    cachedMcVersions = {
      latest: manifest.latest,
      versions: (manifest.versions || []).map((v) => ({
        id: v.id,
        type: v.type, // 'release' | 'snapshot' | 'old_beta' | 'old_alpha'
        releaseTime: v.releaseTime,
        url: v.url,
      })),
    };
    return cachedMcVersions;
  } catch (err) {
    console.error('Fallback versions list due to network error:', err.message);
    return {
      latest: { release: '1.21.4', snapshot: '25w06a' },
      versions: [
        { id: '1.21.4', type: 'release' },
        { id: '1.21.3', type: 'release' },
        { id: '1.21.1', type: 'release' },
        { id: '1.21', type: 'release' },
        { id: '1.20.6', type: 'release' },
        { id: '1.20.4', type: 'release' },
        { id: '1.20.1', type: 'release' },
        { id: '1.19.4', type: 'release' },
        { id: '1.19.2', type: 'release' },
        { id: '1.18.2', type: 'release' },
        { id: '1.16.5', type: 'release' },
        { id: '1.12.2', type: 'release' },
        { id: '1.8.9', type: 'release' },
      ],
    };
  }
});

ipcMain.handle('mc:getLoaderVersions', async (_e, mcVersion, loader) => {
  if (!loader || loader === 'vanilla') return [];
  try {
    if (loader === 'fabric') {
      const data = await fetchJson(`https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}`);
      return (data || []).map((entry) => ({
        version: entry.loader.version,
        stable: entry.loader.stable,
      }));
    }
    if (loader === 'quilt') {
      const data = await fetchJson(`https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mcVersion)}`);
      return (data || []).map((entry) => ({
        version: entry.loader.version,
        stable: !entry.loader.version.includes('beta'),
      }));
    }
    if (loader === 'neoforge') {
      const data = await fetchJson(
        'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge'
      );
      // NeoForge versioning: e.g. MC 1.21.1 -> prefix "21.1.", MC 1.20.4 -> "20.4."
      const parts = mcVersion.split('.');
      const prefix = parts.length >= 2 ? `${parts[1]}.${parts[2] || '0'}.` : '';
      const allVers = (data.versions || []).reverse();
      const filtered = prefix ? allVers.filter((v) => v.startsWith(prefix)) : allVers.slice(0, 25);
      return (filtered.length ? filtered : allVers.slice(0, 15)).map((v) => ({
        version: v,
        stable: !v.includes('beta'),
      }));
    }
    if (loader === 'forge') {
      const promos = await fetchJson(
        'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'
      );
      const p = promos.promos || {};
      const rec = p[`${mcVersion}-recommended`];
      const lat = p[`${mcVersion}-latest`];
      const list = [];
      if (rec) list.push({ version: rec, stable: true });
      if (lat && lat !== rec) list.push({ version: lat, stable: false });
      if (!list.length) list.push({ version: 'latest', stable: true });
      return list;
    }
  } catch (err) {
    console.warn(`Failed to fetch loader versions for ${loader} ${mcVersion}:`, err.message);
  }
  return [{ version: 'latest', stable: true }];
});

// ============================================================================
// INSTANCES CRUD & CONTENT MANAGEMENT
// ============================================================================

ipcMain.handle('instance:create', async (_e, data) => {
  const slug =
    (data.name || 'instance')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '').slice(0, 60) +
    '-' +
    crypto.randomUUID();

  publicVersion(data.mcVersion || '1.21.1');
  if (data.loaderVersion) publicVersion(data.loaderVersion);
  const instDir = instanceDirectory(getInstancesDir(), slug, true);
  fs.mkdirSync(instDir);
  ensureInstanceFolders(instDir);

  const cfg = loadConfig();
  const instance = {
    id: slug,
    name: data.name || 'Nouvelle Instance',
    mcVersion: data.mcVersion || '1.21.1',
    loader: data.loader || 'fabric',
    loaderVersion: data.loaderVersion || '',
    icon: data.icon || 'sparkles',
    accentColor: data.accentColor || '#6366f1',
    description: data.description || `Instance ${data.loader || 'Vanilla'} ${data.mcVersion || '1.21.1'}`,
    minRamMb: data.minRamMb || cfg.settings.minRamMb || 2048,
    maxRamMb: data.maxRamMb || cfg.settings.maxRamMb || 4096,
    jvmArgs: data.jvmArgs ?? cfg.settings.jvmArgs ?? '-XX:+UseG1GC',
    width: data.width || cfg.settings.width || 1280,
    height: data.height || cfg.settings.height || 720,
    fullscreen: Boolean(data.fullscreen),
    javaPath: data.javaPath || '',
    playtimeMinutes: 0,
    lastPlayed: null,
    createdAt: new Date().toISOString(),
    installedMeta: {},
  };

  fs.writeFileSync(path.join(instDir, 'instance.json'), JSON.stringify(instance, null, 2), 'utf8');
  return getAllInstances();
});

ipcMain.handle('instance:update', async (_e, instanceId, updates) => {
  const instDir = instanceDirectory(getInstancesDir(), instanceId);
  const metaPath = instanceMetadata(instDir);
  if (!fs.existsSync(metaPath)) throw new Error('Instance introuvable.');
  const current = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const editable = ['name', 'description', 'mcVersion', 'loader', 'loaderVersion', 'icon', 'accentColor', 'minRamMb',
    'maxRamMb', 'jvmArgs', 'width', 'height', 'fullscreen', 'javaPath'];
  const patch = Object.fromEntries(editable.filter((key) => Object.hasOwn(updates, key)).map((key) => [key, updates[key]]));
  if (Object.keys(patch).length === 0) return getAllInstances();
  if (isInstanceOperationBusy(instanceId)) throw new Error('Une opération Minecraft est déjà en cours.');
  if (Object.hasOwn(patch, 'mcVersion')) publicVersion(patch.mcVersion);
  if (Object.hasOwn(patch, 'loaderVersion') && patch.loaderVersion !== '') publicVersion(patch.loaderVersion);
  if (Object.hasOwn(patch, 'loader') && !['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'].includes(patch.loader)) {
    throw new Error('Version Minecraft ou du modloader invalide.');
  }
  const updated = { ...current, ...patch, id: instanceId };
  writeJsonSync(metaPath, updated);
  return getAllInstances();
});

ipcMain.handle('instance:delete', async (_e, instanceId) => {
  if (isInstanceOperationBusy(instanceId)) throw new Error('Une opération Minecraft est déjà en cours.');
  const instDir = instanceDirectory(getInstancesDir(), instanceId, true);
  if (fs.existsSync(instDir)) {
    fs.rmSync(instDir, { recursive: true, force: true });
  }
  return getAllInstances();
});

ipcMain.handle('instance:duplicate', async (_e, instanceId) => {
  if (isInstanceOperationBusy(instanceId)) throw new Error('Une opération Minecraft est déjà en cours.');
  const srcDir = instanceDirectory(getInstancesDir(), instanceId);
  const metaPath = instanceMetadata(srcDir);
  if (!fs.existsSync(metaPath)) throw new Error('Instance source introuvable.');

  const srcMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const newId = instanceId.slice(0, 80) + '-copy-' + crypto.randomUUID();
  const destDir = instanceDirectory(getInstancesDir(), newId, true);

  fs.cpSync(srcDir, destDir, { recursive: true, force: false, errorOnExist: true });
  const newMeta = {
    ...srcMeta,
    id: newId,
    name: `${srcMeta.name} (Copie)`,
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(destDir, 'instance.json'), JSON.stringify(newMeta, null, 2), 'utf8');
  return getAllInstances();
});

ipcMain.handle('instance:backup', async (_e, instanceId) => {
  const instance = getAllInstances().find((item) => item.id === instanceId);
  if (!instance) throw new Error('Instance introuvable.');
  if (isInstanceOperationBusy(instanceId)) {
    throw new Error('Attendez la fin de l’opération en cours avant la sauvegarde.');
  }
  backingUpInstances.add(instanceId);
  try {
    const choice = await dialog.showOpenDialog(mainWindow, {
      title: 'Choisir le dossier de sauvegarde',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (choice.canceled || !choice.filePaths.length) return { canceled: true };
    const destination = await backupInstanceDirectory(getInstancesDir(), instanceId, choice.filePaths[0]);
    return { canceled: false, path: destination };
  } finally {
    backingUpInstances.delete(instanceId);
  }
});

ipcMain.handle('instance:restoreBackup', async () => {
  const choice = await dialog.showOpenDialog(mainWindow, { title: 'Choisir un dossier de sauvegarde LuminaMC', properties: ['openDirectory'] });
  if (choice.canceled || !choice.filePaths.length) return { canceled: true };
  const id = await restoreInstanceDirectory(getInstancesDir(), choice.filePaths[0]);
  return { canceled: false, instanceId: id, instances: getAllInstances() };
});

const CONTENT_FOLDERS = new Set(['mods', 'shaderpacks', 'resourcepacks', 'datapacks', 'saves', 'screenshots']);
function instanceContentDirectory(instanceId, folder) {
  if (!CONTENT_FOLDERS.has(folder)) throw new Error('Dossier introuvable.');
  const target = path.join(instanceDirectory(getInstancesDir(), instanceId), folder);
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error('Dossier introuvable.');
  return target;
}

function containedContentFile(root, name) {
  if (typeof name !== 'string' || name !== path.basename(name) || /[:\\/]/.test(name) ||
      !name || name === '.' || name === '..') throw new Error('Fichier introuvable.');
  const target = path.join(root, name);
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error('Fichier introuvable.');
  return target;
}

ipcMain.handle('instance:openFolder', async (_e, instanceId, subFolder) => {
  const base = instanceDirectory(getInstancesDir(), instanceId);
  const target = subFolder ? instanceContentDirectory(instanceId, subFolder) : base;
  if (!fs.existsSync(target)) fs.mkdirSync(target, { recursive: true });
  await shell.openPath(target);
});

ipcMain.handle('instance:getContent', async (_e, instanceId) => {
  const instDir = instanceDirectory(getInstancesDir(), instanceId);
  const metaPath = instanceMetadata(instDir);
  if (!fs.existsSync(metaPath)) throw new Error('Instance introuvable.');
  ensureInstanceFolders(instDir);

  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const installedMeta = meta.installedMeta || {};

  const withInstalledMetadata = (rows) => rows.map((row) => {
    const itemMeta = installedMeta[row.cleanFileName] || {};
    return {
      ...row,
      title: itemMeta.title || row.cleanFileName.replace(/\.(jar|zip)$/i, ''),
      author: itemMeta.author || 'Fichier local',
      version: itemMeta.version || '',
      iconUrl: itemMeta.iconUrl || null,
      source: itemMeta.source || 'local',
      projectId: itemMeta.projectId || null,
    };
  });

  const mods = await readModInventory(path.join(instDir, 'mods'));
  const readZipFolder = (name) =>
    withInstalledMetadata(readNodeInventory(path.join(instDir, name), 'zip'));

  // Worlds (saves)
  const savesDir = path.join(instDir, 'saves');
  const worlds = [];
  if (fs.existsSync(savesDir)) {
    for (const d of fs.readdirSync(savesDir, { withFileTypes: true })) {
      if (d.isDirectory()) {
        const wPath = path.join(savesDir, d.name);
        const stat = fs.statSync(wPath);
        const dpDir = path.join(wPath, 'datapacks');
        const dpCount = fs.existsSync(dpDir) ? fs.readdirSync(dpDir).length : 0;
        let iconDataUrl = null;
        const iconPath = path.join(wPath, 'icon.png');
        if (fs.existsSync(iconPath)) {
          try {
            iconDataUrl = `data:image/png;base64,${fs.readFileSync(iconPath).toString('base64')}`;
          } catch {}
        }
        worlds.push({
          name: d.name,
          path: wPath,
          modifiedAt: stat.mtime.toISOString(),
          datapacksCount: dpCount,
          iconDataUrl,
        });
      }
    }
  }

  return {
    mods: withInstalledMetadata(mods),
    shaderpacks: readZipFolder('shaderpacks'),
    resourcepacks: readZipFolder('resourcepacks'),
    datapacks: readZipFolder('datapacks'),
    worlds,
    screenshots: [],
  };
});

ipcMain.handle('instance:getScreenshots', async (_e, instanceId) => {
  const root = await fs.promises.realpath(getInstancesDir());
  const instanceDir = resolveContainedPath(root, instanceId);
  if (path.dirname(instanceDir) !== root) throw new Error('Instance invalide.');
  let screenshotsDir;
  try {
    screenshotsDir = await fs.promises.realpath(path.join(instanceDir, 'screenshots'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  if (screenshotsDir !== path.join(instanceDir, 'screenshots')) throw new Error('Dossier de captures invalide.');
  return readScreenshotPreviews(screenshotsDir, async (file, size) => {
    let preview;
    if (process.platform === 'win32' || process.platform === 'darwin') {
      try {
        preview = await nativeImage.createThumbnailFromPath(file, size);
      } catch {
        // Some image handlers do not provide thumbnails; use Electron's decoder.
      }
    }
    if (!preview || preview.isEmpty()) preview = nativeImage.createFromBuffer(await fs.promises.readFile(file));
    if (preview.isEmpty()) return null;
    const dimensions = preview.getSize();
    const scale = Math.min(1, size.width / dimensions.width, size.height / dimensions.height);
    if (scale < 1) preview = preview.resize({ width: Math.max(1, Math.floor(dimensions.width * scale)), quality: 'good' });
    return preview.toJPEG(75);
  });
});

async function withInstanceContentChange(instanceId, run) {
  if (isInstanceOperationBusy(instanceId)) throw new Error('Une opération Minecraft est déjà en cours.');
  changingInstanceContent.add(instanceId);
  try { return await run(); }
  finally { changingInstanceContent.delete(instanceId); }
}

ipcMain.handle('instance:toggleContent', async (_e, instanceId, folderType, fileName) =>
  withInstanceContentChange(instanceId, async () => {
  const dirPath = instanceContentDirectory(instanceId, folderType);
  const oldPath = containedContentFile(dirPath, fileName);
  if (!fs.existsSync(oldPath)) throw new Error('Fichier introuvable.');

  const isDisabled = fileName.endsWith('.disabled');
  const newFileName = isDisabled ? fileName.replace(/\.disabled$/, '') : `${fileName}.disabled`;
  const newPath = containedContentFile(dirPath, newFileName);
  if (fs.existsSync(newPath)) throw new Error('Un fichier du même nom existe déjà.');
  fs.renameSync(oldPath, newPath);
  return true;
  }));

ipcMain.handle('instance:deleteContent', async (_e, instanceId, folderType, fileName) =>
  withInstanceContentChange(instanceId, async () => {
  const targetPath = containedContentFile(instanceContentDirectory(instanceId, folderType), fileName);
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
  return true;
  }));

ipcMain.handle('instance:importLocalContent', async (_e, instanceId, folderType) =>
  withInstanceContentChange(instanceId, async () => {
  const isMod = folderType === 'mods';
  const res = await dialog.showOpenDialog(mainWindow, {
    title: `Importer dans ${folderType}`,
    filters: [
      {
        name: isMod ? 'Mods Minecraft (.jar)' : 'Packs Minecraft (.zip)',
        extensions: isMod ? ['jar'] : ['zip'],
      },
    ],
    properties: ['openFile', 'multiSelections'],
  });
  if (res.canceled || !res.filePaths.length) return false;

  const targetDir = instanceContentDirectory(instanceId, folderType);
  if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir);

  for (const src of res.filePaths) {
    const dest = path.join(targetDir, path.basename(src));
    if (fs.existsSync(dest)) throw new Error('Un fichier du même nom existe déjà.');
    fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
  }
  return true;
  }));

// ============================================================================
// MODRINTH & CURSEFORGE SEARCH & 1-CLICK INSTALLER
// ============================================================================

// Map projectType ('mod' | 'shader' | 'resourcepack' | 'datapack' | 'modpack') to CurseForge classId
const CF_CLASS_IDS = {
  mod: 6,
  shader: 6552,
  resourcepack: 12,
  datapack: 6945,
  modpack: 4471,
};

const CF_MODLOADER_TYPE = {
  forge: 1,
  fabric: 4,
  quilt: 5,
  neoforge: 6,
};

ipcMain.handle('catalog:search', async (_e, params) => {
  const {
    provider = 'modrinth', // 'modrinth' | 'curseforge'
    projectType = 'mod', // 'mod' | 'shader' | 'resourcepack' | 'datapack' | 'modpack'
    query = '',
    mcVersion = '',
    loader = '',
    sort = 'downloads', // 'relevance' | 'downloads' | 'updated' | 'newest'
    offset = 0,
    limit = 24,
  } = params;

  if (provider === 'curseforge') {
    const cfg = loadConfig();
    const apiKey = (cfg.settings.curseforgeApiKey || '').trim() || DEFAULT_CF_API_KEY;
    const classId = CF_CLASS_IDS[projectType] || 6;

    const sortMap = {
      relevance: 1, // Featured
      downloads: 6, // TotalDownloads
      updated: 3, // LastUpdated
      newest: 11, // ReleasedDate
    };

    const qParams = new URLSearchParams({
      gameId: '432',
      classId: String(classId),
      searchFilter: query,
      sortField: String(sortMap[sort] || 6),
      sortOrder: 'desc',
      index: String(offset),
      pageSize: String(limit),
    });

    if (mcVersion) qParams.set('gameVersion', mcVersion);
    if (projectType === 'mod' || projectType === 'modpack') {
      if (loader && CF_MODLOADER_TYPE[loader]) {
        qParams.set('modLoaderType', String(CF_MODLOADER_TYPE[loader]));
      }
    }

    try {
      const cfRes = await fetchJson(`https://api.curseforge.com/v1/mods/search?${qParams.toString()}`, {
        headers: {
          'x-api-key': apiKey,
        },
      });

      const hits = (cfRes.data || []).map((item) => ({
        id: String(item.id),
        slug: item.slug,
        provider: 'curseforge',
        projectType,
        title: item.name,
        description: item.summary,
        author: item.authors?.[0]?.name || 'CurseForge Creator',
        downloads: item.downloadCount || 0,
        follows: item.thumbsUpCount || 0,
        iconUrl: item.logo?.thumbnailUrl || item.logo?.url || null,
        categories: (item.categories || []).map((c) => c.name).slice(0, 4),
        updatedAt: item.dateModified,
        websiteUrl: item.links?.websiteUrl || `https://www.curseforge.com/minecraft`,
        latestFiles: item.latestFiles || [],
      }));

      return {
        provider: 'curseforge',
        hits,
        totalHits: cfRes.pagination?.totalCount || hits.length,
      };
    } catch (cfErr) {
      console.warn('CurseForge API direct call failed, falling back to Modrinth mirror with CF badge:', cfErr.message);
      // Fallback so the user never gets stuck if CF rate-limits or rejects the key
      const mrFallback = await searchModrinth({ projectType, query, mcVersion, loader, sort, offset, limit });
      return {
        provider: 'curseforge',
        fallbackNotice:
          'Mode miroir CurseForge actif (vous pouvez renseigner votre clé API CurseForge personnelle dans Paramètres).',
        hits: mrFallback.hits.map((h) => ({ ...h, provider: 'modrinth' })),
        totalHits: mrFallback.totalHits,
      };
    }
  }

  return await searchModrinth({ projectType, query, mcVersion, loader, sort, offset, limit });
});

async function searchModrinth({ projectType, query, mcVersion, loader, sort, offset, limit }) {
  const facets = [[`project_type:${projectType}`]];
  if (mcVersion) {
    facets.push([`versions:${mcVersion}`]);
  }
  if ((projectType === 'mod' || projectType === 'modpack') && loader && loader !== 'vanilla') {
    facets.push([`categories:${loader}`]);
  }

  const qParams = new URLSearchParams({
    query: query || '',
    facets: JSON.stringify(facets),
    index: sort || 'downloads',
    offset: String(offset || 0),
    limit: String(limit || 24),
  });

  const data = await fetchJson(`https://api.modrinth.com/v2/search?${qParams.toString()}`);
  const hits = (data.hits || []).map((h) => ({
    id: h.project_id,
    slug: h.slug,
    provider: 'modrinth',
    projectType: h.project_type || projectType,
    title: h.title,
    description: h.description,
    author: h.author || 'Modrinth Creator',
    downloads: h.downloads || 0,
    follows: h.follows || 0,
    iconUrl: h.icon_url || null,
    categories: (h.display_categories || h.categories || []).slice(0, 4),
    updatedAt: h.date_modified,
    websiteUrl: `https://modrinth.com/${h.project_type || projectType}/${h.slug}`,
  }));

  return {
    provider: 'modrinth',
    hits,
    totalHits: data.total_hits || hits.length,
  };
}

const { selectModrinthVersion, selectCurseForgeFile, downloadModpackFiles } = require('./catalog-install.cjs');

// Install an item (Mod, Shader, ResourcePack, DataPack, or full Modpack!) into an instance
ipcMain.handle('catalog:install', async (_e, params) => {
  const { item, instanceId } = params;
  const projectType = item.projectType || 'mod';
  if (!['mod', 'shader', 'resourcepack', 'datapack', 'modpack'].includes(projectType) ||
      !['curseforge', 'modrinth'].includes(item.provider)) throw new Error('Type de contenu non pris en charge.');

  // Special case: Modpack creates a new Instance and downloads all files in modrinth.index.json!
  if (projectType === 'modpack') {
    if (item.provider !== 'modrinth') throw new Error('Les modpacks CurseForge ne sont pas pris en charge.');
    return await installCatalogModpack(item);
  }

  if (!instanceId) {
    throw new Error('Veuillez sélectionner une instance cible pour installer ce contenu.');
  }

  return withInstanceContentChange(instanceId, async () => {
  const instDir = instanceDirectory(getInstancesDir(), instanceId);
  const metaPath = instanceMetadata(instDir);
  if (!fs.existsSync(metaPath)) throw new Error('Instance introuvable.');
  const instance = JSON.parse(fs.readFileSync(metaPath, 'utf8'));

  if (projectType === 'mod' && !Object.hasOwn(CF_MODLOADER_TYPE, instance.loader)) {
    throw new Error('Choisissez une instance équipée d’un modloader.');
  }
  const folderMap = {
    mod: 'mods',
    shader: 'shaderpacks',
    resourcepack: 'resourcepacks',
    datapack: 'datapacks',
  };
  const targetFolder = folderMap[projectType] || 'mods';
  const destDir = path.join(instDir, targetFolder);
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });

  let downloadUrl = null;
  let fileName = null;
  let versionNumber = '';
  let sha1, sha512, size;

  if (item.provider === 'curseforge') {
    const cfg = loadConfig();
    const apiKey = (cfg.settings.curseforgeApiKey || '').trim() || DEFAULT_CF_API_KEY;
    const filesUrl = new URL(`https://api.curseforge.com/v1/mods/${encodeURIComponent(item.id)}/files`);
    filesUrl.searchParams.set('gameVersion', publicVersion(instance.mcVersion));
    if (projectType === 'mod') {
      filesUrl.searchParams.set('modLoaderType', String(CF_MODLOADER_TYPE[instance.loader]));
    }
    const filesRes = await fetchJson(filesUrl, {
      requiredOrigin: 'https://api.curseforge.com',
      headers: { 'x-api-key': apiKey },
    });
    const chosen = selectCurseForgeFile(filesRes.data, instance.mcVersion);
    if (!chosen) throw new Error('Aucun fichier compatible et téléchargeable trouvé sur CurseForge.');
    fileName = chosen.fileName;
    versionNumber = chosen.displayName || chosen.fileName;
    downloadUrl = chosen.downloadUrl;
    sha1 = chosen.hashes?.find(hash => hash.algo === 1)?.value;
    size = chosen.fileLength;
  } else {
    // Modrinth version resolution
    const vUrl = new URL(`https://api.modrinth.com/v2/project/${encodeURIComponent(item.id)}/version`);
    if (instance.mcVersion) {
      vUrl.searchParams.set('game_versions', JSON.stringify([instance.mcVersion]));
    }
    if (projectType === 'mod' && instance.loader && instance.loader !== 'vanilla') {
      vUrl.searchParams.set('loaders', JSON.stringify([instance.loader]));
    }

    const compatible = await fetchJson(vUrl, { requiredOrigin: 'https://api.modrinth.com' });
    let chosenVer = selectModrinthVersion(compatible, instance, projectType);
    if (!chosenVer && (projectType === 'shader' || projectType === 'resourcepack')) {
      vUrl.searchParams.delete('game_versions');
      chosenVer = selectModrinthVersion(
        await fetchJson(vUrl, { requiredOrigin: 'https://api.modrinth.com' }), instance, projectType);
    }
    if (!chosenVer) throw new Error('Aucune version compatible trouvée sur Modrinth.');

    const primaryFile = (chosenVer.files || []).find((f) => f.primary) || chosenVer.files?.[0];
    if (!primaryFile) throw new Error('Fichier introuvable dans la version Modrinth.');
    downloadUrl = primaryFile.url;
    fileName = primaryFile.filename;
    sha1 = primaryFile.hashes?.sha1;
    sha512 = primaryFile.hashes?.sha512;
    size = primaryFile.size;
    versionNumber = chosenVer.version_number || chosenVer.name || '';
  }

  const destFilePath = resolveContainedPath(destDir, fileName);

  if (fs.existsSync(destFilePath)) throw new Error('Un fichier du même nom existe déjà.');
  sendToRenderer('catalog:progress', {
    projectId: item.id,
    title: item.title,
    status: 'downloading',
    percent: 0,
  });

  const expectedOrigin = requestUrl(downloadUrl).origin;
  const allowedOrigins = item.provider === 'modrinth'
    ? ['https://cdn.modrinth.com']
    : ['https://edge.forgecdn.net', 'https://mediafilez.forgecdn.net', 'https://media.forgecdn.net'];
  if (!allowedOrigins.includes(expectedOrigin)) throw new Error('Lien de catalogue non pris en charge.');
  await installDownload(downloadUrl, destFilePath, { sha1, sha512, size, createOnly: true, source: 'catalog', onProgress: (prog) => {
    sendToRenderer('catalog:progress', {
      projectId: item.id,
      title: item.title,
      status: 'downloading',
      percent: prog.percent,
    });
  } });

  // If it's a datapack and the instance has worlds in saves/, also copy to worlds' datapacks folders
  if (projectType === 'datapack') {
    const savesDir = path.join(instDir, 'saves');
    if (fs.existsSync(savesDir)) {
      for (const d of fs.readdirSync(savesDir, { withFileTypes: true })) {
        if (d.isDirectory()) {
          const wDp = path.join(savesDir, d.name, 'datapacks');
          fs.mkdirSync(wDp, { recursive: true });
          const worldDatapackPath = resolveContainedPath(wDp, path.relative(destDir, destFilePath));
          fs.mkdirSync(path.dirname(worldDatapackPath), { recursive: true });
          if (!fs.existsSync(worldDatapackPath)) fs.copyFileSync(destFilePath, worldDatapackPath, fs.constants.COPYFILE_EXCL);
        }
      }
    }
  }

  // Record rich metadata in instance.json
  const freshInstance = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  freshInstance.installedMeta = freshInstance.installedMeta || {};
  freshInstance.installedMeta[fileName] = {
    title: item.title,
    author: item.author,
    version: versionNumber,
    iconUrl: item.iconUrl,
    source: item.provider,
    projectId: item.id,
    installedAt: new Date().toISOString(),
  };
  writeJsonSync(metaPath, freshInstance);

  sendToRenderer('catalog:progress', {
    projectId: item.id,
    title: item.title,
    status: 'completed',
    percent: 100,
  });

  return {
    fileName,
    targetFolder,
    instances: getAllInstances(),
  };
  });
});

async function installCatalogModpack(item) {
  sendToRenderer('catalog:progress', {
    projectId: item.id,
    title: item.title,
    status: 'downloading',
    percent: 5,
    message: 'Récupération du Modpack...',
  });

  const versions = await fetchJson(
    `https://api.modrinth.com/v2/project/${encodeURIComponent(item.id)}/version`,
    { requiredOrigin: 'https://api.modrinth.com' });
  if (!Array.isArray(versions) || !versions.length) throw new Error('Aucune version trouvée pour ce modpack.');

  const packFiles = (versions[0].files || []).filter(file => /\.mrpack$/i.test(file.filename || ''));
  const primaryFile = packFiles.find(file => file.primary) || packFiles[0];
  if (!primaryFile || !/^[a-f0-9]{40}$/i.test(primaryFile.hashes?.sha1 || '') ||
      !Number.isSafeInteger(primaryFile.size) || primaryFile.size <= 0) {
    throw new Error('Archive .mrpack introuvable ou non vérifiable.');
  }

  const staging = await fs.promises.mkdtemp(path.join(getBaseDataDir(), '.luminamc-catalog-'));
  let result;
  try {
    const tempPackPath = path.join(staging, 'pack.mrpack');
    await installDownload(primaryFile.url, tempPackPath, {
      source: 'catalog',
      sha1: primaryFile.hashes.sha1,
      size: primaryFile.size,
      onProgress: (prog) => sendToRenderer('catalog:progress', {
        projectId: item.id,
        title: item.title,
        status: 'downloading',
        percent: Math.min(30, Math.round(prog.percent * 0.3)),
        message: "Téléchargement de l’archive .mrpack…",
      }),
    });
    result = await extractAndCreateModpackInstance(tempPackPath, item);
  } finally { await fs.promises.rm(staging, { recursive: true, force: true }); }

  sendToRenderer('catalog:progress', {
    projectId: item.id,
    title: item.title,
    status: 'completed',
    percent: 100,
    message: 'Modpack installé avec succès !',
  });

  return result;
}

async function extractAndCreateModpackInstance(archivePath, catalogItem = null) {
  const zip = openZip(archivePath);
  const indexEntry = zip.getEntry('modrinth.index.json');

  if (!indexEntry) {
    throw new Error('Archive Modpack non reconnue (modrinth.index.json manquant).');
  }

  const indexData = JSON.parse(indexEntry.getData().toString('utf8'));
  const deps = indexData.dependencies || {};
  const mcVersion = publicVersion(deps.minecraft);
  let loader = 'vanilla';
  let loaderVersion = '';

  if (deps['fabric-loader']) {
    loader = 'fabric';
    loaderVersion = deps['fabric-loader'];
  } else if (deps['quilt-loader']) {
    loader = 'quilt';
    loaderVersion = deps['quilt-loader'];
  } else if (deps.neoforge) {
    loader = 'neoforge';
    loaderVersion = deps.neoforge;
  } else if (deps.forge) {
    loader = 'forge';
    loaderVersion = deps.forge;
  }

  const packName = catalogItem?.title || indexData.name || 'Modpack Importé';
  if (loaderVersion) publicVersion(loaderVersion);
  const slug = 'modpack-' + crypto.randomUUID();
  const destination = path.join(getInstancesDir(), slug);
  // Keep the staging area outside the instance list on the same volume.
  const instDir = await fs.promises.mkdtemp(path.join(getBaseDataDir(), '.luminamc-modpack-'));
  try {
    ensureInstanceFolders(instDir);

    // Extract overrides/ or client-overrides/
    for (const entry of zip.getEntries()) {
      const entryName = entry.entryName;
      let relPath = null;
      if (entryName.startsWith('overrides/')) {
        relPath = entryName.slice('overrides/'.length);
      } else if (entryName.startsWith('client-overrides/')) {
        relPath = entryName.slice('client-overrides/'.length);
      }
      if (relPath) {
        const targetPath = resolveContainedPath(instDir, relPath);
        if (entry.isDirectory) {
          fs.mkdirSync(targetPath, { recursive: true });
        } else {
          fs.mkdirSync(path.dirname(targetPath), { recursive: true });
          fs.writeFileSync(targetPath, entry.getData());
        }
      }
    }

    await downloadModpackFiles(indexData.files, instDir, {
      onProgress: catalogItem ? (completed, total) => sendToRenderer('catalog:progress', {
        projectId: catalogItem.id,
        title: packName,
        status: 'downloading',
        percent: 30 + Math.round((completed / Math.max(1, total)) * 68),
        message: `Installation des fichiers (${completed}/${total})...`,
      }) : undefined,
    });

    const instance = {
      id: slug,
      name: packName,
      mcVersion,
      loader,
      loaderVersion,
      icon: 'layers',
      accentColor: '#a855f7',
      description: catalogItem?.description || indexData.summary || `Modpack ${packName} (${mcVersion})`,
      minRamMb: 4096,
      maxRamMb: 6144,
      jvmArgs: '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200',
      width: 1280,
      height: 720,
      fullscreen: false,
      javaPath: '',
      playtimeMinutes: 0,
      lastPlayed: null,
      createdAt: new Date().toISOString(),
      installedMeta: {},
    };

    writeJsonSync(path.join(instDir, 'instance.json'), instance);
    await fs.promises.rename(instDir, destination);
    return { instanceId: slug, instances: getAllInstances() };
  } finally { await fs.promises.rm(instDir, { recursive: true, force: true }); }
}

ipcMain.handle('instance:importModpackFile', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Importer un Modpack (.mrpack)',
    filters: [{ name: 'Modpack Modrinth (.mrpack)', extensions: ['mrpack', 'zip'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return await extractAndCreateModpackInstance(res.filePaths[0], {
    id: `local-${Date.now()}`,
    title: path.basename(res.filePaths[0], path.extname(res.filePaths[0])),
  });
});

// ============================================================================
// JAVA DETECTION & ADOPTIUM AUTO-INSTALLER
// ============================================================================

function getJavaBinaryName() {
  return process.platform === 'win32' ? 'java.exe' : 'java';
}

function getAdoptiumTarget() {
  const osName =
    process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
  const ext = process.platform === 'win32' ? 'zip' : 'tar.gz';
  return { osName, arch, ext };
}

function checkJavaExecutable(javaExePath) {
  return new Promise((resolve) => {
    if (!javaExePath || (javaExePath !== 'java' && !fs.existsSync(javaExePath))) {
      return resolve(null);
    }
    execFile(javaExePath, ['-version'], { timeout: 4000 }, (err, stdout, stderr) => {
      const output = `${stderr || ''}\n${stdout || ''}`;
      const match = output.match(/version "([^"]+)"/i) || output.match(/openjdk (\d+[\d.]*)/i);
      if (err && !match) return resolve(null);
      const versionStr = match ? match[1] : 'Unknown';
      let major = 8;
      if (versionStr.startsWith('1.8')) major = 8;
      else {
        const m = parseInt(versionStr.split('.')[0], 10);
        if (!isNaN(m)) major = m;
      }
      resolve({
        path: javaExePath,
        version: versionStr,
        major,
        raw: output.split('\n')[0]?.trim() || versionStr,
      });
    });
  });
}

async function detectAllJavaRuntimes() {
  const javaBin = getJavaBinaryName();
  const candidates = new Set(['java']);

  // Check LuminaMC managed runtimes
  const runtimesDir = getRuntimesDir();
  if (fs.existsSync(runtimesDir)) {
    const walkJava = (dir, depth = 0) => {
      if (depth > 4) return;
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory() && !entry.name.startsWith('.')) walkJava(full, depth + 1);
          else if (
            entry.name.toLowerCase() === javaBin &&
            path.basename(path.dirname(full)).toLowerCase() === 'bin'
          ) {
            candidates.add(full);
          }
        }
      } catch {}
    };
    walkJava(runtimesDir);
  }

  if (process.platform === 'win32') {
    // Common Windows Java directories
    const programFiles = [
      process.env['ProgramFiles'],
      process.env['ProgramFiles(x86)'],
      process.env['LOCALAPPDATA'] ? path.join(process.env['LOCALAPPDATA'], 'Programs') : null,
    ].filter(Boolean);

    const vendorDirs = ['Eclipse Adoptium', 'Java', 'Microsoft', 'Zulu', 'BellSoft'];
    for (const pf of programFiles) {
      for (const vendor of vendorDirs) {
        const vPath = path.join(pf, vendor);
        if (fs.existsSync(vPath)) {
          try {
            for (const sub of fs.readdirSync(vPath)) {
              const exe = path.join(vPath, sub, 'bin', javaBin);
              if (fs.existsSync(exe)) candidates.add(exe);
            }
          } catch {}
        }
      }
    }
  } else if (process.platform === 'darwin') {
    const macRoots = [
      '/Library/Java/JavaVirtualMachines',
      path.join(os.homedir(), 'Library', 'Java', 'JavaVirtualMachines'),
      path.join(os.homedir(), '.sdkman', 'candidates', 'java'),
      '/opt/homebrew/opt',
      '/usr/local/opt',
    ];
    for (const root of macRoots) {
      if (!fs.existsSync(root)) continue;
      try {
        for (const sub of fs.readdirSync(root)) {
          for (const exe of [
            path.join(root, sub, 'Contents', 'Home', 'bin', 'java'),
            path.join(root, sub, 'bin', 'java'),
          ]) {
            if (fs.existsSync(exe)) candidates.add(exe);
          }
        }
      } catch {}
    }
  } else {
    // Common Linux Java directories (Debian/Ubuntu, Arch, Fedora, SDKMAN, JetBrains)
    const linuxJvmRoots = [
      '/usr/lib/jvm',
      '/usr/lib64/jvm',
      '/usr/java',
      '/opt/java',
      '/opt/jdk',
      path.join(os.homedir(), '.sdkman', 'candidates', 'java'),
      path.join(os.homedir(), '.jdks'),
    ];
    for (const root of linuxJvmRoots) {
      if (!fs.existsSync(root)) continue;
      try {
        for (const sub of fs.readdirSync(root)) {
          const exe = path.join(root, sub, 'bin', 'java');
          if (fs.existsSync(exe)) candidates.add(exe);
        }
      } catch {}
    }
  }

  if (process.env.JAVA_HOME) {
    candidates.add(path.join(process.env.JAVA_HOME, 'bin', javaBin));
  }

  const results = [];
  const seenCanonical = new Set();
  for (const c of candidates) {
    let canonical = c;
    try {
      if (c !== 'java' && fs.existsSync(c)) {
        canonical = fs.realpathSync(c);
      }
    } catch {}
    if (seenCanonical.has(canonical)) continue;
    const info = await checkJavaExecutable(c);
    if (info) {
      seenCanonical.add(canonical);
      results.push(info);
    }
  }
  return results;
}

const pendingJavaRuntimes = new Map();

async function installAdoptiumJavaRuntime(major, onProgress, signal) {
  if (!Number.isInteger(major) || major < 8 || major > 40) throw new Error('Version de Java invalide.');
  if (pendingJavaRuntimes.has(major)) return pendingJavaRuntimes.get(major);
  const preparation = prepareAdoptiumJavaRuntime(major, onProgress, signal);
  pendingJavaRuntimes.set(major, preparation);
  try { return await preparation; }
  finally { pendingJavaRuntimes.delete(major); }
}

async function prepareAdoptiumJavaRuntime(major, onProgress, signal) {
  signal?.throwIfAborted();
  const runtimesRoot = getRuntimesDir();
  const working = (await detectAllJavaRuntimes()).find((runtime) =>
    runtime.major === major && path.isAbsolute(runtime.path)
    && path.relative(runtimesRoot, runtime.path).startsWith('jre-' + major));
  if (working) return working.path;

  const { osName, arch, ext } = getAdoptiumTarget();
  const origin = 'https://api.adoptium.net';
  const query = new URLSearchParams({ architecture: arch, os: osName, image_type: 'jre', vendor: 'eclipse' });
  const releases = await fetchJson(origin + '/v3/assets/latest/' + major + '/hotspot?' + query, { requiredOrigin: origin });
  signal?.throwIfAborted();
  const artifact = Array.isArray(releases)
    ? releases.find((item) => item?.binary?.os === osName && item.binary.architecture === arch && item.binary.image_type === 'jre')?.binary.package
    : null;
  if (!artifact || !/^[a-f0-9]{64}$/i.test(artifact.checksum) ||
      !Number.isSafeInteger(artifact.size) || artifact.size < 1 || artifact.size > 200 * 1024 * 1024) {
    throw new Error('Aucun téléchargement Java vérifié n’est disponible.');
  }
  const link = requestUrl(artifact.link, 'https://github.com');
  if (!/^\/adoptium\/temurin[0-9]+-binaries\/releases\/download\//i.test(link.pathname)) {
    throw new Error('Aucun téléchargement Java vérifié n’est disponible.');
  }

  fs.mkdirSync(runtimesRoot, { recursive: true });
  const staging = await fs.promises.mkdtemp(path.join(runtimesRoot, '.lumina-jre-'));
  const archivePath = path.join(staging, 'runtime.' + ext);
  const extractDir = path.join(staging, 'runtime');
  const finalDir = path.join(runtimesRoot, 'jre-' + major + '-' + crypto.randomUUID());
  try {
    await installDownload(link.href, archivePath, { signal, source: 'java', sha256: artifact.checksum, size: artifact.size, onProgress });
    signal?.throwIfAborted();
    fs.mkdirSync(extractDir);
    if (ext === 'zip') {
      openZip(archivePath).extractAllTo(extractDir, true);
    } else {
      await new Promise((resolve, reject) => {
        execFile('tar', ['-xzf', archivePath, '-C', extractDir], { timeout: 120000, signal }, (error) => {
          if (error) reject(error); else resolve();
        });
      });
    const ensureExecutable = (dir, depth = 0) => {
      if (depth > 4) return;
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) ensureExecutable(full, depth + 1);
          else if (path.basename(path.dirname(full)) === 'bin') {
            try {
              fs.chmodSync(full, 0o755);
            } catch {}
          }
        }
      } catch {}
    };
    ensureExecutable(extractDir);
    }
    const javaFiles = await fs.promises.readdir(extractDir, { recursive: true });
    const relativeBinary = javaFiles.find((entry) =>
      path.basename(entry) === getJavaBinaryName() && path.basename(path.dirname(entry)) === 'bin');
    if (!relativeBinary || (await checkJavaExecutable(resolveContainedPath(extractDir, relativeBinary)))?.major !== major) {
      throw new Error('Le runtime Java téléchargé ne convient pas à cette instance.');
    }
    signal?.throwIfAborted();
    await fs.promises.rename(extractDir, finalDir);
    return resolveContainedPath(finalDir, relativeBinary);
  } finally { await fs.promises.rm(staging, { recursive: true, force: true }); }
}

ipcMain.handle('java:detect', async () => {
  return await detectAllJavaRuntimes();
});

ipcMain.handle('java:install', async (_e, majorVersion = 21) => {
  const major = Number(majorVersion) || 21;

  sendToRenderer('java:progress', {
    major,
    status: 'downloading',
    percent: 0,
    message: `Téléchargement de Eclipse Temurin JRE ${major}...`,
  });

  await installAdoptiumJavaRuntime(major, (prog) => {
    sendToRenderer('java:progress', {
      major,
      status: 'downloading',
      percent: prog.percent,
      message: `Téléchargement JRE ${major} (${prog.percent}%)...`,
    });
  });

  sendToRenderer('java:progress', {
    major,
    status: 'extracting',
    percent: 95,
    message: `Extraction de Java ${major}...`,
  });

  sendToRenderer('java:progress', {
    major,
    status: 'completed',
    percent: 100,
    message: `Java ${major} installé et prêt !`,
  });

  return await detectAllJavaRuntimes();
});

// ============================================================================
// SEPARATE INSTANCE INSTALLER (game:install) & FAST LAUNCHER ENGINE (game:launch)
// ============================================================================

const installingInstances = new Set();
const installationControllers = new Map();
const launchingInstances = new Map();
const repairs = new Map();
const repairStates = new Map();

function isInstanceOperationBusy(instanceId) {
  return backingUpInstances.has(instanceId) || changingInstanceContent.has(instanceId) || runningGames.has(instanceId) ||
    launchingInstances.has(instanceId) || installingInstances.has(instanceId) || repairs.has(instanceId);
}

function setRepairState(instanceId, state) {
  repairStates.set(instanceId, state);
  sendToRenderer('game:repairProgress', { instanceId, ...state });
}

const inactiveRepair = () => ({ active: false, progress: null, result: null });
const failedRepair = (code) => ({
  status: 'failed', verified: 0, repaired: 0, unverified: 0, failed: 1,
  issues: [{ kind: 'failed', code, target: '' }],
});

ipcMain.handle('game:getRepairState', (_event, instanceId) => repairStates.get(instanceId) || inactiveRepair());
ipcMain.handle('game:cancelRepair', (_event, instanceId) => {
  const controller = repairs.get(instanceId);
  if (!controller) return false;
  controller.abort();
  return true;
});
ipcMain.handle('game:repair', async (_event, instanceId) => {
  if (typeof instanceId !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,159}$/i.test(instanceId)) return failedRepair('instanceMissing');
  // Vanilla files are shared: another game's launch or install must not overlap a repair.
  if (isInstanceOperationBusy(instanceId) || repairs.size || installingInstances.size || launchingInstances.size || runningGames.size) {
    return failedRepair('busy');
  }
  let instance;
  try {
    const dir = instanceDirectory(getInstancesDir(), instanceId);
    const meta = instanceMetadata(dir);
    instance = JSON.parse(fs.readFileSync(meta, 'utf8'));
    if (!instance || instance.id !== instanceId) return failedRepair('instanceMissing');
  } catch { return failedRepair('instanceMissing'); }

  const controller = new AbortController();
  repairs.set(instanceId, controller);
  let result;
  let progress = null;
  try {
    setRepairState(instanceId, { active: true, progress, result: null });
    result = await verifyAndRepair({
      root: getSharedMcDir(), instance, signal: controller.signal, resolveLibraryArtifacts,
      onProgress: (next) => {
        progress = next;
        setRepairState(instanceId, { active: true, progress, result: null });
      },
    });
  } catch { result = failedRepair('filesystem'); }
  finally {
    repairs.delete(instanceId);
    setRepairState(instanceId, { active: false, progress, result });
  }
  return result;
});
function checkInstallationCanceled(instanceId) {
  if (installationControllers.get(instanceId)?.signal.aborted) {
    const error = new Error('Installation annulée. Les fichiers déjà téléchargés sont conservés pour une reprise.');
    error.code = 'INSTALL_CANCELED';
    throw error;
  }
}
ipcMain.handle('game:cancelInstall', (_event, instanceId) => {
  const controller = installationControllers.get(instanceId);
  if (!controller) return false;
  controller.abort();
  sendToRenderer('game:state', { instanceId, status: 'installing', message: 'Annulation demandée ; attente de la fin de l’étape en cours…' });
  return true;
});

function getRequiredJavaMajor(mcVersion, versionJson = null) {
  if (versionJson && versionJson.javaVersion && Number(versionJson.javaVersion.majorVersion) > 0) {
    return Number(versionJson.javaVersion.majorVersion);
  }
  // Check cached versionJson on disk if available
  try {
    const cachedJsonPath = path.join(getSharedMcDir(), 'versions', String(mcVersion), `${mcVersion}.json`);
    if (fs.existsSync(cachedJsonPath)) {
      const parsed = JSON.parse(fs.readFileSync(cachedJsonPath, 'utf8'));
      if (parsed?.javaVersion?.majorVersion) {
        return Number(parsed.javaVersion.majorVersion);
      }
    }
  } catch {}

  const verStr = String(mcVersion || '1.21.4').trim();
  // Legacy Alpha / Beta / Classic / Indev
  if (/^(rd-|c0\.|inf-|a1\.|b1\.)/i.test(verStr)) {
    return 8;
  }
  // Snapshots 25w+ / 26w+
  const snapMatch = verStr.match(/^(\d{2})w(\d{2})/i);
  if (snapMatch) {
    const yr = parseInt(snapMatch[1], 10);
    if (yr >= 25) return 25;
    if (yr >= 24) return 21;
    if (yr >= 21) return 17;
    return 8;
  }

  const parts = verStr.split('.').map((n) => parseInt(n.replace(/\D.*$/, ''), 10));
  const first = parts[0] || 1;
  const second = parts[1] || 0;
  const third = parts[2] || 0;

  // Mojang 2025/2026+ versioning scheme (e.g. 26.1, 26.2, 26.3)
  if (first >= 25) {
    return 25;
  }
  if (first === 1) {
    if (second >= 21 || (second === 20 && third >= 5)) return 21;
    if (second >= 17) return 17;
    return 8;
  }
  return 21;
}

function getMinecraftOsName() {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'osx';
  return 'linux';
}

function getMinecraftArchAliases() {
  return process.arch === 'arm64' ? ['arm64', 'aarch64'] : ['x64', 'amd64', 'x86_64'];
}

function isRuleListAllowedForOs(rules, features = {}) {
  if (!rules || !Array.isArray(rules) || rules.length === 0) return true;
  const currentOs = getMinecraftOsName();
  const archAliases = getMinecraftArchAliases();
  let allowed = false;
  for (const rule of rules) {
    const actionAllow = rule.action === 'allow';
    let matches = true;
    if (rule.os) {
      if (rule.os.name && rule.os.name !== currentOs) {
        matches = false;
      }
      if (rule.os.arch && !archAliases.includes(String(rule.os.arch).toLowerCase())) {
        matches = false;
      }
    }
    if (rule.features) {
      for (const [featKey, featVal] of Object.entries(rule.features)) {
        if (Boolean(features[featKey]) !== Boolean(featVal)) {
          matches = false;
        }
      }
    }
    if (matches) {
      allowed = actionAllow;
    }
  }
  return allowed;
}

function isLibAllowedForOs(lib) {
  return isRuleListAllowedForOs(lib.rules);
}

function mavenCoordinateToPath(coord) {
  // Format: group:artifact:version[:classifier][@ext]
  let ext = 'jar';
  let clean = coord;
  if (clean.includes('@')) {
    const sp = clean.split('@');
    clean = sp[0];
    ext = sp[1] || 'jar';
  }
  const parts = clean.split(':');
  const group = (parts[0] || '').replace(/\./g, '/');
  const artifact = parts[1] || '';
  const version = parts[2] || '';
  const classifier = parts[3] ? `-${parts[3]}` : '';
  const fileName = `${artifact}-${version}${classifier}.${ext}`;
  return {
    groupKey: `${parts[0]}:${parts[1]}:${parts[3] || ''}`,
    relPath: `${group}/${artifact}/${version}/${fileName}`,
    fileName,
  };
}

function isNativeArtifactForCurrentOs(relPath, libName = '') {
  const combined = `${relPath} ${libName}`.toLowerCase();
  if (process.platform === 'win32') return combined.includes('natives-windows');
  if (process.platform === 'darwin') return combined.includes('natives-macos') || combined.includes('natives-osx');
  return combined.includes('natives-linux');
}

function resolveLibraryArtifacts(lib, defaultRepo = 'https://libraries.minecraft.net/') {
  const results = [];
  if (!lib || !isLibAllowedForOs(lib)) return results;

  const coordInfo = lib.name ? mavenCoordinateToPath(lib.name) : null;

  // 1. Standard artifact (Note: if lib.downloads exists without .artifact, e.g. classifier-only LWJGL 2.9.0 in 1.0, do NOT fabricate a main jar!)
  if (lib.downloads && lib.downloads.artifact && lib.downloads.artifact.path) {
    const relPath = lib.downloads.artifact.path;
    const url =
      lib.downloads.artifact.url ||
      (lib.url ? `${lib.url.replace(/\/?$/, '/')}${relPath}` : `${defaultRepo}${relPath}`);
    results.push({
      groupKey: coordInfo ? coordInfo.groupKey : relPath,
      relPath,
      url,
      sha1: lib.downloads.artifact.sha1,
      size: lib.downloads.artifact.size,
      isNative: isNativeArtifactForCurrentOs(relPath, lib.name || ''),
    });
  } else if (!lib.downloads && coordInfo) {
    const baseUrl = (lib.url || defaultRepo).replace(/\/?$/, '/');
    results.push({
      groupKey: coordInfo.groupKey,
      relPath: coordInfo.relPath,
      url: `${baseUrl}${coordInfo.relPath}`,
      isNative: isNativeArtifactForCurrentOs(coordInfo.relPath, lib.name || ''),
    });
  }

  // 2. Legacy classifiers (natives-windows / natives-linux / natives-osx)
  const classifiers = lib.downloads && lib.downloads.classifiers;
  if (classifiers) {
    const mcOs = getMinecraftOsName();
    const archBit = process.arch === 'arm64' ? 'arm64' : '64';
    const nativeTemplate = lib.natives && lib.natives[mcOs];
    const templateKey = nativeTemplate ? nativeTemplate.replace('${arch}', archBit) : null;

    let nativeEntry = templateKey ? classifiers[templateKey] : null;
    if (!nativeEntry) {
      if (mcOs === 'windows') {
        nativeEntry =
          process.arch === 'arm64'
            ? classifiers['natives-windows-arm64'] || classifiers['natives-windows']
            : classifiers['natives-windows'] || classifiers['natives-windows-64'];
      } else if (mcOs === 'linux') {
        nativeEntry =
          process.arch === 'arm64'
            ? classifiers['natives-linux-arm64'] || classifiers['natives-linux']
            : classifiers['natives-linux'] || classifiers['natives-linux-64'];
      } else {
        nativeEntry =
          process.arch === 'arm64'
            ? classifiers['natives-macos-arm64'] || classifiers['natives-osx-arm64'] || classifiers['natives-osx']
            : classifiers['natives-macos'] || classifiers['natives-osx'];
      }
    }

    if (nativeEntry && nativeEntry.path && nativeEntry.url) {
      results.push({
        groupKey: `${lib.name || 'native'}:classifier-${mcOs}`,
        relPath: nativeEntry.path,
        url: nativeEntry.url,
        sha1: nativeEntry.sha1,
        size: nativeEntry.size,
        isNative: true,
      });
    }
  }

  return results;
}

function isNativeLibraryFile(fileName) {
  const lower = fileName.toLowerCase();
  if (process.platform === 'win32') return lower.endsWith('.dll');
  if (process.platform === 'darwin') return lower.endsWith('.dylib') || lower.endsWith('.jnilib');
  return /\.so(\.\d+)*$/i.test(lower);
}

function ensureNativesLayoutAndExtract(nativesDir, nativeJarPaths = []) {
  const subDirs = ['java', 'jna', 'lwjgl', 'netty'];
  fs.mkdirSync(nativesDir, { recursive: true });
  for (const sub of subDirs) {
    fs.mkdirSync(path.join(nativesDir, sub), { recursive: true });
  }

  // Extract any provided native JARs into both nativesDir and nativesDir/java (needed for MC 26.3+)
  for (const jarPath of nativeJarPaths) {
    if (!fs.existsSync(jarPath)) continue;
    try {
      const zip = openZip(jarPath);
      for (const entry of zip.getEntries()) {
        if (!entry.isDirectory && isNativeLibraryFile(entry.entryName)) {
          const libName = path.basename(entry.entryName);
          const data = entry.getData();
          const outRoot = path.join(nativesDir, libName);
          const outJava = path.join(nativesDir, 'java', libName);
          publishFileSync(outRoot, data, { createOnly: true, mode: 0o755 });
          publishFileSync(outJava, data, { createOnly: true, mode: 0o755 });
        }
      }
    } catch {}
  }

  // Also sync any existing native library files in nativesDir into nativesDir/java for already-installed instances
  try {
    const rootFiles = fs.readdirSync(nativesDir, { withFileTypes: true });
    for (const f of rootFiles) {
      if (f.isFile() && isNativeLibraryFile(f.name)) {
        const src = path.join(nativesDir, f.name);
        const dst = path.join(nativesDir, 'java', f.name);
        if (!fs.existsSync(dst)) {
          fs.copyFileSync(src, dst);
        }
      }
    }
  } catch {}
}

function reconstructLegacyVirtualAssets(assetIndexId, assetIndexData, assetsDir, instDir) {
  if (!assetIndexData || !assetIndexData.objects) return assetsDir;
  const isLegacyVirtual =
    Boolean(assetIndexData.virtual) ||
    Boolean(assetIndexData.map_to_resources) ||
    assetIndexId === 'pre-1.6' ||
    assetIndexId === 'legacy';

  if (!isLegacyVirtual) {
    return assetsDir;
  }

  const objectsDir = path.join(assetsDir, 'objects');
  const virtualRoot = path.join(assetsDir, 'virtual', assetIndexId);
  const resourcesRoot = path.join(instDir, 'resources');
  fs.mkdirSync(virtualRoot, { recursive: true });
  if (assetIndexData.map_to_resources || assetIndexId === 'pre-1.6') {
    fs.mkdirSync(resourcesRoot, { recursive: true });
  }

  for (const [relPath, obj] of Object.entries(assetIndexData.objects)) {
    if (!obj || !obj.hash) continue;
    const srcObj = path.join(objectsDir, obj.hash.slice(0, 2), obj.hash);
    if (!fs.existsSync(srcObj)) continue;

    const cleanRel = relPath.replace(/\//g, path.sep);
    const vDest = path.join(virtualRoot, cleanRel);
    if (!fs.existsSync(vDest)) {
      try {
        fs.mkdirSync(path.dirname(vDest), { recursive: true });
        fs.copyFileSync(srcObj, vDest);
      } catch {}
    }

    if (assetIndexData.map_to_resources || assetIndexId === 'pre-1.6') {
      const rDest = path.join(resourcesRoot, cleanRel);
      if (!fs.existsSync(rDest)) {
        try {
          fs.mkdirSync(path.dirname(rDest), { recursive: true });
          fs.copyFileSync(srcObj, rDest);
        } catch {}
      }
    }
  }

  return virtualRoot;
}

async function resolveOrInstallJavaForInstance(instance, instanceId, cfg, versionJson = null, signal) {
  const requiredMajor = getRequiredJavaMajor(instance.mcVersion, versionJson);

  // Only use custom javaPath if explicitly set on the instance itself
  if (instance.javaPath && fs.existsSync(instance.javaPath)) {
    return instance.javaPath;
  }

  const detected = await detectAllJavaRuntimes();
  signal?.throwIfAborted();
  // Require exact major version match because:
  // - MC 1.0 - 1.16.5 (Java 8) uses LaunchWrapper which crashes on Java 9+ (ClassCastException URLClassLoader)
  // - MC 26.3+ (Java 25) uses class file version 69.0 which crashes on Java 21/17
  const exactMatch = detected.find((j) => j.major === requiredMajor);

  if (exactMatch) {
    sendToRenderer('game:log', {
      instanceId,
      level: 'info',
      text: `[LuminaMC] Runtime Java ${requiredMajor} détecté : ${exactMatch.path} (Java ${exactMatch.version})`,
    });
    return exactMatch.path;
  }

  // Auto-download required Java from Eclipse Adoptium
  sendToRenderer('game:log', {
    instanceId,
    level: 'warn',
    text: `[LuminaMC] Téléchargement automatique de Eclipse Temurin Java ${requiredMajor} requis pour MC ${instance.mcVersion}...`,
  });
  sendToRenderer('game:state', {
    instanceId,
    status: launchingInstances.has(instanceId) ? 'preparing' : 'downloading-java',
    message: `Téléchargement de Java ${requiredMajor} (Adoptium)...`,
  });

  const major = requiredMajor;
  return await installAdoptiumJavaRuntime(major, (prog) => {
    sendToRenderer('game:progress', {
      instanceId,
      type: `Java ${major} (Adoptium)`,
      task: prog.downloadedBytes,
      total: prog.totalBytes,
      percent: prog.percent,
    });
  }, signal);
}

async function prepareModloaderProfile(instance, catalogVersion, sharedMcRoot, javaPath, instanceId, signal) {
  if (!instance.loader || instance.loader === 'vanilla') return null;

  const mcVersion = publicVersion(catalogVersion);
  if (instance.loaderVersion) publicVersion(instance.loaderVersion);
  const loaderJson = async (value, origin) => {
    const response = await officialFetch(origin)(value, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new Error('Impossible de charger le modloader.');
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) throw new Error('Les informations du modloader sont trop volumineuses.');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  // Fabric & Quilt
  if (instance.loader === 'fabric' || instance.loader === 'quilt') {
    let loaderVer = instance.loaderVersion;
    {
      const origin = instance.loader === 'fabric' ? 'https://meta.fabricmc.net' : 'https://meta.quiltmc.org';
      const endpoint =
        instance.loader === 'fabric'
          ? `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}`
          : `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mcVersion)}`;
      const list = await loaderJson(endpoint, origin);
      if (!list || !Array.isArray(list) || !list.length) {
        throw new Error(`Aucun loader ${instance.loader} disponible pour Minecraft ${instance.mcVersion}.`);
      }
      const selected = !loaderVer || loaderVer === 'latest' ? list[0] : list.find((entry) => entry.loader?.version === loaderVer);
      loaderVer = requireLoaderVersion(selected?.loader?.version);
    }

    const customId = `${instance.loader}-loader-${loaderVer}-${mcVersion}`;
    const customDir = path.join(sharedMcRoot, 'versions', customId);
    const customJsonPath = path.join(customDir, `${customId}.json`);

    fs.mkdirSync(customDir, { recursive: true });
    const profileUrl =
      instance.loader === 'fabric'
        ? `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVer)}/profile/json`
        : `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVer)}/profile/json`;
    const response = await loaderJson(profileUrl, instance.loader === 'fabric' ? 'https://meta.fabricmc.net' : 'https://meta.quiltmc.org');
    const profile = fabricLikeProfile(response, { loader: instance.loader, loaderVersion: loaderVer, mcVersion });
    writeJsonSync(customJsonPath, profile);
    return customId;
  }

  // NeoForge & Forge via official headless installer (--installClient)
  if (instance.loader === 'neoforge' || instance.loader === 'forge') {
    const profilesPath = path.join(sharedMcRoot, 'launcher_profiles.json');
    writeJsonSync(profilesPath, { profiles: {} }, { createOnly: true });

    const requestedLoader = instance.loaderVersion === 'latest' ? '' : instance.loaderVersion;
    let loaderVer;
    let installerUrl;
    let expectedCustomId;

    if (instance.loader === 'neoforge') {
      const nfData = await loaderJson(
        'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge', 'https://maven.neoforged.net'
      );
      const parts = mcVersion.split('.');
      const prefix = parts[0] === '1' && parts.length >= 2
        ? `${parts[1]}.${parts[2] || '0'}.`
        : `${mcVersion}.`;
      const selected = selectMavenVersion(
        Array.isArray(nfData?.versions) ? nfData.versions.slice().reverse() : [],
        prefix,
        requestedLoader,
        !requestedLoader
      );
      if (!selected) {
        throw new Error(`Aucune version NeoForge disponible pour Minecraft ${mcVersion}.`);
      }
      loaderVer = requireLoaderVersion(selected);
      expectedCustomId = `neoforge-${loaderVer}`;
      installerUrl = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${loaderVer}/neoforge-${loaderVer}-installer.jar`;
    } else {
      let requestedForge = requestedLoader;
      if (!requestedForge) {
        const promos = await loaderJson(
          'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json', 'https://files.minecraftforge.net'
        );
        const p = promos.promos || {};
        requestedForge = p[`${mcVersion}-recommended`] || p[`${mcVersion}-latest`];
      }
      const prefix = `${mcVersion}-`;
      const fullForgeVer = selectMavenVersion(await installForgeCatalog(signal), prefix, requestedForge ? prefix + requestedForge : '');
      if (!fullForgeVer) {
        throw new Error(`Aucune version Forge disponible pour Minecraft ${mcVersion}.`);
      }
      loaderVer = requireLoaderVersion(fullForgeVer.slice(prefix.length));
      expectedCustomId = `${mcVersion}-forge-${loaderVer}`;
      installerUrl = `https://maven.minecraftforge.net/net/minecraftforge/forge/${fullForgeVer}/forge-${fullForgeVer}-installer.jar`;
    }

    const versionsRoot = path.join(sharedMcRoot, 'versions');
    const installedProfile = installedLoaderProfileId(versionsRoot, expectedCustomId);
    if (installedProfile) return installedProfile;

    const installerDir = fs.mkdtempSync(path.join(getBaseDataDir(), '.lumina-installer-'));
    const installerJar = path.join(installerDir, 'installer.jar');
    try {
      sendToRenderer('game:log', {
        instanceId,
        level: 'info',
        text: `[LuminaMC] Téléchargement de l’installateur ${instance.loader.toUpperCase()} (${loaderVer})...`,
      });
      const origin = instance.loader === 'neoforge' ? 'https://maven.neoforged.net' : 'https://maven.minecraftforge.net';
      const fetchImpl = officialFetch(origin);
      const checksumResponse = await fetchImpl(installerUrl + '.sha1', { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
      if (!checksumResponse.ok || !checksumResponse.body) {
        await checksumResponse.body?.cancel().catch(() => {});
        throw new Error('Installateur du modloader non v\u00e9rifi\u00e9.');
      }
      let checksum = '';
      for await (const chunk of checksumResponse.body) {
        checksum += Buffer.from(chunk).toString('ascii');
        if (checksum.length > 200) throw new Error('Installateur du modloader non v\u00e9rifi\u00e9.');
      }
      const sha1 = checksum.trim();
      if (!/^[a-f0-9]{40}$/i.test(sha1)) throw new Error('Installateur du modloader non v\u00e9rifi\u00e9.');
      await installDownload(installerUrl, installerJar, { signal, sha1 });
      signal.throwIfAborted();

      sendToRenderer('game:state', {
        instanceId,
        status: 'installing',
        message: `Étape 3/5 : Installation du profil ${instance.loader.toUpperCase()} (${loaderVer})...`,
      });

      await new Promise((resolve, reject) => {
        const proc = spawn(javaPath || 'java', ['-jar', installerJar, '--installClient', sharedMcRoot], {
          cwd: sharedMcRoot,
          signal,
        });
        proc.stdout.on('data', (d) =>
          sendToRenderer('game:log', { instanceId, level: 'debug', text: d.toString().trim() })
        );
        proc.stderr.on('data', (d) =>
          sendToRenderer('game:log', { instanceId, level: 'warn', text: d.toString().trim() })
        );
        proc.on('close', (code) => {
          try {
            fs.unlinkSync(installerJar);
          } catch {}
          if (code === 0) resolve();
          else reject(new Error(`L’installateur ${instance.loader} s’est terminé avec le code ${code}`));
        });
        proc.on('error', (error) => { if (!signal.aborted) reject(error); });
      });

      const installedId = installedLoaderProfileId(versionsRoot, expectedCustomId);
      if (!installedId) throw new Error('Version Minecraft ou du modloader invalide.');
      return installedId;
    } finally { fs.rmSync(installerDir, { recursive: true, force: true }); }
  }
  throw new Error('Version Minecraft ou du modloader invalide.');
}

// ============================================================================

ipcMain.handle('game:install', async (_e, instanceId) => {
  if (isInstanceOperationBusy(instanceId) || repairs.size || installingInstances.size || launchingInstances.size || runningGames.size) {
    throw new Error('Une opération Minecraft est déjà en cours.');
  }

  const instDir = instanceDirectory(getInstancesDir(), instanceId);
  const metaPath = instanceMetadata(instDir);
  if (!fs.existsSync(metaPath)) throw new Error('Instance introuvable.');

  const instance = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const cfg = loadConfig();
  const sharedMcRoot = getSharedMcDir();
  ensureInstanceFolders(instDir);

  installingInstances.add(instanceId);
  const installation = new AbortController();
  installationControllers.set(instanceId, installation);
  const { signal } = installation;

  try {
    sendToRenderer('game:log', {
      instanceId,
      level: 'info',
      text: `[LuminaMC] Début du téléchargement/installation de l’instance "${instance.name}" (MC ${instance.mcVersion} • ${instance.loader.toUpperCase()})`,
    });

    // 1. Download Mojang Version JSON first so we know exact javaVersion (e.g. Java 25 for 26.3, Java 8 for 1.0)
    sendToRenderer('game:state', {
      instanceId,
      status: 'installing',
      message: `Étape 1/5 : Récupération des métadonnées Minecraft ${instance.mcVersion}...`,
    });

    const manifest = await installManifest('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', signal);
    checkInstallationCanceled(instanceId);
    const verEntry = (manifest.versions || []).find((v) => v.id === instance.mcVersion);
    if (!verEntry) {
      throw new Error(`Version Minecraft "${instance.mcVersion}" introuvable dans le catalogue Mojang.`);
    }

    const versionDir = path.join(sharedMcRoot, 'versions', instance.mcVersion);
    fs.mkdirSync(versionDir, { recursive: true });
    const versionJsonPath = path.join(versionDir, `${instance.mcVersion}.json`);
    const versionJarPath = path.join(versionDir, `${instance.mcVersion}.jar`);

    const { metadata: versionJson, bytes: versionMetadataBytes } = await installVersionMetadata(verEntry, signal);
    checkInstallationCanceled(instanceId);
    publishFileSync(versionJsonPath, versionMetadataBytes);

    // 2. Check / Install required exact Java Runtime (8, 17, 21, or 25)
    sendToRenderer('game:state', {
      instanceId,
      status: 'installing',
      message: 'Étape 2/5 : Vérification du runtime Java requis...',
    });
    const javaPath = await resolveOrInstallJavaForInstance(instance, instanceId, cfg, versionJson, signal);
    checkInstallationCanceled(instanceId);

    if (!(await cachedArtifactMatches(versionJarPath, { signal, ...versionJson.downloads.client }))) {
      sendToRenderer('game:log', {
        instanceId,
        level: 'info',
        text: `[LuminaMC] Téléchargement du client officiel ${instance.mcVersion}.jar...`,
      });
      sendToRenderer('game:state', { instanceId, status: 'installing', message: `Téléchargement du client Minecraft ${instance.mcVersion}…` });
      await installDownload(versionJson.downloads.client.url, versionJarPath, { signal, sha1: versionJson.downloads.client.sha1, size: versionJson.downloads.client.size, onProgress: (prog) => {
        sendToRenderer('game:progress', {
          instanceId,
          type: `Client Minecraft ${instance.mcVersion}`,
          task: prog.downloadedBytes,
          total: prog.totalBytes,
          percent: prog.percent,
        });
      } });
    }

    // 3. Prepare Modloader Profile (Fabric / Quilt / NeoForge / Forge)
    checkInstallationCanceled(instanceId);
    let customVersionId = null;
    let loaderJson = null;
    if (instance.loader && instance.loader !== 'vanilla') {
      sendToRenderer('game:state', {
        instanceId,
        status: 'installing',
        message: `Étape 3/5 : Configuration du loader ${instance.loader.toUpperCase()}...`,
      });
      customVersionId = await prepareModloaderProfile(instance, verEntry.id, sharedMcRoot, javaPath, instanceId, signal);
      checkInstallationCanceled(instanceId);
      if (customVersionId) {
        const customJsonPath = path.join(sharedMcRoot, 'versions', customVersionId, `${customVersionId}.json`);
        if (fs.existsSync(customJsonPath)) {
          loaderJson = JSON.parse(fs.readFileSync(customJsonPath, 'utf8'));
        }
      }
    }

    // 4. Download Libraries & Extract Windows Natives (.dll)
    sendToRenderer('game:state', {
      instanceId,
      status: 'installing',
      message: 'Étape 4/5 : Téléchargement des bibliothèques et natives...',
    });

    const librariesDir = path.join(sharedMcRoot, 'libraries');
    const nativesDir = path.join(sharedMcRoot, 'natives', instance.mcVersion);
    fs.mkdirSync(librariesDir, { recursive: true });
    ensureNativesLayoutAndExtract(nativesDir, []);

    const allArtifacts = [];
    if (loaderJson && Array.isArray(loaderJson.libraries)) {
      const defaultLoaderRepo =
        instance.loader === 'fabric'
          ? 'https://maven.fabricmc.net/'
          : instance.loader === 'quilt'
          ? 'https://maven.quiltmc.org/repository/release/'
          : 'https://libraries.minecraft.net/';
      for (const lib of loaderJson.libraries) {
        allArtifacts.push(...resolveLibraryArtifacts(lib, defaultLoaderRepo));
      }
    }
    for (const lib of versionJson.libraries || []) {
      allArtifacts.push(...resolveLibraryArtifacts(lib, 'https://libraries.minecraft.net/'));
    }

    let completedLibs = 0;
    const totalLibs = new Set(allArtifacts.map((art) => art.relPath)).size;
    const nativeJarPaths = [];

    await runInstallPool([...new Map(allArtifacts.map((art) => [art.relPath, art])).values()], 12, signal, async (art) => {
      const targetJar = resolveContainedPath(librariesDir, art.relPath);
      if (!(await cachedArtifactMatches(targetJar, { signal, sha1: art.sha1, size: art.size }))) {
        await installDownload(art.url, targetJar, { signal, sha1: art.sha1, size: art.size });
      }
      if (art.isNative && fs.existsSync(targetJar)) {
        nativeJarPaths.push(targetJar);
      }
      completedLibs++;
      if (completedLibs % 4 === 0 || completedLibs === totalLibs) {
        sendToRenderer('game:progress', {
          instanceId,
          type: 'Bibliothèques & Natives',
          task: completedLibs,
          total: totalLibs,
          percent: Math.round((completedLibs / Math.max(1, totalLibs)) * 100),
        });
      }
    });

    checkInstallationCanceled(instanceId);
    ensureNativesLayoutAndExtract(nativesDir, nativeJarPaths);

    // 5. Download Asset Index & Missing Game Assets
    sendToRenderer('game:state', {
      instanceId,
      status: 'installing',
      message: 'Étape 5/5 : Téléchargement des ressources (Assets Minecraft)...',
    });

    const assetsDir = path.join(sharedMcRoot, 'assets');
    const indexesDir = path.join(assetsDir, 'indexes');
    const objectsDir = path.join(assetsDir, 'objects');
    fs.mkdirSync(indexesDir, { recursive: true });
    fs.mkdirSync(objectsDir, { recursive: true });

    const assetIndexId = publicVersion(versionJson.assetIndex.id);
    const assetIndexPath = path.join(indexesDir, `${assetIndexId}.json`);
    if (!(await cachedArtifactMatches(assetIndexPath, { signal, ...versionJson.assetIndex }))) {
      await installDownload(versionJson.assetIndex.url, assetIndexPath, { signal, sha1: versionJson.assetIndex.sha1, size: versionJson.assetIndex.size });
    }

    const assetIndexData = JSON.parse(fs.readFileSync(assetIndexPath, 'utf8'));
    const assetObjects = Object.values(assetIndexData.objects || {});
    const uniqueAssets = new Map();
    for (const asset of assetObjects) {
      if (!asset || !/^[a-f0-9]{40}$/.test(asset.hash)) throw new Error('Le catalogue des ressources Minecraft est invalide.');
      uniqueAssets.set(asset.hash, asset.size);
    }
    const totalAssets = uniqueAssets.size;
    let doneAssets = 0;
    await runInstallPool([...uniqueAssets], 16, signal, async ([hash, size]) => {
      const sub = hash.slice(0, 2);
      const dest = path.join(objectsDir, sub, hash);
      const url = 'https://resources.download.minecraft.net/' + sub + '/' + hash;
      if (!(await cachedArtifactMatches(dest, { signal, sha1: hash, size }))) {
        try {
          await installDownload(url, dest, { signal, sha1: hash, size });
        } catch (err) {
          if (signal.aborted) throw err;
          await installDownload(url, dest, { signal, sha1: hash, size });
        }
      }
      doneAssets++;
      if (doneAssets % 25 === 0 || doneAssets === totalAssets) {
        sendToRenderer('game:progress', {
          instanceId, type: 'Assets Minecraft', task: doneAssets, total: totalAssets,
          percent: Math.round((doneAssets / Math.max(1, totalAssets)) * 100),
        });
      }
    });

    // Reconstruct virtual/mapped assets for legacy versions (e.g. MC 1.0 - 1.7.2 pre-1.6 / legacy)
    reconstructLegacyVirtualAssets(assetIndexId, assetIndexData, assetsDir, instDir);

    checkInstallationCanceled(instanceId);
    // 6. Mark instance as installed & ready to launch!
    const freshMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    freshMeta.loader = instance.loader;
    freshMeta.loaderVersion = instance.loaderVersion;
    freshMeta.installed = true;
    freshMeta.installedSignature = getInstanceSignature(freshMeta);
    freshMeta.customVersionId = customVersionId;
    freshMeta.installedAt = new Date().toISOString();
    writeJsonSync(metaPath, freshMeta);

    sendToRenderer('game:log', {
      instanceId,
      level: 'info',
      text: `[LuminaMC] ✓ Instance "${freshMeta.name}" entièrement téléchargée et prête à être lancée !`,
    });
    sendToRenderer('game:state', {
      instanceId,
      status: 'installed',
      message: 'Instance téléchargée et prête à jouer !',
    });

    return {
      instanceId,
      instances: getAllInstances(),
    };
  } catch (err) {
    if (signal.aborted || err.code === 'INSTALL_CANCELED') {
      sendToRenderer('game:state', { instanceId, status: 'stopped', message: 'Installation annulée. Les fichiers déjà téléchargés sont conservés pour une reprise.' });
      return { canceled: true, instanceId, instances: getAllInstances() };
    }
    sendToRenderer('game:log', {
      instanceId,
      level: 'error',
      text: `[Erreur Installation] ${err.message}`,
    });
    sendToRenderer('game:state', {
      instanceId,
      status: 'error',
      message: err.message,
    });
    throw err;
  } finally {
    installingInstances.delete(instanceId);
    installationControllers.delete(instanceId);
  }
});

// ============================================================================
// IPC: game:launch (Lancement d'une instance déjà téléchargée)
// ============================================================================

ipcMain.handle('game:launch', async (_event, instanceId) => {
  if (isInstanceOperationBusy(instanceId) || repairs.size || installingInstances.size) {
    throw new Error('Une opération Minecraft est déjà en cours.');
  }
  const launch = new AbortController();
  launchingInstances.set(instanceId, launch);
  try {
    return await launchInstance(instanceId, launch.signal);
  } catch (error) {
    if (launch.signal.aborted) {
      sendToRenderer('game:state', { instanceId, status: 'stopped' });
      return { status: 'canceled', instanceId };
    }
    sendToRenderer('game:log', {
      instanceId, level: 'error', text: '[Erreur Lancement] ' + error.message,
    });
    sendToRenderer('game:state', { instanceId, status: 'error', message: error.message });
    throw error;
  } finally { launchingInstances.delete(instanceId); }
});

async function launchInstance(instanceId, signal) {
  const instDir = instanceDirectory(getInstancesDir(), instanceId);
  const metaPath = instanceMetadata(instDir);
  if (!fs.existsSync(metaPath)) throw new Error('Instance introuvable.');
  const instance = JSON.parse(fs.readFileSync(metaPath, 'utf8'));

  if (!checkInstanceReadyOnDisk(instance)) {
    throw new Error(
      'Cette instance n’est pas encore téléchargée. Cliquez d’abord sur "Télécharger l’instance".'
    );
  }

  const cfg = loadConfig();
  const sharedMcRoot = getSharedMcDir();
  ensureInstanceFolders(instDir);

  const activeAccount =
    cfg.accounts.find((a) => a.id === cfg.activeAccountId) ||
    cfg.accounts[0] || {
      username: 'Player',
      uuid: generateOfflineUUID('Player'),
      accessToken: '0',
      type: 'offline',
    };

  sendToRenderer('game:state', {
    instanceId,
    status: 'preparing',
    message: 'Démarrage de Minecraft...',
  });
  sendToRenderer('game:log', {
    instanceId,
    level: 'info',
    text: `[LuminaMC] Lancement de "${instance.name}" (${instance.mcVersion} • ${instance.loader.toUpperCase()}) avec le compte ${activeAccount.username}...`,
  });

  const versionDir = path.join(sharedMcRoot, 'versions', instance.mcVersion);
  const versionJsonPath = path.join(versionDir, `${instance.mcVersion}.json`);
  const versionJarPath = path.join(versionDir, `${instance.mcVersion}.jar`);
  const versionJson = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));

  // Resolve or auto-install the exact required Java version (e.g. Java 25 for 26.3, Java 8 for 1.0)
  const requiredMajor = getRequiredJavaMajor(instance.mcVersion, versionJson);
  const javaPath = await resolveOrInstallJavaForInstance(instance, instanceId, cfg, versionJson, signal);

  let loaderJson = null;
  if (instance.customVersionId) {
    const customJsonPath = path.join(
      sharedMcRoot,
      'versions',
      instance.customVersionId,
      `${instance.customVersionId}.json`
    );
    if (fs.existsSync(customJsonPath)) {
      const cached = JSON.parse(fs.readFileSync(customJsonPath, 'utf8'));
      loaderJson = instance.loader === 'fabric' || instance.loader === 'quilt'
        ? savedFabricLikeProfile(cached, instance)
        : cached;
    }
  }

  const librariesDir = path.join(sharedMcRoot, 'libraries');
  const nativesDir = path.join(sharedMcRoot, 'natives', instance.mcVersion);
  const assetsDir = path.join(sharedMcRoot, 'assets');

  // Collect native jars and ensure natives layout (including natives/java for 26.3)
  const nativeJarsForSync = [];
  for (const lib of versionJson.libraries || []) {
    for (const art of resolveLibraryArtifacts(lib, 'https://libraries.minecraft.net/')) {
      if (art.isNative) {
        const p = path.join(librariesDir, art.relPath);
        if (fs.existsSync(p)) nativeJarsForSync.push(p);
      }
    }
  }
  ensureNativesLayoutAndExtract(nativesDir, nativeJarsForSync);

  // Build deduplicated classpath (Modloader libraries override older Vanilla libraries of same group:artifact)
  const seenGroupKeys = new Set();
  const classpathJars = [];

  const addLibsToClasspath = (libs, defaultRepo) => {
    for (const lib of libs || []) {
      const arts = resolveLibraryArtifacts(lib, defaultRepo);
      for (const art of arts) {
        const fullJarPath = path.join(librariesDir, art.relPath);
        if (!fs.existsSync(fullJarPath)) continue;
        if (art.groupKey && !art.isNative) {
          if (seenGroupKeys.has(art.groupKey)) continue;
          seenGroupKeys.add(art.groupKey);
        }
        if (!classpathJars.includes(fullJarPath)) {
          classpathJars.push(fullJarPath);
        }
      }
    }
  };

  if (loaderJson && Array.isArray(loaderJson.libraries)) {
    addLibsToClasspath(loaderJson.libraries, 'https://maven.fabricmc.net/');
  }
  addLibsToClasspath(versionJson.libraries, 'https://libraries.minecraft.net/');
  classpathJars.push(versionJarPath);

  const cpSeparator = path.delimiter;
  const classpathString = classpathJars.join(cpSeparator);

  const minRam = instance.minRamMb || 2048;
  const maxRam = Math.max(minRam, instance.maxRamMb || 4096);

  const customUserJvmArgs = (instance.jvmArgs || '')
    .split(' ')
    .map((s) => s.trim())
    .filter(Boolean);

  const jvmRepMap = {
    '${natives_directory}': nativesDir,
    '${library_directory}': librariesDir,
    '${classpath_separator}': cpSeparator,
    '${version_name}': instance.customVersionId || instance.mcVersion,
    '${launcher_name}': 'LuminaMC',
    '${launcher_version}': app.getVersion(),
    '${classpath}': classpathString,
  };

  const expandJvmArgList = (rawList) => {
    const out = [];
    for (const item of rawList || []) {
      if (typeof item === 'string') {
        out.push(item);
      } else if (item && typeof item === 'object') {
        if (!isRuleListAllowedForOs(item.rules)) continue;
        const vals = Array.isArray(item.value) ? item.value : [item.value];
        for (const v of vals) {
          if (typeof v === 'string') out.push(v);
        }
      }
    }
    const resolved = [];
    for (let i = 0; i < out.length; i++) {
      let token = out[i];
      // Skip -cp ${classpath} from versionJson/loaderJson since we add -cp at the end
      if ((token === '-cp' || token === '-classpath') && out[i + 1] === '${classpath}') {
        i++;
        continue;
      }
      if (token === '${classpath}') continue;
      for (const [k, v] of Object.entries(jvmRepMap)) {
        token = token.split(k).join(v);
      }
      resolved.push(token);
    }
    return resolved;
  };

  const versionJvmArgs = expandJvmArgList(versionJson.arguments?.jvm);
  const loaderJvmArgs = expandJvmArgList(loaderJson?.arguments?.jvm);

  // Fallback native properties if versionJson didn't have arguments.jvm (e.g. 1.0 - 1.12.2)
  const baseNativeArgs =
    versionJvmArgs.length > 0
      ? versionJvmArgs
      : [
          `-Djava.library.path=${nativesDir}`,
          `-Djna.tmpdir=${nativesDir}`,
          `-Dorg.lwjgl.system.SharedLibraryExtractPath=${nativesDir}`,
          `-Dio.netty.native.workdir=${nativesDir}`,
          '-Dminecraft.launcher.brand=LuminaMC',
          `-Dminecraft.launcher.version=${app.getVersion()}`,
        ];

  const legacyJava8Fixes =
    requiredMajor === 8
      ? ['-Djava.util.Arrays.useLegacyMergeSort=true', '-Dfml.ignoreInvalidMinecraftCertificates=true']
      : [];

  const jvmArgs = [
    `-Xms${minRam}M`,
    `-Xmx${maxRam}M`,
    ...legacyJava8Fixes,
    ...customUserJvmArgs,
    ...baseNativeArgs,
    ...loaderJvmArgs,
    '-cp',
    classpathString,
  ];

  const mainClass =
    loaderJson?.mainClass || versionJson.mainClass || 'net.minecraft.client.main.Main';

  const assetIndexId = versionJson.assetIndex?.id || instance.mcVersion;
  const assetIndexPath = path.join(assetsDir, 'indexes', `${assetIndexId}.json`);
  let assetIndexData = null;
  if (fs.existsSync(assetIndexPath)) {
    try {
      assetIndexData = JSON.parse(fs.readFileSync(assetIndexPath, 'utf8'));
    } catch {}
  }

  // Ensure virtual/mapped assets exist for pre-1.6 / legacy versions (fixes MC 1.0VanillaTweakInjector icon NPE & sounds)
  const resolvedGameAssetsDir = reconstructLegacyVirtualAssets(
    assetIndexId,
    assetIndexData,
    assetsDir,
    instDir
  );

  const accessToken = gameAccessToken(activeAccount);
  const cleanUuid = (activeAccount.uuid || '').replace(/-/g, '');
  const authSession = `token:${accessToken}:${cleanUuid || '0'}`;

  const gameRepMap = {
    '${auth_player_name}': activeAccount.username,
    '${auth_session}': authSession,
    '${version_name}': instance.customVersionId || instance.mcVersion,
    '${game_directory}': instDir,
    '${assets_root}': assetsDir,
    '${game_assets}': resolvedGameAssetsDir,
    '${assets_index_name}': assetIndexId,
    '${auth_uuid}': activeAccount.uuid,
    '${auth_access_token}': accessToken,
    '${clientid}': '0',
    '${auth_xuid}': '0',
    '${user_type}': activeAccount.type === 'microsoft' ? 'msa' : 'mojang',
    '${version_type}': versionJson.type || 'release',
    '${user_properties}': '{}',
  };

  // Game arguments
  const gameArgs = [];
  if (versionJson.minecraftArguments) {
    // Legacy Minecraft (1.0 - 1.12.2)
    for (const token of versionJson.minecraftArguments.split(' ')) {
      let resolved = token;
      for (const [k, v] of Object.entries(gameRepMap)) {
        resolved = resolved.split(k).join(v);
      }
      gameArgs.push(resolved);
    }
  } else if (versionJson.arguments?.game && Array.isArray(versionJson.arguments.game)) {
    // Modern & 2026+ Minecraft (1.13 - 1.21.4 - 26.3+)
    // Evaluating versionJson.arguments.game avoids passing removed flags like --userType on 26.3
    for (const item of versionJson.arguments.game) {
      if (typeof item === 'string') {
        let resolved = item;
        for (const [k, v] of Object.entries(gameRepMap)) {
          resolved = resolved.split(k).join(v);
        }
        gameArgs.push(resolved);
      }
      // Conditional feature blocks (is_demo_user, has_custom_resolution, is_quick_play_*) are handled below
    }
  } else {
    gameArgs.push(
      '--username',
      activeAccount.username,
      '--version',
      instance.customVersionId || instance.mcVersion,
      '--gameDir',
      instDir,
      '--assetsDir',
      assetsDir,
      '--assetIndex',
      assetIndexId,
      '--uuid',
      activeAccount.uuid,
      '--accessToken',
      accessToken,
      '--versionType',
      'release'
    );
  }

  // Append loader-specific game arguments (e.g. NeoForge / Forge --launchTarget)
  if (loaderJson?.arguments?.game && Array.isArray(loaderJson.arguments.game)) {
    for (const gArg of loaderJson.arguments.game) {
      if (typeof gArg === 'string') {
        let resolved = gArg;
        for (const [k, v] of Object.entries(gameRepMap)) {
          resolved = resolved.split(k).join(v);
        }
        gameArgs.push(resolved);
      }
    }
  }

  // Only append --width / --height / --fullscreen for versions >= 1.6 (pre-1.6 uses positional args in Minecraft.main!)
  const supportsResolutionFlags =
    !versionJson.minecraftArguments || versionJson.minecraftArguments.includes('--version');
  if (supportsResolutionFlags) {
    if (instance.fullscreen) {
      gameArgs.push('--fullscreen');
    } else {
      gameArgs.push(
        '--width',
        String(Number(instance.width) || 1280),
        '--height',
        String(Number(instance.height) || 720)
      );
    }
  }

  signal.throwIfAborted();
  const finalSpawnArgs = [...jvmArgs, mainClass, ...gameArgs];

  // Update lastPlayed
  const currentMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  writeJsonSync(metaPath, { ...currentMeta, lastPlayed: new Date().toISOString() });

  const startTime = Date.now();

  const childProc = spawn(javaPath, finalSpawnArgs, {
    cwd: instDir,
    detached: false,
  });
  let started = false;
  runningGames.set(instanceId, childProc);

  childProc.stdout.on('data', (data) => {
    const lines = data.toString('utf8').split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      sendToRenderer('game:log', { instanceId, level: 'stdout', text: line });
    }
  });

  childProc.stderr.on('data', (data) => {
    const lines = data.toString('utf8').split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      sendToRenderer('game:log', { instanceId, level: 'warn', text: line });
    }
  });

  childProc.on('error', (err) => {
    if (!started) return; // Launch's rejection reports a terminal error.
    requestedGameStops.delete(childProc);
    sendToRenderer('game:log', {
      instanceId, level: 'error', text: '[Erreur Processus Java] ' + err.message,
    });
    // The child can still be running after a failed kill; retain ownership until close.
  });

  childProc.once('close', (code) => {
    const requestedStop = requestedGameStops.delete(childProc);
    if (runningGames.get(instanceId) === childProc) runningGames.delete(instanceId);
    if (!started) return;
    const elapsedMins = Math.max(1, Math.round((Date.now() - startTime) / 60000));
    try {
      const cur = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      cur.playtimeMinutes = (cur.playtimeMinutes || 0) + elapsedMins;
      writeJsonSync(metaPath, cur);
    } catch {}

    sendToRenderer('game:log', {
      instanceId, level: code === 0 || requestedStop ? 'info' : 'warn',
      text: '[LuminaMC] Processus Minecraft terminé (code: ' + code + ').',
    });
    sendToRenderer('game:state', gameCloseState(instanceId, code, requestedStop));
  });

  try {
    await waitForGameSpawn(childProc);
  } catch (error) {
    if (runningGames.get(instanceId) === childProc) runningGames.delete(instanceId);
    throw error;
  }
  started = true;
  sendToRenderer('game:state', {
    instanceId,
    status: 'running',
    message: "Minecraft est en cours d'exécution",
  });
  return { status: 'launched', instanceId };
}

ipcMain.handle('game:stop', async (_e, instanceId) => {
  const proc = runningGames.get(instanceId);
  if (proc) return requestGameStop(proc, requestedGameStops);
  const launch = launchingInstances.get(instanceId);
  if (!launch) return false;
  launch.abort();
  // Launch emits its terminal state after preparation releases shared resources.
  return true;
});

