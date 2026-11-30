import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { imageBuildArgs } from "../local-image.mjs";
import { A4_LABELS } from "../image-labels.mjs";

/**
 * DG-226 render service image: its build context is its own deny-by-default list, it copies
 * only the service modules, playwright-core and the Inter files, runs unprivileged, and uses
 * the web image's pinned base.
 */
const text = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const instructions = (source) =>
  source
    .replace(/\\\n\s*/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));

test("the render image context is deny-by-default and names only what the image needs", async () => {
  const ignore = (await text("services/render/Dockerfile.dockerignore"))
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));
  assert.deepEqual(ignore, [
    "**",
    "!package.json",
    "!pnpm-lock.yaml",
    "!patches/",
    "!patches/*.patch",
    "!services/render/service.mjs",
    "!services/render/start.mjs",
  ]);
});

test("the render image copies only the service, playwright-core and Inter, and runs as node", async () => {
  const lines = instructions(await text("services/render/Dockerfile"));
  const copies = lines.filter((line) => line.startsWith("COPY"));
  assert.deepEqual(copies, [
    "COPY package.json pnpm-lock.yaml ./",
    "COPY patches/ ./patches/",
    "COPY --from=build /stage/node_modules/ ./node_modules/",
    "COPY --from=build /stage/fonts/inter/ /usr/local/share/fonts/inter/",
    "COPY services/render/service.mjs services/render/start.mjs ./services/render/",
  ]);
  const web = instructions(await text("Dockerfile"));
  const webBase = web
    .find((line) => line.startsWith("FROM node:"))
    .split(" ")[1];
  const bases = lines
    .filter((line) => line.startsWith("FROM "))
    .map((line) => line.split(" ")[1]);
  assert.deepEqual(
    bases,
    [webBase, webBase],
    "same pinned base as the web image",
  );
  assert.match(webBase, /@sha256:[0-9a-f]{64}$/);
  const runtime = lines.slice(
    lines.findIndex((l) => l.startsWith("FROM ") && l.endsWith("AS runtime")),
  );
  assert.ok(runtime.includes("USER node"));
  assert.equal(runtime.at(-1), 'CMD ["node", "services/render/start.mjs"]');
  assert.ok(lines.some((line) => /--only-shell chromium/.test(line)));
  assert.ok(
    lines.some((line) => /fc-list : family \| grep -qx 'Inter'/.test(line)),
  );
  // Chromium does not open WOFF2 system fonts: Inter is installed as TrueType.
  assert.ok(lines.some((line) => /woff2_decompress/.test(line)));
  assert.ok(
    lines.some((line) => /rm \/stage\/fonts\/inter\/\*\.woff2/.test(line)),
  );
  // No build argument may carry a secret; the only ARGs are the contract A4 label values
  // (scripts/image-labels.mjs), each a public build fact.
  const a4Args = new Set(A4_LABELS.map(({ arg }) => arg));
  for (const line of lines.filter((l) => l.startsWith("ARG "))) {
    assert.ok(a4Args.has(line.slice(4).split("=")[0]), `unexpected ${line}`);
  }
  assert.ok(!lines.some((line) => /SECRET|TOKEN/.test(line.split(" ")[0])));
  const manifest = JSON.parse(await text("package.json"));
  // The tag is the active pack's local settings (`imagePrefix`; scripts/local-image.mjs).
  assert.equal(
    manifest.scripts["image:render"],
    "node scripts/local-image.mjs render",
  );
  assert.deepEqual(imageBuildArgs("render", { render: "x-render-test" }), [
    "build",
    "--file",
    "services/render/Dockerfile",
    "--tag",
    "x-render-test",
    ".",
  ]);
  assert.equal(
    manifest.scripts["smoke:render"],
    "node scripts/smoke-render-image.mjs",
  );
});

test("the service imports nothing from the Atlas server or the repository sources", async () => {
  for (const file of [
    "services/render/service.mjs",
    "services/render/start.mjs",
  ]) {
    const source = await text(file);
    const imports = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    for (const spec of imports)
      assert.ok(
        spec.startsWith("node:") || spec === "./service.mjs",
        `${file} imports ${spec}`,
      );
  }
});

test("the entry point launches Chromium with the service's network-closing arguments", async () => {
  const start = await text("services/render/start.mjs");
  const launches = [...start.matchAll(/args:\s*([^\n]+)/g)].map((m) => m[1]);
  assert.deepEqual(launches, ["[...CHROMIUM_ARGS],"]);
  const { CHROMIUM_ARGS } = await import("../../services/render/service.mjs");
  for (const arg of [
    "--proxy-server=http://127.0.0.1:9",
    "--proxy-bypass-list=<-loopback>",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  ])
    assert.ok(CHROMIUM_ARGS.includes(arg), arg);
});
