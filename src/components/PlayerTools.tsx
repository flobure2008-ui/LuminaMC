import { CustomSelect } from './CustomSelect';
import { LanguageFlag } from './LanguageFlag';
import React, { useEffect, useRef, useState } from 'react';
import { Activity, Check, Coffee, FolderOpen, Search, Star, Wrench, X } from 'lucide-react';
import { tr, useLocale } from '../i18n';
import { languageCodes, languageName, normalizeLanguage } from '../languages';
import { launcherBridge } from '../services/bridge';
import { CatalogProgressEvent, GameProgressEvent, GameStateEvent, JavaProgressEvent, MinecraftInstance } from '../types/launcher';

export function readinessMessage(instance: MinecraftInstance) {
  if (instance.isInstalled) return tr('Les fichiers principaux sont présents. Une vérification complète reste disponible dans les réglages de l’instance.');
  if (instance.readiness === 'configuration-changed') return tr('La version ou le modloader a changé. Téléchargez les fichiers de cette configuration.');
  if (instance.readiness === 'missing-files') return tr('Des fichiers de jeu sont absents. Utilisez Vérifier et réparer dans les réglages de l’instance.');
  return tr('Téléchargez les fichiers de cette instance avant de jouer.');
}

export function SetupGuide({ onClose, onNavigate, onCreate, hasAccount, hasInstances }: {
  onClose: () => void; onNavigate: (page: 'accounts' | 'settings') => void; onCreate: () => void;
  hasAccount: boolean; hasInstances: boolean;
}) {
  const { language, setLanguage } = useLocale();
  const [java, setJava] = useState<'idle' | 'checking' | 'found' | 'missing' | 'error'>('idle');
  const closeRef = useRef<HTMLButtonElement>(null);
  const guideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => previous?.focus();
  }, []);
  const detect = async () => {
    setJava('checking');
    try { setJava((await launcherBridge.detectJava()).length ? 'found' : 'missing'); }
    catch { setJava('error'); }
  };
  return <div className="modal-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <section ref={guideRef} className="modal-glass player-guide" role="dialog" aria-modal="true" aria-labelledby="setup-title"
      onKeyDown={e => {
        if (e.key === 'Escape') onClose();
        if (e.key !== 'Tab') return;
        const controls = guideRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled)');
        if (!controls?.length) return;
        if (e.shiftKey && document.activeElement === controls[0]) { e.preventDefault(); controls[controls.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === controls[controls.length - 1]) { e.preventDefault(); controls[0].focus(); }
      }}>
      <header><div><h2 id="setup-title">{tr('Configurer LuminaMC')}</h2><p>{tr('Préparez votre première partie à votre rythme.')}</p></div>
        <button ref={closeRef} className="btn btn-glass" onClick={onClose} aria-label={tr('Fermer')}><X size={16} /></button></header>
      <div className="guide-row"><div><strong>{tr('Langue')}</strong></div>
        <CustomSelect className="glass-select" aria-label={tr('Langue du lanceur')} value={language} onChange={e => setLanguage(normalizeLanguage(e.target.value))}>
          {languageCodes.map(code => <option key={code} value={code} lang={code}><LanguageFlag code={code} /> {languageName(code)}</option>)}
        </CustomSelect></div>
      <div className="guide-row"><div><strong>{hasAccount && <Check size={15} />} {tr('Compte')}</strong><p>{tr('Connectez un compte Microsoft ou ajoutez un profil hors ligne.')}</p></div>
        <button className="btn btn-glass" onClick={() => onNavigate('accounts')}>{tr('Gérer les comptes')}</button></div>
      <div className="guide-row"><div><strong><Coffee size={15} /> Java</strong><p role="status">{java === 'found' ? tr('Java détecté. La version requise dépend de Minecraft.') : java === 'missing' ? tr('Aucun Java détecté. Consultez le gestionnaire Java.') : java === 'error' ? tr('Détection impossible. Réessayez dans les paramètres.') : tr('Vérifiez les versions disponibles sur votre ordinateur.')}</p></div>
        <button className="btn btn-glass" disabled={java === 'checking'} onClick={() => void detect()}>{tr('Détecter Java')}</button></div>
      {java === 'missing' && <button className="btn btn-glass" onClick={() => onNavigate('settings')}>{tr('Ouvrir les paramètres Java')}</button>}
      <div className="guide-row"><div><strong>{hasInstances && <Check size={15} />} {tr('Instance')}</strong><p>{tr('Créez une instance pour choisir Minecraft et son modloader.')}</p></div>
        <button className="btn btn-primary" onClick={onCreate}>{tr('Créer une instance')}</button></div>
      <footer><button className="btn btn-glass" onClick={onClose}>{tr('Terminer plus tard')}</button></footer>
    </section>
  </div>;
}

