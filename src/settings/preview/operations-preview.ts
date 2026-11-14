/** In-memory local operations preview. Never contacts GitHub or writes a configuration. */
import { ManagedApiError } from "../../managed/client";
import type { OperationsClient, OperationsStatus } from "../operations-client";
export function createOperationsPreview(
  available: () => boolean,
): OperationsClient {
  const status: OperationsStatus = {
    updates: {
      repository: "your-team/atlas",
      tokenConfigured: false,
      automaticChecks: true,
      currentVersion: "0.1.0",
      availableVersion: "0.2.0",
      releaseUrl: "https://github.com/your-team/atlas/releases",
      checkedAt: "2026-10-08T08:00:00Z",
      state: "idle",
      stage: null,
      error: null,
    },
    backup: {
      repository: "example/atlas-backup",
      branch: "main",
      tokenConfigured: true,
      enabled: false,
      lastRunAt: null,
      lastCommit: null,
      state: "idle",
      error: null,
    },
  };
  async function read() {
    if (!available())
      throw new ManagedApiError(404, "not-found", "Not available");
    return structuredClone(status);
  }
  return {
    status: read,
    saveUpdates: async ({ repository, token }) => {
      await read();
      status.updates.repository = repository;
      if (token !== undefined) status.updates.tokenConfigured = !!token;
      return read();
    },
    saveBackup: async ({ repository, branch, enabled, token }) => {
      await read();
      Object.assign(status.backup, { repository, branch, enabled });
      if (token !== undefined) status.backup.tokenConfigured = !!token;
      return read();
    },
    checkUpdates: async () => {
      await read();
      status.updates.checkedAt = new Date().toISOString();
      return read();
    },
    checkBackup: read,
    install: async (version) => {
      await read();
      status.updates.state = "installing";
      status.updates.stage = "Preparing update";
      setTimeout(() => {
        Object.assign(status.updates, {
          state: "succeeded",
          stage: null,
          currentVersion: version,
          availableVersion: null,
        });
      }, 1000);
      return read();
    },
    runBackup: async () => {
      await read();
      status.backup.state = "running";
      setTimeout(() => {
        Object.assign(status.backup, {
          state: "succeeded",
          lastRunAt: new Date().toISOString(),
          lastCommit: "a1b2c3d4e5f6",
        });
      }, 1000);
      return read();
    },
  };
}
