import React, { useEffect, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { useLocale } from '../i18n';

type Stage = 'metadata' | 'loader' | 'assetsIndex' | 'files' | 'natives';
type RepairIssue = { kind: 'failed' | 'unverified'; code: string; target: string };
type Counts = { verified: number; repaired: number; unverified: number; failed: number };
type Progress = Counts & { stage: Stage; total: number; completed: number };
type Result = Counts & { status: 'verified' | 'incomplete' | 'failed' | 'canceled'; issues: RepairIssue[] };
type RepairState = { active: boolean; progress: Progress | null; result: Result | null };
type RepairEvent = RepairState & { instanceId: string };
type RepairApi = {
  repairInstance(id: string): Promise<Result>;
  cancelInstanceRepair(id: string): Promise<boolean>;
  getInstanceRepairState(id: string): Promise<RepairState>;
  onInstanceRepairProgress(listener: (event: RepairEvent) => void): () => void;
};

const copy = {
  fr: {
    repair: 'Vérifier et réparer les fichiers',
    cancel: 'Annuler la réparation',
    canceling: 'Annulation en cours…',
    openReport: 'Détails de la vérification',
    furtherIssues: 'Le rapport affiche les 60 premiers éléments.',
    counts: (c: Counts) => c.verified + ' déjà corrects · ' + c.repaired + ' réparés · ' + c.unverified + ' non vérifiés · ' + c.failed + ' en erreur',
    phases: {
      metadata: 'Vérification des métadonnées officielles…',
      loader: 'Vérification du chargeur de mods…',
      assetsIndex: 'Vérification de l’index des ressources…',
      files: 'Vérification des fichiers Minecraft…',
      natives: 'Vérification des bibliothèques natives…',
    },
    outcomes: {
      verified: 'Tous les fichiers ciblés ont été vérifiés.',
      incomplete: 'Vérification incomplète. Certains fichiers n’ont pas pu être vérifiés.',
      failed: 'Réparation incomplète. Un ou plusieurs fichiers requis n’ont pas pu être vérifiés ou réparés.',
      canceled: 'Réparation annulée. Les fichiers déjà vérifiés et réparés sont conservés.',
    },
    issues: {
      busy: 'Attendez la fin de la sauvegarde, de l’installation, du jeu ou de la réparation en cours.',
      instanceMissing: 'Instance introuvable.',
      missingHash: 'Aucune empreinte publiée par la source officielle.',
      missingIndex: 'L’index des ressources n’est pas disponible.',
      nativeArchiveEmpty: 'La bibliothèque native ne contient aucun fichier DLL vérifiable.',
      unknownNative: 'Ce fichier DLL ne correspond à aucune archive vérifiée. Il n’a pas été modifié.',
      loaderAssociation: 'Le profil de ce chargeur n’est pas encore associé à l’instance.',
      generatedLoaderFiles: 'Les fichiers générés par l’installateur du chargeur n’ont pas été vérifiés.',
      unknownLoader: 'Impossible d’identifier la version exacte du chargeur. Aucune autre version n’a été installée.',
      legacyAssetCopies: 'Les copies de ressources propres aux anciennes instances n’ont pas été modifiées ni vérifiées.',
      checksum: 'L’empreinte officielle ne correspond pas au fichier reçu.',
      size: 'La taille du fichier téléchargé est incorrecte.',
      network: 'Impossible de terminer le téléchargement. Vérifiez votre connexion, puis réessayez.',
      notFound: 'Le fichier est introuvable auprès de la source officielle.',
      notDownloadable: 'Aucun téléchargement officiel disponible pour ce fichier.',
      untrustedSource: 'L’adresse de téléchargement n’est pas une source officielle autorisée.',
      unsafePath: 'Le chemin du fichier n’est pas autorisé dans le cache Minecraft.',
      invalidMetadata: 'Les métadonnées officielles sont incomplètes ou invalides.',
      conflictingMetadata: 'Les métadonnées officielles se contredisent pour ce fichier.',
      filesystem: 'Impossible de lire ou d’écrire le fichier. Vérifiez les droits et l’espace disque.',
    } as Record<string, string>,
  },
  en: {
    repair: 'Verify and repair files',
    cancel: 'Cancel repair',
    canceling: 'Cancelling…',
    openReport: 'Verification details',
    furtherIssues: 'The report lists the first 60 items.',
    counts: (c: Counts) => c.verified + ' already valid · ' + c.repaired + ' repaired · ' + c.unverified + ' unverified · ' + c.failed + ' failed',
    phases: {
      metadata: 'Checking official Minecraft metadata…',
      loader: 'Checking the mod loader…',
      assetsIndex: 'Checking the asset index…',
      files: 'Checking Minecraft files…',
      natives: 'Checking native libraries…',
    },
    outcomes: {
      verified: 'All targeted files were verified.',
      incomplete: 'Verification incomplete. Some files could not be verified.',
      failed: 'Repair incomplete. One or more required files could not be verified or repaired.',
      canceled: 'Repair cancelled. Verified repairs were kept.',
    },
    issues: {
      busy: 'Wait for the current backup, installation, game session or repair to finish.',
      instanceMissing: 'Instance not found.',
      missingHash: 'The official source does not publish a file hash.',
      missingIndex: 'The asset index is unavailable.',
      nativeArchiveEmpty: 'The native library does not contain any verifiable DLL files.',
      unknownNative: 'This DLL does not match any verified archive. It was not changed.',
      loaderAssociation: 'This loader profile is not yet attached to the instance.',
      generatedLoaderFiles: 'Files generated by the loader installer were not verified.',
      unknownLoader: 'The exact loader version could not be confirmed. No other version was installed.',
      legacyAssetCopies: 'Legacy asset copies inside the instance were not changed or verified.',
      checksum: 'The downloaded file did not match the official hash.',
      size: 'The downloaded file is the wrong size.',
      network: 'The download could not finish. Check your connection and try again.',
      notFound: 'The official source does not have this file.',
      notDownloadable: 'An official download is not available for this file.',
      untrustedSource: 'The download address is not on an approved official server.',
      unsafePath: 'This file path is not allowed in the Minecraft cache.',
      invalidMetadata: 'The official metadata is incomplete or invalid.',
      conflictingMetadata: 'The official metadata disagrees about this file.',
      filesystem: 'The file could not be read or written. Check permissions and disk space.',
    } as Record<string, string>,
  },
};

const empty: RepairState = { active: false, progress: null, result: null };
const unexpected: Result = {
  status: 'failed', verified: 0, repaired: 0, unverified: 0, failed: 1,
  issues: [{ kind: 'failed', code: 'filesystem', target: '' }],
};

export function RepairInstanceControl({ instanceId, disabled = false, onRepaired }: {
  instanceId: string;
  disabled?: boolean;
  onRepaired?: () => void;
}) {
  const { language } = useLocale();
  const t = language === 'en' ? copy.en : copy.fr;
  const api = window.luminaAPI as RepairApi | undefined;
  const [states, setStates] = useState<Record<string, RepairState>>({});
  const [canceling, setCanceling] = useState(false);
  const supported = typeof api?.repairInstance === 'function';
  const state = states[instanceId] || empty;

  useEffect(() => {
    if (!supported || !api) return;
    let mounted = true;
    let receivedProgress = false;
    setCanceling(false);
    const cleanup = api.onInstanceRepairProgress(event => {
      if (!mounted || event.instanceId !== instanceId) return;
      receivedProgress = true;
      setStates(previous => ({ ...previous, [instanceId]: event }));
      if (!event.active) setCanceling(false);
    });
    void api.getInstanceRepairState(instanceId).then(next => {
      if (mounted && !receivedProgress) setStates(previous => ({ ...previous, [instanceId]: next }));
    }).catch(() => { /* starting an operation still reports a bridge error */ });
    return () => { mounted = false; cleanup(); };
  }, [api, supported, instanceId]);

  if (!supported || !api) return null;
  const start = async () => {
    setCanceling(false);
    setStates(previous => ({ ...previous, [instanceId]: { ...empty, active: true } }));
    let result: Result;
    try { result = await api.repairInstance(instanceId); }
    catch { result = unexpected; }
    setStates(previous => ({ ...previous, [instanceId]: { ...empty, result } }));
    setCanceling(false);
    if (result.status === 'verified') onRepaired?.();
  };
  const cancel = async () => {
    setCanceling(true);
    try { if (!await api.cancelInstanceRepair(instanceId)) setCanceling(false); }
    catch { setCanceling(false); }
  };

  const report = state.result;
  return (
    <div className="repair-instance-control" style={{ maxWidth: '100%', overflowWrap: 'anywhere' }}>
      {state.active ? (
        <>
          <button type="button" className="btn btn-glass" disabled={canceling} onClick={() => void cancel()}>
            <X size={15} aria-hidden="true" /> {canceling ? t.canceling : t.cancel}
          </button>
          <div role="status" style={{ marginTop: 6 }}>
            {t.phases[state.progress?.stage || 'metadata']}
            {state.progress?.total ? ' ' + state.progress.completed + '/' + state.progress.total : ''}
          </div>
          <progress aria-label={t.phases[state.progress?.stage || 'metadata']} max={state.progress?.total || undefined}
            value={state.progress?.total ? state.progress.completed : undefined} />
        </>
      ) : (
        <button type="button" className="btn btn-glass" disabled={disabled} onClick={() => void start()}>
          <ShieldCheck size={15} aria-hidden="true" /> {t.repair}
        </button>
      )}
      {report && (
        <div style={{ marginTop: 6 }}>
          <div role="status" data-repair-status={report.status}>
            <strong>{t.outcomes[report.status]}</strong>
            <div>{t.counts(report)}</div>
          </div>
          {report.issues.length > 0 && (
            <details open={report.issues.length === 1}>
              <summary>{t.openReport}</summary>
              <ul>
                {report.issues.map((issue, index) => (
                  <li key={index}>{issue.target && <code>{issue.target}{': '}</code>}{t.issues[issue.code] || t.issues.filesystem}</li>
                ))}
              </ul>
              {report.failed + report.unverified > report.issues.length && <p>{t.furtherIssues}</p>}
            </details>
          )}
        </div>
      )}
    </div>
  );
}

