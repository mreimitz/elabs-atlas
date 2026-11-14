/** Local client discovery checks only: no model request, MCP connection or login. */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { clientRoot, registerCodex } from "./authoring-package.mjs";

export function verifyClaude(profile) {
  const root = clientRoot(profile);
  const result = spawnSync("claude", ["plugin", "validate", "--json", root], {
    cwd: root,
    encoding: "utf8",
    timeout: 25000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(
      `Claude plugin validation failed: ${result.stdout || result.stderr}`,
    );
  return {
    client: "claude",
    kind: "plugin-validation",
    root,
    result: JSON.parse(result.stdout),
  };
}
export async function verifyClaudeDiscovery(profile, project) {
  const root = clientRoot(profile);
  return new Promise((resolve, reject) => {
    const child = spawn(
      "claude",
      [
        "--bare",
        "--plugin-dir",
        root,
        "--print",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
      ],
      { cwd: path.resolve(project), stdio: ["pipe", "pipe", "pipe"] },
    );
    let buffer = "";
    let settled = false;
    const timer = setTimeout(
      () => finish(new Error("Claude discovery timed out")),
      25000,
    );
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      if (error) reject(error);
      else resolve(value);
    }
    child.on("error", (error) => finish(error));
    child.on("exit", (code) => {
      if (!settled)
        finish(new Error(`Claude discovery exited early (${code})`));
    });
    child.stderr.on("data", () => {});
    child.stdout.on("data", (data) => {
      buffer += data;
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.type !== "control_response") continue;
        const commands = (message.response?.response?.commands ?? [])
          .filter((command) => command.name.startsWith("atlas-authoring:"))
          .map(({ name }) => name)
          .sort();
        const expected = [
          "atlas",
          "atlas-comments",
          "atlas-diagrams",
          "atlas-documents",
          "atlas-illustrations",
          "atlas-stories",
        ].map((name) => `atlas-authoring:${name}`);
        if (JSON.stringify(commands) !== JSON.stringify(expected))
          finish(
            new Error(
              `Claude discovery missing skills: ${JSON.stringify(commands)}`,
            ),
          );
        else
          finish(null, {
            client: "claude",
            kind: "actual-command-discovery",
            root,
            project: path.resolve(project),
            commands,
          });
      }
    });
    child.stdin.write(
      `${JSON.stringify({ type: "control_request", request_id: "init", request: { subtype: "initialize" } })}\n`,
    );
  });
}
export async function verifyCodex(profile, project) {
  const root = clientRoot(profile);
  const cwd = path.resolve(project);
  const registered = registerCodex(profile, cwd);
  const stateDirectory = path.resolve(profile, "client-proof-state");
  fs.mkdirSync(stateDirectory, { recursive: true });
  return new Promise((resolve, reject) => {
    const child = spawn(
      "codex",
      [
        "app-server",
        "--stdio",
        "-c",
        `sqlite_home=${JSON.stringify(stateDirectory)}`,
      ],
      { cwd, stdio: ["pipe", "pipe", "pipe"] },
    );
    let buffer = "";
    let settled = false;
    const timer = setTimeout(
      () => finish(new Error("Codex skill discovery timed out")),
      25000,
    );
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      if (error) reject(error);
      else resolve(value);
    }
    const send = (value) => child.stdin.write(`${JSON.stringify(value)}\n`);
    child.on("error", (error) => finish(error));
    child.on("exit", (code) => {
      if (!settled) finish(new Error(`Codex discovery exited early (${code})`));
    });
    child.stderr.on("data", () => {}); // Never persist unrelated user configuration/logs.
    child.stdout.on("data", (data) => {
      buffer += data;
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.error) {
          finish(new Error(JSON.stringify(message.error)));
          return;
        }
        if (message.id === 1) {
          send({ jsonrpc: "2.0", method: "initialized", params: {} });
          send({
            jsonrpc: "2.0",
            id: 2,
            method: "skills/list",
            params: { cwds: [cwd], forceReload: true },
          });
        }
        if (message.id === 2) {
          const entries = message.result.data ?? [];
          const skills = entries
            .flatMap((entry) => entry.skills ?? [])
            .filter((skill) => registered.includes(skill.path));
          const errors = entries
            .flatMap((entry) => entry.errors ?? [])
            .filter((error) => error.path.startsWith(`${cwd}${path.sep}`));
          const names = skills.map((skill) => skill.name).sort();
          const expected = [
            "atlas",
            "atlas-comments",
            "atlas-diagrams",
            "atlas-documents",
            "atlas-illustrations",
            "atlas-stories",
          ];
          if (
            errors.length ||
            JSON.stringify(names) !== JSON.stringify(expected)
          )
            finish(
              new Error(
                `Codex did not discover the six installed skills: ${JSON.stringify({ names, errors })}`,
              ),
            );
          else
            finish(null, {
              client: "codex",
              kind: "actual-skills-list",
              root,
              project: cwd,
              skills: skills.map(({ name, path: file }) => ({
                name,
                path: file,
              })),
              errors,
            });
        }
      }
    });
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: "atlas-package-proof", version: "1.0.0" } },
    });
  });
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    if (process.argv.length !== 5)
      throw new Error(
        "Usage: node scripts/authoring-package-clients.mjs <claude-profile> <codex-profile> <unrelated-project>",
      );
    console.log(
      JSON.stringify(
        [
          verifyClaude(process.argv[2]),
          await verifyClaudeDiscovery(process.argv[2], process.argv[4]),
          await verifyCodex(process.argv[3], process.argv[4]),
        ],
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
