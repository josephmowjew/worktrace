import type {
  AppVersionInfo,
  ReleaseNotesPayload,
  UpdateCheckResult,
  UpdateStatusSnapshot,
} from "../../types/appUpdates";
import { callCommand } from "./client";

export function getAppVersion() {
  return callCommand<AppVersionInfo>("get_app_version");
}

export function getReleaseNotes() {
  return callCommand<ReleaseNotesPayload>("get_release_notes");
}

/** Snapshot of any update the background check has already downloaded. */
export function getUpdateStatus() {
  return callCommand<UpdateStatusSnapshot>("get_update_status");
}

/** Checks, downloads, and reports readiness in one step. */
export function checkForAppUpdate() {
  return callCommand<UpdateCheckResult>("check_for_app_update");
}

/** Installs the downloaded update and restarts. */
export function installAppUpdate() {
  return callCommand<boolean>("install_app_update");
}
