// Atlas Sites: rights, consent and the record of changes, contract draft 1.
// Pure rules only, no server and no store. A spike to check the contract's tables, not the app's code.
// Run from the repository root: node planning/Research/RS-52-atlas-sites/outputs/contract/rights.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const no = (code, why) => ({ ok: false, code, why });
const inter = (a = [], b = []) => a.filter((x) => b.includes(x));
const covers = (audience = [], reader = []) => reader.some((p) => audience.includes(p));
const live = (g) => !!g && g.state === "allowed";

/* 1. What a reader gets from a block that reads a table. A window never widens beyond what was allowed. */
export function rowsFor({ reader, block, window }) {
  if (reader.readsTable) return { rows: "view", view: block.view, columns: block.columns, through: "table" };
  if (live(window) && window.view === block.view && covers(window.audience, reader.principals)) {
    const columns = inter(block.columns, window.columns);
    if (columns.length) return { rows: "view", view: block.view, columns, through: "window" };
  }
  return { rows: "none", columns: [], through: null, code: "hidden-source" };
}

/* 2. Changing a row is decided on the table alone. The page can only narrow it. */
export function mayChange({ reader, block, row }) {
  if (!(block.can || []).includes("change")) return no("not-allowed", "this list is set to reading only");
  if (!reader.writesRows) return no("not-allowed", "changing rows is decided on the table");
  if (reader.ownRowsOnly && row && row.addedBy !== reader.id) return no("not-allowed", "only rows you added");
  return { ok: true };
}

/* 3. Answering a form on a page. */
export function mayAnswer({ reader, block, form, page }) {
  if (!page.published) return no("not-found", "the page is not published");
  if (!reader.readsPage) return no("not-found", "the reader may not read the page");
  if (!live(form)) return no("owner-consent", "the form waits for the yes of the table's owner");
  if (!covers(form.audience, reader.principals)) return no("owner-consent", "the yes does not cover this reader yet");
  const questions = inter(block.questions, form.questions);
  if (!questions.length || (block.required || []).some((q) => !questions.includes(q))) return no("owner-consent", "a required question is not covered by the yes");
  return { ok: true, questions };
}

/* 4. Is what the page asks for wider than what the owner allowed? (D67) */
export function wider(allowed, asked) {
  const why = [];
  if (!allowed) return { wider: true, why: ["no yes so far"] };
  if (asked.view !== undefined && asked.view !== allowed.view) why.push(`another view: ${asked.view}`);
  const cols = (asked.columns || []).filter((c) => !(allowed.columns || []).includes(c)); if (cols.length) why.push(`more columns: ${cols.join(", ")}`);
  const who = (asked.audience || []).filter((p) => !(allowed.audience || []).includes(p)); if (who.length) why.push(`more readers: ${who.join(", ")}`);
  return { wider: why.length > 0, why };
}
/* What the server serves while a wider ask waits: never more than was allowed. */
export function served(allowed, asked) {
  if (!allowed || (asked.view !== undefined && asked.view !== allowed.view)) return null;
  return { view: allowed.view, columns: inter(asked.columns, allowed.columns), audience: inter(asked.audience, allowed.audience) };
}

/* 5. A request to the table's owner, as a state machine. An assistant does what its person may do, inside the scope of its key (D74, D75):
   "read" reads, "drafts" also writes drafts, "all" also does what reaches other people (publish, ask, answer, take back, hold, export). */
const scopeOk = (actor) => !actor.key || (actor.scope ?? "all") === "all";
const MOVES = {
  ask: { from: ["draft"], to: "waiting", by: "editor" },
  allow: { from: ["waiting"], to: "allowed", by: "owner" },
  decline: { from: ["waiting"], to: "declined", by: "owner" },
  withdraw: { from: ["waiting"], to: "withdrawn", by: "editor" },
  "take-back": { from: ["allowed"], to: "taken-back", by: "owner" },
  suspend: { from: ["waiting", "allowed"], to: "suspended", by: "system" },
  resume: { from: ["suspended"], to: null, by: "system" },
  end: { from: ["draft", "waiting", "allowed", "suspended"], to: "ended", by: "system" },
};
export function step(request, event, actor) {
  const m = MOVES[event]; if (!m) return no("invalid-request", "unknown event");
  if (!m.from.includes(request.state)) return no("conflict", `a request that is ${request.state} cannot ${event}`);
  if (m.by !== "system" && !scopeOk(actor)) return no("key-scope", "this key may read and write drafts; asking, answering and taking back need a key for everything, or the person");
  if (m.by === "owner" && !actor.ownsTable) return no("not-found", "only an owner or co-owner of the table");
  if (m.by === "editor" && !actor.editsPage) return no("not-found", "only an editor of the page");
  if (m.by === "system" && !actor.system) return no("invalid-request", "set by Atlas only");
  if (event === "suspend") return { ok: true, state: "suspended", before: request.state };
  if (event === "resume") return { ok: true, state: request.before || "waiting" };
  return { ok: true, state: m.to };
}
/* An author who owns the table needs no request: the yes is recorded as their own. */
export const firstState = (author) => (author.ownsTable ? "allowed" : "draft");

