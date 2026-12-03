import { localizeAppMessage, tr, useLocale } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import {
  Check, ArrowDownToLine, CheckCircle2,
  Coffee,
  Cpu,
  Download,
  FolderOpen,
  Key,
  Palette,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react';
import { JavaProgressEvent, JavaRuntimeInfo, LauncherSettings } from '../types/launcher';
import { useAppUpdates } from '../AppUpdates';
import { launcherBridge } from '../services/bridge';

interface SettingsViewProps {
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

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  javaProgress,
  onSettingsUpdated,
}) => {
  const { language, setLanguage, saveError } = useLocale();
  const [section, setSection] = useState<'general' | 'appearance' | 'java'>('appearance');
  const [form, setForm] = useState<LauncherSettings>(settings);
  const blurSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingBlur = useRef<number | null>(null);
  const [javaRuntimes, setJavaRuntimes] = useState<JavaRuntimeInfo[]>([]);
  const [detectingJava, setDetectingJava] = useState(false);
  const [installingMajor, setInstallingMajor] = useState<number | null>(null);
  const [savedToast, setSavedToast] = useState(false);
  const {
    updateInfo, checkingUpdates, updateError, confirmDownload, downloadingUpdate,
    downloadPercent, downloadComplete, installingUpdate, handleInstallUpdate, setDownloadComplete, setConfirmDownload, handleCheckForUpdates, handleDownloadUpdate,
  } = useAppUpdates();

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => () => {
    if (blurSaveTimer.current) clearTimeout(blurSaveTimer.current);
    if (pendingBlur.current !== null) void launcherBridge.saveSettings({ glassBlur: pendingBlur.current });
  }, []);

  const handleBlurChange = (value: number) => {
    setForm((current) => ({ ...current, glassBlur: value }));
    pendingBlur.current = value;
    document.documentElement.style.setProperty('--glass-blur', `${value}px`);
    if (blurSaveTimer.current) clearTimeout(blurSaveTimer.current);
    blurSaveTimer.current = setTimeout(async () => {
      blurSaveTimer.current = null;
      pendingBlur.current = null;
      const saved = await launcherBridge.saveSettings({ glassBlur: value });
      onSettingsUpdated(saved);
    }, 250);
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

  return (
    <div className="settings-layout">
      <div><h1 className="settings-title heading-font">{tr("Paramètres")}</h1><p className="settings-subtitle">{tr("Personnalisez votre expérience LuminaMC")}</p></div>
      <nav className="settings-tabs" aria-label={tr("Sections des paramètres")}>
        {([['general', tr("Général")], ['appearance', tr("Personnalisation")], ['java', tr("Java & mises à jour")]] as const).map(([id, label]) => (
          <button key={id} type="button" className={`settings-tab ${section === id ? 'active' : ''}`} aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}>{label}</button>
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
        </div> : downloadComplete ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}><button type="button" className="btn btn-primary" disabled={installingUpdate} onClick={handleInstallUpdate}>{tr("Installer la mise à jour")}</button><button type="button" className="btn btn-glass" onClick={() => launcherBridge.showDownloadedUpdate()}><FolderOpen size={14} />{" " + tr("Ouvrir le dossier")}</button><button type="button" className="btn btn-glass" disabled={installingUpdate} onClick={() => {setDownloadComplete(false); setConfirmDownload(true);}}>{tr("Télécharger à nouveau")}</button></div> : <button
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
        {updateInfo?.status === 'unsupported' && window.luminaAPI && <button type="button" className="btn btn-glass" onClick={() => { void launcherBridge.openOfficialReleases(); }}>{tr("Ouvrir les versions officielles sur GitHub")}</button>}
        {downloadingUpdate && downloadPercent !== null && <progress aria-label={tr("Téléchargement de la mise à jour")} value={downloadPercent} max={100} style={{ width: '100%', accentColor: 'var(--accent-primary)' }} />}
      </section>

      </div>
      <div className="settings-panel" hidden={section !== 'appearance'}>
      {/* Glassmorphism & Minimalist Design Customizer */}
      <div className="glass-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Palette size={20} color="var(--accent-secondary)" />
            <div>
              <h3 className="heading-font" style={{ fontSize: 17, fontWeight: 700 }}>{tr("Apparence")}</h3>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{tr("Choisissez les couleurs et la transparence du lanceur")}</p>
            </div>
          </div>
          {savedToast && (
            <span className="glass-pill" style={{ background: 'rgba(16, 185, 129, 0.2)', color: '#34d399' }}>
              <Check size={12} />{" " + tr("Enregistré")}</span>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 18, alignItems: 'center' }}>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 8 }}>{tr("Couleur d’accent")}</label>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {ACCENT_THEMES.map((t) => {
                const active = form.themeAccent === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleSave(undefined, { themeAccent: t.id })}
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

          <div className="glass-card" style={{ padding: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>{tr("Intensité du verre")}</span>
              <span className="mono" style={{ color: 'var(--accent-secondary)', fontSize: 12 }}>
                {form.glassBlur || 24}px
              </span>
            </div>
            <input
              type="range"
              min={8}
              max={42}
              step={1}
              value={form.glassBlur || 24}
              onChange={(e) => handleBlurChange(Number(e.target.value))}
              style={{ width: '100%', accentColor: 'var(--accent-primary)' }}
            />
          </div>
        </div>
      </div>

      <div className="settings-motion glass-card"><div><strong>{tr("Animations fluides")}</strong><p>{tr("Activez les transitions dans le lanceur")}</p></div><button type="button" className={`glass-switch ${form.animationsEnabled !== false ? 'checked' : ''}`} role="switch" aria-label={tr("Animations fluides")} aria-checked={form.animationsEnabled !== false} onClick={() => handleSave(undefined, { animationsEnabled: form.animationsEnabled === false })}><span className="glass-switch-thumb" /></button></div>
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
        <select id="launcher-language" className="glass-select" style={{ width: 'auto', minWidth: 130 }} value={language}
          onChange={(event) => setLanguage(event.target.value === 'en' ? 'en' : 'fr')}>
          <option value="fr" lang="fr">Français</option>
          <option value="en" lang="en">English</option>
        </select>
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

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <div className="glass-card" style={{ padding: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>{tr("RAM Maximale par défaut")}</span>
              <span className="mono" style={{ color: 'var(--accent-secondary)' }}>
                {form.maxRamMb}{" " + tr("Mo (")}{(form.maxRamMb / 1024).toFixed(1)}{" " + tr("Go)")}</span>
            </div>
            <input
              type="range"
              min={2048}
              max={16384}
              step={512}
              value={form.maxRamMb}
              onChange={(e) => setForm({ ...form, maxRamMb: Number(e.target.value) })}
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

        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 14, alignItems: 'end' }}>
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