export function InstanceOrganizer({ query, setQuery, favorites, setFavorites, sort, setSort, tag, setTag, instances }: {
  query: string; setQuery: (v: string) => void; favorites: boolean; setFavorites: (v: boolean) => void;
  sort: string; setSort: (v: string) => void; tag: string; setTag: (v: string) => void; instances: MinecraftInstance[];
}) {
  const tags = [...new Set(instances.flatMap(i => i.tags || []))].sort();
  return <div className="player-toolbar">
    <label className="player-search"><Search size={16} /><input className="glass-input" placeholder={tr('Rechercher une instance')} value={query} onChange={e => setQuery(e.target.value)} /></label>
    <button className="btn btn-glass" aria-pressed={favorites} onClick={() => setFavorites(!favorites)}><Star size={15} fill={favorites ? 'currentColor' : 'none'} /> {tr('Favoris')}</button>
    <select className="glass-select" aria-label={tr('Trier les instances')} value={sort} onChange={e => setSort(e.target.value)}>
      <option value="recent">{tr('Dernière partie')}</option><option value="name">{tr('Nom')}</option><option value="time">{tr('Temps de jeu')}</option>
    </select>
    {tags.length > 0 && <select className="glass-select" aria-label={tr('Filtrer par étiquette')} value={tag} onChange={e => setTag(e.target.value)}>
      <option value="">{tr('Toutes les étiquettes')}</option>{tags.map(t => <option key={t} value={t}>{t}</option>)}
    </select>}
  </div>;
}

export function InstanceTags({ instance, onUpdated }: { instance: MinecraftInstance; onUpdated: (list: MinecraftInstance[]) => void }) {
  const [value, setValue] = useState((instance.tags || []).join(', '));
  const [message, setMessage] = useState('');
  const save = async () => {
    const tags = [...new Set(value.split(',').map(t => t.trim()).filter(Boolean))];
    if (tags.length > 8 || tags.some(t => t.length > 24)) {
      setMessage(tr('Utilisez jusqu’à 8 étiquettes de 24 caractères maximum.'));
      return;
    }
    try { onUpdated(await launcherBridge.updateInstance(instance.id, { tags })); setValue(tags.join(', ')); setMessage(tr('Étiquettes enregistrées.')); }
    catch { setMessage(tr('Impossible d’enregistrer les étiquettes.')); }
  };
  return <div className="player-panel"><label>{tr('Étiquettes de l’instance')}
    <input className="glass-input" value={value} onChange={e => setValue(e.target.value)} placeholder={tr('Survie, Créatif')} /></label>
    <p>{tr('Séparez les étiquettes par des virgules.')}</p>
    <button type="button" className="btn btn-glass" onClick={() => void save()}>{tr('Enregistrer les étiquettes')}</button>
    {message && <p role="status">{message}</p>}
  </div>;
}

