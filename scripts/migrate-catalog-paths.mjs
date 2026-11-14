/**
 * Migrate owned YAML references to canonical catalog paths: legacy `vendor/slug` aliases and
 * paths left stale by moving an entry to another folder. Validates every edit before writing.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isScalar, parseDocument, visit } from "yaml";
import { runnerImport } from "vite";
import { readAll } from "../server/catalog-fs.mjs";
import { atomicWrite } from "../server/workspace-fs.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { module: api } = await runnerImport(
  path.join(root, "src/server-surface.ts"),
  {
    configFile: false,
    logLevel: "error",
  },
);
const { entries, problems } = await readAll(api.ICON_NAMES);
if (problems.length) throw new Error(problems.join("\n"));
const names = new Set(entries.map((e) => `catalog/${e.name}`));
const replacements = new Map(
  entries
    .filter((e) => e.legacyName)
    .map((e) => [`catalog/${e.legacyName}`, `catalog/${e.name}`]),
);
// An entry moved to another folder keeps its vendor and slug: a stale
// `catalog/<vendor>/<old folders>/<slug>` resolves through `<vendor>/<slug>`.
const byVendorSlug = new Map(
  entries
    .filter((e) => e.vendor !== "lucide")
    .map((e) => [`${e.vendor}/${e.slug}`, e]),
);
function moved(ref) {
  const parts = ref.slice("catalog/".length).split("/");
  if (parts.length < 2) return undefined;
  return byVendorSlug.get(`${parts[0]}/${parts.at(-1)}`);
}
const edits = [];
async function walk(dir) {
  for (const file of await fs.readdir(dir, { withFileTypes: true })) {
    if (file.name.startsWith(".") || file.name === "_trash") continue;
    const abs = path.join(dir, file.name);
    if (file.isDirectory()) {
      await walk(abs);
      continue;
    }
    if (!/\.ya?ml$/.test(file.name)) continue;
    const before = await fs.readFile(abs, "utf8");
    const doc = parseDocument(before);
    if (doc.errors.length) throw new Error(`${abs}: ${doc.errors[0].message}`);
    const changes = [];
    const stale = [];
    visit(doc, {
      Pair(_, pair) {
        if (
          !isScalar(pair.key) ||
          pair.key.value !== "ref" ||
          !isScalar(pair.value) ||
          typeof pair.value.value !== "string" ||
          !pair.value.value.startsWith("catalog/")
        )
          return;
        let value = replacements.get(pair.value.value) ?? pair.value.value;
        if (!names.has(value) && moved(value)) {
          const entry = moved(value);
          stale.push({ ...entry, legacyName: value.slice("catalog/".length) });
          value = `catalog/${entry.name}`;
        }
        if (!names.has(value)) throw new Error(`${abs}: unresolved ${value}`);
        if (value !== pair.value.value) {
          const [start, end] = pair.value.range;
          const old = before.slice(start, end);
          const quote = old[0] === '"' || old[0] === "'" ? old[0] : "";
          changes.push({ start, end, text: quote + value + quote });
        }
      },
    });
    let after = before;
    for (const change of changes.sort((a, b) => b.start - a.start))
      after =
        after.slice(0, change.start) + change.text + after.slice(change.end);
    if (after === before) continue;
    const stable = (text) => {
      // Stale paths compile through aliases, so the drawing before and after can be compared.
      const result = api.checkDiagram(text, [...entries, ...stale]);
      if (!result.ok || !result.spec)
        throw new Error(`${abs}: diagram validation failed`);
      return JSON.stringify(result.spec, (key, value) =>
        key === "catalogEntry" || key === "ref" ? undefined : value,
      );
    };
    if (stable(before) !== stable(after))
      throw new Error(`${abs}: migration changed the compiled drawing`);
    edits.push({ abs, before, after, count: changes.length });
  }
}
await walk(path.join(root, "workspace"));
if (process.argv.includes("--write")) {
  for (const edit of edits)
    if ((await fs.readFile(edit.abs, "utf8")) !== edit.before)
      throw new Error(`${edit.abs} changed during migration`);
  for (const edit of edits) await atomicWrite(edit.abs, edit.after);
}
console.log(
  `${process.argv.includes("--write") ? "Migrated" : "Would migrate"} ${edits.reduce((n, e) => n + e.count, 0)} references in ${edits.length} YAML files.`,
);
