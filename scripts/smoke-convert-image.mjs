import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { testImageTags } from "../server/local-settings.mjs";
import {
  checkedConvertAnswer,
  convertRequestFor,
} from "../server/managed/convert-service-client.mjs";
import { importedDocument } from "../server/managed/convert-import.mjs";
import { twentyPagePdf } from "./tests/helpers/twenty-page-pdf.mjs";

/**
 * DG-388 convert service image smoke (`pnpm smoke:convert [tag]`, after `pnpm image:convert`).
 * Runs only local containers without any network (`--network none`: the models are in the
 * image and the service must not need egress), at the planned size of 8 vCPU and 16 GiB, with a
 * read-only root file system. Never pushes or deploys; removes exactly the containers it created
 * on every path.
 *
 * Checks: the unprivileged user and command, a start without a token exits 2, healthz turns
 * ready with the Docling engine, the image's own health check, the bearer check and the
 * unknown-path answer, three conversions checked by the web server's own protocol rules
 * (`checkedConvertAnswer`): the protocol fixture PDF, a scanned page that only OCR can read and
 * a Word file with a heading and a table; that the logs carry neither the token nor a file name;
 * and the service's unit tests run inside the image against the installed Python.
 *
 * The import proof of DG-388: a 20-page text PDF (scripts/tests/helpers/twenty-page-pdf.mjs:
 * cover, contents page, running header, page numbers, a table across two pages) converted by
 * the service without any network and made into a draft by the web server's own import step
 * (`importedDocument`) has the PDF's contents as its heading tree at the top two levels (order,
 * wording and level), every table row, and neither the running header nor a page number.
 */
const exec = promisify(execFile);
const root = fileURLToPath(new URL("..", import.meta.url));
const tag = process.argv[2] ?? testImageTags().convert;
const run = `${process.pid}-${randomBytes(4).toString("hex")}`;
const label = `atlas.smoke=${run}`;
const serviceName = `atlas-convert-smoke-${run}`;
const TOKEN = randomBytes(32).toString("hex");
const owned = [];
const STEP_TIMEOUT_MS = 300_000;
const hardened = [
  "--network",
  "none",
  "--cap-drop",
  "ALL",
  "--security-opt",
  "no-new-privileges",
  "--read-only",
  "--tmpfs",
  "/tmp:rw,size=2g",
  "--cpus",
  "8",
  "--memory",
  "16g",
];

