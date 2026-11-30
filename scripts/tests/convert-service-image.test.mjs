import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { REQUEST_ID_PATTERN } from "../../server/managed/request-id.mjs";
import { imageBuildArgs } from "../local-image.mjs";

/**
 * DG-388 convert service image: its build context is its own deny-by-default list, it installs
 * every package by hash from one lock, carries the models it needs so it never downloads at
 * run time, copies only the service module, and runs unprivileged on a pinned base.
 * `pnpm smoke:convert` proves the built image; this file proves the recipe.
 */
const text = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const instructions = (source) =>
  source
    .replace(/\\\n\s*/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));

test("the convert image context is deny-by-default and names only the lock and the service", async () => {
  const ignore = (await text("services/convert/Dockerfile.dockerignore"))
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));
  assert.deepEqual(ignore, [
    "**",
    "!services/convert/requirements.lock",
    "!services/convert/service.py",
  ]);
});

test("the convert image installs by hash, fetches its models at build time and runs offline as an unprivileged user", async () => {
  const lines = instructions(await text("services/convert/Dockerfile"));
  assert.deepEqual(
    lines.filter((line) => line.startsWith("COPY")),
    [
      "COPY services/convert/requirements.lock /tmp/requirements.lock",
      "COPY --from=build /opt/venv/ /opt/venv/",
      "COPY --from=build /opt/models/ /opt/models/",
      "COPY services/convert/service.py /app/services/convert/service.py",
    ],
  );
  const bases = lines
    .filter((line) => line.startsWith("FROM "))
    .map((line) => line.split(" ")[1]);
  assert.equal(bases.length, 2);
  assert.equal(bases[0], bases[1], "one base for both stages");
  assert.match(bases[0], /^python:3\.12-slim-bookworm@sha256:[0-9a-f]{64}$/);
  const install = lines.find((line) => line.includes("pip install"));
  for (const flag of ["--require-hashes", "--no-deps", "--only-binary :all:"])
    assert.ok(install.includes(flag), flag);
  assert.ok(
    install.includes("--extra-index-url https://download.pytorch.org/whl/cpu"),
  );
  assert.ok(
    lines.some((line) =>
      line.includes(
        "docling-tools models download --output-dir /opt/models layout tableformer rapidocr",
      ),
    ),
  );
  const runtime = lines.slice(
    lines.findIndex((line) => line.endsWith(" AS runtime")),
  );
  const env = runtime.filter((line) => line.startsWith("ENV ")).join(" ");
  for (const setting of [
    "HF_HUB_OFFLINE=1",
    "TRANSFORMERS_OFFLINE=1",
    "ATLAS_CONVERT_ARTIFACTS=/opt/models",
    "PORT=8091",
  ])
    assert.ok(env.includes(setting), setting);
  assert.ok(runtime.includes("USER convert"));
  assert.ok(!runtime.some((line) => /^USER (root|0)\b/.test(line)));
  assert.equal(
    runtime.at(-1),
    'CMD ["python", "-I", "/app/services/convert/service.py"]',
  );
  assert.ok(runtime.some((line) => line.startsWith("HEALTHCHECK ")));
  const keywords = lines.map((line) => line.split(" ")[0]);
  for (const forbidden of ["ARG", "SECRET", "ADD"])
    assert.ok(!keywords.includes(forbidden), forbidden);
  assert.ok(!lines.some((line) => line.includes("TOKEN=")));
});

test("the convert image has its own build and smoke commands", async () => {
  const manifest = JSON.parse(await text("package.json"));
  assert.equal(
    manifest.scripts["image:convert"],
    "node scripts/local-image.mjs convert",
  );
  assert.equal(
    manifest.scripts["smoke:convert"],
    "node scripts/smoke-convert-image.mjs",
  );
  assert.deepEqual(imageBuildArgs("convert", { convert: "x-convert-test" }), [
    "build",
    "--file",
    "services/convert/Dockerfile",
    "--tag",
    "x-convert-test",
    ".",
  ]);
});

test("the lock pins every package with hashes, CPU-only torch and no CUDA", async () => {
  const lock = await text("services/convert/requirements.lock");
  const pins = [...lock.matchAll(/^([a-z0-9][a-z0-9._-]*)==(\S+) \\$/gm)].map(
    (match) => [match[1], match[2]],
  );
  assert.ok(pins.length > 50, "every transitive package is pinned");
  const lines = lock.split("\n").filter((line) => line && !/^\s*#/.test(line));
  for (const line of lines)
    assert.match(
      line,
      /^([a-z0-9][a-z0-9._-]*==\S+ \\|\s+--hash=sha256:[0-9a-f]{64}( \\)?)$/,
      line,
    );
  const versions = Object.fromEntries(pins);
  assert.equal(versions.docling, "2.152.0");
  assert.match(versions.torch, /\+cpu$/);
  assert.match(versions.torchvision, /\+cpu$/);
  assert.ok(
    !pins.some(([name]) => /^(nvidia-|cuda-|triton$)/.test(name)),
    "no GPU package",
  );
  assert.match(
    await text("services/convert/requirements.in"),
    /^docling==2\.152\.0$/m,
  );
});

test("the service's request ID pattern is the web server's, copied", async () => {
  // DG-81: the service logs a forwarded X-Request-Id only when it matches the app's pattern.
  const source = await text("services/convert/service.py");
  const copied = source.match(
    /^REQUEST_ID_PATTERN = re\.compile\(r"(.+)"\)$/m,
  )?.[1];
  assert.equal(copied, REQUEST_ID_PATTERN.source);
  assert.equal(REQUEST_ID_PATTERN.flags, "");
});

test("the service reads its token from the environment, compares it in constant time and serves HTTP from the standard library", async () => {
  const source = await text("services/convert/service.py");
  assert.ok(source.includes('os.environ.get("ATLAS_CONVERT_SERVICE_TOKEN"'));
  assert.ok(source.includes("hmac.compare_digest"));
  // Docling loads inside the engine; the HTTP layer imports only the standard library.
  const head = source.slice(0, source.indexOf("\n# ----"));
  const modules = [...head.matchAll(/^(?:import|from) (\S+)/gm)].map(
    (match) => match[1],
  );
  assert.ok(modules.length > 5);
  const standard = new Set([
    "__future__",
    "base64",
    "binascii",
    "hashlib",
    "hmac",
    "json",
    "os",
    "queue",
    "re",
    "signal",
    "sys",
    "threading",
    "time",
    "http.server",
  ]);
  for (const name of modules) assert.ok(standard.has(name), name);
});
