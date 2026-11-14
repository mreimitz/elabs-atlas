import {
  installSignalHandlers,
  runNightlyBackup,
} from "../../backup-nightly.mjs";
import { fakeBackup } from "./backup-fakes.mjs";

/**
 * Child process for the nightly job's signal test: the real job with the
 * real signal handlers and the real git runner (git and ssh as their own
 * process group), a fake export (no database) and an SSH remote on a local
 * port that accepts connections and never answers, so ssh blocks until the
 * parent sends a signal. Arguments: <temp root> <port>.
 */
const [tmpRoot, port] = process.argv.slice(2);
installSignalHandlers();
const KEY =
  "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAAc2VjcmV0LWtleS1tYXRlcmlhbA==\n-----END OPENSSH PRIVATE KEY-----\n";
try {
  await runNightlyBackup({
    env: {
      ATLAS_BACKUP_DATABASE_URL:
        "postgresql://atlas_backup:db-secret@127.0.0.1:5432/atlas",
      ATLAS_BACKUP_DATABASE_TLS: "disable",
      ATLAS_BACKUP_TENANT_ID: "33333333-3333-4333-8333-333333333333",
      ATLAS_BACKUP_GIT_URL: `ssh://git@127.0.0.1:${port}/atlas/backup.git`,
      ATLAS_BACKUP_GIT_SSH_KEY: KEY,
      ATLAS_BACKUP_GIT_KNOWN_HOSTS: `[127.0.0.1]:${port} ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl`,
      PATH: process.env.PATH,
    },
    deps: {
      tmpRoot,
      openBackup: fakeBackup({ "team/diagrams/a.yaml": "a: 1\n" }),
    },
  });
  console.log(JSON.stringify({ unexpected: "completed" }));
} catch (error) {
  console.log(JSON.stringify({ unexpected: "failed", code: error?.code }));
}
process.exitCode = 3;