/* 6. Which rows may leave Atlas in an export. (D65) */
export function exportPlan({ exporter, tables }) {
  if (!scopeOk(exporter)) return no("key-scope", "an export needs a key for everything, or the person");
  return tables.map((t) => {
    const r = exporter.on[t.id] || {};
    if (!r.exportCreate) return { table: t.id, leaves: false, why: r.throughWindow ? "read through a window only" : "no right to export this table" };
    if (!r.owner && !t.downloadAllowed) return { table: t.id, leaves: false, why: "downloads are switched off on the table" };
    return { table: t.id, leaves: true, rows: t.rows, columns: t.columns, tell: r.owner ? [] : t.owners };
  });
}

/* 7. What a change reaches, from the reverse reference index. */
export function reach(uses, subject, cap = 50) {
  const hit = uses.filter((u) => u.subject === subject);
  return { blocks: hit.length, pages: new Set(hit.map((u) => u.page)).size, sites: new Set(hit.map((u) => u.site)).size, items: hit.slice(0, cap).map(({ site, page, block }) => ({ site, page, block })), more: hit.length > cap };
}

/* 8. The way back the record offers for an entry, and to whom. */
const BACK = {
  "page.publish": { kind: "restore-publication", by: "publishesPage", needs: "previous" },
  "page.withdraw": { kind: "publish-again", by: "publishesPage" },
  "record-design.publish": { kind: "restore-publication", by: "editsTable", needs: "previous" },
  "table-actions.publish": { kind: "restore-publication", by: "editsTable", needs: "previous" },
  "shared-block.publish": { kind: "restore-publication", by: "editsBlock", needs: "previous" },
  "site.publish": { kind: "restore-publication", by: "publishesPage", needs: "previous" },
  "asset.followed": { kind: "hold", by: "publishesPage", needs: "previous" },
  "block.hold": { kind: "let-go", by: "publishesPage" },
  "table-use.allow": { kind: "take-back", by: "ownsTable" },
  "site.readers.change": { kind: "restore-readers", by: "ownsSite", needs: "previous" },
};
export function wayBack(entry, actor) {
  const b = BACK[entry.action]; if (!b) return { kind: "none", why: "this cannot be taken back" };
  if (entry.back === "done") return { kind: "none", why: "already taken back" };
  if (b.needs === "previous" && !entry.previous) return { kind: "none", why: "there is nothing earlier to go back to" };
  if (entry.replaced) return { kind: "none", why: "a later change replaced it; use the history" };
  if (!scopeOk(actor)) return { kind: b.kind, ok: false, code: "key-scope" };
  if (!actor[b.by]) return { kind: b.kind, ok: false, code: "not-allowed" };
  return { kind: b.kind, ok: true };
}

/* 9. An entry of the record: the fields it must carry, and nothing of the content. */
const ACTIONS = ["page.publish", "page.withdraw", "site.publish", "record-design.publish", "table-actions.publish", "shared-block.publish", "asset.followed", "block.hold", "block.let-go", "table-use.ask", "table-use.allow", "table-use.decline", "table-use.take-back", "site.readers.change", "site.export"];
export function checkEntry(e) {
  if (!ACTIONS.includes(e.action)) return no("invalid-request", `unknown action ${e.action}`);
  for (const k of ["id", "at", "actor", "subject", "reach"]) if (e[k] == null) return no("invalid-request", `an entry carries ${k}`);
  if (!["browser", "mcp", "system"].includes(e.via)) return no("invalid-request", "via is browser, mcp or system");
  if (e.via === "mcp" && !e.key) return no("invalid-request", "a change over MCP names its key");
  const off = ["values", "text", "yaml", "rows", "answers"].find((k) => k in e || (e.details && k in e.details)); if (off) return no("invalid-request", `an entry never holds content: ${off}`);
  if (e.action === "site.export" && !(e.reach.tables || []).every((t) => Number.isInteger(t.rowCount) && Array.isArray(t.columns))) return no("invalid-request", "an export names how many rows and which columns of each table left");
  return { ok: true };
}

const FN = { rowsFor, mayChange, mayAnswer, wider: (x) => wider(x.allowed, x.asked), served: (x) => served(x.allowed, x.asked), firstState, step: (x) => step(x.request, x.event, x.actor), exportPlan, reach: (x) => reach(x.uses, x.subject, x.cap), wayBack: (x) => wayBack(x.entry, x.actor), checkEntry };
const within = (want, got) => want === got || (want && got && typeof want === "object" && typeof got === "object" && (Array.isArray(want) ? Array.isArray(got) && want.length === got.length && want.every((w, i) => within(w, got[i])) : Object.keys(want).every((k) => within(want[k], got[k]))));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cases = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "rights-cases.json"), "utf8")); let bad = 0, last = "";
  for (const c of cases) { const got = FN[c.fn](c.in), pass = within(c.expect, got); if (!pass) bad++; if (c.fn !== last) console.log(`\n${c.fn}`); last = c.fn; console.log(`${pass ? "pass" : "FAIL"}  ${c.say}${pass ? "" : `\n      got ${JSON.stringify(got)}`}`); }
  console.log(bad ? `\n${bad} of ${cases.length} failed` : `\nall ${cases.length} passed`); process.exit(bad ? 1 : 0);
}
