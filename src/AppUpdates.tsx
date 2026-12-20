import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { isElectron, launcherBridge } from './services/bridge';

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
  const operation = useRef(false);

  useEffect(() => launcherBridge.onUpdateDownloadProgress(({ percent }) => setDownloadPercent(percent)), []);
  useEffect(() => {
    if (!isElectron()) return;
    let active = true;
    const check = async () => {
      if (operation.current) return;
      operation.current = true;
      setCheckingUpdates(true);
      try {
        const result = await launcherBridge.checkForUpdates();
        if (active) setUpdateInfo(result);
      } catch { /* A manual check can report network errors. */ }
      finally {
        operation.current = false;
        if (active) setCheckingUpdates(false);
      }
    };
    const initial = window.setTimeout(() => void check(), 3000);
    const interval = window.setInterval(() => void check(), 6 * 60 * 60 * 1000);
    return () => { active = false; window.clearTimeout(initial); window.clearInterval(interval); };
  }, []);

  const handleCheckForUpdates = async () => {
    if (operation.current) return;
    setUpdateError(null);
    if (updateInfo?.status === 'update-available' && updateInfo.latestVersion) {
      setConfirmDownload(true);
      return;
    }
    setCheckingUpdates(true);
    operation.current = true;
    try {
      const result = await launcherBridge.checkForUpdates();
      setUpdateInfo(result);
      setConfirmDownload(result.status === 'update-available');
    } catch (error) {
      setUpdateError(updateMessage(error, 'La vérification a échoué. Réessaie plus tard.'));
    } finally {
      operation.current = false;
      setCheckingUpdates(false);
    }
  };

  const handleDownloadUpdate = async () => {
    if (!updateInfo?.latestVersion || operation.current) return;
    operation.current = true;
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
      operation.current = false;
      setDownloadingUpdate(false);
    }
  };

  return {
    updateInfo, checkingUpdates, updateError, confirmDownload, downloadingUpdate,
    downloadPercent, downloadComplete, setConfirmDownload, handleCheckForUpdates, handleDownloadUpdate,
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
