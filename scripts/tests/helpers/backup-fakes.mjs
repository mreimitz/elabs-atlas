import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  BACKUP_MANIFEST_NAME,
  buildBackupManifest,
  manifestBytes,
} from "../../../server/managed/backup-export-services.mjs";
import {
  createOutputRoot,
  writeExclusive,
  writeTreeFile,
} from "../../managed-output.mjs";

/**
 * A stand-in for openBackup() in scripts/backup-managed.mjs, for the nightly
 * job's tests: exportTo() writes the given documents and a real manifest
 * exactly as the backup CLI does (no database), record() appends to `rows`.
 * `failExport` makes the export fail like an unreachable database.
 */
const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
let runCounter = 0;

export function fakeBackup(
  documents,
  rows = [],
  { tenantId = "33333333-3333-4333-8333-333333333333", failExport = null } = {},
) {
  return async () => ({
    async exportTo(out) {
      if (failExport) throw failExport;
      const root = await createOutputRoot({
        absolute: out,
        uid: process.getuid?.() ?? null,
      });
      const items = [];
      for (const [path, text] of Object.entries(documents)) {
        const bytes = Buffer.from(text, "utf8");
        await writeTreeFile(root, { path, bytes, contentHash: sha(bytes) });
        items.push({
          path,
          contentHash: sha(bytes),
          byteLength: bytes.byteLength,
        });
      }
      const manifest = manifestBytes(
        buildBackupManifest({
          tenantId,
          sourceSchemaVersion: 11,
          areas: [],
          items,
        }),
      );
      await writeExclusive(join(root, BACKUP_MANIFEST_NAME), manifest);
      runCounter++;
      return Object.freeze({
        runId: `00000000-0000-4000-8000-${String(runCounter).padStart(12, "0")}`,
        tenantId,
        startedAt: "2026-10-05T01:00:00.000Z",
        documentCount: items.length,
        totalBytes: items.reduce((n, i) => n + i.byteLength, 0),
        manifestDigest: sha(manifest),
      });
    },
    async record({ exported, destination, gitCommit = null }) {
      const row = { runId: exported.runId, destination, gitCommit };
      rows.push(row);
      return {
        backup: "complete",
        ...exported,
        completedAt: "2026-10-05T01:00:05.000Z",
        destination,
        gitCommit,
      };
    },
    async close() {},
  });
}
