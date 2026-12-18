// Does Atlas notice by itself that a column points at another table? Synthetic, messy workspaces. No database.
// node detect.mjs            tuning set (seeds 1-30, vocabulary A) and held-out set (seeds 101-160, vocabulary B)
const rng = (s) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
const VOC = [
  { co: "Nordwind Alpenblick Grünwald Seeblick Bergmann Falkenstein Löwen Höfer Straßer Kessler Brückner Zürcher Aare Limmat Säntis Rütli Jura Pilatus Glarus Uri".split(" "), kind: "Handel Logistik Bau Technik Versicherung Energie Foods Pharma".split(" "), sfx: ["AG", "GmbH", "SA", "Ltd", ""],
    first: "Anna Ben Cyril Dana Eva Felix Gina Hans Ina Jörg Käthe Lukas Mia Nils Oda Paul".split(" "), last: "Müller Meier Schäfer Weiß Frei Keller Huber Graf Roth Vogel Künzli Baumann Steiner Egli".split(" "), city: "Zürich Bern Basel Genf Luzern Wien Graz Linz München Köln Hamburg Berlin Mailand Lyon Paris Prag".split(" "),
    h: { cust: ["Customer", "Client", "Customer name"], sup: ["Supplier", "Vendor"], sku: ["SKU", "Article", "Product code"], per: ["Owner", "Responsible", "Reporter", "Assigned to"], prj: ["Project", "Project code"], cc: ["Cost centre", "CC"], city: ["Site", "Location"], land: ["Country"] , app: ["Application","System"] } },
  { co: "Harbour Maple Crestview Östberg Fjordland Påskär Delacroix Beauséjour Señorío Quintana Tanaka Ivory Copper Willow Granite Falcon Meridian Solstice Juniper Cobalt Ærø Brontë".split(" "), kind: "Systems Retail Shipping Media Health Motors Textiles Labs".split(" "), sfx: ["Inc.", "S.A.", "BV", "Oy", ""],
    first: "Aïcha Björn Chloé Dmitri Émile Fatou Gonzalo Håkon Imani Jürgen Keiko Liam Noor Ömer Priya Rosa".split(" "), last: "Andersson Dubois García Ito Jönsson Kowalski Lindström Moreau Nakamura O'Brien Öztürk Petit Ruiz Sørensen".split(" "), city: "Oslo Malmö Århus Porto Sevilla Nantes Turin Kraków Tallinn Riga Gent Leeds Cork Bilbao Split Ghent".split(" "),
    h: { cust: ["Kunde", "Account", "Firma"], sup: ["Lieferant", "Partner"], sku: ["Artikel-Nr.", "Part number", "Item"], per: ["Zuständig", "Lead", "Contact", "Erfasst von"], prj: ["Projekt", "Initiative"], cc: ["Kostenstelle", "Dept no"], city: ["Standort", "Branch"], land: ["Land"], app: ["Anwendung", "Tool"] } }];
