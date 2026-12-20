import React, { useEffect, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { tr, useLocale } from '../i18n';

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

const repairLabels = () => ({
  repair: tr("Vérifier et réparer les fichiers"),
  cancel: tr("Annuler la réparation"),
  canceling: tr("Annulation en cours…"),
  openReport: tr("Détails de la vérification"),
  furtherIssues: tr("Le rapport affiche les 60 premiers éléments."),
  counts: (c: Counts) => tr("{0} déjà corrects · {1} réparés · {2} non vérifiés · {3} en erreur", c.verified, c.repaired, c.unverified, c.failed),
  phases: {
    metadata: tr("Vérification des métadonnées officielles…"),
    loader: tr("Vérification du chargeur de mods…"),
    assetsIndex: tr("Vérification de l’index des ressources…"),
    files: tr("Vérification des fichiers Minecraft…"),
    natives: tr("Vérification des bibliothèques natives…")
  },
  outcomes: {
    verified: tr("Tous les fichiers ciblés ont été vérifiés."),
    incomplete: tr("Vérification incomplète. Certains fichiers n’ont pas pu être vérifiés."),
    failed: tr("Réparation incomplète. Un ou plusieurs fichiers requis n’ont pas pu être vérifiés ou réparés."),
    canceled: tr("Réparation annulée. Les fichiers déjà vérifiés et réparés sont conservés.")
  },
  issues: {
    busy: tr("Attendez la fin de la sauvegarde, de l’installation, du jeu ou de la réparation en cours."),
    instanceMissing: tr("Instance introuvable."),
    missingHash: tr("Aucune empreinte publiée par la source officielle."),
    missingIndex: tr("L’index des ressources n’est pas disponible."),
    nativeArchiveEmpty: tr("La bibliothèque native ne contient aucun fichier DLL vérifiable."),
    unknownNative: tr("Ce fichier DLL ne correspond à aucune archive vérifiée. Il n’a pas été modifié."),
    loaderAssociation: tr("Le profil de ce chargeur n’est pas encore associé à l’instance."),
    generatedLoaderFiles: tr("Les fichiers générés par l’installateur du chargeur n’ont pas été vérifiés."),
    unknownLoader: tr("Impossible d’identifier la version exacte du chargeur. Aucune autre version n’a été installée."),
    legacyAssetCopies: tr("Les copies de ressources propres aux anciennes instances n’ont pas été modifiées ni vérifiées."),
    checksum: tr("L’empreinte officielle ne correspond pas au fichier reçu."),
    size: tr("La taille du fichier téléchargé est incorrecte."),
    network: tr("Impossible de terminer le téléchargement. Vérifiez votre connexion, puis réessayez."),
    notFound: tr("Le fichier est introuvable auprès de la source officielle."),
    notDownloadable: tr("Aucun téléchargement officiel disponible pour ce fichier."),
    untrustedSource: tr("L’adresse de téléchargement n’est pas une source officielle autorisée."),
    unsafePath: tr("Le chemin du fichier n’est pas autorisé dans le cache Minecraft."),
    invalidMetadata: tr("Les métadonnées officielles sont incomplètes ou invalides."),
    conflictingMetadata: tr("Les métadonnées officielles se contredisent pour ce fichier."),
    filesystem: tr("Impossible de lire ou d’écrire le fichier. Vérifiez les droits et l’espace disque.")
  } as Record<string, string>
});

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
  useLocale();
  const t = repairLabels();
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

