export type AppVersionInfo = {
  version: string;
};

export type ReleaseNoteItem = {
  version: string;
  publishedAt: string | null;
  notes: string;
};

export type ReleaseNotesPayload = {
  source: string;
  releases: ReleaseNoteItem[];
};

/**
 * Result of a manual update check. The backend now downloads the installer as
 * part of the check, so `available` means "downloaded and ready to install".
 */
export type UpdateCheckResult = {
  status: "available" | "up_to_date" | "error";
  currentVersion: string;
  latestVersion: string | null;
  notes: string | null;
  pubDate: string | null;
  error: string | null;
};

/** Push payload emitted by the background update check. */
export type UpdateEventPayload = {
  status: string;
  currentVersion: string;
  latestVersion: string | null;
  notes: string | null;
  pubDate: string | null;
  error: string | null;
};

/** Snapshot for a window that mounted after the background check finished. */
export type UpdateStatusSnapshot = {
  status: "idle" | "ready" | string;
  currentVersion: string;
  latestVersion: string | null;
  notes: string | null;
  pubDate: string | null;
};

/** A downloaded update waiting for the user to restart. */
export type StagedUpdate = {
  version: string;
  currentVersion: string;
  notes: string | null;
  pubDate: string | null;
};
