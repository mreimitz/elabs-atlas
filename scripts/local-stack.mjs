// `pnpm local`, `pnpm local:stop`, `pnpm local:entra:stop`: Docker Compose for the local stack
// (compose.yaml) or the one with Entra sign-in (compose.entra.yaml), with the project names and
// ports of the active pack's local settings (server/local-settings.mjs). The Compose files name
// none of their own and refuse to start without them, so a fork's stack never takes another
// checkout's containers, images or ports.
//
//   node scripts/local-stack.mjs local|entra <docker compose arguments...>
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { composeEnv } from "../server/local-settings.mjs";

const FILES = { local: "compose.yaml", entra: "compose.entra.yaml" };

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  const [stack, ...args] = process.argv.slice(2);
  if (!FILES[stack] || !args.length) {
    console.error(
      "Usage: node scripts/local-stack.mjs local|entra <docker compose arguments...>",
    );
    process.exitCode = 2;
  } else {
    const result = spawnSync(
      "docker",
      ["compose", "-f", FILES[stack], ...args],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        env: { ...process.env, ...composeEnv() },
        stdio: "inherit",
      },
    );
    process.exitCode = result.status ?? 1;
  }
}
