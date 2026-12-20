import { LanguageFlag } from './LanguageFlag';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Check, Globe, RefreshCw, Search } from 'lucide-react';
import { useAppUpdates } from '../AppUpdates';
import { localizeAppMessage, tr, useLocale } from '../i18n';
import { languageCodes, languageName } from '../languages';
import { launcherBridge } from '../services/bridge';

const englishNames = new Intl.DisplayNames(['en'], { type: 'language' });

export function TitlebarTools() {
  const { language, setLanguage, saveError } = useLocale();
  const updates = useAppUpdates();
  const [panel, setPanel] = useState<'language' | 'updates' | null>(null);
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const languageButton = useRef<HTMLButtonElement>(null);
  const updateButton = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!panel) return;
    if (panel === 'language') search.current?.focus();
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setPanel(null); };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPanel(null);
        (panel === 'language' ? languageButton : updateButton).current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [panel]);
  const available = updates.updateInfo?.status === 'update-available';
  const openUpdates = () => {
    if (panel === 'updates') { setPanel(null); return; }
    setPanel('updates');
    if (!updates.downloadingUpdate && !updates.downloadComplete) void updates.handleCheckForUpdates();
  };
  const status = updates.updateError ? localizeAppMessage(updates.updateError)
    : updates.downloadingUpdate ? tr('Téléchargement en cours{0}', updates.downloadPercent == null ? '…' : ` : ${updates.downloadPercent} %`)
    : updates.downloadComplete ? tr('Téléchargement terminé. Le fichier a été vérifié.')
    : available ? tr('Version {0} disponible (version actuelle : {1}).', updates.updateInfo?.latestVersion, updates.updateInfo?.currentVersion)
    : updates.updateInfo?.status === 'up-to-date' ? tr('Aucune mise à jour trouvée. LuminaMC est à jour ({0}).', updates.updateInfo.currentVersion)
    : updates.updateInfo?.status === 'unsupported' ? tr('La vérification des mises à jour est disponible dans l’application de bureau.')
    : updates.updateInfo?.status === 'unavailable' ? tr('Aucune version stable avec installateur Windows n’a été trouvée sur GitHub.')
    : tr('Vérifier les mises à jour');
  const filtered = languageCodes.filter(code => {
    const q = query.trim().toLocaleLowerCase();
    return !q || [code, languageName(code), englishNames.of(code) || ''].some(name => name.toLocaleLowerCase().includes(q));
  });
  return <div ref={root} className="titlebar-tools titlebar-no-drag">
    <button ref={languageButton} type="button" className="btn btn-glass titlebar-tool-button" title={tr('Langue du lanceur')}
      aria-label={tr('Langue du lanceur')} aria-expanded={panel === 'language'} onClick={() => { setQuery(''); setPanel(panel === 'language' ? null : 'language'); }}>
      <Globe size={16} />
    </button>
    <button ref={updateButton} type="button" className="btn btn-glass titlebar-tool-button" title={tr('Mise à jour de LuminaMC')}
      aria-label={tr('Mise à jour de LuminaMC')} aria-expanded={panel === 'updates'} onClick={openUpdates}>
      <RefreshCw size={16} className={updates.checkingUpdates || updates.downloadingUpdate ? 'update-spinner' : undefined} />
      {available && <span className="titlebar-update-dot" aria-hidden="true" />}
    </button>
    {panel === 'language' && <section className="titlebar-popover" role="dialog" aria-label={tr('Langue du lanceur')}>
      <strong>{tr('Langue du lanceur')}</strong>
      <label className="titlebar-language-search"><Search size={15} /><input ref={search} value={query} onChange={e => setQuery(e.target.value)} aria-label={tr('Rechercher une langue')} placeholder={tr('Rechercher une langue')} /></label>
      <div className="titlebar-language-list">
        {filtered.map(code => <button type="button" key={code} className="titlebar-language-option" aria-pressed={language === code}
          onClick={() => { setLanguage(code); setPanel(null); languageButton.current?.focus(); }}>
          <LanguageFlag code={code} /><span lang={code} dir="auto">{languageName(code)}</span><small>{code}</small>{language === code && <Check size={14} />}
        </button>)}
      </div>
      {saveError && <p role="alert">{tr('Impossible d’enregistrer la langue choisie.')}</p>}
    </section>}
    {panel === 'updates' && <section className="titlebar-popover update-popover" role="dialog" aria-label={tr('Mise à jour de LuminaMC')}>
      <strong>{tr('Mise à jour de LuminaMC')}</strong>
      <p role="status">{updates.checkingUpdates ? tr('Vérification…') : status}</p>
      {updates.downloadingUpdate && <>
        {updates.downloadPercent != null && <progress max={100} value={updates.downloadPercent} />}
        <button type="button" className="btn btn-glass" onClick={() => launcherBridge.cancelUpdateDownload()}>{tr('Annuler le téléchargement')}</button>
      </>}
      {!updates.downloadingUpdate && updates.downloadComplete && <button type="button" className="btn btn-glass" onClick={() => launcherBridge.showDownloadedUpdate()}>{tr('Ouvrir le dossier')}</button>}
      {!updates.downloadingUpdate && !updates.downloadComplete && available && updates.confirmDownload && <div className="titlebar-update-actions">
        <p>{tr('Télécharger la version {0} ?', updates.updateInfo?.latestVersion)}</p>
        <button type="button" className="btn btn-glass" onClick={() => updates.setConfirmDownload(false)}>{tr('Annuler')}</button>
        <button type="button" className="btn btn-primary" onClick={() => void updates.handleDownloadUpdate()}><ArrowDownToLine size={15} />{tr('Télécharger')}</button>
      </div>}
      {!updates.downloadingUpdate && !updates.downloadComplete && !(available && updates.confirmDownload) &&
        <button type="button" className="btn btn-glass" disabled={updates.checkingUpdates} onClick={() => void updates.handleCheckForUpdates()}>
          {available ? tr('Télécharger la mise à jour') : tr('Rechercher une mise à jour')}
        </button>}
    </section>}
  </div>;
}