const LAND = "Switzerland Austria Germany France Italy Spain Norway Sweden Denmark Finland Poland Portugal Ireland Belgium Netherlands Japan Canada Brazil India Kenya".split(" ");
function workspace(seed, V) {
  const r = rng(seed * 7919), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = (a) => a[int(0, a.length - 1)], shuffle = (a) => a.map((x) => [r(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const uniq = (n, f) => { const s = new Set(); for (let i = 0; s.size < n && i < n * 40; i++) s.add(f()); return [...s]; };
  const tables = [], src = []; const table = (name, cols) => { const t = { id: tables.length, name, cols: Object.entries(cols).map(([label, values]) => ({ label, values })) }; tables.push(t); return t; };
  const company = () => [pick(V.co), r() < .5 ? pick(V.co) : "", pick(V.kind), pick(V.sfx)].filter(Boolean).join(" "), person = () => `${pick(V.first)} ${pick(V.last)}`;
  const L = {}; const nC = int(20, 400);
  const cn = uniq(nC, company), cust = table("Customers", { Name: cn, Number: cn.map((_, i) => "K-" + (10020 + i * 3)), City: cn.map(() => pick(V.city)), Since: cn.map(() => int(2005, 2026)) }); L.cust = [cust, 0, cn];
  const sn = uniq(int(10, 80), company), sup = table("Suppliers", { Name: sn, Rating: sn.map(() => int(1, 5)) }); L.sup = [sup, 0, sn];
  const sk = uniq(int(30, 600), () => `${pick(["AX", "BR", "CT", "DM"])}-${int(100, 9999)}`), prod = table("Products", { SKU: sk, Product: sk.map((_, i) => `${pick(V.kind)} unit ${i}`), Price: sk.map(() => int(5, 900)) }); L.sku = [prod, 0, sk];
  const pn = uniq(int(12, 120), person), ppl = table("People", { Name: pn, Email: pn.map((n) => n.toLowerCase().replace(/[^a-z]+/g, ".") + "@northwind.example"), Team: pn.map(() => pick(["Sales", "IT", "HR"])) }); L.per = [ppl, 0, pn];
  const pj = uniq(int(8, 60), () => `P${int(24, 27)}-${String(int(1, 99)).padStart(2, "0")}`), prj = table("Projects", { Code: pj, Title: pj.map(() => `${pick(V.kind)} ${pick(["rollout", "migration", "audit"])} ${int(1, 99)}`), Budget: pj.map(() => int(10, 500) * 1000) }); L.prj = [prj, 0, pj];
  const cc = uniq(int(10, 60), () => String(int(4100, 4990))), ccs = table("Cost centres", { Number: cc, Name: cc.map(() => pick(V.kind) + " " + int(1, 99)) }); L.cc = [ccs, 0, cc];
  const ci = shuffle(V.city).slice(0, int(6, 12)), sites = table("Sites", { Site: ci, Staff: ci.map(() => int(3, 300)) }); L.city = [sites, 0, ci];
  const ld = shuffle(LAND).slice(0, int(8, 20)), land = table("Countries", { Country: ld, Region: ld.map(() => pick(["DACH", "North", "South"])) }); L.land = [land, 0, ld];
  const an = uniq(int(15, 90), () => `${pick(V.co)} ${pick(["Desk", "Flow", "Vault", "Hub", "Pay"])}`), app = table("Applications", { Application: an, Users: an.map(() => int(1, 900)) }); L.app = [app, 0, an];
  // traps: unique columns that are no business key
  table("Budget by year", { Year: [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027], Budget: Array.from({ length: 9 }, () => int(100, 900)) });
  table("Rating scale", { Value: [1, 2, 3, 4, 5], Meaning: ["bad", "poor", "ok", "good", "great"] });
  table("Status list", { Status: ["Open", "Doing", "Done", "Blocked", "Cancelled", "Waiting"], Colour: ["red", "blue", "green", "black", "grey", "amber"] });
  table("Months", { Month: "January February March April May June July August September October November December".split(" "), Days: [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] });
  table("Agenda", { No: Array.from({ length: int(10, 40) }, (_, i) => i + 1), Topic: Array.from({ length: 40 }, (_, i) => "Topic " + i) });
  table("Event guests", { Guest: [...shuffle(pn).slice(0, Math.floor(pn.length * .6)), ...uniq(20, person)], Meal: Array.from({ length: 80 }, () => pick(["Fish", "Veg"])) });
  table("Team lunch", { Name: shuffle(V.first).slice(0, 12), Choice: Array.from({ length: 12 }, () => pick(["Pizza", "Pasta"])) });
  if (r() < .5) table("Customers 2025 (old)", { Name: [...shuffle(cn).slice(0, Math.floor(nC * .9)), ...uniq(5, company)], Note: cn.map(() => "") });
  const dirty = (v, p) => { if (r() > p) return v; const k = int(0, 8); v = String(v);
    return k === 0 ? v.toUpperCase() : k === 1 ? v + " " : k === 2 ? v.replace(" ", "  ") : k === 3 ? v.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss") : k === 4 ? v.normalize("NFD").replace(/\p{M}/gu, "") : k === 5 ? v.replace(/ (AG|GmbH|SA|Ltd|Inc\.|S\.A\.|BV|Oy)$/, "") : k === 6 ? v.replace("-", "–") : k === 7 ? v.replace(/(.)(.)$/, "$2$1") : "\u00a0" + v.toLowerCase(); };
  const stranger = { cust: company, sup: company, sku: () => "ZZ-" + int(1, 999), per: person, prj: () => "X-" + int(1, 99), cc: () => String(int(5100, 5990)), city: () => "Village " + int(1, 50), land: () => "Elsewhere " + int(1, 9), app: () => "Old tool " + int(1, 99) };
  // true references
  for (const k of Object.keys(L)) for (let c = 0, m = int(1, 2); c < m; c++) { const [t, col, vals] = L[k], n = int(8, 250), used = shuffle(vals).slice(0, int(4, vals.length)), noise = r() * .35, unknown = r() < .4 ? r() * .3 : 0, multi = r() < .12;
    const one = () => { if (r() < unknown) return stranger[k](); const o = pick(used); return dirty(o, noise); };
    const orig = []; const values = Array.from({ length: n }, () => { if (r() < .05) { orig.push(null); return ""; } if (r() < unknown) { orig.push(null); return stranger[k](); } const o = pick(used); orig.push(o); return multi && r() < .4 ? `${dirty(o, noise)}, ${dirty(pick(used), noise)}` : dirty(o, noise); });
    src.push({ label: pick(V.h[k]), values, truth: t.id, kind: k, orig, multi }); }
  // columns that point nowhere, several of them coincide with a key
  const no = (label, f, why) => src.push({ label, values: Array.from({ length: int(8, 250) }, f), truth: null, kind: why });
  no("Year", () => int(2021, 2026), "year"); no("Score", () => int(1, 5), "small number"); no("Qty", () => int(1, 30), "small number"); no("No", (_, i) => i + 1, "small number"); no("Status", () => pick(["Open", "Doing", "Done", "open ", "Blocked"]), "status"); no("Month", () => pick(["January", "March", "May", "June", "July"]), "month");
  no("Postcode", () => String(int(4100, 4990)), "postcode like cost centres"); no("Amount", () => int(4000, 5000), "amount like cost centres"); no("Room", () => String(int(100, 130)), "room"); no("Birthplace", () => pick(V.city), "city that is not a site"); no("Author", person, "names of strangers"); no("First name", () => pick(V.first), "first names"); no("Comment", () => `${pick(V.kind)} ${pick(["is late", "ok", "check"])} ${int(1, 99)}`, "free text"); no("Competitor", company, "other companies"); no("Approved", () => pick(["yes", "no"]), "yes/no"); no("Phone", () => "+41 44 " + int(100, 999) + " " + int(10, 99), "phone"); no("Code", () => `${pick(["AX", "BR", "CT", "DM"])}-${int(100, 9999)}`, "codes of the same shape"); no("Nationality", () => pick(LAND), "country (arguable)"); no("Visited with", () => pick(pn.slice(0, 9)) + " +" + int(1, 3), "near names");
  return { tables, src };
}
// ---------------------------------------------------------------- the detector
export const norm = (v) => String(v ?? "").normalize("NFKC").replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim().toLowerCase().replace(/ß/g, "ss");
export const loose = (v) => norm(v).replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ø/g, "o").replace(/æ/g, "ae").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/ (ag|gmbh|sa|s a|ltd|inc|bv|oy)$/, "").replace(/ /g, "");
// month and weekday names, long and short, in the languages Atlas speaks: a list of months is not a business key
const CALENDAR = new Set(["en", "de", "fr", "it", "es"].flatMap((l) => ["long", "short"].flatMap((w) => [...Array.from({ length: 12 }, (_, m) => new Intl.DateTimeFormat(l, { month: w }).format(new Date(2026, m, 2))), ...Array.from({ length: 7 }, (_, d) => new Intl.DateTimeFormat(l, { weekday: w }).format(new Date(2026, 0, 5 + d)))])).map((s) => s.toLowerCase().replace(".", "")));
const num = (s) => /^[-+]?\d+([.,]\d+)?$/.test(s);
const weak = (s) => s.length < 3 || /^(true|false|yes|no|ja|nein|open|doing|done|blocked|closed|offen|erledigt)$/.test(s) || CALENDAR.has(s) || (num(s) && (s.replace(/\D/g, "").length < 4 || (+s >= 1900 && +s <= 2100)));
const stem = (s) => norm(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1).map((w) => w.replace(/(ies)$/, "y").replace(/(es|s|en|n)$/, ""));
const affinity = (label, t, c) => { const a = stem(label), b = [...stem(t.name), ...stem(c.label)].filter((w) => !/^(name|number|no|code|titl|valu)$/.test(w)); return a.some((x) => b.some((y) => x === y || (x.length > 3 && y.length > 3 && (x.startsWith(y) || y.startsWith(x))))) ? 1 : 0; };
export function keysOf(tables) { const keys = [], index = new Map(); for (const t of tables) for (const c of t.cols) { const v = c.values.map(norm).filter(Boolean), set = new Set(v); if (set.size < 5 || set.size / v.length < .98) continue; if ([...set].filter(weak).length > set.size * .2) continue; const k = { t, c, set, loose: new Map() }; for (const x of set) { const l = loose(x); k.loose.set(l, (k.loose.get(l) ?? 0) + 1); } keys.push(k); for (const x of set) { if (!index.has(x)) index.set(x, []); index.get(x).push(k); } } return { keys, index }; }
export function detect(col, keys, o) { const one = detectIn(col, keys, o); if (one || !col.values.some((v) => /[,;]/.test(v))) return one; return detectIn({ ...col, values: col.values.flatMap((v) => String(v).split(/[,;]/)) }, keys, o); }
function detectIn(col, { index }, o) {
  const cells = col.values.map(norm).filter(Boolean), distinct = [...new Set(cells)]; if (distinct.length < o.minDistinct) return null;
  if (distinct.filter(weak).length > distinct.length * .2) return null;
  const cand = new Map(); for (const v of distinct.slice(0, 200)) for (const k of index.get(v) ?? []) cand.set(k, (cand.get(k) ?? 0) + 1);
  let list = [...cand.keys()].map((k) => { const hit = distinct.filter((v) => k.set.has(v)).length, a = affinity(col.label, k.t, k.c), digits = distinct.filter(num).length > distinct.length / 2; return { k, hit, cov: cells.filter((v) => k.set.has(v)).length / cells.length, all: cells.filter((v) => k.set.has(v) || k.loose.get(loose(v)) === 1).length / cells.length, a, digits, dens: digits ? k.set.size / (1 + Math.max(...[...k.set].map(Number)) - Math.min(...[...k.set].map(Number))) : 0 }; });
  list = list.filter((c) => c.hit >= o.minHits && (c.digits ? c.a === 1 && c.cov >= o.num : c.a === 1 ? c.all >= o.named && c.cov >= o.namedExact : c.cov >= o.exact || (c.all >= o.all && c.cov >= o.allExact)));
  if (!list.length) return null; list.sort((x, y) => y.a - x.a || y.all - x.all || y.hit - x.hit); const top = list[0]; const rivals = list.filter((c) => c === top || (c.a >= top.a && c.all >= top.all - .15) || (c.all >= top.all + .1));
  return { top, rivals, sure: rivals.length === 1 && top.all >= o.sure && top.a === 1 && !top.digits };
}
const RULES = { minDistinct: 5, minHits: 5, num: .9, named: .6, namedExact: .4, exact: .8, all: .85, allExact: .6, sure: .9 };
const NAIVE = (col, tables) => { const d = [...new Set(col.values.map(String).filter(Boolean))]; let best = null; for (const t of tables) for (const c of t.cols) { const s = new Set(c.values.map(String)); if (s.size !== c.values.length) continue; const cov = d.filter((v) => s.has(v)).length / d.length; if (cov >= .8 && (!best || cov > best.cov)) best = { cov, t }; } return best; };
function score(name, seeds, V, o = RULES) {
  const z = { columns: 0, truth: 0, one: 0, oneOk: 0, choose: 0, chooseOk: 0, sure: 0, sureOk: 0, nv: 0, nvOk: 0, cells: 0, cellsOk: 0, loose: 0, looseOk: 0, linkable: 0 }, wrong = {}, missed = {};
  for (const s of seeds) { const w = workspace(s, V), keys = keysOf(w.tables); for (const c of w.src) { z.columns++; if (c.truth !== null) z.truth++; const n = NAIVE(c, w.tables); if (n) { z.nv++; if (n.t.id === c.truth) z.nvOk++; }
    const d = detect(c, keys, o); if (!d) { if (c.truth !== null) missed[c.kind] = (missed[c.kind] ?? 0) + 1; continue; }
    const hit = d.rivals.some((x) => x.k.t.id === c.truth); if (d.rivals.length === 1) { z.one++; if (hit) z.oneOk++; } else { z.choose++; if (hit) z.chooseOk++; } if (d.sure) { z.sure++; if (hit) z.sureOk++; } if (!hit) wrong[`${c.kind} -> ${d.top.k.t.name}`] = (wrong[`${c.kind} -> ${d.top.k.t.name}`] ?? 0) + 1;
    const k = d.rivals.find((x) => x.k.t.id === c.truth)?.k; if (k && !c.multi) c.values.forEach((v, i) => { if (!norm(v)) return; z.linkable += c.orig[i] !== null; if (k.set.has(norm(v))) { z.cells++; z.cellsOk += c.orig[i] !== null && norm(c.orig[i]) === norm(v); } else if (k.loose.get(loose(v)) === 1) { z.loose++; z.looseOk += c.orig[i] !== null && loose(c.orig[i]) === loose(v); } }); } }
  const p = (a, b) => b ? (100 * a / b).toFixed(1) + "%" : "-", all = z.one + z.choose, ok = z.oneOk + z.chooseOk;
  console.log(`\n${name}: ${z.columns} columns, ${z.truth} real references`);
  console.log(`  plain "80% of values occur in a unique column": precision ${p(z.nvOk, z.nv)}, recall ${p(z.nvOk, z.truth)} (${z.nv} offers)`);
  console.log(`  Atlas rules, every offer:      precision ${p(ok, all)}, recall ${p(ok, z.truth)} (${all} offers, ${z.choose} of them "which of these?")`);
  console.log(`  Atlas rules, one clear answer: precision ${p(z.oneOk, z.one)}, recall ${p(z.oneOk, z.truth)}`);
  console.log(`  "sure" (name agrees, 90% match): precision ${p(z.sureOk, z.sure)}, recall ${p(z.sureOk, z.truth)} (${z.sure})`);
  console.log(`  cells: exact match right ${p(z.cellsOk, z.cells)} (${z.cells}); near match right ${p(z.looseOk, z.loose)} (${z.loose}); of linkable cells covered ${p(z.cellsOk + z.looseOk, z.linkable)}, exact alone ${p(z.cellsOk, z.linkable)}`);
  console.log("  wrong offers:", wrong, "\n  missed:", missed);
}
const seq = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
if (process.argv[1]?.endsWith("detect.mjs")) { score("Tuning set", seq(1, 30), VOC[0]); if (!process.env.TUNE) { score("Held-out set (other words, headings in German and English)", seq(101, 160), VOC[1]); score("Held-out, stricter: no offer without a name that agrees", seq(101, 160), VOC[1], { ...RULES, exact: 2, all: 2 }); } }
