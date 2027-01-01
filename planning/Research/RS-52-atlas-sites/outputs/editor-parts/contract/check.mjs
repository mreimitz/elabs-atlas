// Holds the shared editor parts contract together: the parts list, the document, the sheets and this checkout.
// Run from the repository's root: node planning/Research/RS-52-atlas-sites/outputs/editor-parts/contract/check.mjs
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const sheets = join(here, "..");
const data = JSON.parse(readFileSync(join(here, "parts.json"), "utf8"));
const doc = readFileSync(join(here, "..", "..", "2027-01-01-shared-editor-parts-contract-draft.md"), "utf8");
const fails = []; let checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) fails.push(msg); };
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const { parts, vocabulary, banned, tokens, items } = data;
for (const [tag, dir] of Object.entries(items)) ok(existsSync(join(dir, "item.md")), `${tag}: ${dir} is not in this checkout`);
ok(parts.length === 41, `41 parts expected, found ${parts.length}`);
ok(new Set(parts.map((p) => p.id)).size === parts.length, "part numbers are not unique");
ok(vocabulary.length === 14, `14 words expected, found ${vocabulary.length}`);
const sheetText = {};
for (const f of readdirSync(sheets).filter((f) => f.endsWith(".html"))) sheetText[f.replace(".html", "")] = text(readFileSync(join(sheets, f), "utf8"));
const bannedRe = new RegExp(`\\b(${Object.keys(banned).join("|")})\\b`);
for (const p of parts) {
  const where = `${p.id} ${p.name}`;
  ok(["keep", "change", "new"].includes(p.status), `${where}: unknown status ${p.status}`);
  ok(p.accept.length >= 1, `${where}: no check`);
  ok(p.item in items, `${where}: not built in one of the roadmap items`);
  ok(p.status === "new" || p.today.length >= 1, `${where}: exists but names no file`);
  for (const t of p.today) ok(existsSync(t), `${where}: ${t} is not in this checkout`);
  const sheet = sheetText[p.sheet];
  ok(Boolean(sheet), `${where}: sheet ${p.sheet} not found`);
  if (sheet) ok(sheet.toLowerCase().includes(`${p.id} · `), `${where}: not on sheet ${p.sheet}`);
  for (const m of [p.motion.arrive, p.motion.leave]) for (const tok of m.match(/--[a-z-]+/g) ?? []) ok(tok in tokens, `${where}: ${tok} is not one of the tokens`);
  for (const w of p.words) ok(vocabulary.includes(w), `${where}: ${w} is not one of the fourteen words`);
  const own = [p.name, ...p.accept, ...p.rules, ...p.keys, ...p.states].join(" | ");
  const hit = own.match(bannedRe);
  ok(!hit, `${where}: uses "${hit?.[1]}", say ${banned[hit?.[1]]}`);
  ok(doc.includes(`### ${p.id} ${p.name}`), `${where}: missing in the document`);
}
for (const [name, t] of Object.entries(sheetText)) {
  if (name === "01-language") continue; // it names the words that are never used
  const hit = t.match(bannedRe);
  ok(!hit, `sheet ${name}: shows "${hit?.[1]}", say ${banned[hit?.[1]]}`);
}
for (const w of vocabulary) ok(doc.includes(`| ${w} |`), `the document's word table lacks ${w}`);
if (fails.length) { console.log(fails.join("\n")); console.log(`${fails.length} of ${checks} checks failed`); process.exit(1); }
console.log(`all ${checks} checks passed: ${parts.length} parts, ${Object.keys(sheetText).length} sheets and screens`);
