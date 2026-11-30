import assert from "node:assert/strict";
import { testImageTags } from "../server/local-settings.mjs";
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * DG-226 render service image smoke (`pnpm smoke:render [tag]`, after `pnpm image:render`).
 * Runs only local containers on a throwaway internal Docker network (no egress), never pushes
 * or deploys, and removes exactly the containers and network it created on every path.
 *
 * A second container from the same image serves a tiny static fixture page (three
 * `[data-render-page]` elements, the `renderState` ready signal, a measure hook) as the job
 * origin. The smoke checks healthz, the bearer check, the origin allowlist, a PDF and PNG job,
 * that every fixture request carried the grant, that the logs never contain it, the
 * unprivileged user, and that Inter is installed as a system font.
 */
const exec = promisify(execFile);
const tag = process.argv[2] ?? testImageTags().render;
const run = `${process.pid}-${randomBytes(4).toString("hex")}`;
const label = `atlas.smoke=${run}`;
const network = `atlas-render-smoke-${run}`;
const renderName = `atlas-render-smoke-${run}`;
const fixtureName = `atlas-render-fixture-${run}`;
const fixtureAlias = "render-fixture";
const ORIGIN = `http://${fixtureAlias}:8099`;
const TOKEN = randomBytes(32).toString("hex");
const GRANT = `smoke-grant-${randomBytes(16).toString("hex")}`;
const owned = { containers: [], networks: [] };
const STEP_TIMEOUT_MS = 120_000;

async function docker(...args) {
  try {
    const { stdout } = await exec("docker", args, {
      maxBuffer: 16_000_000,
      timeout: STEP_TIMEOUT_MS,
      killSignal: "SIGKILL",
    });
    return stdout.trim();
  } catch (error) {
    if (error.killed)
      throw new Error(
        `Watchdog: "docker ${args.slice(0, 2).join(" ")}" gave no completion within ${STEP_TIMEOUT_MS / 1000}s`,
        { cause: error },
      );
    throw error;
  }
}

async function cleanup() {
  const failures = [];
  for (const container of owned.containers.splice(0))
    await docker("rm", "-f", container).catch(() => failures.push(container));
  for (const name of owned.networks.splice(0))
    await docker("network", "rm", name).catch(() => failures.push(name));
  if (failures.length)
    console.error(
      `Smoke cleanup left behind (remove manually, label ${label}): ${failures.join(", ")}`,
    );
}

for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    void cleanup().finally(() => process.exit(130));
  });

/** The fixture origin: a static page server run with the image's own Node. */
const FIXTURE_SERVER = `
const http = require("node:http");
const page = (n) => \`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>smoke</title>
<style>@page { size: 960px 540px; margin: 0 } html, body { margin: 0 }
[data-render-page] { width: 960px; height: 540px; box-sizing: border-box; padding: 48px;
  break-after: page; overflow: hidden; font-family: Inter, sans-serif; background: #fff }
#probe-a { font: 32px Inter, monospace; position: absolute; visibility: hidden }
/* The font probes sit inside page 0: content after the last page break would print a page of its own. */
#probe-b { font: 32px monospace; position: absolute; visibility: hidden }</style></head><body>
\${Array.from({ length: n }, (_, i) => \`<section data-render-page="\${i}" data-scene="s-\${i}" data-render-kind="slide">\${i === 0 ? '<h1>Smoke section</h1><span id="probe-a">Inter Hamburgefonstiv</span><span id="probe-b">Inter Hamburgefonstiv</span>' : ""}<h2>Scene \${i}</h2><p>Render smoke page \${i}</p></section>\`).join("")}
<script>
window.__atlasRender = { measure: async () => ({ diagnostics: [{ code: "smoke",
  interWidth: document.getElementById("probe-a").getBoundingClientRect().width,
  monoWidth: document.getElementById("probe-b").getBoundingClientRect().width }] }) };
document.fonts.ready.then(() => { document.documentElement.dataset.renderState = "ready"; });
</script></body></html>\`;
http.createServer((req, res) => {
  console.log(JSON.stringify({ path: req.url, method: req.method,
    grant: req.headers["x-atlas-render-grant"] === process.env.EXPECTED_GRANT }));
  if (req.url.startsWith("/page")) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(page(3));
  }
  res.writeHead(404); res.end();
}).listen(8099, "0.0.0.0", () => console.log(JSON.stringify({ listening: 8099 })));
`;

/** Runs inside the render container: one request to the service, a compact summary out. */
const CLIENT = `
const [path, method, auth, body] = process.argv.slice(1);
const headers = { "content-type": "application/json" };
if (auth) headers.authorization = "Bearer " + process.env.ATLAS_RENDER_SERVICE_TOKEN;
const response = await fetch("http://127.0.0.1:" + process.env.PORT + path, {
  method, headers, body: body || undefined, signal: AbortSignal.timeout(90000) });
const json = await response.json();
const summary = { status: response.status, code: json.code, pageCount: json.pageCount,
  rendererVersion: json.rendererVersion, timings: json.timings, diagnostics: json.diagnostics, ready: json.ready };
if (json.pdfBase64) {
  const pdf = Buffer.from(json.pdfBase64, "base64").toString("latin1");
  summary.pdf = { magic: pdf.slice(0, 5), outline: pdf.includes("/Outlines"), tagged: pdf.includes("/StructTreeRoot") };
}
if (json.pages) summary.pages = json.pages.map((p) => ({ index: p.index, scene: p.scene, kind: p.kind, width: p.width, height: p.height,
  png: Buffer.from(p.pngBase64, "base64").subarray(1, 4).toString("latin1") }));
console.log(JSON.stringify(summary));
`;

