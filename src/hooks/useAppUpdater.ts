import { useCallback, useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "installing"
  | "error";

export interface AppUpdaterState {
  currentVersion: string;
  status: UpdateStatus;
  availableVersion: string | null;
  releaseNotes: string | null;
  downloadedBytes: number;
  totalBytes: number | null;
  error: string | null;
  checkForUpdates: (silent?: boolean) => Promise<boolean>;
  installUpdate: () => Promise<void>;
}

export function useAppUpdater(): AppUpdaterState {
  const [currentVersion, setCurrentVersion] = useState<string>("");
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [availableVersion, setAvailableVersion] = useState<string | null>(null);
  const [releaseNotes, setReleaseNotes] = useState<string | null>(null);
  const [downloadedBytes, setDownloadedBytes] = useState<number>(0);
  const [totalBytes, setTotalBytes] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pendingUpdateRef = useRef<Update | null>(null);
  const checkingRef = useRef<boolean>(false);

  useEffect(() => {
    getVersion()
      .then((v) => setCurrentVersion(v))
      .catch(() => setCurrentVersion("0.1.0"));
  }, []);

  const checkForUpdates = useCallback(async (silent = false): Promise<boolean> => {
    if (checkingRef.current) return false;
    checkingRef.current = true;
    if (!silent) {
      setStatus("checking");
      setError(null);
    }

    try {
      const update = await check();
      if (pendingUpdateRef.current) {
        pendingUpdateRef.current.close().catch(() => {});
        pendingUpdateRef.current = null;
      }

      if (update) {
        pendingUpdateRef.current = update;
        setAvailableVersion(update.version);
        setReleaseNotes(update.body?.trim() || null);
        setStatus("available");
        setError(null);
        return true;
      } else if (!silent) {
        setAvailableVersion(null);
        setReleaseNotes(null);
        setStatus("up-to-date");
      }
      return false;
    } catch (err) {
      if (!silent) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus("error");
      }
      return false;
    } finally {
      checkingRef.current = false;
    }
  }, []);

  const installUpdate = useCallback(async () => {
    const update = pendingUpdateRef.current;
    if (!update) return;

    setStatus("downloading");
    setDownloadedBytes(0);
    setTotalBytes(null);
    setError(null);

    let downloaded = 0;
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          setTotalBytes(event.data.contentLength ?? null);
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          setDownloadedBytes(downloaded);
        } else if (event.event === "Finished") {
          setStatus("installing");
        }
      });
      await relaunch();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setStatus("error");
    }
  }, []);

  // Silent background check shortly after launch (never blocks or shows errors if offline)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      checkForUpdates(true);
    }, 4500);
    return () => {
      window.clearTimeout(timer);
      if (pendingUpdateRef.current) {
        pendingUpdateRef.current.close().catch(() => {});
        pendingUpdateRef.current = null;
      }
    };
  }, [checkForUpdates]);

  return {
    currentVersion,
    status,
    availableVersion,
    releaseNotes,
    downloadedBytes,
    totalBytes,
    error,
    checkForUpdates,
    installUpdate,
  };
}
