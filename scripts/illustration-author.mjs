#!/usr/bin/env node
/** Local I/O adapter around the synchronous portable authoring API. */
import {
  realpathSync,
  openSync,
  closeSync,
  readSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildIllustration,
  illustrationDocument,
  BUILD_LIMITS,
} from "../src/illustration/authoring/index.mjs";
import {
  sampleInput,
  SAMPLE_NAMES,
} from "../src/illustration/authoring/samples.mjs";

function readInput(path) {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(BUILD_LIMITS.inputBytes + 1);
    let size = 0;
    while (size < buffer.length) {
      const n = readSync(fd, buffer, size, buffer.length - size, null);
      if (!n) break;
      size += n;
    }
    if (size > BUILD_LIMITS.inputBytes)
      throw new Error("Input exceeds 32768 UTF-8 bytes.");
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        buffer.subarray(0, size),
      ),
    );
  } finally {
    closeSync(fd);
  }
}
/** DG-358: a palette file is seven short colours; anything past this is not one. */
const PALETTE_BYTES = 1024;
function readPalette(path) {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(PALETTE_BYTES + 1);
    const size = readSync(fd, buffer, 0, buffer.length, null);
    if (size > PALETTE_BYTES)
      throw new Error(`Palette exceeds ${PALETTE_BYTES} UTF-8 bytes.`);
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        buffer.subarray(0, size),
      ),
    );
  } finally {
    closeSync(fd);
  }
}
export function main(argv) {
  const usage = `Usage: node scripts/illustration-author.mjs (--input input.json | --sample ${SAMPLE_NAMES.join("|")}) --out NEW_DIRECTORY [--palette palette.json]`;
  if (argv.length === 1 && argv[0] === "--help") {
    console.log(usage);
    return 0;
  }
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (
      !["--input", "--sample", "--out", "--palette"].includes(argv[i]) ||
      !argv[i + 1] ||
      argv[i + 1].startsWith("--") ||
      Object.hasOwn(options, argv[i])
    ) {
      console.error(usage);
      return 2;
    }
    options[argv[i]] = argv[i + 1];
  }
  if (
    !options["--out"] ||
    Boolean(options["--input"]) === Boolean(options["--sample"])
  ) {
    console.error(usage);
    return 2;
  }
  let directory;
  try {
    const input = options["--input"]
      ? readInput(options["--input"])
      : sampleInput(options["--sample"]);
    // DG-358: the file's backup colours, the seven roles as #RRGGBB; absent, the toolkit's defaults.
    const palette = options["--palette"]
      ? readPalette(options["--palette"])
      : undefined;
    const result = buildIllustration(input, { palette });
    if (!result.ok) {
      console.error(
        JSON.stringify({ diagnostics: result.diagnostics }, null, 2),
      );
      return 1;
    }
    const yaml = illustrationDocument(result);
    const out = resolve(options["--out"]);
    // Exclusive directory creation: never replace someone else's saved SVG or sidecar.
    mkdirSync(out);
    directory = out;
    writeFileSync(resolve(out, "illustration.yaml"), yaml, { flag: "wx" });
    writeFileSync(resolve(out, "illustration.svg"), result.svg, { flag: "wx" });
    writeFileSync(
      resolve(out, "illustration.meta.json"),
      `${JSON.stringify(result.sidecar, null, 2)}\n`,
      { flag: "wx" },
    );
    writeFileSync(
      resolve(out, "illustration.input.json"),
      `${JSON.stringify(result.normalizedInput, null, 2)}\n`,
      { flag: "wx" },
    );
    console.log(
      JSON.stringify(
        {
          ok: true,
          directory: out,
          sourceHash: result.sidecar.authoring.sourceHash,
          svgHash: result.sidecar.authoring.svgHash,
          diagnostics: [],
        },
        null,
        2,
      ),
    );
    return 0;
  } catch (error) {
    if (directory) rmSync(directory, { recursive: true, force: true });
    console.error(error.message);
    return 2;
  }
}
if (
  process.argv[1] &&
  pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
)
  process.exitCode = main(process.argv.slice(2));
