/**
 * DG-587: what a new table can start from. Six templates that come with Atlas
 * (three of one table, three of several that work together), the blank table,
 * and the reader that makes a table of copied or CSV rows. Pure: the Create
 * window draws from it, and the assistants' `workbook` tool makes the same
 * tables from it.
 *
 * Tables of one template name each other as `ws/<key>`; the ids come when they
 * are made. Example rows name a linked row by its name, and the person who
 * makes the table as `@me`; other people stay empty, because no invented
 * person is in anybody's directory.
 */
import { Document, isMap, isSeq, parseDocument } from "yaml";
import { computeRows } from "./chart-formula.mjs";
import { TABLE_LIMITS } from "./table-schema.mjs";
import { parseTable } from "./table-source.mjs";
import { tablePointedAt } from "./table-workbook.mjs";

const ME = "@me";
const STATUS = ["To do", "In progress", "Done"];
/** What a person types into; the other columns read or work out their value. */
const TYPED = new Set([
  "text",
  "number",
  "date",
  "choice",
  "check",
  "person",
  "link",
]);
export const isTypedColumn = (column) => TYPED.has(column?.type);

const col = (key, label, type, width, more = {}) => ({
  key,
  label,
  type,
  ...more,
  width,
});
const grid = (id, name, more = {}) => ({ id, name, kind: "grid", ...more });
const board = (id, name, group) => ({ id, name, kind: "board", group });

/** The text of a table: one line per column, view and row, as a person would write it. */
export function newTableText({
  title,
  one,
  about,
  columns,
  views,
  examples = [],
}) {
  const doc = new Document({
    table: 1,
    title,
    ...(about ? { about } : {}),
    one,
    columns,
    views,
    ...(examples.length ? { examples } : {}),
  });
  for (const name of ["columns", "views", "examples"]) {
    const items = doc.get(name, true);
    if (isSeq(items)) for (const item of items.items) item.flow = true;
  }
  return doc.toString({ lineWidth: 0 });
}

/** A template's table; `rows` hold the typed columns' values in the columns' order. */
function table(key, title, one, about, columns, views, rows) {
  const typed = columns.filter(isTypedColumn);
  const examples = rows.map((row) =>
    Object.fromEntries(
      typed
        .map((column, at) => [column.key, row[at] ?? null])
        .filter(([, value]) => value !== null),
    ),
  );
  return {
    key,
    title,
    yaml: newTableText({ title, one, about, columns, views, examples }),
  };
}

const status = (width = 130, more = {}) =>
  col("status", "Status", "choice", width, { options: STATUS, ...more });
const owner = (label = "Owner") => col("owner", label, "person", 150);
const days = () =>
  col("days", "Days", "number", 90, { unit: "days", total: "sum" });
const link = (key, label, to, width) =>
  col(key, label, "link", width, { table: `ws/${to}` });
const rollup = (key, label, from, via, agg, width, more = {}) =>
  col(key, label, "rollup", width, {
    table: `ws/${from}`,
    link: via,
    agg,
    ...more,
  });

const TASK_ROWS = [
  ["Invite the pilot group", "Done", ME, "2026-12-11", 1],
  ["Write the short guide", "In progress", null, "2026-12-22", 3],
  ["Check the access rules", "In progress", null, "2027-01-08", 2],
  ["Plan the first session", "To do", null, "2027-01-12", 1],
  ["Collect feedback", "To do", ME, "2027-01-29", 2],
];

export const BLANK_TABLE = Object.freeze({
  id: "blank",
  name: "Blank table",
  line: "Start typing or paste",
  tables: [
    table(
      "table",
      "Table",
      "row",
      null,
      [
        col("name", "Name", "text", 260),
        status(),
        col("notes", "Notes", "text", 240),
      ],
      [grid("all", "All rows")],
      [],
    ),
  ],
});

