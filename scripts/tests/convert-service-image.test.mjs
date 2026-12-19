import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { REQUEST_ID_PATTERN } from "../../server/managed/request-id.mjs";
import { A4_LABELS } from "../image-labels.mjs";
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

test("the convert image context is deny-by-default and names only the lock, the service, its layout fetch and its notice", async () => {
  const ignore = (await text("services/convert/Dockerfile.dockerignore"))
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));
  assert.deepEqual(ignore, [
    "**",
    "!services/convert/NOTICE",
    "!services/convert/fetch_layout_models.py",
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
      "COPY services/convert/fetch_layout_models.py /tmp/fetch_layout_models.py",
      "COPY --from=build /opt/venv/ /opt/venv/",
      "COPY --from=build /opt/models/ /opt/models/",
      "COPY services/convert/service.py /app/services/convert/service.py",
      "COPY services/convert/NOTICE /app/NOTICE",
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
  // DG-578: the layout models come from the pinned fetch step, the rest from Docling's own pins.
  const models = lines.find((line) =>
    line.includes("fetch_layout_models.py /opt/models"),
  );
  assert.ok(models, "the layout models are fetched at pinned commits");
  assert.ok(
    models.includes(
      "docling-tools models download --output-dir /opt/models tableformer rapidocr",
    ),
  );
  assert.ok(
    !/models download[^&]*\blayout\b/.test(models),
    "no layout model at main",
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
  for (const forbidden of ["SECRET", "ADD"])
    assert.ok(!keywords.includes(forbidden), forbidden);
  // DG-578: the only build arguments are the empty-default A4 label values, declared after
  // the last RUN, so no value reaches a build step or a layer.
  const args = lines.filter((line) => line.startsWith("ARG "));
  assert.deepEqual(
    args.map((line) => line.slice(4)).sort(),
    A4_LABELS.map(({ arg }) => `${arg}=`).sort(),
  );
  const lastRun = lines.findLastIndex((line) => line.startsWith("RUN "));
  assert.ok(
    lines.indexOf(args[0]) > lastRun,
    "label arguments follow every RUN",
  );
  const label = lines.find((line) => line.startsWith("LABEL "));
  for (const { label: key, arg } of A4_LABELS)
    assert.ok(label.includes(`${key}="\${${arg}:-`), key);
  assert.ok(!lines.some((line) => line.includes("TOKEN=")));
});

test("the convert image pins its layout models and ships a notice for every model it carries", async () => {
  // DG-578: Docling asks for its layout models at "main"; the image pins each to a commit.
  const fetch = await text("services/convert/fetch_layout_models.py");
  const pins = [
    ...fetch.matchAll(/^\s+"(docling-project\/[a-z0-9-]+)": "([0-9a-f]+)",$/gm),
  ];
  assert.deepEqual(
    pins.map((pin) => pin[1]),
    [
      "docling-project/docling-layout-heron",
      "docling-project/docling-layout-heron-onnx",
    ],
  );
  for (const pin of pins) assert.match(pin[2], /^[0-9a-f]{40}$/, pin[1]);
  const notice = await text("services/convert/NOTICE");
  for (const needed of [
    "snapshot.debian.org",
    "/var/lib/dpkg/status",
    "https://github.com/opencv/opencv-python",
    "LGPL-2.1",
    "CDLA-Permissive-2.0",
    "MODEL_LICENSES.md",
    ...pins.map((pin) => `https://huggingface.co/${pin[1]}`),
    // The amd64 read (docs/findings/2026-12-18-convert-image-licences-amd64.md): the amd64
    // torch links oneMKL without shipping its terms, so the notice carries them; GCC's
    // runtime libraries and setuptools' vendored LGPL package are named with their source.
    "Intel(R) oneAPI Math Kernel Library",
    "Intel Simplified Software License (Version October 2022)",
    "Redistributions must reproduce the above copyright notice and these terms of use",
    "libquadmath",
    "https://gcc.gnu.org/",
    "libgomp",
    "autocommand under LGPL-3.0",
    // The OCR .pth read (docs/findings/2026-12-19-convert-ocr-torch-models.md): the service
    // runs RapidOCR on torch, whose three model files RapidOCR's own licence list does not
    // name, so the notice credits each with its hash and source (owner decision 2026-12-19).
    "fbdc74c97ea7b770ab22cbdc1bba01a52bdf1975efcf3442057356d622b05d54",
    "0107b2ad694ccc9b1db7cf9ed3ffbc93d1795d9e08d9cf823127243a87bce516",
    "bfe13860824b3365c0c7f7ccfcddc8ff11645c60051739ff18bc9913f60c98e1",
    "https://www.modelscope.cn/models/RapidAI/RapidOCR",
    "The upstream model weights are",
  ])
    assert.ok(notice.includes(needed), needed);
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
  // DG-578: with release facts the convert build passes every A4 label value, like render.
  const labelled = imageBuildArgs(
    "convert",
    { convert: "x-convert-test" },
    {
      facts: {
        version: "1.2.3",
        commit: "a".repeat(40),
        source: "https://example.invalid/atlas",
        build: "1.260101.000000",
        packContract: { oldest: 1, current: 2 },
        schema: 9,
      },
      created: "2026-01-01T00:00:00.000Z",
      pack: "neutral",
    },
  );
  assert.equal(labelled.at(-1), ".");
  for (const { arg } of A4_LABELS)
    assert.ok(
      labelled.some((value) => value.startsWith(`${arg}=`)),
      `convert passes ${arg}`,
    );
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
