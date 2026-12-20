import { CustomSelect } from './CustomSelect';
import { localizeAppMessage, tr } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Box,
  Check,
  Compass,
  Copy,
  Cpu,
  Download,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Layers,
  Package,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ContentCategory,
  ContentFileItem,
  InstanceContentData,
  LoaderVersionItem,
  McVersionItem,
  MinecraftInstance,
  ModLoader,
} from '../types/launcher';
import { RepairInstanceControl } from './RepairInstanceControl';
import { launcherBridge } from '../services/bridge';
import { ConfirmDialog } from './ConfirmDialog';
import { InstanceTags, readinessMessage } from './PlayerTools';
import { SnapshotManager } from './SnapshotManager';

interface InstanceDetailViewProps {
  backupReminders?: boolean;
  autoBackupsEnabled?: boolean;
  instance: MinecraftInstance;
  isRunning: boolean;
  isInstalling: boolean;
  gameMessage?: string;
  gamePercent?: number;
  onBack: () => void;
  onInstall: (instanceId: string) => void;
  onLaunch: (instanceId: string) => void;
  onStop: (instanceId: string) => void;
  onInstancesUpdated: (list: MinecraftInstance[]) => void;
  onOpenExplorerFor: (instanceId: string, category: ContentCategory) => void;
}

type DetailTab = 'mods' | 'shaderpacks' | 'resourcepacks' | 'datapacks' | 'worlds' | 'screenshots' | 'settings';