const tasks = {
  id: "tasks",
  name: "Task list",
  line: "Who does what, by when",
  tables: [
    table(
      "tasks",
      "Tasks",
      "task",
      "Work that somebody has to do.",
      [
        col("name", "Task", "text", 280),
        status(),
        owner(),
        col("due", "Due", "date", 110),
        days(),
      ],
      [
        grid("all", "All tasks"),
        board("board", "Board", "status"),
        grid("open", "Still open", {
          filters: [{ key: "status", op: "isNot", value: "Done" }],
        }),
      ],
      TASK_ROWS,
    ),
  ],
};

const risks = {
  id: "risks",
  name: "Risk register",
  line: "What may go wrong, scored",
  tables: [
    table(
      "risks",
      "Risks",
      "risk",
      "Risks with likelihood and impact from 1 to 5.",
      [
        col("name", "Risk", "text", 290),
        col("likelihood", "Likelihood", "number", 120),
        col("impact", "Impact", "number", 100),
        col("score", "Score", "formula", 100, {
          formula: "{likelihood} * {impact}",
        }),
        owner(),
        col("answer", "Answer", "choice", 130, {
          options: ["Avoid", "Reduce", "Accept"],
        }),
      ],
      [
        grid("all", "All risks", { sort: { key: "score", desc: true } }),
        board("answers", "By answer", "answer"),
      ],
      [
        ["A key person leaves", 2, 5, ME, "Reduce"],
        ["The source system changes late", 4, 4, null, "Reduce"],
        ["Licence costs rise", 3, 2, null, "Accept"],
        ["Access rights are unclear", 3, 4, null, "Avoid"],
      ],
    ),
  ],
};

const decisions = {
  id: "decisions",
  name: "Decision log",
  line: "What was decided, and why",
  tables: [
    table(
      "decisions",
      "Decisions",
      "decision",
      "Decisions with their reason, so that nobody asks twice.",
      [
        col("name", "Decision", "text", 300),
        col("decided", "Decided on", "date", 120),
        col("by", "Decided by", "person", 150),
        col("reason", "Reason", "text", 260),
        col("state", "State", "choice", 120, {
          options: ["Proposed", "Decided", "Replaced"],
        }),
      ],
      [grid("all", "All decisions", { sort: { key: "decided", desc: true } })],
      [
        [
          "One customer number for all systems",
          "2026-11-12",
          ME,
          "Two numbers cost us a week each month",
          "Decided",
        ],
        [
          "Daily load instead of live",
          "2026-11-26",
          null,
          "Nobody needs it faster than at 8 am",
          "Decided",
        ],
        [
          "Archive after two years",
          "2026-12-10",
          null,
          "Waiting for the legal team",
          "Proposed",
        ],
      ],
    ),
  ],
};

