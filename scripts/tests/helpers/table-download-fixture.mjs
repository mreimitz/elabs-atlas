/**
 * DG-591: download plans with their rows, as the server answers them, for the tests of every file
 * format (contract, "DG-591 download"). `internalPlan` holds two tables; `customerPlan` is the same
 * download for a customer, with the internal column, what is worked out from it and the private
 * answer left out. `SECRETS` are the values no customer file may hold.
 */
const column = (key, label, type, more = {}) => ({
  key,
  label,
  type,
  shows: { type, many: false },
  ...more,
});

const PROJECTS = {
  id: "projects",
  title: "Projects",
  one: "project",
  rowCount: 3,
  omitted: [],
  hidden: [],
  privateAnswers: 0,
  namesOnly: ["Sponsor"],
  colours: [
    {
      key: "due",
      op: "before",
      value: "today",
      tone: "attention",
      scope: "row",
    },
    { key: "open", op: "is", value: "true", tone: "good", scope: "cell" },
  ],
  columns: [
    column("name", "Name", "text"),
    column("days", "Days", "number", { unit: "days", total: "sum" }),
    column("rate", "Day rate", "number", { unit: "CHF" }),
    column("cost", "Cost", "formula", {
      shows: { type: "number", many: false },
      formula: "{Days} × {Day rate}",
      total: "average",
      unit: "CHF",
    }),
    column("due", "Due", "date"),
    column("open", "Open", "check"),
    column("who", "Lead", "person"),
    column("team", "Companies", "link", {
      shows: { type: "link", many: true, tableId: "companies" },
    }),
    column("sponsor", "Sponsor", "link"),
  ],
};

const COMPANIES = {
  id: "companies",
  title: "Companies",
  one: "company",
  rowCount: 2,
  omitted: [],
  hidden: [],
  privateAnswers: 0,
  namesOnly: [],
  colours: [],
  columns: [column("name", "Name", "text"), column("since", "Since", "date")],
};

const PROJECT_ROWS = [
  {
    id: "p1",
    cells: {
      name: '=HYPERLINK("x";"y") & <b>',
      days: 10,
      rate: 1777,
      cost: 17770,
      due: "2026-01-05",
      open: true,
      who: "Ada Example",
      team: [
        { text: "North, Ltd", rowId: "c1" },
        { text: "South", rowId: "c2" },
      ],
      sponsor: { text: "Board" },
    },
  },
  {
    id: "p2",
    cells: {
      name: 'Line one\nline "two"',
      days: 2.5,
      rate: 1999,
      cost: 4997.5,
      due: "2027-03-01",
      open: true,
      who: null,
      team: [],
      sponsor: null,
    },
  },
  {
    id: "private",
    cells: {
      name: "Private answer 4242",
      days: -3,
      rate: null,
      cost: null,
      due: "1899-12-31",
      open: false,
      who: "Bo Example",
      team: [],
      sponsor: null,
    },
  },
];

const COMPANY_ROWS = [
  { id: "c1", cells: { name: "North, Ltd", since: "1900-02-28" } },
  { id: "c2", cells: { name: "South", since: "1900-03-01" } },
];

const plan = (audience, tables) => ({
  kind: "workbook",
  id: "w1",
  title: "Delivery",
  format: "xlsx",
  audience,
  columns: "all",
  asOf: "2026-12-18T01:52:00.000Z",
  fileName: "Delivery.xlsx",
  tables,
});

export const internalPlan = () => ({
  plan: plan("internal", structuredClone([PROJECTS, COMPANIES])),
  rows: structuredClone({ projects: PROJECT_ROWS, companies: COMPANY_ROWS }),
});

export function customerPlan() {
  const full = internalPlan();
  const [projects, companies] = full.plan.tables;
  const gone = new Set(["rate", "cost"]);
  const shown = full.rows.projects
    .filter((row) => row.id !== "private")
    .map((row) => ({
      id: row.id,
      cells: Object.fromEntries(
        Object.entries(row.cells).filter(([key]) => !gone.has(key)),
      ),
    }));
  return {
    plan: plan("customer", [
      {
        ...projects,
        columns: projects.columns.filter((c) => !gone.has(c.key)),
        rowCount: shown.length,
        privateAnswers: 1,
        omitted: [
          { label: "Day rate", reason: "internal" },
          { label: "Cost", reason: "worked-out", from: ["Days", "Day rate"] },
        ],
      },
      companies,
    ]),
    rows: { ...full.rows, projects: shown },
  };
}

export const SECRETS = [
  "Day rate",
  "Cost",
  "1777",
  "1999",
  "17770",
  "4997.5",
  "4242",
  "Bo Example",
];

/** The plan and rows cut to one table, as a table's download is. */
export function oneTable({ plan: full, rows }, id = "projects") {
  return {
    plan: {
      ...full,
      kind: "table",
      format: "csv",
      fileName: "Projects.csv",
      tables: full.tables.filter((t) => t.id === id),
    },
    rows: { [id]: rows[id] },
  };
}
