// Spike for the page contract (RS-52). Run from the repository root:
//   node planning/Research/RS-52-atlas-sites/outputs/contract/check.mjs
// It checks every fixture against the rules of the contract draft, then replays ops.json on the hub page.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument, stringify, visit } from "yaml";

const here = dirname(fileURLToPath(import.meta.url));
const ITEM = (...k) => ({ items: k });
const KINDS = {
  hero: { keys: ["title", "lead", "links", "variant"], lists: { links: ["label", "to"] } },
  pricing: { keys: ["plans"], lists: { plans: ["name", "price", "period", "features", "highlight"] } },
  comparison: { keys: ["columns", "rows"], lists: { rows: ["feature", "values"] } },
  "data-table": { keys: ["caption", "csv"] },
  chart: { keys: ["ref", "alt", "hold"] },
  "diagram-view": { keys: ["ref", "lens", "caption", "alt", "hold"] },
  text: { keys: ["title", "text"] },
  image: { keys: ["ref", "alt", "note", "hold"] },
  cards: { keys: ["items"], lists: { items: ["title", "text"] } },
  "key-figures": { keys: ["items", "table", "view"], lists: { items: ["value", "label"] } },
  "call-to-action": { keys: ["title", "text", "link"] },
  faq: { keys: ["title", "items"], lists: { items: ["title", "text"] } },
  people: { keys: ["title", "items", "from"], lists: { items: ["who", "label", "note"] } },
  "link-list": { keys: ["title", "items"], lists: { items: ["label", "note", "to"] } },
  updates: { keys: ["title", "items", "from"], lists: { items: ["date", "title", "text"] } },
  dates: { keys: ["title", "items", "from"], lists: { items: ["date", "title", "note"] } },
  illustration: { keys: ["ref", "alt", "hold"] },
  whiteboard: { keys: ["ref", "alt", "hold"] },
  "asset-card": { keys: ["ref", "hold"] },
  list: { keys: ["table", "view", "views", "columns", "can", "tools", "filter", "group", "sort", "limit", "actions", "as"], need: ["table", "view", "columns", "can"] },
  record: { keys: ["table", "row", "fields"], need: ["table", "fields"] },
  form: { keys: ["table", "title", "text", "questions", "required", "label"], need: ["table", "questions"] },
  field: { keys: ["key", "label", "note", "rules"], need: ["key"] },
};
const LATER = ["logo-strip", "quote"], DESIGN_KINDS = ["field", "text"];
const OFF_KEYS = /^(style|class|colou?r|html|script|css|font|background)$/i, OFF_TEXT = /<\s*[a-z!/]|javascript:|style\s*=/i;
const ID = /^[a-z][a-z0-9]{0,7}$/;
const no = (code, where, remedy) => ({ code, where, remedy });