const orders = {
  id: "orders",
  name: "Suppliers and orders",
  line: "Who delivers what, and what it costs",
  tables: [
    table(
      "orders",
      "Orders",
      "order",
      "Orders to suppliers. The price is the day rate of the supplier times the days.",
      [
        col("name", "Order", "text", 120),
        link("supplier", "Supplier", "suppliers", 150),
        col("rate", "Day rate", "lookup", 110, {
          via: "supplier",
          column: "rate",
        }),
        days(),
        col("price", "Price", "formula", 110, {
          formula: "{rate} * {days}",
          unit: "CHF",
          total: "sum",
        }),
        link("project", "Project", "projects", 160),
        col("ordered", "Ordered", "date", 110),
        col("status", "Status", "choice", 120, {
          options: ["Open", "Delivered", "Paid"],
        }),
      ],
      [
        grid("all", "All orders"),
        grid("open", "Open", {
          filters: [{ key: "status", op: "is", value: "Open" }],
        }),
      ],
      [
        ["PO-101", "Alder & Co", 5, "Reporting", "2026-11-03", "Delivered"],
        ["PO-102", "Fernbrook", 8, "Reporting", "2026-11-17", "Open"],
        ["PO-103", "Cobalt Systems", 3, "Archive", "2026-11-24", "Open"],
        ["PO-104", "Alder & Co", 10, "Portal", "2026-12-01", "Open"],
        ["PO-105", "Elm Academy", 2, "Archive", "2026-12-08", "Paid"],
        ["PO-106", "Fernbrook", 6, "Portal", "2026-12-14", "Open"],
      ],
    ),
    table(
      "suppliers",
      "Suppliers",
      "supplier",
      "Every company we order from.",
      [
        col("name", "Name", "text", 180),
        col("trade", "Trade", "choice", 130, {
          options: ["Consulting", "Software", "Training"],
        }),
        col("contact", "Contact", "text", 150),
        col("rate", "Day rate", "number", 110, { unit: "CHF a day" }),
        rollup("open", "Open orders", "orders", "supplier", "count", 120, {
          where: { key: "status", value: "Open" },
        }),
        rollup("days", "Days", "orders", "supplier", "sum", 90, {
          column: "days",
        }),
      ],
      [grid("all", "All suppliers")],
      [
        ["Alder & Co", "Consulting", "Mia Keller", 1450],
        ["Fernbrook", "Software", "Jonas Graf", 1280],
        ["Cobalt Systems", "Software", "Lena Huber", 1390],
        ["Elm Academy", "Training", "Sara Vogt", 980],
      ],
    ),
    table(
      "projects",
      "Projects",
      "project",
      "What the orders are for, with the approved budget.",
      [
        col("name", "Project", "text", 200),
        owner(),
        col("budget", "Budget", "number", 120, { unit: "CHF", total: "sum" }),
        rollup("spent", "Ordered", "orders", "project", "sum", 120, {
          column: "price",
          total: "sum",
        }),
        col("left", "Left", "formula", 110, {
          formula: "{budget} - {spent}",
          unit: "CHF",
        }),
      ],
      [grid("all", "All projects")],
      [
        ["Reporting", ME, 25000],
        ["Archive", null, 9000],
        ["Portal", null, 20000],
      ],
    ),
  ],
};

const plan = {
  id: "plan",
  name: "Project plan",
  line: "Projects, their tasks and dates",
  lists: { status: { options: STATUS } },
  tables: [
    table(
      "tasks",
      "Tasks",
      "task",
      "The work of all projects.",
      [
        col("name", "Task", "text", 250),
        link("project", "Project", "projects", 160),
        owner(),
        status(130, { list: "status" }),
        col("due", "Due", "date", 110),
        days(),
      ],
      [
        grid("all", "All tasks"),
        board("board", "Board", "status"),
        grid("projects", "By project", { group: "project" }),
      ],
      [
        ["Interview five users", "Reporting", ME, "Done", "2026-12-04", 5],
        [
          "Draw the data flow",
          "Reporting",
          null,
          "In progress",
          "2026-12-21",
          3,
        ],
        [
          "Load two years of history",
          "Archive",
          null,
          "In progress",
          "2027-01-09",
          8,
        ],
        ["Train the first team", "Reporting", null, "To do", "2027-01-20", 2],
        ["Switch off the old server", "Archive", ME, "To do", "2027-01-29", 1],
      ],
    ),
    table(
      "projects",
      "Projects",
      "project",
      "Everything that has a start and an end.",
      [
        col("name", "Project", "text", 200),
        owner(),
        col("goal", "Goal", "text", 240),
        rollup("days", "Days", "tasks", "project", "sum", 90, {
          column: "days",
        }),
        rollup("done", "Days done", "tasks", "project", "sum", 110, {
          column: "days",
          where: { key: "status", value: "Done" },
        }),
      ],
      [grid("all", "All projects")],
      [
        ["Reporting", ME, "Figures ready at 8 am"],
        ["Archive", null, "One place for old files"],
      ],
    ),
    table(
      "milestones",
      "Milestones",
      "milestone",
      "Dates other people rely on.",
      [
        col("name", "Milestone", "text", 220),
        link("project", "Project", "projects", 160),
        col("date", "Date", "date", 110),
        status(130, { list: "status" }),
      ],
      [grid("all", "All milestones", { sort: { key: "date" } })],
      [
        ["Pilot starts", "Reporting", "2027-01-11", "To do"],
        ["History complete", "Archive", "2027-01-15", "In progress"],
        ["Everyone switched", "Reporting", "2027-02-01", "To do"],
      ],
    ),
  ],
};