async function docker(args, input) {
  const pending = exec("docker", args, {
    maxBuffer: 256_000_000,
    timeout: STEP_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  if (input !== undefined) pending.child.stdin.end(input);
  try {
    return (await pending).stdout.trim();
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
  for (const container of owned.splice(0))
    await docker(["rm", "-f", container]).catch(() => failures.push(container));
  if (failures.length)
    console.error(
      `Smoke cleanup left behind (remove manually, label ${label}): ${failures.join(", ")}`,
    );
}

for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    void cleanup().finally(() => process.exit(130));
  });

/** Runs inside the container: one request from stdin to the service, `{ status, body }` out. */
const CLIENT = `
import json, os, sys, urllib.error, urllib.request
call = json.load(sys.stdin)
headers = {"content-type": "application/json"}
if call.get("auth"):
    headers["authorization"] = "Bearer " + os.environ["ATLAS_CONVERT_SERVICE_TOKEN"]
data = json.dumps(call["body"]).encode() if "body" in call else None
request = urllib.request.Request("http://127.0.0.1:" + os.environ["PORT"] + call["path"],
    data=data, method=call["method"], headers=headers)
try:
    with urllib.request.urlopen(request, timeout=280) as response:
        status, raw = response.status, response.read()
except urllib.error.HTTPError as error:
    status, raw = error.code, error.read()
print(json.dumps({"status": status, "body": json.loads(raw)}))
`;

/** Runs inside the container: a test file made with the image's own libraries, base64 out. */
const MAKE = `
import base64, io, sys
kind = sys.argv[1]
out = io.BytesIO()
if kind == "scan":
    from PIL import Image, ImageDraw, ImageFont
    page = Image.new("RGB", (1700, 2200), "white")
    draw = ImageDraw.Draw(page)
    font = ImageFont.load_default(size=96)
    draw.text((150, 300), "Quarterly ledger", fill="black", font=font)
    draw.text((150, 500), "Harbour freight 4711", fill="black", font=font)
    page.save(out, format="PDF", resolution=200)
elif kind == "docx":
    from docx import Document
    document = Document()
    document.add_heading("Smoke heading", level=1)
    document.add_paragraph("A paragraph of the Word smoke file.")
    table = document.add_table(rows=2, cols=2)
    for r, row in enumerate([["Region", "Orders"], ["North", "42"]]):
        for c, value in enumerate(row):
            table.cell(r, c).text = value
    document.save(out)
print(base64.b64encode(out.getvalue()).decode())
`;

async function call(path, method = "GET", { auth = false, body } = {}) {
  const out = await docker(
    ["exec", "-i", serviceName, "python", "-I", "-c", CLIENT],
    JSON.stringify({ path, method, auth, ...(body ? { body } : {}) }),
  );
  return JSON.parse(out.split("\n").at(-1));
}

async function made(kind) {
  const out = await docker([
    "exec",
    serviceName,
    "python",
    "-I",
    "-c",
    MAKE,
    kind,
  ]);
  return Buffer.from(out.split("\n").at(-1), "base64");
}

async function converted(request) {
  const started = Date.now();
  const answer = await call("/v1/conversions", "POST", {
    auth: true,
    body: request,
  });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const checked = checkedConvertAnswer(answer.body, request);
  return { checked, ms: Date.now() - started };
}

try {
  const size = await docker(["image", "inspect", "--format", "{{.Size}}", tag]);
  console.log(`Image ${tag}: ${(Number(size) / 1e6).toFixed(0)} MB`);
  const config = JSON.parse(await docker(["image", "inspect", tag]))[0].Config;
  assert.equal(config.User, "convert", "the image runs as the convert user");
  assert.deepEqual(config.Cmd, [
    "python",
    "-I",
    "/app/services/convert/service.py",
  ]);

  // A container without its token refuses to start.
  const misconfigured = `${serviceName}-unconfigured`;
  owned.push(misconfigured);
  await docker([
    "run",
    "--name",
    misconfigured,
    "--label",
    label,
    ...hardened,
    tag,
  ]).then(
    () => assert.fail("the service started without a token"),
    (error) => assert.equal(error.code, 2, "exit code 2 without a token"),
  );

  owned.push(serviceName);
  await docker([
    "run",
    "-d",
    "--name",
    serviceName,
    "--label",
    label,
    ...hardened,
    "--env",
    `ATLAS_CONVERT_SERVICE_TOKEN=${TOKEN}`,
    "--volume",
    `${root}services/convert/test_service.py:/app/services/convert/test_service.py:ro`,
    "--volume",
    `${root}scripts/tests/fixtures/convert-protocol-v1:/app/scripts/tests/fixtures/convert-protocol-v1:ro`,
    tag,
  ]);

  const loading = Date.now();
  let health = null;
  for (let attempt = 0; attempt < 180; attempt += 1) {
    health = await call("/healthz").catch(() => null);
    if (health?.status === 200) break;
    await sleep(1_000);
  }
  assert.equal(health?.status, 200, JSON.stringify(health));
  assert.equal(health.body.ready, true);
  assert.equal(health.body.engine.name, "docling");
  console.log(
    `healthz ready after ${Date.now() - loading} ms: docling ${health.body.engine.version}`,
  );
  await docker(["exec", serviceName, ...config.Healthcheck.Test.slice(1)]);
  assert.equal(await docker(["exec", serviceName, "id", "-u"]), "10001");

  const fixtureRequest = JSON.parse(
    await readFile(
      `${root}scripts/tests/fixtures/convert-protocol-v1/request.json`,
      "utf8",
    ),
  );
  const unauthorized = await call("/v1/conversions", "POST", {
    body: fixtureRequest,
  });
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.body.code, "unauthorized");
  assert.equal(
    (await call("/v1/elsewhere", "POST", { auth: true })).status,
    404,
  );

  const pdf = await converted(fixtureRequest);
  assert.equal(pdf.checked.report.pages, 1);
  assert.ok(pdf.checked.markdown.trim().length > 0);
  console.log(
    `pdf fixture: ${pdf.checked.markdown.length} characters, ${pdf.checked.pictures.length} pictures; ${pdf.ms} ms`,
  );

  const scan = await converted(
    convertRequestFor({
      fileName: "scan.pdf",
      mediaType: "application/pdf",
      bytes: await made("scan"),
      deadlineMs: 240_000,
    }),
  );
  assert.match(scan.checked.markdown, /4711/, scan.checked.markdown);
  assert.match(scan.checked.markdown, /ledger/i, scan.checked.markdown);
  console.log(
    `scanned pdf: OCR read ${JSON.stringify(scan.checked.markdown.trim().slice(0, 80))}; ${scan.ms} ms`,
  );

  const docx = await converted(
    convertRequestFor({
      fileName: "smoke.docx",
      mediaType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: await made("docx"),
    }),
  );
  assert.match(docx.checked.markdown, /^#{1,2} Smoke heading$/m);
  assert.match(docx.checked.markdown, /\| *North *\| *42 *\|/);
  assert.equal(docx.checked.report.tables, 1);
  console.log(`docx: heading and table; ${docx.ms} ms`);

  const handbook = await twentyPagePdf();
  const long = await converted(
    convertRequestFor({
      fileName: "handbook.pdf",
      mediaType: "application/pdf",
      bytes: handbook.bytes,
    }),
  );
  assert.equal(long.checked.report.pages, 20);
  const draft = importedDocument(long.checked, {
    fileName: "handbook.pdf",
    assetIds: new Map(
      long.checked.pictures.map((picture, i) => [picture.id, `asset-${i}`]),
    ),
  });
  const headings = [
    ...draft.text.matchAll(/^(#{1,6}) (.+?)(?: \{#[^}]+\})?$/gm),
  ].map(([, marks, text]) => ({ level: marks.length, text }));
  const numbered = headings.filter(({ text }) => /^\d+(\.\d+)* /.test(text));
  const chapterLevel = numbered[0]?.level;
  assert.deepEqual(
    numbered,
    handbook.outline.flatMap((chapter) => [
      { level: chapterLevel, text: chapter.title },
      ...chapter.sections.map((text) => ({ level: chapterLevel + 1, text })),
    ]),
    "the top two heading levels are the PDF's contents",
  );
  assert.deepEqual(
    headings.slice(0, headings.indexOf(numbered[0])).map(({ text }) => text),
    ["Operations handbook", "Contents"],
    "only the cover's title and the contents page come before the first chapter",
  );
  assert.equal(headings.length, numbered.length + 2);
  for (const { first, rows } of handbook.tables)
    for (let row = 1; row <= rows; row += 1)
      assert.match(
        draft.text,
        new RegExp(`^\\| *${first} item ${row} *\\|`, "m"),
        `${first} row ${row} is in a table`,
      );
  assert.ok(
    !draft.text.includes(handbook.header),
    "the running header is gone",
  );
  assert.doesNotMatch(draft.text, /^Page \d+$/m, "page numbers are gone");
  console.log(
    `20-page pdf: ${numbered.length} headings as its contents, ${handbook.tables.length} tables with every row, no page furniture; ${long.ms} ms`,
  );

  const unitTests = await exec(
    "docker",
    [
      "exec",
      "--workdir",
      "/app",
      serviceName,
      "python",
      "-I",
      "services/convert/test_service.py",
    ],
    { timeout: STEP_TIMEOUT_MS, killSignal: "SIGKILL" },
  ).catch((error) => error);
  const unitText = `${unitTests.stdout}${unitTests.stderr}`;
  assert.ok(!(unitTests instanceof Error), unitText);
  assert.match(unitText, /^OK/m);
  assert.doesNotMatch(unitText, /skipped/, "the fixture test ran");
  console.log("service unit tests: OK inside the image");

  const logs = await exec("docker", ["logs", serviceName], {
    maxBuffer: 16_000_000,
  });
  const logText = logs.stdout + logs.stderr;
  assert.ok(!logText.includes(TOKEN), "the token is never logged");
  for (const name of ["sample.pdf", "scan.pdf", "smoke.docx", "handbook.pdf"])
    assert.ok(!logText.includes(name), `${name} is never logged`);
  const outcomes = logText
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.event === "conversion");
  assert.ok(outcomes.length >= 4, "every conversion is logged");
  console.log("Convert image smoke passed.");
} finally {
  await cleanup();
}
