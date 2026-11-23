#!/usr/bin/env node
/**
 * DG-358: the drawing command line in the active organization pack's colours. It takes the same
 * arguments as `scripts/illustration-author.mjs` and runs it; without `--palette`, the file's
 * backup colours are the pack's drawing palette for the input's theme profile
 * (`src/themes/drawing-palette.mjs`) instead of the toolkit's neutral defaults. An explicit
 * `--palette` wins. The toolkit itself stays pure: it never reads a pack (its pinned closure,
 * `src/illustration/authoring/provenance-v1.mjs`), so this entry hands it the palette as a file.
 */
import {
  closeSync,
  mkdtempSync,
  openSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { main } from "./illustration-author.mjs";
import { BUILD_LIMITS } from "../src/illustration/authoring/index.mjs";
import { sampleInput } from "../src/illustration/authoring/samples.mjs";
import { drawingPalette } from "../src/themes/drawing-palette.mjs";

/** The value after `flag` in `argv`, or undefined. */
const valueOf = (argv, flag) => {
  const at = argv.indexOf(flag);
  return at >= 0 ? argv[at + 1] : undefined;
};

/**
 * The input's theme profile, or undefined when it names none or cannot be read here (the toolkit
 * then reports the real problem with its own message).
 */
function profileOf(argv) {
  try {
    const sample = valueOf(argv, "--sample");
    if (sample) return sampleInput(sample)?.themeProfile;
    const path = valueOf(argv, "--input");
    if (!path) return undefined;
    const fd = openSync(path, "r");
    try {
      const buffer = Buffer.alloc(BUILD_LIMITS.inputBytes + 1);
      const size = readSync(fd, buffer, 0, buffer.length, null);
      if (size > BUILD_LIMITS.inputBytes) return undefined;
      const input = JSON.parse(buffer.subarray(0, size).toString("utf8"));
      return typeof input?.themeProfile === "string"
        ? input.themeProfile
        : undefined;
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

/**
 * Runs the toolkit's command line with the pack's palette unless `--palette` is given.
 * `paletteFor(profile)` is the palette for a theme profile (default: the active pack's).
 */
export function packMain(
  argv,
  { paletteFor = (profile) => drawingPalette({ profile }) } = {},
) {
  if (argv.includes("--palette") || argv.includes("--help")) return main(argv);
  const dir = mkdtempSync(join(tmpdir(), "atlas-drawing-palette-"));
  try {
    const file = join(dir, "palette.json");
    writeFileSync(file, `${JSON.stringify(paletteFor(profileOf(argv)))}\n`);
    return main([...argv, "--palette", file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
)
  process.exitCode = packMain(process.argv.slice(2));