const landscape = {
  id: "landscape",
  name: "Application landscape",
  line: "Applications, interfaces and owners",
  tables: [
    table(
      "interfaces",
      "Interfaces",
      "interface",
      "Every connection between two applications.",
      [
        col("name", "Interface", "text", 200),
        link("source", "From", "applications", 150),
        link("target", "To", "applications", 150),
        col("how", "How", "choice", 110, { options: ["API", "File", "Event"] }),
        col("criticality", "Criticality of target", "lookup", 160, {
          via: "target",
          column: "criticality",
        }),
      ],
      [grid("all", "All interfaces")],
      [
        ["Customer master", "CRM", "Shop", "API"],
        ["Orders of the day", "Shop", "Finance", "File"],
        ["Payment status", "Finance", "CRM", "Event"],
        ["Figures for reports", "Finance", "Reporting", "File"],
      ],
    ),
    table(
      "applications",
      "Applications",
      "application",
      "Software we run or rent.",
      [
        col("name", "Application", "text", 190),
        link("team", "Team", "teams", 140),
        col("criticality", "Criticality", "choice", 120, {
          options: ["High", "Medium", "Low"],
        }),
        col("runs", "Runs", "choice", 110, {
          options: ["Cloud", "Own servers"],
        }),
        col("cost", "Cost a year", "number", 120, {
          unit: "CHF",
          total: "sum",
        }),
        rollup("incoming", "Incoming", "interfaces", "target", "count", 100),
      ],
      [
        grid("all", "All applications"),
        grid("critical", "Critical", {
          filters: [{ key: "criticality", op: "is", value: "High" }],
        }),
      ],
      [
        ["CRM", "Sales systems", "High", "Cloud", 84000],
        ["Shop", "Online", "High", "Cloud", 52000],
        ["Finance", "Finance systems", "High", "Own servers", 120000],
        ["Reporting", "Finance systems", "Medium", "Cloud", 31000],
      ],
    ),
    table(
      "teams",
      "Teams",
      "team",
      "Who looks after what.",
      [
        col("name", "Team", "text", 160),
        owner("Lead"),
        rollup(
          "applications",
          "Applications",
          "applications",
          "team",
          "count",
          120,
        ),
        rollup("cost", "Cost a year", "applications", "team", "sum", 120, {
          column: "cost",
        }),
      ],
      [grid("all", "All teams")],
      [["Sales systems", ME], ["Online"], ["Finance systems"]],
    ),
  ],
};

export const TABLE_TEMPLATES = Object.freeze([
  tasks,
  risks,
  decisions,
  orders,
  plan,
  landscape,
]);

/** The template (or the blank table) of that id, or null. */
export const tableTemplate = (id) =>
  [BLANK_TABLE, ...TABLE_TEMPLATES].find((entry) => entry.id === id) ?? null;

/** `yaml` without its example rows, or with another title; untouched text stays as it was. */
export function withoutExamples(yaml) {
  const doc = parseDocument(String(yaml));
  if (!isMap(doc.contents) || !doc.has("examples")) return yaml;
  doc.delete("examples");
  return doc.toString({ lineWidth: 0 });
}
export function withTitle(yaml, title) {
  const doc = parseDocument(String(yaml));
  if (doc.get("title") === title) return yaml;
  doc.set("title", title);
  return doc.toString({ lineWidth: 0 });
}

const numbers = (values) =>
  values.filter((value) => typeof value === "number" && Number.isFinite(value));
const AGGREGATE = {
  count: (values) => values.length,
  sum: (values) => numbers(values).reduce((all, value) => all + value, 0),
  average: (values) =>
    numbers(values).length
      ? AGGREGATE.sum(values) / numbers(values).length
      : null,
  smallest: (values) =>
    numbers(values).length ? Math.min(...numbers(values)) : null,
  largest: (values) =>
    numbers(values).length ? Math.max(...numbers(values)) : null,
};