export function check(text, budget) {
  const doc = parseDocument(text, { version: "1.2", schema: "core", uniqueKeys: true });
  if (doc.errors.length) return no("bad-yaml", doc.errors[0].linePos?.[0]?.line, doc.errors[0].code);
  let alias = false; visit(doc, { Alias() { alias = true; }, Node(_, n) { if (n.anchor) alias = true; } });
  if (alias) return no("bad-yaml", null, "anchors and aliases are not part of the page language; write the block twice or share it with use:");
  const d = doc.toJS(); if (!d || typeof d !== "object") return no("bad-yaml", null, "a mapping is expected");
  const root = ["page", "record-design", "site"].find((k) => k in d);
  if (!root || d[root] !== 1) return no("no-version", null, "start with page: 1, record-design: 1 or site: 1");
  if (budget && text.length > budget) return no("too-long", null, `${text.length} characters, the budget is ${budget}`);
  if (root === "site") return walkOff(d) || null;
  const ids = new Set(), design = root === "record-design";
  if (!Array.isArray(d.sections)) return no("missing-key", "sections", "a page has sections");
  for (const s of d.sections) {
    const bad = Object.keys(s).find((k) => !["id", "layout", "spacing", "align", "blocks"].includes(k)); if (bad) return no("unknown-key", `section ${s.id}: ${bad}`, "a section has id, layout, spacing, align, blocks");
    if (!ID.test(String(s.id ?? ""))) return no("no-id", "section", "every section has an id");
    if (ids.has(s.id)) return no("id-in-use", s.id); ids.add(s.id);
    if (s.layout != null && !["two columns", "grid"].includes(s.layout)) return no("bad-value", `${s.id}: layout`, "two columns, grid, or leave it out for one column");
    if (s.spacing != null && !["compact", "roomy"].includes(s.spacing)) return no("bad-value", `${s.id}: spacing`, "compact, roomy, or leave it out");
    if (s.align != null && s.align !== "centre") return no("bad-value", `${s.id}: align`, "centre, or leave it out");
    for (const b of s.blocks || []) {
      if (!b || !ID.test(String(b.id ?? ""))) return no("no-id", `a block in ${s.id}`, "every block has an id; for a new block leave the id to Atlas through block.insert");
      if (ids.has(b.id)) return no("id-in-use", b.id); ids.add(b.id);
      const kinds = Object.keys(b).filter((k) => k !== "id");
      if (!kinds.length) return no("no-kind", b.id, "a block is an id and one kind");
      if (kinds.length > 1) return no("two-kinds", b.id, `one kind per block, found ${kinds.join(" and ")}`);
      const kind = kinds[0]; if (kind === "use") continue;
      if (LATER.includes(kind)) return no("later-kind", `${b.id}: ${kind}`, "this kind is not in the launch");
      if (!KINDS[kind] || (design && !DESIGN_KINDS.includes(kind))) return no("unknown-kind", `${b.id}: ${kind}`, `known kinds: ${(design ? DESIGN_KINDS : Object.keys(KINDS).filter((k) => k !== "field")).join(", ")}`);
      const body = kind === "field" && typeof b[kind] === "string" ? { key: b[kind] } : b[kind];
      if (!body || typeof body !== "object") return no("bad-value", `${b.id}: ${kind}`, "a mapping is expected");
      const K = KINDS[kind];
      const off = walkOff(body, b.id); if (off) return off;
      const uk = Object.keys(body).find((k) => !K.keys.includes(k)); if (uk) return no("unknown-key", `${b.id}: ${uk}`, `${kind} has ${K.keys.join(", ")}`);
      for (const [lk, allowed] of Object.entries(K.lists || {})) for (const it of body[lk] || []) { if (typeof it !== "object") continue; const ik = Object.keys(it).find((k) => !allowed.includes(k)); if (ik) return no("unknown-key", `${b.id}: ${lk}: ${ik}`, `an entry of ${lk} has ${allowed.join(", ")}`); }
      const miss = (K.need || []).find((k) => !(k in body)); if (miss) return no("missing-key", `${b.id}: ${miss}`, miss === "can" ? "say what a reader can do; an empty list means reading only" : `${kind} needs ${miss}`);
      if ("hold" in body && !(Number.isInteger(body.hold) && body.hold >= 1)) return no("bad-value", `${b.id}: hold`, "hold names the number of the publication the block stays on; leave it out to follow");
      if (kind === "list" && body.as === "board" && !body.group) return no("missing-key", `${b.id}: group`, "a board names the column it is grouped by");
    }
  }
  return null;
}
function walkOff(v, where = "") {
  if (typeof v === "string") return OFF_TEXT.test(v) ? no("off-theme", where, "a page holds no HTML, style or script; say it in text") : null;
  if (Array.isArray(v)) { for (const x of v) { const r = walkOff(x, where); if (r) return r; } return null; }
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (OFF_KEYS.test(k)) return no("off-theme", `${where}: ${k}`, "colours, fonts and styles come from the theme"); const r = walkOff(x, where); if (r) return r; }
  return null;
}

