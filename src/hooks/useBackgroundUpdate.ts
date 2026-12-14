import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getUpdateStatus, installAppUpdate } from "../lib/api/appUpdates";
import type { StagedUpdate, UpdateEventPayload, UpdateStatusSnapshot } from "../types/appUpdates";

const UPDATE_STATUS_EVENT = "app-update://status";

function toStaged(
  payload: Pick<UpdateEventPayload | UpdateStatusSnapshot, "currentVersion" | "latestVersion" | "notes" | "pubDate">,
): StagedUpdate | null {
  if (!payload.latestVersion) return null;
  return {
    version: payload.latestVersion,
    currentVersion: payload.currentVersion,
    notes: payload.notes,
    pubDate: payload.pubDate,
  };
}

/**
 * Tracks an update the Rust side downloads in the background.
 *
 * The backend owns the schedule; this only surfaces the result. A window can
 * mount after the check already finished (a reload, or the todo widget), so we
 * read the current snapshot once and then listen for future changes.
 */
export function useBackgroundUpdate() {
  const [staged, setStaged] = useState<StagedUpdate | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [isInstalling, setIsInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  useEffect(() => {
    if (!isDesktop) return;

    let disposed = false;
    let unlisten: (() => void) | undefined;

    void getUpdateStatus()
      .then((snapshot) => {
        if (disposed || snapshot.status !== "ready") return;
        const next = toStaged(snapshot);
        if (next) setStaged(next);
      })
      .catch(() => {});

    void listen<UpdateEventPayload>(UPDATE_STATUS_EVENT, (event) => {
      if (event.payload.status !== "ready") return;
      const next = toStaged(event.payload);
      if (next) setStaged(next);
    })
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [isDesktop]);

  const install = useCallback(async () => {
    setIsInstalling(true);
    setInstallError(null);
    try {
      await installAppUpdate();
      // Success means the app is restarting, so there is nothing to reset for a
      // win/linux flow that replaced the process. If we do return, the update is
      // still staged and the user can try again.
      setIsInstalling(false);
    } catch (error) {
      setIsInstalling(false);
      setInstallError(error instanceof Error ? error.message : "The update could not be installed.");
    }
  }, []);

  // Dismissal is per-version: a newer release should prompt again.
  const dismiss = useCallback(() => setDismissedVersion(staged?.version ?? null), [staged]);
  const show = useCallback(() => setDismissedVersion(null), []);

  return {
    stagedUpdate: staged,
    isInstalling,
    installError,
    isPromptVisible: Boolean(staged) && dismissedVersion !== staged?.version,
    dismiss,
    show,
    install,
  };
}