/**
 * The example rows of `tables` (`[{ key, source }]`) with what the other
 * columns would show: looked-up values, rollups and formulas, worked out from
 * the example rows alone. Answers a Map of the table key to `[{ [column]:
 * value }]`. For a picture of a table that does not exist yet; a table that
 * exists is always answered by the server.
 */
export function exampleValues(tables) {
  const all = new Map(
    tables.map(({ key, source }) => [
      key,
      (source?.examples ?? []).map((row) => ({ ...row })),
    ]),
  );
  const columnsOf = new Map(
    tables.map(({ key, source }) => [key, source?.columns ?? []]),
  );
  const firstOf = (key) => columnsOf.get(key)?.[0]?.key;
  // A value may read through several tables; no template goes deeper than this.
  for (let pass = 0; pass < 4; pass++)
    for (const [key, rows] of all) {
      const columns = columnsOf.get(key);
      for (const column of columns)
        if (column.type === "lookup") {
          const to = tablePointedAt(
            columns.find((other) => other.key === column.via),
          );
          for (const row of rows)
            row[column.key] =
              all
                .get(to)
                ?.find((target) => target[firstOf(to)] === row[column.via])?.[
                column.column
              ] ?? null;
        } else if (column.type === "rollup") {
          const from = all.get(tablePointedAt(column)) ?? [];
          for (const row of rows) {
            const mine = from.filter(
              (other) =>
                other[column.link] === row[firstOf(key)] &&
                (!column.where ||
                  other[column.where.key] === column.where.value),
            );
            row[column.key] = AGGREGATE[column.agg](
              column.column ? mine.map((other) => other[column.column]) : mine,
            );
          }
        }
      const formulas = columns.filter(({ type }) => type === "formula");
      if (!formulas.length) continue;
      const stored = columns.filter(({ type }) => type !== "formula");
      const typeOf = (column) =>
        rows.some((row) => typeof row[column.key] === "number")
          ? "number"
          : "text";
      const given = [
        ...stored.map((column) => ({ key: column.key, type: typeOf(column) })),
        ...formulas.map(({ key: name, formula }) => ({
          key: name,
          type: "number",
          formula,
        })),
      ];
      const worked = computeRows(
        given,
        rows.map((row) => stored.map((column) => row[column.key] ?? null)),
      );
      worked.rows.forEach((cells, at) =>
        given.forEach((column, index) => {
          if (column.formula) rows[at][column.key] = cells[index];
        }),
      );
    }
  return all;
}

