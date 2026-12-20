import { LanguageFlag } from './LanguageFlag';
import { GlassTintPicker } from './GlassTintPicker';
import { CustomSelect } from './CustomSelect';
import { localizeAppMessage, tr, useLocale } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Coffee,
  Cpu,
  ArrowDownToLine,
  Download,
  FolderOpen,
  Key,
  Palette,
  RefreshCw,
  Save,
  Sparkles,
  Layers,
  Play,
  Settings,
  Accessibility,
} from 'lucide-react';
import { JavaProgressEvent, JavaRuntimeInfo, LauncherSettings } from '../types/launcher';
import { useAppUpdates } from '../AppUpdates';
import { languageCodes, languageName, normalizeLanguage } from '../languages';
import { launcherBridge } from '../services/bridge';
import { ConfirmDialog } from './ConfirmDialog';

interface SettingsViewProps {
  initialSection?: 'java' | 'appearance';
  settings: LauncherSettings;
  javaProgress: JavaProgressEvent | null;
  onSettingsUpdated: (s: LauncherSettings) => void;
}

const ACCENT_THEMES: { id: LauncherSettings['themeAccent']; label: string; color: string }[] = [
  { id: 'indigo', label: 'Indigo Aether', color: '#6366f1' },
  { id: 'cyan', label: 'Cyan Glacial', color: '#06b6d4' },
  { id: 'emerald', label: 'Émeraude Pur', color: '#10b981' },
  { id: 'violet', label: 'Violet Cristal', color: '#8b5cf6' },
  { id: 'rose', label: 'Rose Néon', color: '#f43f5e' },
];