export const InstanceDetailView: React.FC<InstanceDetailViewProps> = ({
  backupReminders,
  autoBackupsEnabled = true,
  instance,
  isRunning,
  isInstalling,
  gameMessage,
  gamePercent,
  onBack,
  onInstall,
  onLaunch,
  onStop,
  onInstancesUpdated,
  onOpenExplorerFor,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [holdingDelete, setHoldingDelete] = useState(false);
  const cancelDeleteHold = () => {
    if (deleteHoldTimer.current) clearTimeout(deleteHoldTimer.current);
    deleteHoldTimer.current = null;
    setHoldingDelete(false);
  };
  useEffect(() => () => { if (deleteHoldTimer.current) clearTimeout(deleteHoldTimer.current); }, []);
  const [backupMessage, setBackupMessage] = useState('');
  const [backingUp, setBackingUp] = useState(false);
  const [activeTab, setActiveTab] = useState<DetailTab>('mods');
  const [content, setContent] = useState<InstanceContentData>({
    mods: [],
    shaderpacks: [],
    resourcepacks: [],
    datapacks: [],
    worlds: [],
    screenshots: [],
  });
  const [loadingContent, setLoadingContent] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');

  // Settings form state
  const [editName, setEditName] = useState(instance.name);
  const [editDesc, setEditDesc] = useState(instance.description || '');
  const [editMcVersion, setEditMcVersion] = useState(instance.mcVersion);
  const [editLoader, setEditLoader] = useState<ModLoader>(instance.loader);
  const [editLoaderVersion, setEditLoaderVersion] = useState(instance.loaderVersion || '');
  const [editMinRam, setEditMinRam] = useState(instance.minRamMb || 2048);
  const [editMaxRam, setEditMaxRam] = useState(instance.maxRamMb || 4096);
  const [editJvmArgs, setEditJvmArgs] = useState(instance.jvmArgs || '');
  const [editWidth, setEditWidth] = useState(instance.width || 1280);
  const [editHeight, setEditHeight] = useState(instance.height || 720);
  const [editFullscreen, setEditFullscreen] = useState(Boolean(instance.fullscreen));
  const [editJavaPath, setEditJavaPath] = useState(instance.javaPath || '');
  const [editAccent, setEditAccent] = useState(instance.accentColor || '#6366f1');
  const [savingSettings, setSavingSettings] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [confirmVersionChange, setConfirmVersionChange] = useState(false);

  const [mcVersions, setMcVersions] = useState<McVersionItem[]>([]);
  const [loaderVersions, setLoaderVersions] = useState<LoaderVersionItem[]>([]);

  const refreshContent = async () => {
    setLoadingContent(true);
    try {
      const res = await launcherBridge.getInstanceContent(instance.id);
      setContent(res);
    } finally {
      setLoadingContent(false);
    }
  };

  useEffect(() => {
    refreshContent();
    setEditName(instance.name);
    setEditDesc(instance.description || '');
    setEditMcVersion(instance.mcVersion);
    setEditLoader(instance.loader);
    setEditLoaderVersion(instance.loaderVersion || '');
    setEditMinRam(instance.minRamMb || 2048);
    setEditMaxRam(instance.maxRamMb || 4096);
    setEditJvmArgs(instance.jvmArgs || '');
    setEditWidth(instance.width || 1280);
    setEditHeight(instance.height || 720);
    setEditFullscreen(Boolean(instance.fullscreen));
    setEditJavaPath(instance.javaPath || '');
    setEditAccent(instance.accentColor || '#6366f1');
  }, [instance.id]);

  useEffect(() => {
    if (activeTab === 'settings') {
      launcherBridge.getMinecraftVersions().then((res) => setMcVersions(res.versions || []));
    }
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === 'settings' && editLoader !== 'vanilla') {
      launcherBridge.getLoaderVersions(editMcVersion, editLoader).then((vers) => {
        setLoaderVersions(vers || []);
      });
    }
  }, [activeTab, editMcVersion, editLoader]);

  const handleToggleItem = async (folderType: string, fileName: string) => {
    await launcherBridge.toggleContentItem(instance.id, folderType, fileName);
    await refreshContent();
  };

  const handleDeleteItem = async (folderType: string, fileName: string) => {
    await launcherBridge.deleteContentItem(instance.id, folderType, fileName);
    await refreshContent();
    const updatedList = await launcherBridge.updateInstance(instance.id, {});
    onInstancesUpdated(updatedList);
  };

  const handleImportLocal = async (folderType: string) => {
    const imported = await launcherBridge.importLocalContent(instance.id, folderType);
    if (imported) {
      await refreshContent();
      const updatedList = await launcherBridge.updateInstance(instance.id, {});
      onInstancesUpdated(updatedList);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (backupReminders !== false && (editMcVersion !== instance.mcVersion || editLoader !== instance.loader ||
      (editLoader !== 'vanilla' && editLoaderVersion !== instance.loaderVersion))) {
      setConfirmVersionChange(true);
      return;
    }
    await saveSettings();
  };
  const saveSettings = async () => {
    setConfirmVersionChange(false);
    setSavingSettings(true);
    setSaveError('');
    try {
      const updated = await launcherBridge.updateInstance(instance.id, {
        name: editName.trim() || instance.name,
        description: editDesc,
        mcVersion: editMcVersion,
        loader: editLoader,
        loaderVersion: editLoader === 'vanilla' ? '' : editLoaderVersion,
        minRamMb: editMinRam,
        maxRamMb: Math.max(editMinRam, editMaxRam),
        jvmArgs: editJvmArgs,
        width: Number(editWidth) || 1280,
        height: Number(editHeight) || 720,
        fullscreen: editFullscreen,
        javaPath: editJavaPath,
        accentColor: editAccent,
      });
      onInstancesUpdated(updated);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2500);
    } catch (error) {
      setSaveError(localizeAppMessage(error instanceof Error ? error.message : 'Impossible d’enregistrer les réglages.'));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDuplicate = async () => {
    const updated = await launcherBridge.duplicateInstance(instance.id);
    onInstancesUpdated(updated);
    onBack();
  };

  const handleBackup = async () => {
    setBackingUp(true);
    setBackupMessage('');
    try {
      const result = await launcherBridge.backupInstance(instance.id);
      if (!result.canceled) setBackupMessage(`Sauvegarde créée : ${result.path}`);
    } catch (error) {
      setBackupMessage(error instanceof Error ? error.message : 'La sauvegarde a échoué.');
    } finally {
      setBackingUp(false);
    }
  };

  const handleDeleteInstance = async () => {
    setConfirmDelete(false);
    const updated = await launcherBridge.deleteInstance(instance.id);
    onInstancesUpdated(updated);
    onBack();
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return tr("{0} Ko", (bytes / 1024).toFixed(1));
    return tr("{0} Mo", (bytes / (1024 * 1024)).toFixed(2));
  };

  const renderContentList = (
    folderType: 'mods' | 'shaderpacks' | 'resourcepacks' | 'datapacks',
    items: ContentFileItem[],
    categoryForExplorer: ContentCategory,
    emptyLabel: string
  ) => {
    const filtered = items.filter(
      (i) =>
        i.title.toLowerCase().includes(filterQuery.toLowerCase()) ||
        i.cleanFileName.toLowerCase().includes(filterQuery.toLowerCase())
    );

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Action Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 0 }}>
            <Search
              size={15}
              style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
            />
            <input
              className="glass-input"
              style={{ paddingLeft: 36 }}
              placeholder={tr("Filtrer dans {0} ({1})...", folderType, items.length)}
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-primary"
              onClick={() => onOpenExplorerFor(instance.id, categoryForExplorer)}
            >
              <Compass size={15} />{" " + tr("Ajouter depuis Modrinth / CurseForge")}</button>
            <button className="btn btn-glass" onClick={() => handleImportLocal(folderType)}>
              <Upload size={15} />{" " + tr("Importer fichier local")}</button>
            <button
              className="btn btn-glass"
              onClick={() => launcherBridge.openInstanceFolder(instance.id, folderType)}
              title={tr("Ouvrir le dossier dans l'Explorateur Windows")}
            >
              <FolderOpen size={15} />
            </button>
            <button className="btn btn-glass" onClick={refreshContent} title={tr("Actualiser")}>
              <RefreshCw size={15} />
            </button>
          </div>
        </div>

        {/* List */}
        {filtered.length === 0 ? (
          <div
            className="glass-card"
            style={{
              padding: '44px 24px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <Package size={36} color="var(--text-muted)" />
            <div style={{ fontWeight: 600, fontSize: 15 }}>{emptyLabel}</div>
            <p style={{ color: 'var(--text-secondary)', fontSize: 13, maxWidth: 420 }}>{tr("Vous pouvez télécharger du contenu en 1 clic depuis Modrinth ou CurseForge, ou importer vos propres fichiers")}{' '}
              <code className="mono">{folderType === 'mods' ? '.jar' : '.zip'}</code>.
            </p>
            <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
              <button
                className="btn btn-primary"
                onClick={() => onOpenExplorerFor(instance.id, categoryForExplorer)}
              >
                <Compass size={15} />{" " + tr("Parcourir Modrinth & CurseForge")}</button>
              <button className="btn btn-glass" onClick={() => handleImportLocal(folderType)}>
                <Upload size={15} />{" " + tr("Importer depuis le PC")}</button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filtered.map((item) => (
              <div
                key={item.fileName}
                className="glass-card"
                style={{
                  padding: '12px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 14,
                  opacity: item.enabled ? 1 : 0.55,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                  {item.iconUrl ? (
                    <img
                      src={item.iconUrl}
                      alt={item.title}
                      style={{ width: 38, height: 38, borderRadius: 9, objectFit: 'cover', flexShrink: 0 }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: 9,
                        background: 'rgba(255,255,255,0.07)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Box size={18} color="var(--accent-secondary)" />
                    </div>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 600, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.title}
                      </span>
                      {item.source !== 'local' && (
                        <span
                          className="glass-pill"
                          style={{
                            fontSize: 10,
                            padding: '1px 7px',
                            color: item.source === 'modrinth' ? 'var(--modrinth)' : 'var(--curseforge)',
                          }}
                        >
                          {item.source === 'modrinth' ? 'Modrinth' : 'CurseForge'}
                        </span>
                      )}
                      {!item.enabled && (
                        <span className="glass-pill" style={{ fontSize: 10, color: 'var(--warning)' }}>{tr("Désactivé")}</span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', gap: 10, marginTop: 2 }}>
                      <span>{tr("Par") + " "}{item.author}</span>
                      <span>•</span>
                      <span className="mono">{item.cleanFileName}</span>
                      <span>•</span>
                      <span>{formatSize(item.sizeBytes)}</span>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
                  <div
                    className={`glass-switch ${item.enabled ? 'checked' : ''}`}
                    onClick={() => handleToggleItem(folderType, item.fileName)}
                    title={item.enabled ? tr("Désactiver") : tr("Activer")}
                  >
                    <div className="glass-switch-thumb" />
                  </div>
                  <button
                    className="btn btn-danger"
                    style={{ padding: '7px 10px' }}
                    onClick={() => handleDeleteItem(folderType, item.fileName)}
                    title={tr("Supprimer ce fichier")}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Instance Header Banner */}
      <div
        className="glass-card instance-detail-header"
        style={{
          padding: 20,
          background: `linear-gradient(135deg, ${instance.accentColor || '#6366f1'}22 0%, rgba(15, 20, 34, 0.72) 100%)`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <div className="instance-detail-identity" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <button className="btn btn-glass" style={{ padding: '9px 11px' }} onClick={onBack}>
            <ArrowLeft size={16} />
          </button>
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 14,
              background: `${instance.accentColor || '#6366f1'}33`,
              border: `1px solid ${instance.accentColor || '#6366f1'}66`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Sparkles size={24} color={instance.accentColor || '#6366f1'} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h2 className="heading-font" style={{ fontSize: 21, fontWeight: 800 }}>
                {instance.name}
              </h2>
              <span className="glass-pill mono" style={{ color: 'var(--accent-secondary)' }}>
                MC {instance.mcVersion}
              </span>
              <span className="glass-pill" style={{ textTransform: 'uppercase' }}>
                {instance.loader} {instance.loaderVersion}
              </span>
              {instance.isInstalled ? (
                <span
                  className="glass-pill"
                  style={{ background: 'rgba(16, 185, 129, 0.2)', color: '#34d399', borderColor: 'rgba(16, 185, 129, 0.4)' }}
                >
                  <Check size={11} />{" " + tr("Prête à jouer")}</span>
              ) : (
                <span
                  className="glass-pill"
                  style={{ background: 'rgba(245, 158, 11, 0.18)', color: '#fbbf24', borderColor: 'rgba(245, 158, 11, 0.4)' }}
                >
                  {instance.playtimeMinutes > 0 ? (
                    <RefreshCw size={11} />
                  ) : (
                    <Download size={11} />
                  )}{' '}
                  {instance.playtimeMinutes > 0 ? tr("À réinstaller") : tr("À télécharger")}
                </span>
              )}
            </div>
            <p style={{ color: 'var(--text-secondary)', fontSize: 12.5, marginTop: 3 }}>
              {instance.description || tr("Instance personnalisée LuminaMC")}
            </p>
          </div>
        </div>

        <div className="instance-detail-actions" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            className="btn btn-glass"
            onClick={() => launcherBridge.openInstanceFolder(instance.id)}
            title={tr("Ouvrir le dossier de l'instance")}
          >
            <FolderOpen size={15} />{" " + tr("Dossier")}</button>

          {isRunning ? (
            <button className="btn btn-danger" style={{ padding: '11px 22px' }} onClick={() => onStop(instance.id)}>
              <Square size={15} fill="currentColor" />{" " + tr("Arrêter")}</button>
          ) : isInstalling ? (
            <button className="btn btn-glass" style={{ padding: '11px 22px' }}
              onClick={() => void launcherBridge.cancelInstanceInstall(instance.id)}>
              <Square size={15} />{' ' + tr('Annuler l’installation')}
            </button>
          ) : !instance.isInstalled ? (
            <button
              className="btn btn-primary"
              style={{ padding: '11px 22px', fontSize: 14 }}
              onClick={() => onInstall(instance.id)}
            >
              <Download size={16} />
              {instance.playtimeMinutes > 0 ? tr("Réinstaller l’instance") : tr("Télécharger l’instance")}
            </button>
          ) : (
            <>
              <button
                className="btn btn-glass"
                onClick={() => onInstall(instance.id)}
                title={tr("Relancer l’installation des fichiers manquants")}
              >
                <Download size={14} />{" " + tr("Retélécharger les fichiers manquants")}</button>
              <button
                className="btn-launch"
                style={{ padding: '10px 22px', fontSize: 14 }}
                onClick={() => onLaunch(instance.id)}
              >
                <Play size={16} fill="currentColor" />{" " + tr("Lancer le jeu")}</button>
            </>
          )}
        </div>
      </div>

      {(isInstalling || gameMessage) && (
        <div className="glass-card" style={{ padding: '10px 14px' }}>
          <p role="status">{gameMessage ? localizeAppMessage(gameMessage) : tr('Téléchargement...')}</p>
          {isInstalling && (
            <progress aria-label={tr('Progression de l’installation')} max={100}
              value={gamePercent ?? undefined} style={{ width: '100%', accentColor: 'var(--accent-primary)' }} />
          )}
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div className="segmented-tabs">
          <button
            className={`segmented-tab ${activeTab === 'mods' ? 'active' : ''}`}
            onClick={() => setActiveTab('mods')}
          >
            <Box size={14} /> {tr("Mods (")}{content.mods.length})
          </button>
          <button
            className={`segmented-tab ${activeTab === 'shaderpacks' ? 'active' : ''}`}
            onClick={() => setActiveTab('shaderpacks')}
          >
            <Sparkles size={14} /> {tr("Shaders (")}{content.shaderpacks.length})
          </button>
          <button
            className={`segmented-tab ${activeTab === 'resourcepacks' ? 'active' : ''}`}
            onClick={() => setActiveTab('resourcepacks')}
          >
            <Palette size={14} />{" " + tr("Packs de ressources (")}{content.resourcepacks.length})
          </button>
          <button
            className={`segmented-tab ${activeTab === 'datapacks' ? 'active' : ''}`}
            onClick={() => setActiveTab('datapacks')}
          >
            <Layers size={14} />{" " + tr("Packs de données (")}{content.datapacks.length})
          </button>
          <button
            className={`segmented-tab ${activeTab === 'worlds' ? 'active' : ''}`}
            onClick={() => setActiveTab('worlds')}
          >
            <Globe size={14} />{" " + tr("Mondes (")}{content.worlds.length})
          </button>
          <button
            className={`segmented-tab ${activeTab === 'screenshots' ? 'active' : ''}`}
            onClick={() => setActiveTab('screenshots')}
          >
            <ImageIcon size={14} />{" " + tr("Captures (")}{content.screenshots.length})
          </button>
          <button
            className={`segmented-tab ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <Settings size={14} />{" " + tr("Réglages Instance")}</button>
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'mods' &&
        renderContentList('mods', content.mods, 'mod', tr("Aucun mod installé dans cette instance"))}

      {activeTab === 'shaderpacks' &&
        renderContentList('shaderpacks', content.shaderpacks, 'shader', tr("Aucun pack de shaders installé"))}

      {activeTab === 'resourcepacks' &&
        renderContentList(
          'resourcepacks',
          content.resourcepacks,
          'resourcepack',
          tr("Aucun pack de textures (Resource Pack) installé")
        )}

      {activeTab === 'datapacks' &&
        renderContentList('datapacks', content.datapacks, 'datapack', tr("Aucun Datapack installé"))}

      {activeTab === 'worlds' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: 'var(--text-secondary)', fontSize: 13 }}>{tr("Mondes sauvegardés dans") + " "}<code className="mono">saves/</code>
            </span>
            <button
              className="btn btn-glass"
              onClick={() => launcherBridge.openInstanceFolder(instance.id, 'saves')}
            >
              <FolderOpen size={14} />{" " + tr("Ouvrir le dossier saves")}</button>
          </div>
          {content.worlds.length === 0 ? (
            <div className="glass-card" style={{ padding: 40, textAlign: 'center', color: 'var(--text-secondary)' }}>{tr("Aucun monde solo trouvé pour le moment. Lancez l’instance pour créer votre premier monde !")}</div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))', gap: 12 }}>
              {content.worlds.map((w) => (
                <div key={w.name} className="glass-card" style={{ padding: 14, display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div
                    style={{
                      width: 46,
                      height: 46,
                      borderRadius: 10,
                      background: 'rgba(255,255,255,0.06)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden',
                    }}
                  >
                    {w.iconDataUrl ? (
                      <img src={w.iconDataUrl} alt={w.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <Globe size={22} color="var(--accent-secondary)" />
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{w.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {w.datapacksCount}{" " + tr("pack(s) de données •") + " "}{new Date(w.modifiedAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'screenshots' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: 'var(--text-secondary)', fontSize: 13 }}>{tr("Captures d’écran prises en jeu (F2)")}</span>
            <button
              className="btn btn-glass"
              onClick={() => launcherBridge.openInstanceFolder(instance.id, 'screenshots')}
            >
              <FolderOpen size={14} />{" " + tr("Ouvrir le dossier screenshots")}</button>
          </div>
          {content.screenshots.length === 0 ? (
            <div className="glass-card" style={{ padding: 40, textAlign: 'center', color: 'var(--text-secondary)' }}>{tr("Aucune capture d’écran enregistrée dans cette instance (appuyez sur F2 en jeu).")}</div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 240px), 1fr))', gap: 14 }}>
              {content.screenshots.map((shot) => (
                <div key={shot.fileName} className="glass-card" style={{ overflow: 'hidden' }}>
                  <img
                    src={shot.dataUrl}
                    alt={shot.fileName}
                    style={{ width: '100%', height: 140, objectFit: 'cover', display: 'block' }}
                  />
                  <div style={{ padding: '8px 12px', fontSize: 11.5, color: 'var(--text-secondary)' }} className="mono">
                    {shot.fileName}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="glass-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="player-panel"><strong>{tr('État de préparation')}</strong><p>{readinessMessage(instance)}</p></div>
          <InstanceTags key={instance.id} instance={instance} onUpdated={onInstancesUpdated} />
          <SnapshotManager instance={instance} onUpdated={onInstancesUpdated} />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <h3 className="heading-font" style={{ fontSize: 16.5, fontWeight: 700 }}>{tr("Configuration dédiée de l’instance")}</h3>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{tr("Personnalisez la version Minecraft, le Modloader, la RAM, Java et les arguments JVM de cette instance.")}</p>
            </div>
            {savedToast && (
              <span className="glass-pill" style={{ background: 'rgba(16, 185, 129, 0.2)', color: '#34d399' }}>{tr("✓ Réglages sauvegardés")}</span>
            )}
          </div>

          <div className="responsive-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>{tr("Nom de l’instance")}</label>
              <input className="glass-input" value={editName} onChange={(e) => setEditName(e.target.value)} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                {tr("Description")}
              </label>
              <input className="glass-input" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
            </div>
          </div>

          {/* Version & Loader */}
          <div className="responsive-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 14 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>{tr("Version Minecraft")}</label>
              <CustomSelect
                className="glass-select mono"
                value={editMcVersion}
                onChange={(e) => setEditMcVersion(e.target.value)}
              >
                {!mcVersions.slice(0, 100).some((version) => version.id === editMcVersion) && <option value={editMcVersion}>{editMcVersion}</option>}
                {mcVersions.slice(0, 100).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id} ({v.type})
                  </option>
                ))}
              </CustomSelect>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>{tr("Modloader")}</label>
              <CustomSelect
                className="glass-select"
                value={editLoader}
                onChange={(e) => setEditLoader(e.target.value as ModLoader)}
              >
                <option value="vanilla">{tr("Vanilla (Officiel)")}</option>
                <option value="fabric">Fabric</option>
                <option value="neoforge">NeoForge</option>
                <option value="forge">Forge</option>
                <option value="quilt">Quilt</option>
              </CustomSelect>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>{tr("Version du Loader")}</label>
              <CustomSelect
                className="glass-select mono"
                value={editLoaderVersion}
                onChange={(e) => setEditLoaderVersion(e.target.value)}
                disabled={editLoader === 'vanilla'}
              >
                {editLoader === 'vanilla' ? (
                  <option value="">{tr("Aucune (Vanilla)")}</option>
                ) : (
                  loaderVersions.map((lv) => (
                    <option key={lv.version} value={lv.version}>
                      {lv.version}
                    </option>
                  ))
                )}
              </CustomSelect>
            </div>
          </div>

          {/* RAM Allocation */}
          <div className="responsive-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div className="glass-card" style={{ padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>{tr("RAM Minimale (-Xms)")}</span>
                <span className="mono" style={{ color: 'var(--accent-secondary)', fontSize: 12.5 }}>
                  {editMinRam}{" " + tr("Mo")}</span>
              </div>
              <input
                type="range"
                min={1024}
                max={8192}
                step={512}
                value={editMinRam}
                onChange={(e) => setEditMinRam(Number(e.target.value))}
                style={{ width: '100%', accentColor: 'var(--accent-primary)' }}
              />
            </div>

            <div className="glass-card" style={{ padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>{tr("RAM Maximale (-Xmx)")}</span>
                <span className="mono" style={{ color: 'var(--accent-secondary)', fontSize: 12.5 }}>
                  {editMaxRam}{" " + tr("Mo (")}{(editMaxRam / 1024).toFixed(1)}{" " + tr("Go)")}</span>
              </div>
              <input
                type="range"
                min={2048}
                max={16384}
                step={512}
                value={editMaxRam}
                onChange={(e) => setEditMaxRam(Number(e.target.value))}
                style={{ width: '100%', accentColor: 'var(--accent-primary)' }}
              />
            </div>
          </div>

          {/* Resolution & Fullscreen */}
          <div className="responsive-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 14, alignItems: 'end' }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>{tr("Largeur fenêtre (px)")}</label>
              <input
                type="number"
                className="glass-input mono"
                value={editWidth}
                onChange={(e) => setEditWidth(Number(e.target.value))}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>{tr("Hauteur fenêtre (px)")}</label>
              <input
                type="number"
                className="glass-input mono"
                value={editHeight}
                onChange={(e) => setEditHeight(Number(e.target.value))}
              />
            </div>
            <div className="glass-card" style={{ padding: '9px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 13, fontWeight: 500 }}>{tr("Plein écran au lancement")}</span>
              <div
                className={`glass-switch ${editFullscreen ? 'checked' : ''}`}
                onClick={() => setEditFullscreen(!editFullscreen)}
              >
                <div className="glass-switch-thumb" />
              </div>
            </div>
          </div>

          {/* Java Path & JVM Args */}
          <div className="responsive-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>{tr("Exécutable Java personnalisé (laisser vide = détection auto)")}</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="glass-input mono"
                  placeholder={tr("Auto (Java 8 / 17 / 21 selon version MC)")}
                  value={editJavaPath}
                  onChange={(e) => setEditJavaPath(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-glass"
                  onClick={async () => {
                    const p = await launcherBridge.selectFile({
                      title: 'Choisir java.exe ou javaw.exe',
                      filters: [{ name: 'Java Executable', extensions: ['exe'] }],
                    });
                    if (p) setEditJavaPath(p);
                  }}
                >{tr("Parcourir")}</button>
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>{tr("Arguments JVM additionnels")}</label>
              <input
                className="glass-input mono"
                value={editJvmArgs}
                onChange={(e) => setEditJvmArgs(e.target.value)}
              />
            </div>
          </div>

          {/* Footer actions */}
          <div className="instance-settings-actions" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8, borderTop: '1px solid var(--glass-border)' }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <RepairInstanceControl instanceId={instance.id} disabled={isRunning || isInstalling || backingUp}
                onRepaired={() => void launcherBridge.getInitialData().then(({ instances }) => onInstancesUpdated(instances))} />
              <button type="button" className="btn btn-glass" onClick={handleBackup} disabled={backingUp}>
                <Save size={14} /> {backingUp ? tr("Sauvegarde…") : tr("Sauvegarder")}
              </button>
              <button type="button" className="btn btn-glass" onClick={handleDuplicate}>
                <Copy size={14} />{" " + tr("Dupliquer l’instance")}</button>
              <button type="button" className="btn btn-danger" aria-pressed={holdingDelete}
                onPointerDown={(event) => { if (event.button !== 0 || deleteHoldTimer.current) return; setHoldingDelete(true); deleteHoldTimer.current = setTimeout(() => { deleteHoldTimer.current = null; setHoldingDelete(false); setConfirmDelete(true); }, 3000); }}
                onPointerUp={cancelDeleteHold} onPointerLeave={cancelDeleteHold} onPointerCancel={cancelDeleteHold} onBlur={cancelDeleteHold}
                onKeyDown={(event) => { if ((event.key === ' ' || event.key === 'Enter') && !event.repeat && !deleteHoldTimer.current) { event.preventDefault(); setHoldingDelete(true); deleteHoldTimer.current = setTimeout(() => { deleteHoldTimer.current = null; setHoldingDelete(false); setConfirmDelete(true); }, 3000); } }}
                onKeyUp={(event) => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); cancelDeleteHold(); } }}>
                <Trash2 size={14} /> {tr("Maintenir 3 secondes pour supprimer l’instance")}</button>
            </div>
            <button type="submit" className="btn btn-primary" disabled={savingSettings}>
              <Save size={15} /> {savingSettings ? tr("Enregistrement...") : tr("Enregistrer les réglages")}
            </button>
          </div>
          {backupMessage && <p role="status" className="selectable" style={{ color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>{localizeAppMessage(backupMessage)}</p>}
          {saveError && <p role="alert">{saveError}</p>}
        </form>
      )}
      {confirmDelete && <ConfirmDialog title={tr("Supprimer l’instance")} message={tr("Supprimer définitivement l’instance \"{0}\" et tous ses fichiers ?", instance.name)} confirmLabel={tr("Supprimer")} danger onCancel={() => setConfirmDelete(false)} onConfirm={() => void handleDeleteInstance()} />}
      {confirmVersionChange && <ConfirmDialog title={tr('Changer la configuration de jeu ?')}
        message={autoBackupsEnabled ? tr('Une sauvegarde automatique sera créée avant le changement. Les mods peuvent devenir incompatibles.') : tr('Une nouvelle version ou un autre modloader peut rendre les mods incompatibles. Sauvegardez votre instance avant de continuer si nécessaire.')}
        confirmLabel={tr('Continuer')} onCancel={() => setConfirmVersionChange(false)} onConfirm={() => void saveSettings()} />}
    </div>
  );
};