const THOUSANDS = /^[+-]?\d{1,3}(?:['’\u2009\u202f ]\d{3})+(?:[.,]\d+)?$/;
const PLAIN = /^[+-]?\d+(?:\.\d+)?$/;
const COMMA = /^[+-]?\d+,\d+$/;
/** A number as people write it (`1'450`, `1 450`, `3,5`), or null. */
export function readNumber(text) {
  const given = String(text).trim();
  if (PLAIN.test(given)) return Number(given);
  if (THOUSANDS.test(given))
    return Number(given.replace(/['’\u2009\u202f ]/g, "").replace(",", "."));
  return COMMA.test(given) ? Number(given.replace(",", ".")) : null;
}
/** A date as people write it (`2026-11-03`, `3.11.2026`) as `2026-11-03`, or null. */
export function readDate(text) {
  const given = String(text).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(given);
  const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(given);
  const [year, month, day] = iso
    ? iso.slice(1)
    : dotted
      ? [dotted[3], dotted[2], dotted[1]]
      : [];
  if (!year) return null;
  const date = new Date(Date.UTC(+year, +month - 1, +day));
  return date.getUTCMonth() === +month - 1 && date.getUTCDate() === +day
    ? date.toISOString().slice(0, 10)
    : null;
}

const clean = (cell) => String(cell ?? "").trim();
/** Heads that say what the cell is, not what the row is. */
const PLAIN_HEAD = /^(name|title|label|id|no\.?|nr\.?|number|key|column 1)$/;
/** One row's name, from the first column's: `Suppliers` holds a `supplier`, `Name` a `row`. */
function oneOf(label) {
  const word = label.toLowerCase();
  if (PLAIN_HEAD.test(word)) return "row";
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  return /[^s]s$/.test(word) ? word.slice(0, -1) : word;
}
/** The view of all rows: "All suppliers" where the head is a plural, "All rows" otherwise. */
function allOf(label) {
  const word = label.toLowerCase();
  return ["row", word].includes(oneOf(label)) ? "All rows" : `All ${word}`;
}

function columnOf(label, key, first, cells) {
  const filled = cells.filter((cell) => cell !== "");
  const longest = Math.max(0, ...filled.map((cell) => cell.length));
  const width = Math.min(
    280,
    Math.max(100, 24 + 9 * Math.max(label.length + 3, longest)),
  );
  const most = (read) =>
    filled.length > 0 &&
    filled.filter((cell) => read(cell) !== null).length >= filled.length * 0.8;
  const words = [...new Set(filled)];
  const short = words.every((word) => word.length <= TABLE_LIMITS.label);
  if (first) return { key, label, type: "text", width };
  if (most(readNumber))
    return { key, label, type: "number", total: "sum", width };
  if (most(readDate)) return { key, label, type: "date", width };
  if (
    words.length > 0 &&
    words.length <= 6 &&
    short &&
    filled.length >= words.length * 2.5 &&
    new Set(words.map((word) => word.toLowerCase())).size === words.length
  )
    return { key, label, type: "choice", options: words, width };
  return { key, label, type: "text", width };
}

/**
 * The table of copied or CSV rows (`string[][]`, the first row the column
 * names): `{ yaml, rows, error }`. `rows` are `[{ [column]: value }]`; a value
 * that does not fit its column stays as it was written, and the table marks it.
 * `error` is a plain sentence when there is nothing to make a table of.
 */
export function tableFromGrid(cells, title) {
  const lines = (cells ?? [])
    .map((line) => line.map(clean))
    .filter((line) => line.some((cell) => cell !== ""));
  if (lines.length === 0)
    return { yaml: null, rows: [], error: "There are no rows in it." };
  const [head, ...body] = lines;
  const width = Math.max(...lines.map((line) => line.length));
  if (width > TABLE_LIMITS.columns)
    return {
      yaml: null,
      rows: [],
      error: `It has ${width} columns; a table holds at most ${TABLE_LIMITS.columns}.`,
    };
  const labels = new Set();
  const columns = Array.from({ length: width }, (_, at) => {
    const given =
      (head[at] ?? "").slice(0, TABLE_LIMITS.label - 8) || `Column ${at + 1}`;
    let label = given;
    for (let n = 2; labels.has(label.toLowerCase()); n++)
      label = `${given} ${n}`;
    labels.add(label.toLowerCase());
    return columnOf(
      label,
      at === 0 ? "name" : `c${at + 1}`,
      at === 0,
      body.map((line) => line[at] ?? ""),
    );
  });
  const rows = body.map((line) =>
    Object.fromEntries(
      columns
        .map((column, at) => {
          const cell = line[at] ?? "";
          const read =
            column.type === "number"
              ? readNumber(cell)
              : column.type === "date"
                ? readDate(cell)
                : null;
          return [column.key, read ?? cell];
        })
        .filter(([, value]) => value !== ""),
    ),
  );
  const name = columns[0].label;
  return {
    yaml: newTableText({
      title: title || name,
      one: oneOf(name),
      columns,
      views: [grid("all", allOf(name))],
    }),
    rows,
    error: null,
  };
}

/** `[{ key, yaml }]` as `[{ key, yaml, source }]`, the texts read. */
export const readTables = (tables) =>
  tables.map(({ key, yaml }) => ({
    key,
    yaml,
    source: parseTable(yaml).value,
  }));
