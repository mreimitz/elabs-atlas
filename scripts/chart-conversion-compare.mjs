import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import { summarizeInventories } from "../server/managed/chart-conversion.mjs";
import {
  DryRunError,
  collectChartInventory,
  loadDryRunEnvironment,
  reportPath,
} from "./chart-conversion-dry-run.mjs";

/**
 * DG-557 milestone 2: the before-and-after comparison of the chart conversion, for the owner.
 * It reads every Markdown document and story of a managed database the way the dry run does (one
 * transaction, set read only in PostgreSQL itself), converts each old chart in memory, and draws
 * the old chart next to the chart it would become, in a real browser on this machine. Nothing is
 * written to the database and no chart asset is stored anywhere.
 *
 * It writes one folder under this repository's `.local/` (git-ignored): `index.html`, a page that
 * needs nothing else (pictures inside it, no network), with each document's charts, the pictures,
 * what each conversion leaves out or refuses, and a choice per chart for the owner, which the page
 * saves as a file; and `inventory.json`, the charts read, so `--from` can draw them again (in the
 * dark theme too, say) without the database.
 *
 *   ATLAS_CHART_DRY_RUN_DATABASE_URL=postgres://… [ATLAS_CHART_DRY_RUN_DATABASE_TLS=disable] \
 *     node scripts/chart-conversion-compare.mjs [--out .local/<folder>] [--dark] [--limit <n>]
 *   node scripts/chart-conversion-compare.mjs --from .local/<folder>/inventory.json [--out …]
 *
 * Run it on a copy of the real data, never on a live server's database: the read itself is
 * harmless, but the pictures and the file hold the documents' charts.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LIMIT = 400;
const USAGE =
  "Usage: node scripts/chart-conversion-compare.mjs [--from <inventory.json>] [--out .local/<folder>] [--dark] [--limit <n>]";

/** The owner's answers of 2026-12-17 (DG-557 log): what a changed look is already accepted as. */
export const ACCEPTED_LOOKS =
  "Accepted by the owner on 2026-12-17: a setting that only changed the look is left out (every listed look difference not named otherwise was accepted).";

/** The choices the page offers per chart. */
export const ANSWERS = Object.freeze([
  ["same", "Looks the same"],
  ["accepted", "Different, accepted"],
  ["not-accepted", "Different, not accepted"],
]);

/** The command line: `{ from, out, dark, limit }`. */
export function parseCompareArgs(argv) {
  const out = { from: null, out: null, dark: false, limit: LIMIT };
  const value = (i, name, what) => {
    const next = argv[i];
    if (next === undefined || next.startsWith("--"))
      throw new DryRunError("usage", `${name} needs ${what}. ${USAGE}`);
    return next;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dark") out.dark = true;
    else if (arg === "--from") out.from = value(++i, "--from", "a file");
    else if (arg === "--out") out.out = value(++i, "--out", "a folder");
    else if (arg === "--limit") {
      const n = Number(value(++i, "--limit", "a number"));
      if (!Number.isInteger(n) || n < 1)
        throw new DryRunError("usage", `--limit needs a whole number above 0.`);
      out.limit = n;
    } else throw new DryRunError("usage", `Unknown argument ${arg}. ${USAGE}`);
  }
  return out;
}

/** The output folder: under `.local/` of this repository, by default one named by the time. */
export function compareFolder(value, now = new Date(), root = ROOT) {
  const stamp = now.toISOString().slice(0, 16).replace(/:/g, "-");
  return reportPath(value ?? `.local/chart-conversion-compare/${stamp}`, root);
}

/**
 * The charts to draw and what the page says of each. `documents` is the dry run's list, read with
 * drawings. Returns `{ entries, cases }`: one entry per old chart, in document order, and one case
 * per chart that has something to draw, the first `limit` of them; an entry's `case` is that
 * case's name, or null (not drawn: its text cannot be read, or the limit was reached).
 */
export function comparisonCases(documents, { limit = LIMIT } = {}) {
  const entries = [];
  const cases = [];
  documents.forEach((document, d) => {
    for (const chart of document.inventory.charts) {
      const name = `c${d + 1}-${chart.index}`;
      const drawable = Boolean(chart.drawing) && cases.length < limit;
      const width =
        chart.drawing?.attributes?.width === "full" ? "full" : "column";
      if (drawable)
        cases.push({
          name,
          width,
          before: {
            attributes: chart.drawing.attributes,
            body: chart.drawing.body,
          },
          ...(chart.asset ? { after: chart.asset } : {}),
        });
      entries.push({
        case: drawable ? name : null,
        notDrawn: drawable ? null : chart.drawing ? "limit" : "unreadable",
        document: {
          id: document.id,
          title: document.title,
          kind: document.kind,
          trashed: document.trashed,
        },
        index: chart.index,
        form: chart.form,
        block: chart.block ?? null,
        lines:
          chart.startLine === null ? null : [chart.startLine, chart.endLine],
        type: chart.type,
        targetForm: chart.asset ? chart.targetForm : null,
        refusals: chart.refusals,
        leftOut: chart.asset ? chart.unknownKeys : [],
        notes: chart.warnings,
      });
    }
  });
  return { entries, cases };
}

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const FORMS = {
  inline: "chart in the text",
  block: "chart block",
  story: "chart on a story slide",
};