const ANIMATION_STYLES: { id: NonNullable<LauncherSettings['animationStyle']>; label: string }[] = [
  { id: 'glass', label: 'Verre fluide' }, { id: 'fade', label: 'Fondu' },
  { id: 'rise', label: 'Élévation' }, { id: 'slide', label: 'Glissement' },
  { id: 'scale', label: 'Zoom doux' }, { id: 'soft', label: 'Léger' },
  { id: 'spring', label: 'Ressort' }, { id: 'drift', label: 'Dérive' },
  { id: 'reveal', label: 'Révélation' }, { id: 'swift', label: 'Rapide' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  javaProgress,
  onSettingsUpdated,
  initialSection = 'appearance',
}) => {
  const { language, setLanguage, saveError } = useLocale();
  const [section, setSection] = useState<'general' | 'appearance' | 'animations' | 'accessibility' | 'java'>(initialSection);
  const [form, setForm] = useState<LauncherSettings>(settings);
  const [totalMemoryMb, setTotalMemoryMb] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    void launcherBridge.getTotalMemoryMb().then(mb => { if (active) setTotalMemoryMb(mb); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const [appearanceDraft, setAppearanceDraft] = useState(settings);
  const [appearanceError, setAppearanceError] = useState(false);
  const [applyingAppearance, setApplyingAppearance] = useState(false);
  const [javaRuntimes, setJavaRuntimes] = useState<JavaRuntimeInfo[]>([]);
  const [detectingJava, setDetectingJava] = useState(false);
  const [installingMajor, setInstallingMajor] = useState<number | null>(null);
  const [savedToast, setSavedToast] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [animationMenuOpen, setAnimationMenuOpen] = useState(false);
  const animationMenuRef = useRef<HTMLDivElement>(null);
  const animationTriggerRef = useRef<HTMLButtonElement>(null);
  const animationOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const {
    updateInfo, checkingUpdates, updateError, confirmDownload, downloadingUpdate,
    downloadPercent, downloadComplete, setConfirmDownload, handleCheckForUpdates, handleDownloadUpdate,
  } = useAppUpdates();

  useEffect(() => {
    setForm(settings);
    setAppearanceDraft(settings);
  }, [settings]);

  useEffect(() => {
    if (!animationMenuOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!animationMenuRef.current?.contains(event.target as Node)) setAnimationMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutside);
    return () => document.removeEventListener('pointerdown', closeOnOutside);
  }, [animationMenuOpen]);

  useEffect(() => {
    if (section !== 'animations' || form.animationsEnabled === false) setAnimationMenuOpen(false);
  }, [section, form.animationsEnabled]);

  const appearanceKeys = ['interfaceStyle', 'themeAccent', 'glassBlur', 'glassOpacity', 'glassTint'] as const;
  const appearanceChanged = appearanceKeys.some((key) => appearanceDraft[key] !== settings[key]);
  const updateAppearance = (patch: Partial<LauncherSettings>) => {
    setAppearanceError(false);
    setAppearanceDraft((current) => ({ ...current, ...patch }));
  };
  const applyAppearance = async () => {
    setApplyingAppearance(true);
    setAppearanceError(false);
    try {
      const saved = await launcherBridge.saveSettings({
        interfaceStyle: appearanceDraft.interfaceStyle, themeAccent: appearanceDraft.themeAccent,
        glassBlur: appearanceDraft.glassBlur, glassOpacity: appearanceDraft.glassOpacity,
        glassTint: appearanceDraft.glassTint,
      });
      onSettingsUpdated(saved);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2200);
    } catch {
      setAppearanceError(true);
    } finally {
      setApplyingAppearance(false);
    }
  };

  const handleDetectJava = async () => {
    setDetectingJava(true);
    try {
      const list = await launcherBridge.detectJava();
      setJavaRuntimes(list || []);
    } finally {
      setDetectingJava(false);
    }
  };

  useEffect(() => {
    handleDetectJava();
  }, []);

  const handleInstallJava = async (major: number) => {
    setInstallingMajor(major);
    try {
      const list = await launcherBridge.installJava(major);
      setJavaRuntimes(list || []);
    } finally {
      setInstallingMajor(null);
    }
  };

  const handleSave = async (e?: React.FormEvent, override?: Partial<LauncherSettings>) => {
    if (e) e.preventDefault();
    const next = { ...form, ...(override || {}) };
    setForm(next);
    // The locale selector persists independently of the rest of the form.
    const { language: _language, ...settingsToSave } = next;
    const saved = await launcherBridge.saveSettings(settingsToSave);
    onSettingsUpdated(saved);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2200);
  };

  const resetAppearance = async () => {
    setConfirmReset(false);
    const defaults: Partial<LauncherSettings> = {
      interfaceStyle: 'classic', themeAccent: 'indigo', glassBlur: 24,
      glassOpacity: 77, glassTint: '#0f1420', animationsEnabled: true,
      animationStyle: 'rise', animationSpeed: 1, backgroundStyle: 'aurora',
      interfaceScale: 100, interfaceDensity: 'comfortable', highContrast: false,
    };
    const saved = await launcherBridge.saveSettings(defaults);
    setForm((current) => ({ ...current, ...defaults }));
    onSettingsUpdated(saved);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2200);
  };

  return (
    <div className="settings-layout">
      {confirmReset && <ConfirmDialog title={tr("Rétablir l’apparence par défaut")} message={tr("Rétablir l’apparence par défaut ? Les couleurs, le style, le verre et les animations personnalisés seront remplacés. Les autres paramètres ne seront pas modifiés.")} confirmLabel={tr("Rétablir")} danger holdToUnlock onCancel={() => setConfirmReset(false)} onConfirm={() => void resetAppearance()} />}
      <div className="settings-overview"><h1 className="settings-title heading-font">{tr("Paramètres")}</h1><p className="settings-subtitle">{tr("Personnalisez votre expérience LuminaMC")}</p></div>
      <nav className="settings-tabs" aria-label={tr("Sections des paramètres")}>
        {([['general', tr("Général"), Settings], ['appearance', tr("Apparence"), Palette], ['animations', tr("Animations"), Play], ['accessibility', tr("Accessibilité"), Accessibility], ['java', tr("Java & mises à jour"), Coffee]] as const).map(([id, label, Icon]) => (
          <button key={id} type="button" className={`settings-tab ${section === id ? 'active' : ''}`} aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}><Icon size={17} aria-hidden="true" />{label}</button>
        ))}
      </nav>
      <div className="settings-panel" hidden={section !== 'java'}>
      <section className="glass-card" aria-labelledby="app-update-heading" style={{ padding: 22, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Download size={20} color="var(--accent-secondary)" />
          <div>
            <h3 id="app-update-heading" className="heading-font" style={{ fontSize: 17, fontWeight: 700 }}>{tr("Mise à jour de LuminaMC")}</h3>
            <p aria-live="polite" style={{ fontSize: 12.5, color: updateError ? '#f87171' : 'var(--text-secondary)', marginTop: 3 }}>
              {(updateError && localizeAppMessage(updateError)) || (downloadComplete ? tr("Téléchargement terminé. Le fichier a été vérifié.") : downloadingUpdate ? tr("Téléchargement en cours{0}", downloadPercent === null ? '…' : ` : ${downloadPercent} %`) : confirmDownload ? tr("Télécharger la version {0} ?", updateInfo?.latestVersion) : updateInfo?.status === 'update-available'
                ? tr("Version {0} disponible (version actuelle : {1}).", updateInfo.latestVersion, updateInfo.currentVersion)
                : updateInfo?.status === 'up-to-date'
                ? tr("Aucune mise à jour trouvée. LuminaMC est à jour ({0}).", updateInfo.currentVersion)
                : updateInfo?.status === 'unavailable'
                ? tr("Aucune version stable avec installateur Windows n’a été trouvée sur GitHub.")
                : updateInfo?.status === 'unsupported'
                ? tr("La vérification des mises à jour est disponible dans l’application de bureau.")
                : tr("Vérifiez les versions stables publiées sur GitHub."))}
            </p>
          </div>
        </div>
        {downloadingUpdate ? <button type="button" className="btn btn-glass" onClick={() => launcherBridge.cancelUpdateDownload()}>{tr("Annuler le téléchargement")}</button> : confirmDownload ? <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-glass" onClick={() => setConfirmDownload(false)}>{tr("Plus tard")}</button>
          <button type="button" className="btn btn-primary" onClick={handleDownloadUpdate}>{tr("Télécharger")}</button>
        </div> : downloadComplete ? <button type="button" className="btn btn-glass" onClick={() => launcherBridge.showDownloadedUpdate()}><FolderOpen size={14} />{" " + tr("Ouvrir le dossier")}</button> : <button
          type="button"
          className="btn btn-glass"
          onClick={handleCheckForUpdates}
          disabled={checkingUpdates || downloadingUpdate}
          aria-busy={checkingUpdates || downloadingUpdate}
          style={updateInfo?.status === 'update-available' || updateInfo?.status === 'up-to-date'
            ? { color: '#34d399', borderColor: 'rgba(52, 211, 153, 0.42)', background: 'rgba(16, 185, 129, 0.12)' }
            : undefined}
        >
          {checkingUpdates || downloadingUpdate ? <RefreshCw size={14} className="update-spinner" />
            : updateInfo?.status === 'update-available' ? <ArrowDownToLine size={14} className="update-result-icon" />
            : updateInfo?.status === 'up-to-date' ? <CheckCircle2 size={14} className="update-result-icon" />
            : updateError ? <RefreshCw size={14} />
            : <RefreshCw size={14} />}
          {downloadingUpdate ? downloadPercent === null ? tr("Téléchargement…") : `${downloadPercent} %` : checkingUpdates ? tr("Vérification…")
            : updateError ? tr("Réessayer")
            : updateInfo?.status === 'update-available' ? tr("Télécharger la mise à jour")
            : updateInfo?.status === 'up-to-date' ? tr("Vérifier à nouveau")
            : tr("Rechercher une mise à jour")}
        </button>}
        {downloadingUpdate && downloadPercent !== null && <progress aria-label={tr("Téléchargement de la mise à jour")} value={downloadPercent} max={100} style={{ width: '100%', accentColor: 'var(--accent-primary)' }} />}
      </section>

      </div>
      <div className="settings-panel personalisation-panel" hidden={section !== 'appearance' && section !== 'animations'} data-settings-section={section}>
      <div className="personalisation-layout">
      <div className="personalisation-content">
      <header className="personalisation-header"><h2 className="heading-font">{section === 'animations' ? tr("Animations") : tr("Apparence")}</h2><p>{section === 'animations' ? tr("Configurez les mouvements de l’interface.") : tr("Personnalisez le style, les couleurs et les animations du lanceur.")}</p><button type="button" className="btn btn-danger appearance-reset" onClick={() => setConfirmReset(true)}><RefreshCw size={14} />{tr("Rétablir l’apparence par défaut")}</button></header>
      <section className="personalisation-section appearance-only" aria-label={tr("Thèmes prédéfinis")}>
        <h3>{tr("Thèmes prédéfinis")}</h3>
        <div className="preset-options">
          {([
            ['Verre sombre', { interfaceStyle: 'classic', themeAccent: 'indigo', glassTint: '#0f1420', glassOpacity: 77, glassBlur: 24 }],
            ['Minimal', { interfaceStyle: 'refined', themeAccent: 'cyan', glassTint: '#141923', glassOpacity: 95, glassBlur: 12 }],
            ['Minecraft vert', { interfaceStyle: 'modrinth', themeAccent: 'emerald', glassTint: '#102019', glassOpacity: 90, glassBlur: 18 }],
          ] as const).map(([label, preset]) => <button key={label} type="button" className="preset-card" aria-pressed={appearanceDraft.interfaceStyle === preset.interfaceStyle && appearanceDraft.glassTint === preset.glassTint && appearanceDraft.themeAccent === preset.themeAccent} onClick={() => updateAppearance(preset)}><span className={`preset-art preset-${preset.interfaceStyle}`} aria-hidden="true"><i /><i /></span><strong>{tr(label)}</strong><small>{tr(label === 'Verre sombre' ? 'Moderne et translucide' : label === 'Minimal' ? 'Sobre et épuré' : 'Inspiré de Minecraft')}</small></button>)}
        </div>
      </section>
      <section className="interface-choice personalisation-section appearance-only" aria-labelledby="interface-style-heading">
        <div>
          <h3 id="interface-style-heading" className="heading-font">{tr("Style de l’interface")}</h3>
          <p>{tr("Choisissez l’apparence du lanceur. Vous pouvez la modifier à tout moment.")}</p>
        </div>
        <div className="interface-choice-options" role="group" aria-labelledby="interface-style-heading">
          {([
            ['classic', tr("Classique"), tr("L’apparence actuelle de LuminaMC.")],
            ['refined', tr("Épuré"), tr("Une interface plus calme et plus lisible.")],
            ['modrinth', tr("Modrinth"), tr("Une interface compacte inspirée du lanceur Modrinth.")],
          ] as const).map(([id, label, description]) => (
            <button key={id} type="button" className="interface-choice-option" aria-pressed={(appearanceDraft.interfaceStyle || 'classic') === id} onClick={() => updateAppearance({ interfaceStyle: id })}>
              <span className={`interface-choice-preview preview-${id}`} aria-hidden="true"><i /><span><i /><i /><i /></span></span>
              <span className="interface-choice-copy"><strong>{label}</strong><small>{description}</small></span>
              {(appearanceDraft.interfaceStyle || 'classic') === id && <Check className="interface-choice-check" size={17} aria-hidden="true" />}
            </button>
          ))}
        </div>
      </section>
      <section className="appearance-live-preview appearance-only" aria-label={tr("Aperçu en direct")}>
        <div className="appearance-preview-heading"><div><h3>{tr("Aperçu en direct")}</h3><p>{tr("Essayez vos choix avant de les appliquer.")}</p></div><span>{tr("Aperçu")}</span></div>
        <div className="appearance-preview-scene" style={{ '--preview-accent': ACCENT_THEMES.find((theme) => theme.id === appearanceDraft.themeAccent)?.color || '#6366f1', '--preview-tint': appearanceDraft.glassTint || '#0f1420', '--preview-opacity': (appearanceDraft.glassOpacity ?? 77) / 100, '--preview-blur': `${appearanceDraft.glassBlur ?? 24}px` } as React.CSSProperties}>
          <div className={`appearance-preview-window preview-layout-${appearanceDraft.interfaceStyle || 'classic'}`} aria-hidden="true"><div className="appearance-preview-sidebar"><b>LuminaMC</b><i /><i /><i /></div><div className="appearance-preview-main"><span>{tr("Accueil")}</span><div className="appearance-preview-card"><strong>Minecraft</strong><small>1.21.1</small><i /></div><div className="appearance-preview-lines"><i /><i /></div></div></div>
        </div>
        <div className="appearance-preview-actions"><span role="status">{appearanceError ? tr("Impossible d’enregistrer l’apparence.") : appearanceChanged ? tr("Modifications non appliquées") : tr("Apparence actuelle")}</span><div><button type="button" className="btn btn-glass" disabled={!appearanceChanged || applyingAppearance} onClick={() => { setAppearanceDraft(settings); setAppearanceError(false); }}>{tr("Annuler")}</button><button type="button" className="btn btn-primary" disabled={!appearanceChanged || applyingAppearance} onClick={() => void applyAppearance()}>{tr("Appliquer")}</button></div></div>
      </section>
      {/* Glassmorphism & Minimalist Design Customizer */}
      <div className="personalisation-section personalisation-appearance appearance-only" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Palette size={20} color="var(--accent-secondary)" />
            <div>
              <h3 id="appearance-heading" className="heading-font" style={{ fontSize: 17, fontWeight: 700 }}>{tr("Couleurs et verre")}</h3>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{tr("Choisissez les couleurs et la transparence du lanceur")}</p>
            </div>
          </div>
          {savedToast && (
            <span className="glass-pill" style={{ background: 'rgba(16, 185, 129, 0.2)', color: '#34d399' }}>
              <Check size={12} />{" " + tr("Enregistré")}</span>
          )}
        </div>

        <div className="personalisation-appearance-controls">
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 8 }}>{tr("Couleur d’accent")}</label>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {ACCENT_THEMES.map((t) => {
                const active = appearanceDraft.themeAccent === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => updateAppearance({ themeAccent: t.id })}
                    className="btn btn-glass"
                    style={{
                      borderColor: active ? t.color : undefined,
                      background: active ? `${t.color}25` : undefined,
                    }}
                  >
                    <span
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: '50%',
                        background: t.color,
                      }}
                    />
                    {tr(t.label)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="personalisation-blur">
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>{tr("Intensité du verre")}</span>
              <span className="mono" style={{ color: 'var(--accent-secondary)', fontSize: 12 }}>
                {appearanceDraft.glassBlur || 24}px
              </span>
            </div>
            <input
              type="range"
              aria-label={tr("Intensité du verre")}
              min={8}
              max={42}
              step={1}
              value={appearanceDraft.glassBlur || 24}
              onChange={(e) => updateAppearance({ glassBlur: Number(e.target.value) })}
              style={{ width: '100%', accentColor: 'var(--accent-primary)' }}
            />
            <label className="appearance-control">{tr("Opacité du verre")} <span>{appearanceDraft.glassOpacity ?? 77}%</span>
              <input type="range" min={30} max={100} value={appearanceDraft.glassOpacity ?? 77} onChange={(e) => updateAppearance({ glassOpacity: Number(e.target.value) })} />
            </label>
            <GlassTintPicker value={appearanceDraft.glassTint ?? '#0f1420'} onChange={(glassTint) => updateAppearance({ glassTint })} />
          </div>
        </div>
      </div>

      <div className="settings-animation animation-page" aria-labelledby="animation-heading">
        <section className="animation-card"><div className="animation-card-title"><RefreshCw size={18} aria-hidden="true" /><div><h3 id="animation-heading">{tr("Animations générales")}</h3><p>{tr("Activez ou désactivez les animations de l’interface.")}</p></div></div><div className="settings-motion"><div><strong>{tr("Animations fluides")}</strong><p>{tr("Activez les transitions dans le lanceur")}</p></div><button type="button" className={`glass-switch ${form.animationsEnabled !== false ? 'checked' : ''}`} role="switch" aria-label={tr("Animations fluides")} aria-checked={form.animationsEnabled !== false} onClick={() => handleSave(undefined, { animationsEnabled: form.animationsEnabled === false })}><span className="glass-switch-thumb" /></button></div></section>
        <section className="animation-card"><div className="animation-card-title"><Sparkles size={18} aria-hidden="true" /><div><h3>{tr("Style d’animation")}</h3><p>{tr("Choisissez la transition qui vous convient.")}</p></div></div>
        <div className="animation-presets" role="group" aria-label={tr("Styles d’animation suggérés")}>
          {([['glass', 'Fluide', 'Transitions douces'], ['spring', 'Dynamique', 'Plus réactif'], ['soft', 'Subtil', 'Discret et léger']] as const).map(([id, label, description]) => <button key={id} type="button" className="animation-preset" aria-pressed={(form.animationStyle || 'rise') === id} disabled={form.animationsEnabled === false} onClick={() => void handleSave(undefined, { animationStyle: id })}><span className="animation-preset-mark" aria-hidden="true">{id === 'glass' ? '⌁' : id === 'spring' ? '››' : '□'}</span><strong>{tr(label)}</strong><small>{tr(description)}</small></button>)}
        </div>
        <div className="animation-options-heading"><span id="animation-style-label">{tr("Style d’animation")}</span><span>{tr("Appliqué aux transitions entre les sections")}</span></div>
        <div className="animation-style-menu" ref={animationMenuRef} onKeyDown={(event) => {
          if (event.key === 'Escape' && animationMenuOpen) { event.preventDefault(); setAnimationMenuOpen(false); animationTriggerRef.current?.focus(); }
        }}>
          <button ref={animationTriggerRef} type="button" className="animation-style-trigger" aria-labelledby="animation-style-label animation-style-value" aria-haspopup="menu" aria-expanded={animationMenuOpen} aria-controls={animationMenuOpen ? 'animation-style-options' : undefined} disabled={form.animationsEnabled === false} onClick={() => {
            if (animationMenuOpen) { setAnimationMenuOpen(false); return; }
            setAnimationMenuOpen(true);
            const selected = Math.max(0, ANIMATION_STYLES.findIndex((style) => style.id === (form.animationStyle || 'rise')));
            requestAnimationFrame(() => animationOptionRefs.current[selected]?.focus());
          }} onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setAnimationMenuOpen(true);
              const selected = Math.max(0, ANIMATION_STYLES.findIndex((style) => style.id === (form.animationStyle || 'rise')));
              requestAnimationFrame(() => animationOptionRefs.current[selected]?.focus());
            }
          }}>
            <span id="animation-style-value">{tr(ANIMATION_STYLES.find((style) => style.id === (form.animationStyle || 'rise'))?.label || 'Élévation')}</span><ChevronDown size={16} className={animationMenuOpen ? 'open' : ''} />
          </button>
          {animationMenuOpen && <div id="animation-style-options" className="animation-style-options" role="menu" aria-labelledby="animation-style-label" onKeyDown={(event) => {
            const index = animationOptionRefs.current.findIndex((option) => option === document.activeElement);
            let next = index;
            if (event.key === 'ArrowDown') next = (index + 1) % ANIMATION_STYLES.length;
            else if (event.key === 'ArrowUp') next = (index - 1 + ANIMATION_STYLES.length) % ANIMATION_STYLES.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = ANIMATION_STYLES.length - 1;
            else if (event.key === 'Tab') { setAnimationMenuOpen(false); return; }
            else return;
            event.preventDefault(); animationOptionRefs.current[next]?.focus();
          }}>
            {ANIMATION_STYLES.map(({ id, label }, index) => <button key={id} ref={(element) => { animationOptionRefs.current[index] = element; }} type="button" role="menuitemradio" aria-checked={(form.animationStyle || 'rise') === id} className="animation-style-option" onClick={() => { void handleSave(undefined, { animationStyle: id }); setAnimationMenuOpen(false); animationTriggerRef.current?.focus(); }}>
              <span>{tr(label)}</span>{(form.animationStyle || 'rise') === id && <Check size={15} aria-hidden="true" />}
            </button>)}
          </div>}
        </div>
        <p className="animation-hint">{tr("Verre fluide est inspiré du verre, sans utiliser les effets officiels d’iOS.")}</p></section>
        <section className="animation-card"><div className="animation-card-title"><Cpu size={18} aria-hidden="true" /><div><h3>{tr("Vitesse des animations")}</h3><p>{tr("Ajustez la vitesse des transitions.")}</p></div></div><label className="appearance-control">{tr("Vitesse des animations")} <span>{(form.animationSpeed ?? 1).toFixed(2)}×</span><input type="range" min={0.5} max={2} step={0.1} value={form.animationSpeed ?? 1} disabled={form.animationsEnabled === false} onChange={(e) => void handleSave(undefined, { animationSpeed: Number(e.target.value) })} /></label><div className="animation-scale-labels"><span>{tr("Plus lent")}</span><span>{tr("Normal")}</span><span>{tr("Plus rapide")}</span></div></section>
        <section className="animation-card"><div className="animation-card-title"><Accessibility size={18} aria-hidden="true" /><div><h3>{tr("Mouvement réduit")}</h3><p>{tr("Réduisez les animations et les transitions du lanceur.")}</p></div></div><div className="settings-motion"><div><strong>{tr("Réduire les animations")}</strong><p>{tr("Désactive les animations de l’interface.")}</p></div><button type="button" className={`glass-switch ${form.animationsEnabled === false ? 'checked' : ''}`} role="switch" aria-label={tr("Réduire les animations")} aria-checked={form.animationsEnabled === false} onClick={() => void handleSave(undefined, { animationsEnabled: form.animationsEnabled === false })}><span className="glass-switch-thumb" /></button></div></section>
      </div>
      </div>
      </div>
      </div>
      <div className="settings-panel accessibility-panel" hidden={section !== 'accessibility'}>
        <header className="personalisation-header"><h2 className="heading-font">{tr("Accessibilité")}</h2><p>{tr("Adaptez les mouvements de l’interface à vos préférences.")}</p></header>
        <section className="glass-card accessibility-card accessibility-block"><div><h3>{tr("Taille de l’interface")}</h3><p>{tr("Ajustez la taille des éléments et du texte.")}</p><label className="appearance-control">{tr("Taille de l’interface")} <span>{form.interfaceScale ?? 100}%</span><input type="range" min={85} max={120} step={5} value={form.interfaceScale ?? 100} onChange={(e) => void handleSave(undefined, { interfaceScale: Number(e.target.value) })} /></label></div></section>
        <section className="glass-card accessibility-card accessibility-block"><div><h3>{tr("Densité de l’interface")}</h3><p>{tr("Choisissez l’espacement des éléments.")}</p><div className="density-options">{([['compact','Compact'], ['comfortable','Confortable'], ['spacious','Spacieux']] as const).map(([value,label]) => <button key={value} type="button" className="density-option" aria-pressed={(form.interfaceDensity || 'comfortable') === value} onClick={() => void handleSave(undefined, { interfaceDensity: value })}>{tr(label)}</button>)}</div></div></section>
        <section className="glass-card accessibility-card"><div><h3>{tr("Contraste renforcé")}</h3><p>{tr("Augmentez la lisibilité des textes et des bordures.")}</p></div><button type="button" className={`glass-switch ${form.highContrast ? 'checked' : ''}`} role="switch" aria-label={tr("Contraste renforcé")} aria-checked={Boolean(form.highContrast)} onClick={() => void handleSave(undefined, { highContrast: !form.highContrast })}><span className="glass-switch-thumb" /></button></section>
        <section className="glass-card accessibility-card"><div><h3>{tr("Mouvement réduit")}</h3><p>{tr("Réduisez les animations et les transitions du lanceur.")}</p></div><button type="button" className={`glass-switch ${form.animationsEnabled === false ? 'checked' : ''}`} role="switch" aria-label={tr("Mouvement réduit")} aria-checked={form.animationsEnabled === false} onClick={() => void handleSave(undefined, { animationsEnabled: form.animationsEnabled === false })}><span className="glass-switch-thumb" /></button></section>
      </div>
      <div className="settings-panel" hidden={section !== 'java'}>
      {/* Automatic Java Runtime Manager (JRE 8 / 17 / 21 / 25) */}
      <div className="glass-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Coffee size={20} color="#f59e0b" />
            <div>
              <h3 className="heading-font" style={{ fontSize: 17, fontWeight: 700 }}>{tr("Gestionnaire Automatique Java (Adoptium Temurin)")}</h3>
              <p className="java-section-description">{tr("Détectez les versions installées ou téléchargez celle qui convient à votre version de Minecraft.")}</p>
            </div>
          </div>

          <button className="btn btn-glass" onClick={handleDetectJava} disabled={detectingJava}>
            <RefreshCw size={14} /> {detectingJava ? tr("Analyse...") : tr("Analyser le PC")}
          </button>
        </div>

        {/* 1-Click Auto-Install Cards */}
        <div className="java-runtime-grid">
          {[
            { major: 25, title: 'Java 25 (2026+)', desc: tr("Requis pour Minecraft 26.1, 26.3 et snapshots 26w+") },
            { major: 21, title: 'Java 21 LTS', desc: tr('Requis pour Minecraft 1.20.5 à 1.21.4') },
            { major: 17, title: 'Java 17 LTS', desc: tr("Requis pour Minecraft 1.17 à 1.20.4") },
            { major: 8, title: 'Java 8 Legacy', desc: tr("Requis pour Minecraft 1.0 à 1.16.5") },
          ].map((item) => {
            const installed = javaRuntimes.find((r) => r.major === item.major);
            const isInstalling = installingMajor === item.major;
            return (
              <div
                key={item.major}
                className="glass-card"
                style={{
                  padding: 15,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 12,
                  borderColor: installed ? 'rgba(16, 185, 129, 0.35)' : undefined,
                }}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 700, fontSize: 15 }}>{item.title}</span>
                    {installed ? (
                      <span
                        className="glass-pill"
                        style={{ background: 'rgba(16, 185, 129, 0.2)', color: '#34d399', fontSize: 10.5 }}
                      >
                        <Check size={11} />{" " + tr("Détecté (")}{installed.version})
                      </span>
                    ) : (
                      <span className="glass-pill" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{tr("Non installé")}</span>
                    )}
                  </div>
                  <p className="java-runtime-description">{item.desc}</p>
                </div>

                <button
                  type="button"
                  className={`btn ${installed ? 'btn-glass' : 'btn-primary'}`}
                  style={{ width: '100%' }}
                  disabled={installingMajor !== null}
                  onClick={() => handleInstallJava(item.major)}
                >
                  <Download size={14} />
                  {isInstalling
                    ? localizeAppMessage(javaProgress?.message || 'Installation...')
                    : installed
                    ? tr("Réinstaller Temurin")
                    : tr("Télécharger Java {0}", item.major)}
                </button>
              </div>
            );
          })}
        </div>

        {javaProgress && installingMajor !== null && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
              <span>{localizeAppMessage(javaProgress.message)}</span>
              <span className="mono">{javaProgress.percent}%</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${javaProgress.percent}%` }} />
            </div>
          </div>
        )}

        {/* Detected Java paths list */}
        {javaRuntimes.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>{tr("Runtimes Java détectés sur cette machine :")}</span>
            {javaRuntimes.map((j, idx) => (
              <div
                key={idx}
                className="glass-card"
                style={{
                  padding: '8px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 12,
                }}
              >
                <span className="mono">{j.path}</span>
                <span className="glass-pill mono" style={{ color: 'var(--accent-secondary)' }}>
                  Java {j.major} ({j.version})
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      </div>
      <div className="settings-panel" hidden={section !== 'general'}>
      <section className="glass-card" style={{ padding: 22, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, marginBottom: 16 }}>
        <div>
          <label htmlFor="launcher-language" className="heading-font" style={{ fontSize: 17, fontWeight: 700 }}>{tr('Langue du lanceur')}</label>
          <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>{tr('Choisissez la langue de l’interface.')}</p>
          {saveError && <p role="alert">{tr('Impossible d’enregistrer la langue choisie.')}</p>}
        </div>
        <CustomSelect id="launcher-language" className="glass-select" style={{ width: 'auto', minWidth: 130 }} value={language}
          onChange={(event) => setLanguage(normalizeLanguage(event.target.value))}>
          {languageCodes.map(code => <option key={code} value={code} lang={code}><LanguageFlag code={code} /> {languageName(code)}</option>)}
        </CustomSelect>
      </section>
      <section className="glass-card player-panel">
        <div className="settings-motion"><div><strong>{tr('Sauvegardes automatiques')}</strong>
          <p>{tr('Copier l’instance avant un changement de version ou de modloader. Les copies occupent de l’espace disque.')}</p></div>
          <button type="button" className={`glass-switch ${form.autoBackupsEnabled !== false ? 'checked' : ''}`}
            role="switch" aria-label={tr('Sauvegardes automatiques')} aria-checked={form.autoBackupsEnabled !== false}
            onClick={() => void handleSave(undefined, { autoBackupsEnabled: form.autoBackupsEnabled === false })}><span className="glass-switch-thumb" /></button>
        </div>
      </section>
      <section className="glass-card player-panel">
        <div className="settings-motion"><div><strong>{tr('Rappels de sauvegarde')}</strong>
          <p>{tr('Afficher un rappel avant de changer la version ou le modloader d’une instance.')}</p></div>
          <button type="button" className={`glass-switch ${form.backupReminders !== false ? 'checked' : ''}`}
            role="switch" aria-label={tr('Rappels de sauvegarde')} aria-checked={form.backupReminders !== false}
            onClick={() => void handleSave(undefined, { backupReminders: form.backupReminders === false })}><span className="glass-switch-thumb" /></button>
        </div>
      </section>
      {/* Default Launch Settings & CurseForge Key */}
      <form
        onSubmit={(e) => handleSave(e)}
        className="glass-card"
        style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Cpu size={20} color="var(--accent-primary)" />
          <div>
            <h3 className="heading-font" style={{ fontSize: 17, fontWeight: 700 }}>{tr("Paramètres Globaux & API CurseForge")}</h3>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{tr("Valeurs par défaut pour les nouvelles instances et clé API CurseForge optionnelle")}</p>
          </div>
        </div>

        {totalMemoryMb !== null && <div className="player-panel">
          <strong>{tr('Profils de mémoire')}</strong>
          <p>{tr('Choisissez une limite pour les nouvelles instances. Enregistrez ensuite les réglages.')}</p>
          <div className="player-toolbar">
            {([['Économe', 2048], ['Équilibré', 4096], ['Haute performance', 8192]] as const).map(([label, target]) => {
              const mb = Math.max(512, Math.min(target, Math.floor(totalMemoryMb / 2 / 512) * 512));
              return <button key={label} type="button" className="btn btn-glass"
                onClick={() => setForm(current => ({ ...current, minRamMb: Math.min(current.minRamMb, mb), maxRamMb: mb }))}>
                {tr(label)} · {mb} MiB
              </button>;
            })}
          </div>
        </div>}

        <div className="responsive-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <div className="glass-card" style={{ padding: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>{tr("RAM Maximale par défaut")}</span>
              <span className="mono" style={{ color: 'var(--accent-secondary)' }}>
                {form.maxRamMb}{" " + tr("Mo (")}{(form.maxRamMb / 1024).toFixed(1)}{" " + tr("Go)")}</span>
            </div>
            <input
              type="range"
              min={512}
              max={16384}
              step={512}
              value={form.maxRamMb}
              onChange={(e) => { const maxRamMb = Number(e.target.value); setForm({ ...form, maxRamMb, minRamMb: Math.min(form.minRamMb, maxRamMb) }); }}
              style={{ width: '100%', accentColor: 'var(--accent-primary)' }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>{tr("Arguments JVM globaux par défaut")}</label>
            <input
              className="glass-input mono"
              value={form.jvmArgs}
              onChange={(e) => setForm({ ...form, jvmArgs: e.target.value })}
            />
          </div>
        </div>

        <div className="responsive-fields" style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 14, alignItems: 'end' }}>
          <div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
              <Key size={13} color="var(--curseforge)" />{" " + tr("Clé API CurseForge Studio (Optionnel — une clé intégrée est déjà active)")}</label>
            <input
              type="password"
              className="glass-input mono"
              placeholder={tr("Laisser vide pour utiliser la clé intégrée ou coller $2a$10$...")}
              value={form.curseforgeApiKey || ''}
              onChange={(e) => setForm({ ...form, curseforgeApiKey: e.target.value })}
            />
          </div>

          <button type="submit" className="btn btn-primary" style={{ height: 40 }}>
            <Save size={15} />{" " + tr("Enregistrer tout")}</button>
        </div>
      </form>
      </div>
    </div>
  );
};
