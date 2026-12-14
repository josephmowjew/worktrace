import { ArrowUpCircle, RefreshCw } from "lucide-react";
import { ModalShell } from "./ModalShell";
import { Button } from "./Button";
import type { StagedUpdate } from "../../types/appUpdates";

function formatPubDate(pubDate: string | null): string | null {
  if (!pubDate) return null;
  const parsed = new Date(pubDate);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toLocaleDateString();
}

/**
 * Offers a restart once the background check has downloaded an update.
 * Nothing here starts a download — it is already on disk and verified.
 */
export function UpdateReadyDialog({
  update,
  isInstalling,
  installError,
  onInstall,
  onDismiss,
}: {
  update: StagedUpdate;
  isInstalling: boolean;
  installError?: string | null;
  onInstall: () => void;
  onDismiss: () => void;
}) {
  const releasedOn = formatPubDate(update.pubDate);

  return (
    <ModalShell
      title="Update ready"
      description={`WorkTrace ${update.version} has been downloaded and is ready to install.`}
      onClose={onDismiss}
    >
      <div className="space-y-4 p-5">
        <div className="flex items-start gap-3 rounded-lg border border-[var(--wt-border)] bg-[var(--wt-surface-muted)] p-3">
          <ArrowUpCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--wt-accent-text)]" />
          <div className="min-w-0 space-y-1">
            <p className="text-xs text-[var(--wt-text-muted)]">
              You are on {update.currentVersion}
              {releasedOn ? ` · released ${releasedOn}` : ""}
            </p>
            {update.notes ? (
              <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap text-xs text-[var(--wt-text)]">
                {update.notes}
              </pre>
            ) : null}
          </div>
        </div>
        <p className="text-xs leading-5 text-[var(--wt-text-muted)]">
          Restarting applies the update. Your tasks, notes, and settings stay on this device.
        </p>
        {installError ? (
          <p role="alert" className="rounded-lg border border-red-500/25 bg-red-500/10 p-2.5 text-xs text-red-600 dark:text-red-200">
            {installError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onDismiss} disabled={isInstalling}>
            Later
          </Button>
          <Button variant="primary" onClick={onInstall} disabled={isInstalling}>
            <RefreshCw className={`h-4 w-4 ${isInstalling ? "animate-spin" : ""}`} />
            {isInstalling ? "Restarting..." : "Restart and update"}
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}
