import { callCommand } from "./client";
import type { BackupResult } from "../../types/settings";

export function createBackup() {
  return callCommand<BackupResult>("create_backup");
}
