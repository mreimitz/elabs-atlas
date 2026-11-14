// `node scripts/heavy-run.mjs <label> -- <command> [args…]`: run a heavy command under the
// machine-wide lock (scripts/heavy-lock.mjs). `pnpm test` goes through it, so a whole suite
// started outside `pnpm gate` queues behind the other heavy runs instead of competing with them.
import { spawn } from "node:child_process";
import { holdHeavyLock, refuseProofRun } from "./heavy-lock.mjs";

const argv = process.argv.slice(2);
const dash = argv.indexOf("--");
if (dash < 1 || dash === argv.length - 1) {
  console.error(
    "usage: node scripts/heavy-run.mjs <label> -- <command> [args…]",
  );
  process.exit(2);
}
const label = argv.slice(0, dash).join(" ");
const [command, ...args] = argv.slice(dash + 1);

refuseProofRun(`\`${label}\` (the whole suite)`);
await holdHeavyLock(label);
const child = spawn(command, args, { stdio: "inherit", env: process.env });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => child.kill(signal));
child.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
child.on("close", (code, signal) => process.exit(code ?? (signal ? 128 : 1)));