function DownloadProgress({ progress }: { progress: GameProgressEvent }) {
  const sample = useRef({ time: Date.now(), bytes: progress.task });
  const [rate, setRate] = useState<number | null>(null);
  useEffect(() => {
    if (progress.unit !== 'bytes') return;
    const now = Date.now();
    const elapsed = now - sample.current.time;
    if (progress.task < sample.current.bytes) {
      sample.current = { time: now, bytes: progress.task };
      setRate(null);
    } else if (elapsed >= 500) {
      setRate((progress.task - sample.current.bytes) * 1000 / elapsed);
      sample.current = { time: now, bytes: progress.task };
    }
  }, [progress]);
  const seconds = rate && rate > 0 ? Math.ceil(Math.max(0, progress.total - progress.task) / rate) : null;
  return <div><progress max={100} value={Math.max(0, Math.min(100, progress.percent))} /> <span>{progress.percent}%</span>
    {progress.unit === 'bytes' && rate !== null && <small className="download-rate"> · {(rate / 1048576).toFixed(1)} MiB/s
      {seconds !== null && <> · {tr('Temps restant estimé')} {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</>}</small>}
  </div>;
}

export function ActivityView({ instances, progress, states, catalog, java, onCancel, onRetry, onDetails, onConsole, onJava, onDismiss }: {
  instances: MinecraftInstance[]; progress: Record<string, GameProgressEvent>; states: Record<string, GameStateEvent>;
  catalog: Record<string, CatalogProgressEvent>; java: JavaProgressEvent | null;
  onCancel: (id: string) => Promise<boolean>; onRetry: (id: string) => void; onDetails: (id: string) => void; onConsole: () => void;
  onJava: () => void; onDismiss: (id: string) => void;
}) {
  const [cancelNotice, setCancelNotice] = useState('');
  const jobs = Object.values(states).filter(s => ['preparing', 'downloading-java', 'downloading', 'installing', 'error'].includes(s.status));
  const catalogJobs = Object.values(catalog).filter(c => c.status !== 'completed');
  const javaActive = java && ['downloading', 'extracting', 'error'].includes(java.status);
  return <div className="player-page"><header><Activity size={22} /><div><h2>{tr('Activité et dépannage')}</h2>
    <p>{tr('Suivez les opérations et retrouvez les actions de récupération.')}</p></div></header>
    {!jobs.length && !catalogJobs.length && !javaActive && <div className="glass-card player-panel">{tr('Aucune opération active.')}</div>}
    {jobs.map(s => { const i = instances.find(x => x.id === s.instanceId); const p = progress[s.instanceId]; return <div className="glass-card player-panel" key={s.instanceId}>
      <strong>{i?.name || s.instanceId}</strong><p role="status">{s.message || (s.status === 'error' ? tr('Une erreur est survenue.') : tr('Préparation en cours…'))}</p>
      {s.status !== 'error' && p && <DownloadProgress key={`${p.type}:${p.total}`} progress={p} />}
      {s.status === 'error' && <p>{tr('Vérifiez la console pour connaître la cause. Si des fichiers manquent, lancez la réparation de l’instance.')}</p>}
      <div className="player-toolbar">{s.status === 'error' ? <><button className="btn btn-primary" onClick={() => onRetry(s.instanceId)}>{tr('Réessayer')}</button>
        <button className="btn btn-glass" onClick={() => onConsole()}>{tr('Ouvrir la console')}</button>
        <button className="btn btn-glass" onClick={() => onDismiss(s.instanceId)}>{tr('Masquer')}</button></> :
        <button className="btn btn-glass" onClick={() => { void onCancel(s.instanceId).then(ok => setCancelNotice(ok ? '' : tr('Cette opération ne peut pas être annulée ici.'))).catch(() => setCancelNotice(tr('Annulation impossible.'))); }}>{tr('Annuler le téléchargement')}</button>}
        <button className="btn btn-glass" onClick={() => onDetails(s.instanceId)}>{tr('Détails de l’instance')}</button></div>
    </div>; })}
    {catalogJobs.map(c => <div className="glass-card player-panel" key={c.projectId}><strong>{c.title}</strong><p>{c.message || c.status} · {c.percent}%</p><progress max={100} value={c.percent} /></div>)}
    {javaActive && <div className="glass-card player-panel"><strong>Java {java.major}</strong><p>{java.message}</p><progress max={100} value={java.percent} /></div>}
    {cancelNotice && <p role="status">{cancelNotice}</p>}
    <div className="glass-card player-panel"><Wrench size={17} /><strong> {tr('Besoin d’aide ?')}</strong>
      <p>{tr('En cas de crash, consultez la console. Pour des fichiers manquants, ouvrez les réglages de l’instance et lancez la vérification.')}</p>
      <div className="player-toolbar"><button className="btn btn-glass" onClick={onConsole}><FolderOpen size={15} /> {tr('Ouvrir la console')}</button>
        <button className="btn btn-glass" onClick={onJava}><Coffee size={15} /> {tr('Gestionnaire Java')}</button></div></div>
  </div>;
}

export function InstanceStorage({ instances }: { instances: MinecraftInstance[] }) {
  const [rows, setRows] = useState<{ id: string; bytes: number }[] | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const scan = async () => {
    setBusy(true); setError(false);
    try {
      const result = await Promise.all(instances.map(async i => {
        return { id: i.id, bytes: await launcherBridge.getInstanceContentSize(i.id) };
      }));
      setRows(result);
    } catch { setError(true); } finally { setBusy(false); }
  };
  return <section className="glass-card player-panel"><strong>{tr('Stockage du contenu')}</strong>
    <p>{tr('Taille des mods et packs uniquement. Les mondes, captures et fichiers partagés sont exclus.')}</p>
    <button className="btn btn-glass" disabled={busy} onClick={() => void scan()}>{busy ? tr('Analyse…') : tr('Calculer les tailles')}</button>
    {error && <p role="alert">{tr('Impossible de lire le stockage. Réessayez.')}</p>}
    {rows?.map(r => <div className="storage-row" key={r.id}><span>{instances.find(i => i.id === r.id)?.name || r.id}</span><span>{(r.bytes / 1048576).toFixed(1)} MiB</span></div>)}
  </section>;
}
