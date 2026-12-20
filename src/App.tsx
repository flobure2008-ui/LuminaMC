import { tr, localizeAppMessage, useLocale } from './i18n';
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Box,
  Check,
  ChevronDown,
  Clock,
  Compass,
  Cpu,
  Download,
  FolderOpen,
  Home,
  Layers,
  Minus,
  Package,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Square,
  Terminal,
  Upload,
  User,
  Users,
  X,
  Maximize2,
  Menu,
  Star,
  Activity,
  Sparkles as GuideIcon,
} from 'lucide-react';
import {
  Account,
  CatalogProgressEvent,
  ContentCategory,
  GameLogEntry,
  GameProgressEvent,
  GameStateEvent,
  JavaProgressEvent,
  LauncherSettings,
  MinecraftInstance,
  WardrobeSkin,
} from './types/launcher';
import { RepairInstanceControl } from './components/RepairInstanceControl';
import { ActivityView, InstanceOrganizer, InstanceStorage, readinessMessage, SetupGuide } from './components/PlayerTools';
import { launcherBridge } from './services/bridge';
import { TitlebarTools } from './components/TitlebarTools';
const SkinManagerView = lazy(() =>
  import('./components/SkinManagerView').then((module) => ({ default: module.SkinManagerView }))
);
const InstanceDetailView = lazy(() =>
  import('./components/InstanceDetailView').then((module) => ({ default: module.InstanceDetailView }))
);
const CreateInstanceModal = lazy(() =>
  import('./components/CreateInstanceModal').then((module) => ({ default: module.CreateInstanceModal }))
);
const CatalogExplorerView = lazy(() =>
  import('./components/CatalogExplorerView').then((module) => ({ default: module.CatalogExplorerView }))
);
const AccountsView = lazy(() =>
  import('./components/AccountsView').then((module) => ({ default: module.AccountsView }))
);
const ConsoleLogsView = lazy(() =>
  import('./components/ConsoleLogsView').then((module) => ({ default: module.ConsoleLogsView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((module) => ({ default: module.SettingsView }))
);

type NavTab = 'home' | 'instances' | 'explore' | 'skins' | 'accounts' | 'console' | 'settings' | 'activity';

const getInstanceReadinessLabel = (instance: MinecraftInstance) => {
  if (instance.isInstalled) return tr("✓ Prête");
  return instance.playtimeMinutes > 0 ? tr("À réinstaller") : tr("À télécharger");
};

const getInstanceInstallActionLabel = (instance: MinecraftInstance) =>
  instance.playtimeMinutes > 0 ? tr("Réinstaller") : tr("Télécharger");

export const App: React.FC = () => {
  const { hydrateLanguage } = useLocale();
  const [instanceMenuOpen, setInstanceMenuOpen] = useState(false);
  const instanceMenuRef = useRef<HTMLDivElement>(null);
  const instanceTriggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!instanceMenuOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!instanceMenuRef.current?.contains(event.target as Node)) setInstanceMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutside);
    return () => document.removeEventListener('pointerdown', closeOnOutside);
  }, [instanceMenuOpen]);
  const [activeNav, setActiveNav] = useState<NavTab>('home');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!sidebarOpen) return;
    const frame = window.requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>('#launcher-sidebar .nav-item.active')?.focus();
    });
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setSidebarOpen(false); menuButtonRef.current?.focus(); }
      if (event.key === 'Tab') {
        const controls = Array.from(document.querySelectorAll<HTMLElement>('#launcher-sidebar button:not(:disabled), #launcher-sidebar a[href], #launcher-sidebar input:not(:disabled)'));
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); menuButtonRef.current?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); menuButtonRef.current?.focus(); }
        else if (document.activeElement === menuButtonRef.current) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
      }
    };
    const desktop = window.matchMedia('(min-width: 901px)');
    const closeOnDesktop = () => { if (desktop.matches) setSidebarOpen(false); };
    window.addEventListener('keydown', closeOnEscape);
    desktop.addEventListener('change', closeOnDesktop);
    return () => { window.cancelAnimationFrame(frame); window.removeEventListener('keydown', closeOnEscape); desktop.removeEventListener('change', closeOnDesktop); };
  }, [sidebarOpen]);
  const [instances, setInstances] = useState<MinecraftInstance[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>('');
  const [inspectingInstanceId, setInspectingInstanceId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState<boolean>(false);
  const [showGuide, setShowGuide] = useState(false);
  const [settingsStart, setSettingsStart] = useState<'java' | 'appearance'>('appearance');
  const [query, setQuery] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [instanceSort, setInstanceSort] = useState('recent');
  const [selectedTag, setSelectedTag] = useState('');

  const openInstanceDetails = (instanceId: string) => {
    setSelectedInstanceId(instanceId);
    setInspectingInstanceId(instanceId);
  };

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [wardrobe, setWardrobe] = useState<WardrobeSkin[]>([]);
  const [settings, setSettings] = useState<LauncherSettings>({
    minRamMb: 2048,
    maxRamMb: 4096,
    width: 1280,
    height: 720,
    fullscreen: false,
    javaPath: '',
    jvmArgs: '-XX:+UseG1GC',
    curseforgeApiKey: '',
    closeLauncherOnPlay: false,
    concurrentDownloads: 6,
    themeAccent: 'indigo',
    glassBlur: 24,
    backgroundStyle: 'aurora',
  });

  const [explorerCategory, setExplorerCategory] = useState<ContentCategory>('mod');

  // Real-time game state, installation state, progress & logs
  const [runningIds, setRunningIds] = useState<string[]>([]);
  const [installingIds, setInstallingIds] = useState<string[]>([]);
  const [gameStateMap, setGameStateMap] = useState<Record<string, GameStateEvent>>({});
  const [gameProgressMap, setGameProgressMap] = useState<Record<string, GameProgressEvent>>({});
  const [catalogProgressMap, setCatalogProgressMap] = useState<Record<string, CatalogProgressEvent>>({});
  const [javaProgress, setJavaProgress] = useState<JavaProgressEvent | null>(null);
  const [logs, setLogs] = useState<GameLogEntry[]>([]);

  useEffect(() => {
    launcherBridge.getInitialData().then((data) => {
      if (data.config?.settings) {
        hydrateLanguage(data.config.settings.language);
        setSettings(data.config.settings);
        if (data.config.settings.onboardingDismissed === false ||
          (data.config.settings.onboardingDismissed == null && !data.instances?.length)) setShowGuide(true);
      }
      if (data.config?.accounts) setAccounts(data.config.accounts);
      if (data.config?.activeAccountId) setActiveAccountId(data.config.activeAccountId);
      if (data.config?.wardrobe) setWardrobe(data.config.wardrobe);
      if (data.instances?.length) {
        setInstances(data.instances);
        setSelectedInstanceId(data.instances[0].id);
      }
      if (data.runningInstanceIds) setRunningIds(data.runningInstanceIds);
    });

    const unsubLog = launcherBridge.onGameLog((entry) => {
      const now = new Date().toLocaleTimeString();
      setLogs((prev) => [
        ...prev.slice(-400),
        {
          id: `${Date.now()}-${Math.random()}`,
          timestamp: now,
          ...entry,
        },
      ]);
    });

    const unsubProg = launcherBridge.onGameProgress((prog) => {
      setGameProgressMap((prev) => ({ ...prev, [prog.instanceId]: prog }));
    });

    const unsubState = launcherBridge.onGameState((st) => {
      setGameStateMap((prev) => ({ ...prev, [st.instanceId]: st }));
      if (st.status === 'running') {
        setRunningIds((prev) => (prev.includes(st.instanceId) ? prev : [...prev, st.instanceId]));
        setInstallingIds((prev) => prev.filter((id) => id !== st.instanceId));
      } else if (st.status === 'installing' || st.status === 'downloading' || st.status === 'downloading-java') {
        setInstallingIds((prev) => (prev.includes(st.instanceId) ? prev : [...prev, st.instanceId]));
      } else if (st.status === 'installed') {
        setInstallingIds((prev) => prev.filter((id) => id !== st.instanceId));
        launcherBridge.getInitialData().then((d) => {
          if (d.instances) setInstances(d.instances);
        });
      } else if (st.status === 'stopped' || st.status === 'error') {
        setRunningIds((prev) => prev.filter((id) => id !== st.instanceId));
        setInstallingIds((prev) => prev.filter((id) => id !== st.instanceId));
      }
    });

    const unsubJava = launcherBridge.onJavaProgress((jp) => {
      setJavaProgress(jp);
    });

    const unsubCatalog = launcherBridge.onCatalogProgress((cp) => {
      setCatalogProgressMap((prev) => ({ ...prev, [cp.projectId]: cp }));
    });

    return () => {
      unsubLog();
      unsubProg();
      unsubState();
      unsubJava();
      unsubCatalog();
    };
  }, []);

  // Apply dynamic glass blur CSS variable
  useEffect(() => {
    const blur = Math.max(8, Math.min(42, settings.glassBlur ?? 24));
    document.documentElement.style.setProperty('--glass-blur', `${blur}px`);
    document.documentElement.style.setProperty('--glass-surface-opacity', String(Math.max(0.3, Math.min(1, (settings.glassOpacity ?? 77) / 100))));
    document.documentElement.style.setProperty('--glass-tint', /^#[0-9a-f]{6}$/i.test(settings.glassTint || '') ? settings.glassTint! : '#0f1420');
    document.documentElement.style.setProperty('--motion-speed', String(Math.max(0.5, Math.min(2, settings.animationSpeed ?? 1))));
  }, [settings.glassBlur, settings.glassOpacity, settings.glassTint, settings.animationSpeed]);

  const activeAccount = accounts.find((a) => a.id === activeAccountId) || accounts[0] || null;
  const visibleInstances = instances.filter(i =>
    (!favoritesOnly || i.favorite) && (!selectedTag || i.tags?.includes(selectedTag)) &&
    [i.name, i.mcVersion, i.loader, ...(i.tags || [])].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  ).sort((a, b) => instanceSort === 'name' ? a.name.localeCompare(b.name) :
    instanceSort === 'time' ? b.playtimeMinutes - a.playtimeMinutes :
    (Date.parse(b.lastPlayed || '') || 0) - (Date.parse(a.lastPlayed || '') || 0));
  const closeGuide = () => {
    setShowGuide(false);
    void launcherBridge.saveSettings({ onboardingDismissed: true }).then(setSettings).catch(() => undefined);
  };
  const toggleFavorite = async (instance: MinecraftInstance) => {
    try { setInstances(await launcherBridge.updateInstance(instance.id, { favorite: !instance.favorite })); }
    catch (error) { alert(localizeAppMessage(String(error instanceof Error ? error.message : error))); }
  };
  const activeInstance =
    instances.find((i) => i.id === selectedInstanceId) || instances[0] || null;
  const inspectingInstance =
    instances.find((i) => i.id === inspectingInstanceId) || null;

  const handleInstall = async (instanceId: string) => {
    setGameProgressMap((previous) => {
      const next = { ...previous };
      delete next[instanceId];
      return next;
    });
    try {
      setInstallingIds((prev) => (prev.includes(instanceId) ? prev : [...prev, instanceId]));
      const res = await launcherBridge.installInstance(instanceId);
      if (res?.instances) {
        setInstances(res.instances);
      }
    } catch (err: any) {
      alert(tr("Erreur lors du téléchargement de l’instance : {0}", localizeAppMessage(String(err.message))));
    } finally {
      setInstallingIds((prev) => prev.filter((id) => id !== instanceId));
    }
  };

  const handleLaunch = async (instanceId: string) => {
    try {
      await launcherBridge.launchInstance(instanceId);
    } catch (err: any) {
      alert(tr("Erreur au lancement : {0}", localizeAppMessage(String(err.message))));
    }
  };

  const handleStop = async (instanceId: string) => {
    await launcherBridge.stopInstance(instanceId);
  };

  const handleImportModpack = async () => {
    try {
      const res = await launcherBridge.importModpackFile();
      if (res?.instances) {
        setInstances(res.instances);
        if (res.instanceId) setSelectedInstanceId(res.instanceId);
      }
    } catch (err: any) {
      alert(tr("Erreur lors de l'import du Modpack : {0}", localizeAppMessage(String(err.message))));
    }
  };

  const handleRestoreBackup = async () => {
    try {
      const result = await launcherBridge.restoreInstanceBackup();
      if (result.instances) setInstances(result.instances);
      if (result.instanceId) setSelectedInstanceId(result.instanceId);
    } catch (error) {
      alert(tr("Restauration impossible : {0}", localizeAppMessage(String(error instanceof Error ? error.message : 'erreur inconnue'))));
    }
  };

  const openExplorerFor = (instanceId: string, category: ContentCategory) => {
    setSelectedInstanceId(instanceId);
    setExplorerCategory(category);
    setActiveNav('explore');
  };

  const isInstanceRunning = (id: string) => {
    const st = gameStateMap[id]?.status;
    return runningIds.includes(id) || st === 'running' || st === 'preparing';
  };

  const isInstanceInstalling = (id: string) => {
    const st = gameStateMap[id]?.status;
    return (
      installingIds.includes(id) ||
      st === 'installing' ||
      st === 'downloading' ||
      st === 'downloading-java'
    );
  };

  return (
    <div className="app-shell" style={{ '--ui-scale': Math.max(0.85, Math.min(1.2, (settings.interfaceScale ?? 100) / 100)), zoom: Math.max(0.85, Math.min(1.2, (settings.interfaceScale ?? 100) / 100)) } as React.CSSProperties} data-density={settings.interfaceDensity || 'comfortable'} data-contrast={settings.highContrast ? 'high' : 'normal'} data-animation={settings.animationStyle || 'rise'} data-interface={settings.interfaceStyle === 'modrinth' ? 'modrinth' : settings.interfaceStyle === 'refined' ? 'refined' : 'classic'} data-accent={settings.themeAccent || 'indigo'} data-motion={settings.animationsEnabled === false ? 'reduced' : 'full'}>
      {/* Ambient Glassmorphism Aurora Background */}
      <div className="ambient-canvas">
        <div className="ambient-orb orb-1" />
        <div className="ambient-orb orb-2" />
        <div className="ambient-orb orb-3" />
        <div className="ambient-grid" />
      </div>

      {/* Custom Frameless Glass TitleBar */}
      <header className="titlebar">
        <div className="titlebar-brand" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button ref={menuButtonRef} type="button" className="responsive-menu-button btn btn-glass titlebar-no-drag"
            aria-label={tr('Navigation')} aria-expanded={sidebarOpen} aria-controls="launcher-sidebar"
            onClick={() => setSidebarOpen(open => !open)}><Menu size={19} /></button>
          <img
            src="./icon.svg"
            alt="LuminaMC"
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              objectFit: 'contain',
              filter: 'drop-shadow(0 0 10px var(--accent-glow))',
            }}
          />
          <span className="heading-font" style={{ fontWeight: 800, fontSize: 15, letterSpacing: '0.02em' }}>
            LUMINA<span style={{ color: 'var(--accent-secondary)' }}>MC</span>
          </span>
          <span className="glass-pill mono titlebar-tagline" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
            {tr("MULTIVERSION • MODRINTH & CURSEFORGE")}
          </span>
        </div>

        <div className="titlebar-no-drag" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <TitlebarTools />
          {/* Active Account Pill */}
          {activeAccount && (
            <button
              className="btn btn-glass titlebar-account"
              style={{ padding: '4px 10px', borderRadius: 999, fontSize: 12 }}
              onClick={() => setActiveNav('accounts')}
            >
              <img
                src={`https://minotar.net/helm/${encodeURIComponent(activeAccount.username)}/24.png`}
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src =
                    'https://minotar.net/helm/MHF_Steve/24.png';
                }}
                alt=""
                style={{ width: 18, height: 18, borderRadius: 4, imageRendering: 'pixelated' }}
              />
              <span className="account-name">{activeAccount.username}</span>
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: activeAccount.type === 'microsoft' ? '#38bdf8' : '#10b981',
                }}
              />
            </button>
          )}

          {/* Window Controls */}
          <button
            className="btn btn-glass"
            style={{ padding: 6, borderRadius: 7 }}
            onClick={() => launcherBridge.minimizeWindow()}
            title={tr("Réduire")}
          >
            <Minus size={13} />
          </button>
          <button
            className="btn btn-glass"
            style={{ padding: 6, borderRadius: 7 }}
            onClick={() => launcherBridge.maximizeWindow()}
            title={tr("Agrandir")}
          >
            <Maximize2 size={13} />
          </button>
          <button
            className="btn btn-danger"
            style={{ padding: 6, borderRadius: 7 }}
            onClick={() => launcherBridge.closeWindow()}
            title={tr("Fermer")}
          >
            <X size={13} />
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className={`workspace ${sidebarOpen ? 'sidebar-open' : ''}`}>
        {sidebarOpen && <button type="button" className="sidebar-backdrop" aria-label={tr('Fermer la navigation')}
          onClick={() => { setSidebarOpen(false); menuButtonRef.current?.focus(); }} />}
        {/* Left Minimalist Glass Dock */}
        <aside id="launcher-sidebar" className="sidebar-dock" onClick={event => {
          if ((event.target as HTMLElement).closest('.nav-item')) {
            setSidebarOpen(false);
            if (window.matchMedia('(max-width: 900px)').matches) menuButtonRef.current?.focus();
          }
        }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div
              style={{
                fontSize: 10.5,
                fontWeight: 700,
                letterSpacing: '0.08em',
                color: 'var(--text-muted)',
                padding: '4px 12px 6px',
                textTransform: 'uppercase',
              }}
            >
              {tr('Navigation')}
            </div>

            <button
              className={`nav-item ${activeNav === 'home' ? 'active' : ''}`}
              onClick={() => {
                setInspectingInstanceId(null);
                setActiveNav('home');
              }}
            >
              <Home size={17} className="nav-icon" />
              <span>{tr("Accueil & Jeu")}</span>
            </button>

            <button
              className={`nav-item ${activeNav === 'instances' ? 'active' : ''}`}
              onClick={() => setActiveNav('instances')}
            >
              <Layers size={17} className="nav-icon" />
              <span style={{ flex: 1 }}>{tr("Instances")}</span>
              <span className="glass-pill mono" style={{ padding: '1px 7px', fontSize: 10.5 }}>
                {instances.length}
              </span>
            </button>

            <button
              className={`nav-item ${activeNav === 'explore' ? 'active' : ''}`}
              onClick={() => setActiveNav('explore')}
            >
              <Compass size={17} className="nav-icon" />
              <span>Modrinth & CurseForge</span>
            </button>

            <button
              className={`nav-item ${activeNav === 'skins' ? 'active' : ''}`}
              onClick={() => setActiveNav('skins')}
            >
              <User size={17} className="nav-icon" />
              <span>{tr("Skins 3D & Garde-Robe")}</span>
            </button>

            <button
              className={`nav-item ${activeNav === 'accounts' ? 'active' : ''}`}
              onClick={() => setActiveNav('accounts')}
            >
              <Users size={17} className="nav-icon" />
              <span>{tr("Comptes MS & Offline")}</span>
            </button>

            <button
              className={`nav-item ${activeNav === 'console' ? 'active' : ''}`}
              onClick={() => setActiveNav('console')}
            >
              <Terminal size={17} className="nav-icon" />
              <span style={{ flex: 1 }}>{tr("Console Live")}</span>
              {(runningIds.length > 0 || installingIds.length > 0) && (
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: runningIds.length > 0 ? '#10b981' : '#38bdf8',
                    boxShadow: `0 0 8px ${runningIds.length > 0 ? '#10b981' : '#38bdf8'}`,
                  }}
                />
              )}
            </button>

            <button
              className={`nav-item ${activeNav === 'activity' ? 'active' : ''}`}
              onClick={() => setActiveNav('activity')}
            >
              <Activity size={17} className="nav-icon" /><span>{tr('Activité et dépannage')}</span>
            </button>
            <button
              className={`nav-item ${activeNav === 'settings' ? 'active' : ''}`}
              onClick={() => { setSettingsStart('appearance'); setActiveNav('settings'); }}
            >
              <Settings size={17} className="nav-icon" />
              <span>{tr("Paramètres")}</span>
            </button>
          </div>

          {/* Bottom Quick Launch / Install Card inside Sidebar */}
          {activeInstance && (
            <div
              className="glass-card quick-instance-card"
            >
              <div className="quick-instance-header">
                <span className="quick-instance-label">{tr("INSTANCE SÉLECTIONNÉE")}</span>
                <span
                  className={`quick-instance-status ${activeInstance.isInstalled ? 'ready' : ''}`}
                >
                  {getInstanceReadinessLabel(activeInstance)}
                </span>
              </div>

              <div className="quick-instance-menu" ref={instanceMenuRef} onKeyDown={(event) => {
                if (event.key === 'Escape' && instanceMenuOpen) { event.preventDefault(); setInstanceMenuOpen(false); instanceTriggerRef.current?.focus(); }
              }}>
                <button ref={instanceTriggerRef} type="button" className="quick-instance-trigger" aria-expanded={instanceMenuOpen} aria-controls="quick-instance-options" onClick={() => setInstanceMenuOpen(!instanceMenuOpen)}>
                  <span>{activeInstance.name} ({activeInstance.mcVersion})</span><ChevronDown size={15} className={instanceMenuOpen ? 'open' : ''} />
                </button>
                {instanceMenuOpen && <div id="quick-instance-options" className="quick-instance-options" role="group" aria-label={tr("Choisir une instance")}>
                  {instances.map((inst) => <button key={inst.id} type="button" className={`quick-instance-option ${inst.id === activeInstance.id ? 'selected' : ''}`} aria-pressed={inst.id === activeInstance.id} onClick={() => { setSelectedInstanceId(inst.id); setInstanceMenuOpen(false); instanceTriggerRef.current?.focus(); }}>
                    <span>{inst.name}<small>Minecraft {inst.mcVersion} · {inst.loader}{inst.restoredAt ? ' · ' + tr("Copie restaurée") : ''}</small></span>{inst.id === activeInstance.id && <Check size={15} />}
                  </button>)}
                </div>}
              </div>

              {isInstanceRunning(activeInstance.id) ? (
                <button
                  className="btn btn-danger"
                  style={{ width: '100%', padding: '10px' }}
                  onClick={() => handleStop(activeInstance.id)}
                >
                  <Square size={14} fill="currentColor" />{" " + tr("Arrêter le jeu")}</button>
              ) : isInstanceInstalling(activeInstance.id) ? (
                <button
                  className="btn btn-glass"
                  style={{ width: '100%', padding: '10px' }}
                  onClick={() => launcherBridge.cancelInstanceInstall(activeInstance.id)}
                >
                  <Square size={14} />{" " + tr("Annuler l’installation")}</button>
              ) : !activeInstance.isInstalled ? (
                <button
                  className="btn btn-primary"
                  style={{ width: '100%', padding: '10px 14px', fontSize: 13 }}
                  onClick={() => handleInstall(activeInstance.id)}
                >
                  <Download size={15} /> {getInstanceInstallActionLabel(activeInstance).toUpperCase()}
                </button>
              ) : (
                <button
                  className="btn-launch"
                  style={{ width: '100%', justifyContent: 'center', padding: '10px 14px', fontSize: 13.5 }}
                  onClick={() => handleLaunch(activeInstance.id)}
                >
                  <Play size={15} fill="currentColor" />{" " + tr("LANCER LE JEU")}</button>
              )}
            </div>
          )}
        </aside>

        {/* Main Glass Stage */}
        <main className="main-stage" inert={sidebarOpen || undefined}>
          <div className="stage-scroll">
            <div className="stage-transition" key={activeNav}>
            {/* ============================================================== */}
            {/* TAB: HOME */}
            {/* ============================================================== */}
            {activeNav === 'home' && (
              <div className="home-layout" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
                <div className="player-toolbar"><button className="btn btn-glass" onClick={() => setShowGuide(true)}><GuideIcon size={15} /> {tr('Guide de démarrage')}</button></div>
                {/* Hero Banner for Active Instance */}
                {activeInstance && (
                  <div
                    className="glass-card home-hero"
                    style={{
                      padding: 28,
                      position: 'relative',
                      overflow: 'hidden',
                      background: `radial-gradient(circle at 85% 20%, ${
                        activeInstance.accentColor || '#6366f1'
                      }35 0%, rgba(16, 22, 38, 0.78) 70%)`,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: 20,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ maxWidth: 620 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                          <span
                            className="glass-pill mono"
                            style={{
                              background: `${activeInstance.accentColor || '#6366f1'}30`,
                              borderColor: `${activeInstance.accentColor || '#6366f1'}66`,
                              color: '#fff',
                            }}
                          >
                            MINECRAFT {activeInstance.mcVersion}
                          </span>
                          <span className="glass-pill" style={{ textTransform: 'uppercase' }}>
                            {activeInstance.loader} {activeInstance.loaderVersion}
                          </span>
                          {activeInstance.isInstalled ? (
                            <span
                              className="glass-pill"
                              style={{
                                background: 'rgba(16, 185, 129, 0.2)',
                                borderColor: 'rgba(16, 185, 129, 0.4)',
                                color: '#34d399',
                              }}
                            >
                              <Check size={11} />{" " + tr("Instance téléchargée & prête")}</span>
                          ) : (
                            <span
                              className="glass-pill"
                              style={{
                                background: 'rgba(245, 158, 11, 0.18)',
                                borderColor: 'rgba(245, 158, 11, 0.4)',
                                color: '#fbbf24',
                              }}
                            >
                              {activeInstance.playtimeMinutes > 0 ? (
                                <RefreshCw size={11} />
                              ) : (
                                <Download size={11} />
                              )}{' '}
                              {activeInstance.playtimeMinutes > 0
                                ? tr("Réinstallation requise")
                                : tr("Téléchargement requis")}
                            </span>
                          )}
                          <span className="glass-pill mono" style={{ color: 'var(--text-secondary)' }}>
                            <Cpu size={11} /> {(activeInstance.maxRamMb / 1024).toFixed(1)}{" " + tr("Go RAM")}</span>
                          <span className="glass-pill" style={{ color: 'var(--text-secondary)' }}>
                            <Clock size={11} /> {activeInstance.playtimeMinutes || 0}{" " + tr("min jouées")}</span>
                        </div>

                        <h1 className="heading-font" style={{ fontSize: 30, fontWeight: 800, lineHeight: 1.15 }}>
                          {activeInstance.name}
                        </h1>
                        <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 8, lineHeight: 1.55 }}>
                          {activeInstance.description}
                        </p>
                        {!activeInstance.isInstalled && (
                          <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginTop: 8, lineHeight: 1.5 }}>
                            {readinessMessage(activeInstance)}
                          </p>
                        )}

                        {/* Quick Content Counters */}
                        <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
                          <button
                            className="btn btn-glass"
                            onClick={() => {
                              openInstanceDetails(activeInstance.id);
                              setActiveNav('instances');
                            }}
                          >
                            <Box size={14} color="var(--accent-secondary)" />
                            {activeInstance.counts?.mods ?? 0} {tr("Mods")}
                          </button>
                          <button
                            className="btn btn-glass"
                            onClick={() => openExplorerFor(activeInstance.id, 'shader')}
                          >
                            <Sparkles size={14} color="#f59e0b" />
                            {activeInstance.counts?.shaders ?? 0} {tr("Shaders")}
                          </button>
                          <button
                            className="btn btn-glass"
                            onClick={() => openExplorerFor(activeInstance.id, 'resourcepack')}
                          >
                            <Palette size={14} color="#ec4899" />
                            {activeInstance.counts?.resourcepacks ?? 0}{" " + tr("Packs de ressources")}</button>
                          <button
                            className="btn btn-glass"
                            onClick={() => openExplorerFor(activeInstance.id, 'datapack')}
                          >
                            <Layers size={14} color="#a855f7" />
                            {activeInstance.counts?.datapacks ?? 0}{" " + tr("Packs de données")}
                          </button>
                          <button
                            className="btn btn-glass"
                            onClick={() => {
                              openInstanceDetails(activeInstance.id);
                              setActiveNav('instances');
                            }}
                          >
                            <Settings size={14} />{" " + tr("Réglages & Contenu")}</button>
                        </div>
                      </div>

                      {/* Right Action Box: Separate Download vs Launch */}
                      <div
                        className="home-hero-actions"
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'flex-end',
                          justifyContent: 'space-between',
                          gap: 12,
                        }}
                      >
                        {isInstanceRunning(activeInstance.id) ? (
                          <button
                            className="btn btn-danger"
                            style={{ padding: '14px 30px', fontSize: 15 }}
                            onClick={() => handleStop(activeInstance.id)}
                          >
                            <Square size={17} fill="currentColor" />{" " + tr("ARRÊTER MINECRAFT")}</button>
                        ) : isInstanceInstalling(activeInstance.id) ? (
                          <button
                            className="btn btn-glass"
                            style={{ padding: '14px 28px', fontSize: 15 }}
                            onClick={() => launcherBridge.cancelInstanceInstall(activeInstance.id)}
                          >
                            <Square size={17} />{" " + tr("ANNULER L’INSTALLATION")}</button>
                        ) : !activeInstance.isInstalled ? (
                          <button
                            className="btn-launch"
                            style={{
                              background: 'linear-gradient(135deg, #0284c7 0%, #6366f1 100%)',
                            }}
                            onClick={() => handleInstall(activeInstance.id)}
                          >
                            <Download size={18} /> {getInstanceInstallActionLabel(activeInstance).toUpperCase()}{" " + tr("L’INSTANCE")}</button>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <RepairInstanceControl instanceId={activeInstance.id}
                              onRepaired={() => void launcherBridge.getInitialData().then(({ instances }) => setInstances(instances))} />
                            <button
                              className="btn-launch"
                              onClick={() => handleLaunch(activeInstance.id)}
                            >
                              <Play size={18} fill="currentColor" />{" " + tr("LANCER LE JEU")}</button>
                          </div>
                        )}

                        <button
                          className="btn btn-glass"
                          onClick={() => launcherBridge.openInstanceFolder(activeInstance.id)}
                        >
                          <FolderOpen size={14} />{" " + tr("Ouvrir le dossier .minecraft de l’instance")}</button>
                      </div>
                    </div>

                    {/* Live Installation / Launch Progress Bar */}
                    {gameStateMap[activeInstance.id] &&
                      gameStateMap[activeInstance.id].status !== 'stopped' && (
                        <div
                          style={{
                            marginTop: 20,
                            paddingTop: 16,
                            borderTop: '1px solid rgba(255,255,255,0.1)',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 6 }}>
                            <span
                              style={{
                                color:
                                  gameStateMap[activeInstance.id].status === 'error'
                                    ? '#fb7185'
                                    : gameStateMap[activeInstance.id].status === 'installed'
                                    ? '#34d399'
                                    : 'var(--accent-secondary)',
                                fontWeight: 600,
                              }}
                            >
                              {localizeAppMessage(gameStateMap[activeInstance.id].message || 'Opération en cours...')}
                            </span>
                            {gameStateMap[activeInstance.id].status === 'error' && <button type="button" className="btn btn-glass" onClick={() => setActiveNav('console')}>{tr("Ouvrir la console")}</button>}
                            {gameProgressMap[activeInstance.id] && (
                              <span className="mono">
                                {localizeAppMessage(gameProgressMap[activeInstance.id].type)} ({gameProgressMap[activeInstance.id].task}/
                                {gameProgressMap[activeInstance.id].total}) •{' '}
                                {gameProgressMap[activeInstance.id].percent}%
                              </span>
                            )}
                          </div>
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{
                                width: `${
                                  gameStateMap[activeInstance.id].status === 'running' ||
                                  gameStateMap[activeInstance.id].status === 'installed'
                                    ? 100
                                    : gameProgressMap[activeInstance.id]?.percent || 15
                                }%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                  </div>
                )}

                {/* Quick Ecosystem Hub (Mods, Shaders, Texture Packs, Datapacks, Modpacks) */}
                <div>
                  <h2 className="heading-font" style={{ fontSize: 17, fontWeight: 700, marginBottom: 12 }}>{tr("Catalogue Rapide — Modrinth & CurseForge")}</h2>
                  <div className="home-catalog-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 135px), 1fr))', gap: 12 }}>
                    {(
                      [
                        { id: 'mod', title: 'Mods', sub: 'Fabric, NeoForge, Forge, Quilt', icon: Box, color: '#38bdf8' },
                        { id: 'shader', title: 'Shaders', sub: 'Iris, Complementary, BSL...', icon: Sparkles, color: '#f59e0b' },
                        { id: 'resourcepack', title: 'Textures', sub: tr("Packs HD, PBR, Faithless..."), icon: Palette, color: '#ec4899' },
                        { id: 'datapack', title: tr("Packs de données"), sub: tr("Terralith, Donjons, Structures"), icon: Layers, color: '#a855f7' },
                        { id: 'modpack', title: 'Modpacks', sub: tr("Packs complets 1-clic"), icon: Package, color: '#10b981' },
                      ] as const
                    ).map((card) => {
                      const IconComp = card.icon;
                      return (
                        <div
                          key={card.id}
                          className="glass-card glass-card-interactive home-catalog-card"
                          style={{ padding: 16, cursor: 'pointer' }}
                          onClick={() =>
                            openExplorerFor(activeInstance?.id || '', card.id as ContentCategory)
                          }
                        >
                          <div
                            style={{
                              width: 38,
                              height: 38,
                              borderRadius: 10,
                              background: `${card.color}22`,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              marginBottom: 10,
                            }}
                          >
                            <IconComp size={19} color={card.color} />
                          </div>
                          <div style={{ fontWeight: 700, fontSize: 14.5 }}>{card.title}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                            {card.sub}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* All Instances Grid */}
                <div>
                  <div className="home-instances-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                    <h2 className="heading-font" style={{ fontSize: 17, fontWeight: 700 }}>{tr("Vos Instances (")}{instances.length})
                    </h2>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button className="btn btn-glass" onClick={handleImportModpack}>
                        <Upload size={14} />{" " + tr("Importer Modpack (.mrpack)")}</button>
                      <button className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
                        <Plus size={15} />{" " + tr("Nouvelle Instance")}</button>
                    </div>
                  </div>

                  <div className="home-instances-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 310px), 1fr))', gap: 14 }}>
                    {instances.map((inst) => {
                      const isSel = inst.id === activeInstance?.id;
                      const running = isInstanceRunning(inst.id);
                      const installing = isInstanceInstalling(inst.id);
                      return (
                        <div
                          key={inst.id}
                          className="glass-card glass-card-interactive home-instance-card"
                          style={{
                            padding: 18,
                            cursor: 'pointer',
                            borderColor: isSel ? inst.accentColor || 'var(--accent-primary)' : undefined,
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: 14,
                          }}
                          onClick={() => setSelectedInstanceId(inst.id)}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                            <div style={{ display: 'flex', gap: 12 }}>
                              <div
                                style={{
                                  width: 44,
                                  height: 44,
                                  borderRadius: 12,
                                  background: `${inst.accentColor || '#6366f1'}28`,
                                  border: `1px solid ${inst.accentColor || '#6366f1'}66`,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  flexShrink: 0,
                                }}
                              >
                                <Sparkles size={20} color={inst.accentColor || '#6366f1'} />
                              </div>
                              <div>
                                <div style={{ fontWeight: 700, fontSize: 15 }}>{inst.name}</div>
                                <div style={{ display: 'flex', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                                  <span className="glass-pill mono" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                                    {inst.mcVersion}
                                  </span>
                                  <span
                                    className="glass-pill"
                                    style={{ fontSize: 10.5, padding: '1px 7px', textTransform: 'uppercase' }}
                                  >
                                    {inst.loader}
                                  </span>
                                  <span
                                    className="glass-pill"
                                    style={{
                                      fontSize: 10,
                                      padding: '1px 7px',
                                      color: inst.isInstalled ? '#34d399' : '#fbbf24',
                                    }}
                                  >
                                    {getInstanceReadinessLabel(inst)}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <button
                              className="btn btn-glass"
                              style={{ padding: '6px 9px' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                openInstanceDetails(inst.id);
                                setActiveNav('instances');
                              }}
                              title={tr("Gérer les mods, shaders et réglages de cette instance")}
                            >
                              <Settings size={14} />
                            </button>
                          </div>

                          <div
                            className="home-instance-actions"
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              paddingTop: 10,
                              borderTop: '1px solid rgba(255,255,255,0.06)',
                            }}
                          >
                            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', display: 'flex', gap: 8 }}>
                              <span>{inst.counts?.mods ?? 0} {tr("mods")}</span>
                              <span>•</span>
                              <span>{inst.counts?.shaders ?? 0} {tr("shaders")}</span>
                              <span>•</span>
                              <span>{(inst.maxRamMb / 1024).toFixed(1)}G</span>
                            </div>

                            {running ? (
                              <button
                                className="btn btn-danger"
                                style={{ padding: '6px 12px', fontSize: 12 }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleStop(inst.id);
                                }}
                              >
                                <Square size={12} fill="currentColor" /> {tr("Stop")}
                              </button>
                            ) : installing ? (
                              <button
                                className="btn btn-glass"
                                style={{ padding: '6px 12px', fontSize: 12 }}
                                disabled
                              >
                                <RefreshCw size={12} /> {gameProgressMap[inst.id]?.percent ?? 0}%
                              </button>
                            ) : !inst.isInstalled ? (
                              <button
                                className="btn btn-glass"
                                style={{
                                  padding: '6px 13px',
                                  fontSize: 12,
                                  borderColor: 'rgba(56, 189, 248, 0.45)',
                                  color: '#38bdf8',
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedInstanceId(inst.id);
                                  handleInstall(inst.id);
                                }}
                              >
                                <Download size={12} /> {getInstanceInstallActionLabel(inst)}
                              </button>
                            ) : (
                              <button
                                className="btn btn-primary"
                                style={{ padding: '6px 14px', fontSize: 12 }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedInstanceId(inst.id);
                                  handleLaunch(inst.id);
                                }}
                              >
                                <Play size={12} fill="currentColor" />{" " + tr("Lancer")}</button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* ============================================================== */}
            {/* TAB: INSTANCES & DETAIL INSPECTOR */}
            {/* ============================================================== */}
            {activeNav === 'instances' && (
              <>
                {inspectingInstance ? (
                  <Suspense fallback={<div role="status">{tr("Chargement des détails de l’instance…")}</div>}>
                    <InstanceDetailView
                      key={inspectingInstance.id + (inspectingInstance.rolledBackAt || '')}
                      instance={inspectingInstance}
                      backupReminders={settings.backupReminders}
                      autoBackupsEnabled={settings.autoBackupsEnabled !== false}
                      isRunning={isInstanceRunning(inspectingInstance.id)}
                      isInstalling={isInstanceInstalling(inspectingInstance.id)}
                      gameMessage={gameStateMap[inspectingInstance.id]?.message}
                      gamePercent={gameProgressMap[inspectingInstance.id]?.percent}
                      onBack={() => setInspectingInstanceId(null)}
                      onInstall={handleInstall}
                      onLaunch={handleLaunch}
                      onStop={handleStop}
                      onInstancesUpdated={setInstances}
                      onOpenExplorerFor={openExplorerFor}
                    />
                  </Suspense>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
                      <div>
                        <h2 className="heading-font" style={{ fontSize: 22, fontWeight: 800 }}>{tr("Gestionnaire d’Instances Multiversion")}</h2>
                        <p style={{ color: 'var(--text-secondary)', fontSize: 13 }}>{tr("Téléchargez d’abord une instance en 1 clic, puis lancez-la instantanément ou gérez ses Mods, Shaders, Textures et Réglages.")}</p>
                      </div>
                      <div className="instance-header-actions" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <button className="btn btn-glass" onClick={handleRestoreBackup}>
                          <FolderOpen size={15} />{" " + tr("Restaurer une sauvegarde")}</button>
                        <button className="btn btn-glass" onClick={handleImportModpack}>
                          <Upload size={15} />{" " + tr("Importer un Modpack (.mrpack)")}</button>
                        <button className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
                          <Plus size={16} />{" " + tr("Créer une Instance")}</button>
                      </div>
                    </div>

                    <InstanceOrganizer query={query} setQuery={setQuery} favorites={favoritesOnly} setFavorites={setFavoritesOnly}
                      sort={instanceSort} setSort={setInstanceSort} tag={selectedTag} setTag={setSelectedTag} instances={instances} />
                    {visibleInstances.length === 0 && <p role="status">{tr('Aucune instance ne correspond aux filtres.')}</p>}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 330px), 1fr))', gap: 16 }}>
                      {visibleInstances.map((inst) => {
                        const running = isInstanceRunning(inst.id);
                        const installing = isInstanceInstalling(inst.id);
                        return (
                          <div
                            key={inst.id}
                            className="glass-card glass-card-interactive"
                            style={{ padding: 20, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16 }}
                          >
                            <div style={{ display: 'flex', gap: 14 }}>
                              <div
                                style={{
                                  width: 50,
                                  height: 50,
                                  borderRadius: 14,
                                  background: `${inst.accentColor || '#6366f1'}28`,
                                  border: `1px solid ${inst.accentColor || '#6366f1'}66`,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  flexShrink: 0,
                                }}
                              >
                                <Sparkles size={22} color={inst.accentColor || '#6366f1'} />
                              </div>
                              <div style={{ flex: 1 }}>
                                <div className="instance-card-title"><h3 style={{ fontSize: 16, fontWeight: 700 }}>{inst.name}</h3>
                                  <button className="favorite-toggle" aria-pressed={Boolean(inst.favorite)}
                                    aria-label={inst.favorite ? tr('Retirer des favoris') : tr('Ajouter aux favoris')}
                                    title={inst.favorite ? tr('Retirer des favoris') : tr('Ajouter aux favoris')} onClick={() => void toggleFavorite(inst)}>
                                    <Star size={16} fill={inst.favorite ? 'currentColor' : 'none'} />
                                  </button></div>{inst.restoredAt && <span className="glass-pill">{tr("Copie restaurée")}</span>}
                                {(inst.tags || []).map(t => <span className="glass-pill" key={t}>{t}</span>)}
                                <div style={{ display: 'flex', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                                  <span className="glass-pill mono" style={{ fontSize: 10.5 }}>
                                    MC {inst.mcVersion}
                                  </span>
                                  <span className="glass-pill" style={{ fontSize: 10.5, textTransform: 'uppercase' }}>
                                    {inst.loader} {inst.loaderVersion}
                                  </span>
                                  <span
                                    className="glass-pill"
                                    style={{
                                      fontSize: 10.5,
                                      color: inst.isInstalled ? '#34d399' : '#fbbf24',
                                    }}
                                  >
                                    {getInstanceReadinessLabel(inst)}
                                  </span>
                                </div>
                                <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 8 }}>
                                  {inst.description}
                                </p>
                                {inst.lastPlayed && <p className="instance-last-played">{tr('Dernière partie')} · {new Date(inst.lastPlayed).toLocaleDateString()}</p>}
                              </div>
                            </div>

                            {installing && (
                              <div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--accent-secondary)', marginBottom: 4 }}>
                                  <span>{localizeAppMessage(gameStateMap[inst.id]?.message || 'Téléchargement...')}</span>
                                  <span className="mono">{gameProgressMap[inst.id]?.percent ?? 0}%</span>
                                </div>
                                <div className="progress-track">
                                  <div
                                    className="progress-fill"
                                    style={{ width: `${gameProgressMap[inst.id]?.percent ?? 15}%` }}
                                  />
                                </div>
                              </div>
                            )}

                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(4, 1fr)',
                                gap: 6,
                                padding: 10,
                                borderRadius: 10,
                                background: 'rgba(0,0,0,0.22)',
                                textAlign: 'center',
                                fontSize: 11.5,
                              }}
                            >
                              <div>
                                <div style={{ fontWeight: 700, color: '#fff' }}>{inst.counts?.mods ?? 0}</div>
                                <div style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>{tr("Mods")}</div>
                              </div>
                              <div>
                                <div style={{ fontWeight: 700, color: '#fff' }}>{inst.counts?.shaders ?? 0}</div>
                                <div style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>{tr("Shaders")}</div>
                              </div>
                              <div>
                                <div style={{ fontWeight: 700, color: '#fff' }}>{inst.counts?.resourcepacks ?? 0}</div>
                                <div style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>{tr("Textures")}</div>
                              </div>
                              <div>
                                <div style={{ fontWeight: 700, color: '#fff' }}>{inst.counts?.datapacks ?? 0}</div>
                                <div style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>{tr("Packs de données")}</div>
                              </div>
                            </div>

                            <div style={{ display: 'flex', gap: 8 }}>
                              <button
                                className="btn btn-glass"
                                style={{ flex: 1 }}
                                onClick={() => openInstanceDetails(inst.id)}
                              >
                                <Settings size={14} />{" " + tr("Contenu & Réglages")}</button>

                              {running ? (
                                <button
                                  className="btn btn-danger"
                                  onClick={() => handleStop(inst.id)}
                                >
                                  <Square size={14} fill="currentColor" />{" " + tr("Arrêter")}</button>
                              ) : installing ? (
                                <button className="btn btn-glass" disabled>
                                  <RefreshCw size={14} />{" " + tr("Installation...")}</button>
                              ) : !inst.isInstalled ? (
                                <button
                                  className="btn btn-primary"
                                  onClick={() => {
                                    setSelectedInstanceId(inst.id);
                                    handleInstall(inst.id);
                                  }}
                                >
                                  <Download size={14} /> {getInstanceInstallActionLabel(inst)}
                                </button>
                              ) : (
                                <button
                                  className="btn btn-primary"
                                  onClick={() => {
                                    setSelectedInstanceId(inst.id);
                                    handleLaunch(inst.id);
                                  }}
                                >
                                  <Play size={14} fill="currentColor" />{" " + tr("Lancer")}</button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <InstanceStorage instances={instances} />
                  </div>
                )}
              </>
            )}

            {/* ============================================================== */}
            {/* TAB: EXPLORE MODRINTH & CURSEFORGE */}
            {/* ============================================================== */}
            {activeNav === 'explore' && (
              <Suspense fallback={<div role="status">{tr("Chargement du catalogue…")}</div>}>
                <CatalogExplorerView
                  instances={instances}
                  selectedInstanceId={selectedInstanceId}
                  onSelectInstance={setSelectedInstanceId}
                  initialCategory={explorerCategory}
                  catalogProgress={catalogProgressMap}
                  onInstancesUpdated={setInstances}
                />
              </Suspense>
            )}

            {/* ============================================================== */}
            {/* TAB: 3D SKIN STUDIO & WARDROBE */}
            {/* ============================================================== */}
            {activeNav === 'skins' && (
              <Suspense fallback={<div role="status">{tr("Chargement du studio de skins…")}</div>}>
                <SkinManagerView
                  activeAccount={activeAccount}
                  wardrobe={wardrobe}
                  onWardrobeUpdated={setWardrobe}
                  onAccountSkinUpdated={(accs, activeId) => {
                    setAccounts(accs);
                    setActiveAccountId(activeId);
                  }}
                />
              </Suspense>
            )}

            {/* ============================================================== */}
            {/* TAB: ACCOUNTS (MICROSOFT OAUTH & OFFLINE) */}
            {/* ============================================================== */}
            {activeNav === 'accounts' && (
              <Suspense fallback={<div role="status">{tr("Chargement des comptes…")}</div>}>
                <AccountsView
                  accounts={accounts}
                  activeAccountId={activeAccountId}
                  onAccountsUpdated={(accs, activeId) => {
                    setAccounts(accs);
                    setActiveAccountId(activeId);
                  }}
                />
              </Suspense>
            )}

            {/* ============================================================== */}
            {/* TAB: LIVE CONSOLE LOGS */}
            {/* ============================================================== */}
            {activeNav === 'activity' && <ActivityView instances={instances} progress={gameProgressMap} states={gameStateMap}
              catalog={catalogProgressMap} java={javaProgress} onCancel={async id => Boolean(await launcherBridge.cancelInstanceInstall(id))}
              onRetry={id => { if (instances.find(i => i.id === id)?.isInstalled) void handleLaunch(id); else void handleInstall(id); }}
              onDetails={id => { openInstanceDetails(id); setActiveNav('instances'); }}
              onDismiss={id => setGameStateMap(current => { const next = { ...current }; delete next[id]; return next; })}
              onJava={() => { setSettingsStart('java'); setActiveNav('settings'); }}
              onConsole={() => setActiveNav('console')} />}
            {activeNav === 'console' && (
              <Suspense fallback={<div role="status">{tr("Chargement de la console…")}</div>}>
                <ConsoleLogsView
                  logs={logs}
                  instances={instances}
                  onClearLogs={() => setLogs([])}
                />
              </Suspense>
            )}

            {/* ============================================================== */}
            {/* TAB: SETTINGS & JAVA MANAGER */}
            {/* ============================================================== */}
            {activeNav === 'settings' && (
              <Suspense fallback={<div role="status">{tr("Chargement des paramètres…")}</div>}>
                <SettingsView
                  settings={settings}
                  initialSection={settingsStart}
                  javaProgress={javaProgress}
                  onSettingsUpdated={setSettings}
                />
              </Suspense>
            )}
            </div>
          </div>
        </main>
      </div>

      {/* Create Instance Modal */}
      {showGuide && <SetupGuide hasAccount={Boolean(activeAccount)} hasInstances={instances.length > 0}
        onClose={closeGuide} onNavigate={page => { closeGuide(); if (page === 'settings') setSettingsStart('java'); setActiveNav(page); }}
        onCreate={() => { closeGuide(); setShowCreateModal(true); }} />}
      {showCreateModal && (
        <Suspense fallback={<div role="status">{tr("Chargement du formulaire…")}</div>}>
          <CreateInstanceModal
            defaultMinRamMb={settings.minRamMb}
            defaultMaxRamMb={settings.maxRamMb}
            onClose={() => setShowCreateModal(false)}
            onCreated={(newList) => {
              setInstances(newList);
              if (newList.length > 0) setSelectedInstanceId(newList[0].id);
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
