import React, { useEffect, useState } from 'react';
import { History, Save } from 'lucide-react';
import { localizeAppMessage, tr, useLocale } from '../i18n';
import { isElectron, launcherBridge } from '../services/bridge';
import { InstanceSnapshot, MinecraftInstance } from '../types/launcher';
import { ConfirmDialog } from './ConfirmDialog';

export function SnapshotManager({ instance, onUpdated }: {
  instance: MinecraftInstance; onUpdated: (instances: MinecraftInstance[]) => void;
}) {
  const { language } = useLocale();
  const [snapshots, setSnapshots] = useState<InstanceSnapshot[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<InstanceSnapshot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const refresh = async () => {
    try { setSnapshots(await launcherBridge.listSnapshots(instance.id)); setLoaded(true); }
    catch (error) { setMessage(localizeAppMessage(error instanceof Error ? error.message : 'Impossible de charger les sauvegardes.')); }
  };
  useEffect(() => { if (isElectron()) void refresh(); }, [instance.id]);
  const create = async () => {
    setBusy(true); setMessage('');
    try { await launcherBridge.createSnapshot(instance.id); await refresh(); setMessage(tr('Sauvegarde créée.')); }
    catch (error) { setMessage(localizeAppMessage(error instanceof Error ? error.message : 'La sauvegarde a échoué.')); }
    finally { setBusy(false); }
  };
  const restore = async () => {
    if (!selected) return;
    setSelected(null); setBusy(true); setMessage('');
    try { onUpdated(await launcherBridge.rollbackSnapshot(instance.id, selected.id)); setMessage(tr('Instance restaurée.')); }
    catch (error) { setMessage(localizeAppMessage(error instanceof Error ? error.message : 'La restauration a échoué.')); }
    finally { setBusy(false); }
  };
  if (!isElectron()) return null;
  const reason = (value: InstanceSnapshot['reason']) => value === 'manual' ? tr('Manuelle') :
    value === 'before-rollback' ? tr('Avant restauration') : tr('Avant changement de version');
  return <section className="player-panel snapshot-manager" aria-label={tr('Historique des sauvegardes')}>
    <header><History size={17} /><strong>{tr('Historique des sauvegardes')}</strong></header>
    <p>{tr('Les copies contiennent les fichiers de l’instance, y compris les mondes. La restauration remplace son contenu actuel.')}</p>
    <button type="button" className="btn btn-glass" disabled={busy} onClick={() => void create()}><Save size={15} /> {busy ? tr('Opération en cours…') : tr('Créer une sauvegarde')}</button>
    {loaded && snapshots.length === 0 && <p>{tr('Aucune sauvegarde disponible.')}</p>}
    {snapshots.map(snapshot => <div className="storage-row" key={snapshot.id}>
      <div><strong>{new Date(snapshot.createdAt).toLocaleString(language === 'fr' ? 'fr-FR' : 'en-US')}</strong><p>{reason(snapshot.reason)}</p></div>
      <button type="button" className="btn btn-glass" disabled={busy} onClick={() => setSelected(snapshot)}>{tr('Restaurer')}</button>
    </div>)}
    {message && <p role="status">{message}</p>}
    {selected && <ConfirmDialog title={tr('Restaurer cette sauvegarde ?')}
      message={tr('Les fichiers actuels de l’instance seront remplacés. Une copie de leur état actuel sera conservée avant la restauration.')}
      confirmLabel={tr('Restaurer')} danger onCancel={() => setSelected(null)} onConfirm={() => void restore()} />}
  </section>;
}