async function call(path, method = "GET", { auth = false, body = "" } = {}) {
  const out = await docker(
    "exec",
    renderName,
    "node",
    "--input-type=module",
    "-e",
    CLIENT,
    path,
    method,
    auth ? "1" : "",
    body ? JSON.stringify(body) : "",
  );
  return JSON.parse(out.split("\n").at(-1));
}

const job = (overrides) => ({
  contractVersion: 1,
  jobId: randomUUID(),
  kind: "png",
  origin: ORIGIN,
  pageUrl: "/page#story/smoke&print-pdf&render",
  grant: GRANT,
  width: 960,
  deadlineMs: 60_000,
  ...overrides,
});

try {
  const size = await docker("image", "inspect", "--format", "{{.Size}}", tag);
  console.log(`Image ${tag}: ${(Number(size) / 1e6).toFixed(0)} MB`);
  const config = JSON.parse(await docker("image", "inspect", tag))[0].Config;
  assert.equal(
    config.User,
    "node",
    "the image runs as the unprivileged node user",
  );
  assert.deepEqual(config.Cmd, ["node", "services/render/start.mjs"]);

  owned.networks.push(network);
  await docker("network", "create", "--internal", "--label", label, network);
  const hardened = ["--cap-drop", "ALL", "--security-opt", "no-new-privileges"];

  owned.containers.push(fixtureName);
  await docker(
    "run",
    "-d",
    "--name",
    fixtureName,
    "--label",
    label,
    "--network",
    network,
    "--network-alias",
    fixtureAlias,
    ...hardened,
    // The image's health check probes the render service, which the fixture does not run.
    "--no-healthcheck",
    "--env",
    `EXPECTED_GRANT=${GRANT}`,
    tag,
    "node",
    "-e",
    FIXTURE_SERVER,
  );

  // A render container without its required settings refuses to start.
  const misconfigured = `${renderName}-unconfigured`;
  owned.containers.push(misconfigured);
  await docker(
    "run",
    "--name",
    misconfigured,
    "--label",
    label,
    "--network",
    network,
    tag,
  ).then(
    () => assert.fail("the service started without a token"),
    (error) => assert.equal(error.code, 2, "exit code 2 without settings"),
  );

  owned.containers.push(renderName);
  await docker(
    "run",
    "-d",
    "--name",
    renderName,
    "--label",
    label,
    "--network",
    network,
    ...hardened,
    "--env",
    `ATLAS_RENDER_SERVICE_TOKEN=${TOKEN}`,
    "--env",
    `ATLAS_RENDER_ALLOWED_ORIGINS=${ORIGIN}`,
    tag,
  );

  let health = null;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    health = await call("/healthz").catch(() => null);
    if (health?.status === 200) break;
    await sleep(1_000);
  }
  assert.equal(health?.status, 200, "healthz is 200 once the browser is up");
  assert.equal(health.ready, true);
  console.log(`healthz ready: ${health.rendererVersion}`);
  await docker("exec", renderName, ...config.Healthcheck.Test.slice(1));
  assert.notEqual(
    await docker("exec", renderName, "id", "-u"),
    "0",
    "not root",
  );
  const families = await docker("exec", renderName, "fc-list", ":", "family");
  assert.ok(families.split("\n").includes("Inter"), "Inter is a system font");

  assert.equal((await call("/v1/jobs", "POST", { body: job() })).status, 401);
  const foreign = await call("/v1/jobs", "POST", {
    auth: true,
    body: job({ origin: "http://example.com" }),
  });
  assert.equal(foreign.status, 400);
  assert.equal(foreign.code, "origin-not-allowed");

  const pdf = await call("/v1/jobs", "POST", {
    auth: true,
    body: job({ kind: "pdf" }),
  });
  assert.equal(pdf.status, 200, JSON.stringify(pdf));
  assert.deepEqual(pdf.pdf, { magic: "%PDF-", outline: true, tagged: true });
  assert.equal(pdf.pageCount, 3);
  console.log(`pdf: 3 pages, tagged, outline; ${pdf.timings.totalMs} ms`);

  const png = await call("/v1/jobs", "POST", { auth: true, body: job() });
  assert.equal(png.status, 200, JSON.stringify(png));
  assert.deepEqual(
    png.pages,
    [0, 1, 2].map((index) => ({
      index,
      scene: `s-${index}`,
      kind: "slide",
      width: 960,
      height: 540,
      png: "PNG",
    })),
  );
  console.log(`png: 3 pages at 960x540; ${png.timings.totalMs} ms`);

  const measure = await call("/v1/jobs", "POST", {
    auth: true,
    body: job({ kind: "measure" }),
  });
  assert.equal(measure.status, 200, JSON.stringify(measure));
  const [probe] = measure.diagnostics;
  assert.notEqual(
    probe.interWidth,
    probe.monoWidth,
    "text set in Inter is not the monospace fallback",
  );
  console.log("measure: window.__atlasRender.measure() answered; Inter used");

  const fixtureLog = (await docker("logs", fixtureName))
    .split("\n")
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.path);
  assert.ok(fixtureLog.length >= 3, "the fixture served the jobs");
  assert.ok(
    fixtureLog.every((entry) => entry.grant === true),
    "every fixture request carried the grant",
  );
  const serviceLog = await exec("docker", ["logs", renderName], {
    maxBuffer: 8_000_000,
  });
  const logText = serviceLog.stdout + serviceLog.stderr;
  assert.ok(!logText.includes(GRANT), "the grant is never logged");
  assert.ok(!logText.includes(TOKEN), "the token is never logged");
  assert.ok(!logText.includes("/page"), "the page URL is never logged");
  console.log("Render image smoke passed.");
} finally {
  await cleanup();
}