/* operations by id, each against the revision it was based on */
export function apply(state, op) {
  const { doc, rev } = state, find = (id) => { for (const s of doc.sections) { const i = s.blocks.findIndex((b) => b.id === id); if (i >= 0) return { s, i, b: s.blocks[i] }; } };
  const body = (b) => b[Object.keys(b).find((k) => k !== "id")];
  const stale = (id, r) => (rev[id] !== r ? { code: "stale", where: id, remedy: `read again; the revision is ${rev[id]}` } : null);
  const next = structuredClone(doc), commit = (bump, extra = {}) => { const text = stringify(state.work, { version: "1.2" }); const r = check(text); if (r) return r; state.doc = state.work; bump.forEach((id) => (rev[id] = (rev[id] || 0) + 1)); return { ok: true, ...extra }; };
  state.work = next; const f = (id) => { for (const s of next.sections) { const i = s.blocks.findIndex((b) => b.id === id); if (i >= 0) return { s, i, b: s.blocks[i] }; } };
  if (op.op === "block.insert") {
    const s = next.sections.find((x) => x.id === op.section); if (!s) return { code: "unknown-id", where: op.section };
    const st = stale(op.section, op.rev); if (st) return st;
    if ("id" in op.block) return { code: "id-not-yours", where: op.block.id, remedy: "leave the id out; Atlas allots it and returns it" };
    const id = "b" + (state.n = (state.n || 100) + 1), at = op.after ? s.blocks.findIndex((b) => b.id === op.after) + 1 : 0; s.blocks.splice(at, 0, { id, ...op.block }); rev[id] = 0;
    return commit([op.section, id], { id });
  }
  const hit = f(op.id); if (!hit || !find(op.id)) return { code: "unknown-id", where: op.id, remedy: "read the page again" };
  const st = stale(op.id, op.rev); if (st) return st;
  if (op.op === "block.set") { Object.assign(body(hit.b), op.set || {}); (op.unset || []).forEach((k) => delete body(hit.b)[k]); return commit([op.id]); }
  if (op.op === "item.insert") { (body(hit.b)[op.list] ||= []).splice(op.at, 0, op.value); return commit([op.id]); }
  if (op.op === "item.remove") { body(hit.b)[op.list].splice(op.at, 1); return commit([op.id]); }
  if (op.op === "block.remove") { hit.s.blocks.splice(hit.i, 1); return commit([hit.s.id]); }
  if (op.op === "block.move") { const to = next.sections.find((x) => x.id === op.section); if (!to) return { code: "unknown-id", where: op.section }; const ss = stale(op.section, op.srev); if (ss) return ss; hit.s.blocks.splice(hit.i, 1); to.blocks.splice(op.after ? to.blocks.findIndex((b) => b.id === op.after) + 1 : 0, 0, hit.b); return commit([hit.s.id, to.id]); }
  return { code: "unknown-op", where: op.op };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const expected = JSON.parse(readFileSync(join(here, "expected.json"), "utf8")); let bad = 0;
  for (const f of readdirSync(join(here, "fixtures")).filter((x) => x.endsWith(".yaml")).sort()) {
    const text = readFileSync(join(here, "fixtures", f), "utf8"), e = expected[f] || {}, r = check(text, e.budget), got = r ? r.code : "ok", pass = got === e.expect;
    if (!pass) bad++;
    console.log(`${pass ? "pass" : "FAIL"}  ${f.padEnd(34)} ${got.padEnd(12)} ${r ? [r.where, r.remedy].filter(Boolean).join(" · ").slice(0, 96) : `${text.length} of ${e.budget} characters`}`);
    if (!r) { const again = stringify(parseDocument(text, { version: "1.2" }).toJS(), { version: "1.2" }); if (JSON.stringify(parseDocument(again).toJS()) !== JSON.stringify(parseDocument(text).toJS())) { bad++; console.log(`FAIL  ${f} does not survive a round trip`); } }
  }
  const doc = parseDocument(readFileSync(join(here, "fixtures", "ok-hub.page.yaml"), "utf8"), { version: "1.2" }).toJS(), state = { doc, rev: {} };
  doc.sections.forEach((s) => { state.rev[s.id] = 1; s.blocks.forEach((b) => (state.rev[b.id] = 1)); });
  console.log("\noperations on ok-hub.page.yaml");
  for (const t of JSON.parse(readFileSync(join(here, "ops.json"), "utf8"))) { const r = apply(state, t.op), got = r.ok ? "ok" : r.code, pass = got === t.expect; if (!pass) bad++; console.log(`${pass ? "pass" : "FAIL"}  ${t.op.op.padEnd(13)} ${got.padEnd(13)} ${t.say}${r.id ? ` (id ${r.id})` : ""}${r.remedy ? ` · ${r.remedy}` : ""}`); }
  const after = stringify(state.doc, { version: "1.2" }); console.log(`\nthe page after the operations: ${after.length} characters, ${check(after) ? "NOT valid" : "valid"}`);
  if (check(after)) bad++;
  console.log(bad ? `\n${bad} failed` : "\nall passed"); process.exit(bad ? 1 : 0);
}