/** One chart's part of the page. */
function chartSection(entry, pictures) {
  const id = `${entry.document.id}:${entry.index}`;
  const title = [
    `Chart ${entry.index}`,
    FORMS[entry.form] ?? entry.form,
    entry.block ? `block "${entry.block.title}"` : null,
    entry.lines ? `lines ${entry.lines[0]}–${entry.lines[1]}` : "not placed",
    entry.type ? `old type ${entry.type}` : null,
    entry.targetForm ? `becomes ${entry.targetForm}` : "does not convert",
  ]
    .filter(Boolean)
    .join(" · ");
  const out = [
    `<section class="chart" data-chart="${escapeHtml(id)}">`,
    `<h3>${escapeHtml(title)}</h3>`,
  ];
  const shots = entry.case ? pictures.get(entry.case) : null;
  if (shots)
    for (const [scheme, png] of Object.entries(shots))
      out.push(
        `<figure><img alt="${escapeHtml(`${title}, ${scheme} theme: the old chart${entry.targetForm ? " left, the new chart right" : ""}`)}" src="data:image/png;base64,${png.toString("base64")}"><figcaption>${escapeHtml(scheme)} theme · ${entry.targetForm ? "old left, new right" : "old chart only: it stays as it is"}</figcaption></figure>`,
      );
  else
    out.push(
      `<p class="missing">${
        entry.notDrawn === "limit"
          ? "Not drawn: the limit of charts was reached. Draw again with a higher --limit."
          : "Not drawn: its stored text cannot be read as a chart."
      }</p>`,
    );
  if (entry.refusals.length)
    out.push(
      `<p><strong>Does not convert</strong>; it stays as it is in the document and is listed for its owner:</p><ul>${entry.refusals
        .map(
          ({ reason, detail }) =>
            `<li>${escapeHtml(reason)}${detail ? ` (${escapeHtml(detail)})` : ""}</li>`,
        )
        .join("")}</ul>`,
    );
  if (entry.leftOut.length)
    out.push(
      `<p><strong>Left out</strong>: ${entry.leftOut.map((key) => `<code>${escapeHtml(key)}</code>`).join(", ")}. <span class="accepted">${escapeHtml(ACCEPTED_LOOKS)}</span></p>`,
    );
  if (entry.notes.length)
    out.push(
      `<ul class="notes">${entry.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul>`,
    );
  if (entry.targetForm)
    out.push(
      `<fieldset><legend>Your answer</legend>${ANSWERS.map(
        ([value, label]) =>
          `<label><input type="radio" name="${escapeHtml(id)}" value="${value}"> ${escapeHtml(label)}</label>`,
      ).join(
        " ",
      )} <input type="text" class="note" data-note="${escapeHtml(id)}" placeholder="What differs (optional)" aria-label="What differs, chart ${entry.index}"></fieldset>`,
    );
  out.push("</section>");
  return out.join("\n");
}

const STYLE = `body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#1b1b1f;background:#fff}
h1{font-size:20px}h2{font-size:16px;margin-top:32px;border-top:1px solid #ddd;padding-top:16px}
h3{font-size:13px;font-weight:600}section.chart{margin:16px 0 28px}
img{max-width:100%;border:1px solid #e4e4e7}figure{margin:8px 0}figcaption{font-size:12px;color:#555}
.missing{color:#8a5a00}.accepted{color:#555}code{font-size:12px}fieldset{border:0;padding:0;margin:8px 0}
.note{width:24em}.totals td{padding:2px 12px 2px 0}header{position:sticky;top:0;background:#fff;padding:8px 0;z-index:1}`;

// Saves the answers as a file; reads nothing from and sends nothing to anywhere.
const SCRIPT = `document.getElementById("save").addEventListener("click", () => {
  const answers = [...document.querySelectorAll("section.chart[data-chart]")].map((s) => {
    const id = s.dataset.chart;
    const picked = s.querySelector("input[type=radio]:checked");
    const note = s.querySelector("input.note");
    return { chart: id, answer: picked ? picked.value : null, note: note ? note.value : "" };
  }).filter((a) => a.answer !== null || a.note);
  const blob = new Blob([JSON.stringify({ answers }, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "chart-conversion-answers.json";
  link.click();
  URL.revokeObjectURL(link.href);
});`;

/**
 * The page: totals, then each document's charts with their pictures. It loads nothing: its
 * content security policy allows only its own style, its own script and pictures inside it.
 */
