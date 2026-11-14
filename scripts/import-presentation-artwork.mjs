#!/usr/bin/env node
/**
 * DG-222-C: runs the presentation importer (server/managed/story-import.mjs) on a local
 * `.potx`/`.pptx` and writes, into `--out <dir>` (created, must be empty or new):
 *
 * - one file per catalog piece (`<slug>.<ext>`; a cropped SVG already cropped, a filled
 *   rectangle as a generated SVG); an SVG that is not safe to serve is NOT written;
 * - `report.json`: zones, layout suggestions, artwork with anchor/flip, pieces, "not imported";
 * - `draft.story-template.yml`: the draft manifest.
 *
 * Usage: node scripts/import-presentation-artwork.mjs <deck> --out <dir> [--template <id>]
 *        [--icon-set <set>] [--slug-prefix <prefix>]
 *
 * The deck is only read. Copy into public/icons/design/ only the pieces a manifest uses.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { importPresentation } from "../server/managed/story-import.mjs";

function parseArgs(argv) {
  const out = { deck: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${arg} needs a value.`);
      return next;
    };
    if (arg === "--out") out.out = value();
    else if (arg === "--template") out.template = value();
    else if (arg === "--icon-set") out.iconSet = value();
    else if (arg === "--slug-prefix") out.slugPrefix = value();
    else if (arg.startsWith("--")) throw new Error(`Unknown option ${arg}.`);
    else if (out.deck === null) out.deck = arg;
    else throw new Error(`Unexpected argument ${arg}.`);
  }
  if (!out.deck || !out.out)
    throw new Error(
      "Usage: import-presentation-artwork.mjs <deck> --out <dir>",
    );
  return out;
}

const args = parseArgs(process.argv.slice(2));
const dir = resolve(args.out);
if (existsSync(dir) && readdirSync(dir).length > 0) {
  console.error(`${dir} is not empty; choose a new or empty directory.`);
  process.exit(2);
}
mkdirSync(dir, { recursive: true });
const result = importPresentation(readFileSync(resolve(args.deck)), {
  template: args.template,
  iconSet: args.iconSet,
  slugPrefix: args.slugPrefix,
  withMedia: true,
});
const written = [];
const refused = [];
for (const piece of result.pieces) {
  const file = `${piece.slug}.${piece.extension}`;
  if (piece.safe === false || !piece.data) {
    refused.push(file);
    continue;
  }
  writeFileSync(join(dir, file), piece.data);
  written.push(file);
}
const report = {
  ...result,
  manifest: undefined,
  yaml: undefined,
  pieces: result.pieces.map(({ data: _data, ...piece }) => piece),
  written,
  refused,
};
writeFileSync(join(dir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(dir, "draft.story-template.yml"), result.yaml);
console.log(
  `${written.length} pieces written, ${refused.length} refused, ${result.diagnostics.length} draft diagnostics -> ${dir}`,
);
