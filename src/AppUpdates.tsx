import React, { createContext, useContext, useEffect, useState } from 'react';
import { launcherBridge } from './services/bridge';

function updateMessage(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;
  return error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') || fallback;
}

function useUpdateControls() {
  const [updateInfo, setUpdateInfo] = useState<Awaited<ReturnType<typeof launcherBridge.checkForUpdates>> | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [confirmDownload, setConfirmDownload] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);
  const [downloadComplete, setDownloadComplete] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);

  useEffect(() => launcherBridge.onUpdateDownloadProgress(({ percent }) => setDownloadPercent(percent)), []);

  const handleCheckForUpdates = async () => {
    setUpdateError(null);
    if (updateInfo?.status === 'update-available' && updateInfo.latestVersion) {
      setConfirmDownload(true);
      return;
    }
    setCheckingUpdates(true);
    try {
      const result = await launcherBridge.checkForUpdates();
      setUpdateInfo(result);
      setConfirmDownload(result.status === 'update-available');
    } catch (error) {
      setUpdateError(updateMessage(error, 'La vérification a échoué. Réessaie plus tard.'));
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleDownloadUpdate = async () => {
    if (!updateInfo?.latestVersion) return;
    setConfirmDownload(false);
    setDownloadingUpdate(true);
    setDownloadPercent(null);
    setUpdateError(null);
    try {
      const result = await launcherBridge.downloadUpdate(updateInfo.latestVersion);
      if (result.refreshRequired) {
        setUpdateInfo(null);
        setUpdateError('La version disponible a changé. Vérifie à nouveau les mises à jour.');
      } else if (!result.canceled) {
        setDownloadComplete(true);
      }
    } catch (error) {
      setUpdateError(updateMessage(error, 'Le téléchargement a échoué.'));
    } finally {
      setDownloadingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    setInstallingUpdate(true);
    setUpdateError(null);
    try {
      await launcherBridge.installDownloadedUpdate();
      setUpdateInfo(null);
      setDownloadComplete(false);
    } catch (error) {
      setUpdateError(updateMessage(error, 'Impossible d’ouvrir l’installateur GitHub.'));
    } finally { setInstallingUpdate(false); }
  };

  return {
    updateInfo, checkingUpdates, updateError, confirmDownload, downloadingUpdate,
    downloadPercent, downloadComplete, installingUpdate, handleInstallUpdate, setDownloadComplete, setConfirmDownload, handleCheckForUpdates, handleDownloadUpdate,
  };
}

const UpdateContext = createContext<ReturnType<typeof useUpdateControls> | null>(null);

export function AppUpdates({ children }: { children: React.ReactNode }) {
  // The download and its UI state outlive the Settings route.
  const value = useUpdateControls();
  return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>;
}

export function useAppUpdates() {
  const value = useContext(UpdateContext);
  if (!value) throw new Error('Missing AppUpdates provider');
  return value;
}
