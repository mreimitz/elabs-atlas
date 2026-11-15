// `pnpm start:managed` on a developer machine: the managed server (server/managed/start.mjs) on
// the active pack's local `serverPort` when PORT is unset. The image never runs this: it starts
// server/managed/start.mjs itself with PORT=8080.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { localSettings } from "../server/local-settings.mjs";

const start = fileURLToPath(
  new URL("../server/managed/start.mjs", import.meta.url),
);
const env = { ...process.env };
env.PORT ??= String(localSettings().serverPort);
const child = spawn(process.execPath, [start, ...process.argv.slice(2)], {
  env,
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