export function comparisonPage({
  generatedAt,
  totals,
  entries,
  pictures,
  problems = [],
}) {
  const byDocument = new Map();
  for (const entry of entries) {
    const list = byDocument.get(entry.document.id) ?? [];
    list.push(entry);
    byDocument.set(entry.document.id, list);
  }
  const drawn = entries.filter((e) => e.case && pictures.get(e.case)).length;
  const row = (label, n) =>
    `<tr><td>${escapeHtml(label)}</td><td>${escapeHtml(n)}</td></tr>`;
  const body = [
    "<header><h1>Chart conversion: before and after</h1>",
    `<p>Drawn ${escapeHtml(generatedAt)} on this machine. Nothing was written to the database and no chart was stored. <button id="save" type="button">Save my answers</button></p></header>`,
    `<table class="totals">${[
      row("Documents read", totals.documents),
      row("Documents with old charts", totals.documentsWithCharts),
      row("Old charts", totals.charts),
      row("Would convert", totals.convertible),
      row("Would not convert", totals.notConvertible),
      row("Charts drawn", drawn),
    ].join("")}</table>`,
  ];
  if (problems.length)
    body.push(
      `<h2>What the drawing reported</h2><ul>${problems
        .map(
          ({ name, problem }) =>
            `<li>${name ? `${escapeHtml(name)}: ` : ""}${escapeHtml(problem)}</li>`,
        )
        .join("")}</ul>`,
    );
  for (const list of byDocument.values()) {
    const { id, title, kind, trashed } = list[0].document;
    body.push(
      `<h2>${escapeHtml(title || "Untitled")} <small>(${escapeHtml(kind === "story" ? "story" : "document")}${trashed ? ", in the trash" : ""}, ${escapeHtml(id)})</small></h2>`,
      ...list.map((entry) => chartSection(entry, pictures)),
    );
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<meta name="referrer" content="no-referrer">
<title>Chart conversion: before and after</title>
<style>${STYLE}</style>
</head>
<body>
${body.join("\n")}
<script>${SCRIPT}</script>
</body>
</html>
`;
}

async function readInventory(args, env) {
  if (args.from !== null) {
    const saved = JSON.parse(await readFile(resolve(args.from), "utf8"));
    if (!Array.isArray(saved?.documents))
      throw new DryRunError(
        "usage",
        "--from names an inventory.json this command wrote.",
      );
    return saved.documents;
  }
  const config = loadDryRunEnvironment(env);
  const ssl =
    config.tls === "disable"
      ? false
      : config.caPath
        ? {
            rejectUnauthorized: true,
            ca: await readFile(resolve(config.caPath), "utf8"),
          }
        : { rejectUnauthorized: true };
  const store = createPostgresStore({
    connectionString: config.connectionString,
    ssl,
  });
  try {
    return (await collectChartInventory(store, { withDrawing: true }))
      .documents;
  } finally {
    await store.close();
  }
}

/**
 * Runs the comparison and returns `{ folder, entries, problems }`; the command exits 1 when the
 * drawing reported a problem (the page still lists it). `draw` is
 * `chart-look-draw.mjs`'s `drawChartLooks` (loaded only here: it needs Vite and a browser).
 */
export async function main(
  argv = process.argv.slice(2),
  env = process.env,
  { now = new Date(), draw, root = ROOT } = {},
) {
  const args = parseCompareArgs(argv);
  const folder = compareFolder(args.out, now, root);
  const documents = await readInventory(args, env);
  const { entries, cases } = comparisonCases(documents, { limit: args.limit });
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await writeFile(
    join(folder, "inventory.json"),
    `${JSON.stringify({ documents }, null, 1)}\n`,
    { mode: 0o600 },
  );
  const cacheDir = join(folder, "vite-cache");
  const drawLooks =
    draw ?? (await import("./chart-look-draw.mjs")).drawChartLooks;
  let result;
  try {
    result = cases.length
      ? await drawLooks(cases, {
          schemes: args.dark ? ["light", "dark"] : ["light"],
          cacheDir,
        })
      : { pictures: new Map(), problems: [] };
  } finally {
    await rm(cacheDir, { recursive: true, force: true });
  }
  const page = comparisonPage({
    generatedAt: now.toISOString().slice(0, 16).replace("T", " "),
    totals: summarizeInventories(documents.map((d) => d.inventory)),
    entries,
    pictures: result.pictures,
    problems: result.problems,
  });
  await writeFile(join(folder, "index.html"), page, { mode: 0o600 });
  process.stdout.write(
    `${entries.length} old charts, ${cases.length} drawn: ${relative(root, join(folder, "index.html"))}\n`,
  );
  for (const { name, problem } of result.problems)
    process.stderr.write(`${name ? `${name}: ` : ""}${problem}\n`);
  return { folder, entries, problems: result.problems };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main().then(
    ({ problems }) => {
      process.exitCode = problems.length ? 1 : 0;
    },
    (error) => {
      process.stderr.write(
        `${error instanceof DryRunError ? error.message : (error?.stack ?? error)}\n`,
      );
      process.exitCode = error instanceof DryRunError ? 2 : 1;
    },
  );
