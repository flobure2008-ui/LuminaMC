import { localizeAppMessage, tr } from '../i18n';
import React, { useState } from 'react';
import {
  Check,
  Shirt,
  Clapperboard,
  Box,
  PersonStanding,
  Footprints,
  Zap,
  Plane,
  FolderOpen,
  Eye,
  Plus,
  RotateCw,
  Search,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { Account, WardrobeSkin } from '../types/launcher';
import { SkinAnimationType, SkinViewer3D } from './SkinViewer3D';
import { launcherBridge } from '../services/bridge';

interface SkinManagerViewProps {
  activeAccount: Account | null;
  wardrobe: WardrobeSkin[];
  onWardrobeUpdated: (list: WardrobeSkin[]) => void;
  onAccountSkinUpdated: (accounts: Account[], activeId: string) => void;
}

export const SkinManagerView: React.FC<SkinManagerViewProps> = ({
  activeAccount,
  wardrobe,
  onWardrobeUpdated,
  onAccountSkinUpdated,
}) => {
  const [previewSkinUrl, setPreviewSkinUrl] = useState<string>(
    activeAccount?.skinUrl ||
      'https://textures.minecraft.net/texture/31f477eb1a7beee631c2ca64d06f8f68fa93a3386d04452ab27f43acdf1b60cb'
  );
  const [previewCapeUrl, setPreviewCapeUrl] = useState<string | null>(null);
  const [variant, setVariant] = useState<'classic' | 'slim'>(activeAccount?.skinVariant || 'classic');
  const [skinName, setSkinName] = useState<string>(activeAccount?.username || tr("Skin Actif"));

  const [animation, setAnimation] = useState<SkinAnimationType>('idle');
  const [autoRotate, setAutoRotate] = useState<boolean>(true);
  const [showOuterLayer, setShowOuterLayer] = useState<boolean>(true);

  const [playerQuery, setPlayerQuery] = useState('');
  const [importTab, setImportTab] = useState<'file' | 'search'>('file');
  const [fetchingPlayer, setFetchingPlayer] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [applying, setApplying] = useState(false);

  const showToast = (type: 'success' | 'error', text: string) => {
    setStatusMessage({ type, text });
    setTimeout(() => setStatusMessage(null), 3500);
  };

  const handleFetchPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!playerQuery.trim()) return;
    setFetchingPlayer(true);
    try {
      const res = await launcherBridge.fetchPlayerSkin(playerQuery.trim());
      setPreviewSkinUrl(res.skinUrl);
      setPreviewCapeUrl(res.capeUrl || null);
      setVariant(res.variant || 'classic');
      setSkinName(tr("Skin de {0}", res.username));
      showToast('success', `Skin de ${res.username} chargé en 3D !`);
    } catch (err: any) {
      showToast('error', err.message || 'Impossible de récupérer ce joueur.');
    } finally {
      setFetchingPlayer(false);
    }
  };

  const handleImportPng = async () => {
    try {
      if (!window.luminaAPI) { showToast('error', tr("L’import de fichiers est disponible dans l’application de bureau.")); return; }
      const res = await launcherBridge.importSkinFile();
      if (res) {
        setPreviewSkinUrl(res.skinUrl);
        setPreviewCapeUrl(null);
        setSkinName(res.name || tr("Skin Importé"));
        showToast('success', tr("Skin chargé. Choisissez son modèle, puis ajoutez-le à la garde-robe."));
      }
    } catch (err: any) { showToast('error', err.message || tr("Impossible d’importer ce skin.")); }

  };

  const handleSaveWardrobe = async () => {
    try {
    const list = await launcherBridge.saveSkinToWardrobe({
      name: skinName || tr("Skin Personnalisé"),
      variant,
      skinUrl: previewSkinUrl,
      capeUrl: previewCapeUrl,
    });
    onWardrobeUpdated(list);
    showToast('success', 'Ajouté à votre Garde-Robe !');
    } catch (err: any) { showToast('error', err.message || tr("Impossible d’enregistrer ce skin.")); }
  };

  const handleApplyToAccount = async () => {
    if (!activeAccount) {
      showToast('error', 'Veuillez sélectionner un compte actif.');
      return;
    }
    setApplying(true);
    try {
      const res = await launcherBridge.applySkin({
        skinUrl: previewSkinUrl,
        variant,
      });
      onAccountSkinUpdated(res.accounts, res.activeAccountId);
      showToast(
        'success',
        activeAccount.type === 'microsoft'
          ? (res.synced ? tr("Skin synchronisé avec le compte Microsoft.") : tr("Skin enregistré localement. La synchronisation Microsoft n’a pas été effectuée."))
          : tr("Skin enregistré sur le profil local.")
      );
    } catch (err: any) {
      showToast('error', err.message || 'Erreur lors de l’application du skin.');
    } finally {
      setApplying(false);
    }
  };

  const handleDeleteWardrobe = async (id: string) => {
    const list = await launcherBridge.deleteSkinFromWardrobe(id);
    onWardrobeUpdated(list);
  };

  return (
    <div className="skin-studio">
      <header className="skin-studio-header"><Shirt className="skin-studio-heading-icon" size={34} aria-hidden="true" /><div><h1 className="heading-font">{tr("Skins & garde-robe")}</h1><p>{tr("Personnalisez votre skin Minecraft et gérez votre garde-robe.")}</p></div></header>
      <div className="skin-studio-grid">
      {/* Left Column: 3D Interactive Stage */}
      <div
        className="glass-card skin-studio-viewer"
        style={{
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 16,
          position: 'relative',
          background:
            'radial-gradient(circle at 50% 35%, rgba(99, 102, 241, 0.2) 0%, rgba(14, 19, 32, 0.72) 75%)',
        }}
      >
        <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{skinName}</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{tr("Modèle :") + " "}{variant === 'slim' ? 'Slim (Alex 3px)' : 'Classic (Steve 4px)'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className={`btn ${autoRotate ? 'btn-primary' : 'btn-glass'}`}
              style={{ padding: 7 }}
              onClick={() => setAutoRotate(!autoRotate)}
              title={tr("Rotation automatique")}
            >
              <RotateCw size={14} />
            </button>
            <button
              className={`btn ${showOuterLayer ? 'btn-primary' : 'btn-glass'}`}
              style={{ padding: 7 }}
              onClick={() => setShowOuterLayer(!showOuterLayer)}
              title={tr("Afficher/Masquer la seconde couche (Chapeau / Veste)")}
            >
              <Eye size={14} />
            </button>
          </div>
        </div>

        {/* 3D WebGL Viewer */}
        <div className="skin-studio-stage" style={{ backgroundImage: "url(./skin-studio-background.png)" }}><SkinViewer3D
          skinUrl={previewSkinUrl}
          capeUrl={previewCapeUrl}
          variant={variant}
          animation={animation}
          showOuterLayer={showOuterLayer}
          autoRotate={autoRotate}
          width={310}
          height={375}
        /></div>

        <div className="skin-studio-controls"><h2><Clapperboard size={23} aria-hidden="true" />{tr("Animation")}</h2>
        {/* Animation Selector */}
        <div className="segmented-tabs" style={{ width: '100%', justifyContent: 'center' }}>
          {(
            [
              ['idle', tr("Repos"), PersonStanding],
              ['walk', tr("Marche"), Footprints],
              ['run', tr("Course"), Zap],
              ['fly', tr("Vol"), Plane],
              ['none', tr("Statique"), Box],
            ] as const
          ).map(([animKey, label, Icon]) => (
            <button
              key={animKey}
              type="button"
              aria-pressed={animation === animKey}
              className={`segmented-tab ${animation === animKey ? 'active' : ''}`}
              style={{ flex: 1, justifyContent: 'center', padding: '6px 8px' }}
              onClick={() => setAnimation(animKey)}
            >
              <Icon size={18} aria-hidden="true" />{label}
            </button>
          ))}
        </div>

        <h2 className="skin-model-heading"><Box size={23} aria-hidden="true" />{tr("Modèle")}</h2>
        {/* Model Variant Toggle */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, width: '100%' }}>
          <button
            type="button"
            className={`btn ${variant === 'classic' ? 'btn-primary' : 'btn-glass'}`}
            onClick={() => setVariant('classic')}
          ><PersonStanding size={19} aria-hidden="true" />{tr("Classique")}</button>
          <button
            type="button"
            className={`btn ${variant === 'slim' ? 'btn-primary' : 'btn-glass'}`}
            onClick={() => setVariant('slim')}
          ><PersonStanding size={19} aria-hidden="true" />{tr("Slim")}</button>
        </div>

        {/* Apply & Save Buttons */}
        <div style={{ display: 'flex', gap: 10, width: '100%' }}>
          <button
            className="btn btn-primary"
            style={{ flex: 1, padding: '11px 16px' }}
            disabled={applying}
            onClick={handleApplyToAccount}
          >
            <Check size={15} /> {applying ? tr("Application...") : tr("Équiper sur mon compte")}
          </button>
          <button
            className="btn btn-glass"
            style={{ padding: '11px 14px' }}
            onClick={handleSaveWardrobe}
            title={tr("Sauvegarder dans la Garde-Robe")}
          >
            <Plus size={16} />{" " + tr("Ajouter à la garde-robe")}</button>
        </div>
        </div>
      </div>

      {/* Right Column: Import, Lookup & Wardrobe Collection */}
      <div className="skin-studio-content">
        {statusMessage && (
          <div
            className="glass-card"
            style={{
              padding: '12px 16px',
              borderColor:
                statusMessage.type === 'success' ? 'rgba(16, 185, 129, 0.4)' : 'rgba(244, 63, 94, 0.4)',
              background:
                statusMessage.type === 'success' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(244, 63, 94, 0.14)',
              color: statusMessage.type === 'success' ? '#34d399' : '#fda4af',
              fontSize: 13,
              fontWeight: 500,
            }}
          >
            {localizeAppMessage(statusMessage.text)}
          </div>
        )}

        {/* Import / Lookup Card */}
        <div className="glass-card skin-studio-import" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="skin-import-tabs" role="group" aria-label={tr("Importer un skin")}><button type="button" aria-pressed={importTab === 'file'} onClick={() => setImportTab('file')}><Upload size={16} />{tr("Importer un skin (PNG)")}</button><button type="button" aria-pressed={importTab === 'search'} onClick={() => setImportTab('search')}><Search size={16} />{tr("Rechercher un pseudo")}</button></div>
          {importTab === 'file' && <div className="skin-import-drop"><Upload size={24} /><strong>{tr("Importer un fichier PNG")}</strong><p>{tr("Skin Minecraft 64 × 64 ou 64 × 32, jusqu’à 1 Mo.")}</p><button className="btn btn-glass" type="button" onClick={handleImportPng}><FolderOpen size={16} />{tr("Choisir un fichier PNG")}</button></div>}
          {importTab === 'search' && <>

          <form className="skin-studio-search" onSubmit={handleFetchPlayer}>
            <div style={{ position: 'relative', flex: 1 }}>
              <Search
                size={15}
                style={{
                  position: 'absolute',
                  left: 13,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                }}
              />
              <input
                className="glass-input"
                aria-label={tr("Pseudo Minecraft")}
                style={{ paddingLeft: 38 }}
                placeholder={tr("Entrer un pseudo Minecraft (ex: Notch, Philza, Grian...)")}
                value={playerQuery}
                onChange={(e) => setPlayerQuery(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-glass" disabled={fetchingPlayer}>
              <User size={15} /> {fetchingPlayer ? tr("Recherche...") : tr("Charger le Skin")}
            </button>
          </form></>}
        </div>

        {/* Wardrobe Collection */}
        <div className="glass-card skin-studio-wardrobe" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <h3 className="heading-font skin-wardrobe-heading"><Shirt size={22} aria-hidden="true" />{tr("Ma garde-robe")} <span>{tr("Skins enregistrés : {0}", wardrobe.length)}</span></h3>
            </div>
          </div>

          {wardrobe.length === 0 && <p className="skin-wardrobe-empty">{tr("Votre garde-robe est vide. Importez ou recherchez un skin, puis enregistrez-le ici.")}</p>}
          <div className="skin-wardrobe-grid">
            {wardrobe.map((item) => {
              const isSelected = previewSkinUrl === item.skinUrl;
              return (
                <div
                  key={item.id}
                  className="glass-card glass-card-interactive skin-wardrobe-card"
                  style={{
                    padding: 14,
                    cursor: 'pointer',
                    borderColor: isSelected ? 'var(--accent-primary)' : undefined,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                  data-selected={isSelected ? 'true' : 'false'}
                  onClick={() => {
                    setPreviewSkinUrl(item.skinUrl);
                    setPreviewCapeUrl(item.capeUrl || null);
                    setVariant(item.variant);
                    setSkinName(item.name);
                  }}
                >
                  <div className="skin-wardrobe-portrait">{isSelected && <Check className="skin-wardrobe-selected" size={18} aria-label={tr("Sélectionné")} />}<SkinViewer3D skinUrl={item.skinUrl} capeUrl={item.capeUrl || null} variant={item.variant} animation="none" width={130} height={180} /><strong>{item.name}</strong><span>{item.variant === 'slim' ? 'Slim (3px)' : 'Classic (4px)'}</span></div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-glass"
                      style={{ flex: 1, padding: '6px 10px', fontSize: 12 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPreviewSkinUrl(item.skinUrl);
                        setPreviewCapeUrl(item.capeUrl || null);
                        setVariant(item.variant);
                        setSkinName(item.name);
                      }}
                    >{tr("Prévisualiser 3D")}</button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      style={{ padding: '6px 8px' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteWardrobe(item.id);
                      }}
                      title={tr("Supprimer de la garde-robe")}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      </div>
    </div>
  );
};
