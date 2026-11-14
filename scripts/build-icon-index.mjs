#!/usr/bin/env node
/**
 * build-icon-index.mjs (`icons:index`) — walks `public/icons/<vendor>/*.svg`
 * and writes matching `public/icons/index.json` and `src/icons/index.json` files:
 * `{ "vendor/name": { path, label, pack } }`: the base index. DG-347: an organization
 * pack's sets (`pack/<id>/icons/<set>/`) are layered in by the build
 * (`server/organization-pack-plugin.mjs`, `src/icons/icon-index.ts`), never written here.
 * `label` is the filename Title Cased (`-` → space), unless the vendor folder
 * has a `labels.json` override (`{ "<stem>": "<label>" }`) for that stem —
 * used where the source filename is an abbreviation (e.g. k8s `svc` → "Service").
 *
 * Not a turbo task (no such task is declared for this app), so it never runs
 * in CI — the item's DG-04 step 4 note. Re-run by hand after refreshing a pack.
 */
import { readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  iconIndexOf,
  iconIndexText,
} from "../server/organization-pack-plugin.mjs";

const APP_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const ICONS_DIR = join(APP_ROOT, "public", "icons");
const SOURCE_INDEX = join(APP_ROOT, "src", "icons", "index.json");

function buildIndex() {
  // DG-168: public/icons/design/ holds document artwork (catalog/design.yaml), never node icons.
  const vendors = readdirSync(ICONS_DIR).filter(
    (name) =>
      name !== "design" && statSync(join(ICONS_DIR, name)).isDirectory(),
  );
  return iconIndexOf(
    vendors.map((name) => ({ name, dir: join(ICONS_DIR, name) })),
  );
}

const index = buildIndex();
const sortedKeys = Object.keys(index).sort();
const contents = iconIndexText(index);
writeFileSync(join(ICONS_DIR, "index.json"), contents);
writeFileSync(SOURCE_INDEX, contents);

console.log(
  `icons:index — ${sortedKeys.length} icons across ${new Set(sortedKeys.map((k) => index[k].pack)).size} packs`,
);
