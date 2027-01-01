// DG-593: what of a person's internal id a table column can show, decided from the columns'
// definitions (src/spec/table-person-origin.mjs).
import assert from "node:assert/strict";
import test from "node:test";
import { FORMULA_FUNCTIONS } from "../../src/spec/formula/functions.mjs";
import { parse } from "../../src/spec/formula/parse.mjs";
import {
  COLUMNS_MAX,
  FUNCTION_ROLES,
  OPERATOR_ROLES,
  personOrigin,
  personOrigins,
} from "../../src/spec/table-person-origin.mjs";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import { ID_PATTERN } from "../../server/managed/table-rows.mjs";

const TASKS = [
  { key: "title", type: "text" },
  { key: "owner", type: "person" },
  { key: "checker", type: "person" },
  { key: "hours", type: "number" },
  { key: "done", type: "check" },
];

/** `tableOf` over plain objects; a table is its columns, or `{ columns, nameKey }`. */
const among = (tables) => (ref) => {
  const table = Object.hasOwn(tables, ref) ? tables[ref] : null;
  return Array.isArray(table) ? { columns: table } : table;
};

/** The answer for one formula in a table of tasks, beside `more` columns. */
const ofFormula = (formula, more = []) =>
  personOrigin(
    "tasks",
    "asked",
    among({
      tasks: [...TASKS, ...more, { key: "asked", type: "formula", formula }],
    }),
  );

const each = (expected, formulas) => {
  for (const formula of formulas)
    assert.equal(ofFormula(formula), expected, formula);
};

test("every function and operator of the formula language has a decision", () => {
  assert.deepEqual(
    Object.keys(FUNCTION_ROLES).sort(),
    FORMULA_FUNCTIONS.map((fn) => fn.name).sort(),
  );
  const operators = "+ - * / ^ & = <> < > <= >=".split(" ");
  assert.deepEqual(Object.keys(OPERATOR_ROLES).sort(), operators.sort());
  for (const op of operators)
    assert.equal(parse(`{a} ${op} {b}`).ast?.op, op, op);
});

test("a plain column is a person only when its type is", () => {
  const tableOf = among({ tasks: TASKS });
  assert.deepEqual(
    TASKS.map(({ key }) => personOrigin("tasks", key, tableOf)),
    ["none", "person", "person", "none", "none"],
  );
});

test("a person that is answered unchanged stays a person", () => {
  each("person", [
    "{owner}",
    "+{owner}",
    '=IF(ISBLANK({owner}),"Open",{owner})',
    '=IF({hours}>3,{owner},"")',
    "=IF({hours}>3,{owner})",
    "=IFS({hours}>3,{owner},TRUE,{checker})",
    '=SWITCH({title},"a",{owner},{checker})',
    '=IFERROR({owner},"none")',
    "=FIRSTVALUE({owner})",
    "=PREVIOUS({owner})",
    "=ALLROWS({owner},{title})",
  ]);
});

test("a person that is cut, joined or changed is derived", () => {
  each("derived", [
    "=LEFT({owner},4)",
    '={owner}&""',
    '="By "&{owner}',
    "=CONCAT({title},{owner})",
    '=TEXTJOIN(", ",TRUE,{owner},{checker})',
    "=UPPER({owner})",
    '=SUBSTITUTE({owner},"-","")',
    "=IF({hours}>3,LEFT({owner},2),{title})",
    "=RUNNING({owner})",
  ]);
});

test("a number stays only when it is not made from the id's text", () => {
  each("none", [
    "=LEN({owner})",
    "=COUNTA({owner},{checker})",
    "=COUNTBLANK({owner})",
    "=LEN({owner})*2+{hours}",
  ]);
  each("derived", [
    "=VALUE(MID({owner},5,3))",
    "={owner}+0",
    "=-{owner}",
    "={owner}%",
    "=SUM({owner},{hours})",
    '=FIND("7",{owner})',
    "=LEN(LEFT({owner},{hours}))",
  ]);
});

test("whether a person is empty says nothing about the id", () => {
  each("none", [
    '=IF(ISBLANK({owner}),"Open","Taken")',
    '={owner}=""',
    '=IF({owner}<>"",1,0)',
    '=COUNTIF({owner},"")',
  ]);
});

test("two people can be compared, a person and a text can not", () => {
  each("none", [
    "={owner}={checker}",
    "={owner}<>{checker}",
    "=EXACT({owner},{checker})",
    '=IF({owner}={checker},"Same","Two")',
    '=SWITCH({owner},{checker},"Same","Two")',
    "=COUNTIF({owner},{checker})",
  ]);
  each("derived", [
    '={owner}="Anna"',
    '=IF({owner}="Anna",1,0)',
    '=IF({owner}="Anna",{title},"")',
    "={title}<>{owner}",
    '=SWITCH({owner},"Anna",1,0)',
    '=SWITCH({title},"a",1,{owner},2,0)',
    '=EXACT({owner},"Anna")',
    '={owner}=IF(ISBLANK({checker}),"Open",{checker})',
  ]);
});

test("a person that is ordered or searched in is derived", () => {
  each("derived", [
    "={owner}<{checker}",
    '={owner}>="m"',
    '=SEARCH("a",{owner})',
    "=MIN({owner},{checker})",
    "=IF({owner},1,0)",
    "=AND({owner},{done})",
  ]);
});

test("a count or a sum of a misleading comparison is derived", () => {
  each("derived", [
    '=COUNTIF({owner},"Anna")',
    '=SUMIF({owner},"Anna",{hours})',
    '=AVERAGEIF({owner},"Anna",{hours})',
    "=SUMIF({title},{owner},{hours})",
    '=COUNT(IF({owner}="Anna",1,""))',
    '=NOT({owner}="Anna")',
  ]);
  each("none", ['=SUMIF({title},"a",{hours})', "=SUMIF({owner},{checker},1)"]);
});

test("a formula of a formula follows what the first one answers", () => {
  const more = [
    { key: "who", type: "formula", formula: '=IF({done},"",{owner})' },
    { key: "cut", type: "formula", formula: "=LEFT({owner},3)" },
    { key: "open", type: "formula", formula: '=IF({done},"Open",{owner})' },
  ];
  assert.equal(ofFormula("{who}", more), "person");
  assert.equal(ofFormula("={who}={checker}", more), "none");
  assert.equal(ofFormula("={open}={checker}", more), "derived");
  assert.equal(ofFormula("=LEN({cut})", more), "derived");
  assert.equal(ofFormula("=IF({done},{cut},{title})", more), "derived");
  assert.equal(ofFormula('="to "&{who}', more), "derived");
});

const LINKED = {
  tasks: [
    { key: "project", type: "link", table: "projects" },
    { key: "lead", type: "lookup", via: "project", column: "lead" },
    { key: "short", type: "lookup", via: "project", column: "short" },
    { key: "place", type: "lookup", via: "project", column: "name" },
    { key: "again", type: "formula", formula: "{lead}" },
  ],
  projects: [
    { key: "name", type: "text" },
    { key: "lead", type: "person" },
    { key: "short", type: "formula", formula: "=LEFT({lead},4)" },
    { key: "open", type: "formula", formula: '=IF({name}="","-",{lead})' },
  ],
};

test("a value shown from another table is what it is there", () => {
  const origin = personOrigins(among(LINKED));
  assert.equal(origin("tasks", "lead"), "person");
  assert.equal(origin("tasks", "again"), "person");
  assert.equal(origin("tasks", "short"), "derived");
  assert.equal(origin("tasks", "place"), "none");
  assert.equal(origin("tasks", "project"), "none");
});

test("a roll-up counts people, passes one on, and works with none", () => {
  const rollup = (more) =>
    personOrigin(
      "all",
      "asked",
      among({
        ...LINKED,
        all: [
          {
            key: "asked",
            type: "rollup",
            table: "projects",
            by: "name",
            ...more,
          },
        ],
      }),
    );
  assert.equal(rollup({ agg: "count" }), "none");
  assert.equal(rollup({ agg: "count", column: "lead" }), "none");
  assert.equal(rollup({ agg: "count", column: "short" }), "derived");
  assert.equal(rollup({ agg: "sum", column: "name" }), "none");
  for (const agg of ["first", "list"])
    assert.equal(rollup({ agg, column: "lead" }), "person", agg);
  for (const agg of ["sum", "largest", "smallest", "average", "join"])
    assert.equal(rollup({ agg, column: "lead" }), "derived", agg);
  const where = (key) =>
    rollup({ agg: "count", where: { key, value: "whoever" } });
  assert.equal(where("name"), "none");
  assert.equal(where("lead"), "none", "a chosen person, compared with people");
  assert.equal(where("open"), "derived", "a typed text, compared with an id");
  assert.equal(where("short"), "derived");
});

test("a linked row's name follows the column that names it", () => {
  const link = (projects) =>
    personOrigin("tasks", "project", among({ tasks: LINKED.tasks, projects }));
  const [name, lead, short] = LINKED.projects;
  const by = { key: "by", type: "formula", formula: "{lead}" };
  assert.equal(link([lead, name]), "none", "a person column names no row");
  assert.equal(link([lead, by]), "person");
  assert.equal(link([lead, short]), "derived");
  assert.equal(link([lead, by, short]), "derived", "either may name it");
  assert.equal(link({ columns: [lead, by, short], nameKey: "by" }), "person");
  assert.equal(link({ columns: [lead, short], nameKey: null }), "none");
});

test("whatever can not be told is derived", () => {
  each("derived", [
    "=NOSUCH({title})",
    "=CHOOSE(1,{title})",
    "={title",
    "",
    "{gone}",
    "{asked}",
  ]);
  const tableOf = among({
    tasks: [
      { key: "a", type: "formula", formula: "{b}" },
      { key: "b", type: "formula", formula: '=IF(TRUE,"",{a})' },
      { key: "c", type: "formula", formula: "=LEN({a})" },
      { key: "away", type: "link", table: "gone" },
      { key: "far", type: "lookup", via: "away", column: "name" },
      { key: "bent", type: "lookup", via: "a", column: "name" },
      { key: "new", type: "something" },
      { key: "bare", type: "formula" },
    ],
  });
  const origin = personOrigins(tableOf);
  for (const key of "c b a away far bent new bare unknown".split(" "))
    assert.equal(origin("tasks", key), "derived", key);
  assert.equal(personOrigin("gone", "a", tableOf), "derived");
  assert.equal(
    personOrigin("tasks", "a", () => undefined),
    "derived",
  );
});

const chain = (length, last) => [
  ...Array.from({ length }, (_, i) => ({
    key: `c${i}`,
    type: "formula",
    formula: `{c${i + 1}}`,
  })),
  { key: `c${length}`, type: last },
];

test("a very long chain and a very long formula end", () => {
  const long = COLUMNS_MAX - 1;
  assert.equal(
    personOrigin("t", "c0", among({ t: chain(long, "person") })),
    "person",
  );
  assert.equal(
    personOrigin("t", "c0", among({ t: chain(long + 1, "text") })),
    "derived",
    "past the limit nobody can tell",
  );
  const sum = "={hours}" + "+{hours}".repeat(440);
  assert.ok(parse(sum).ast, "a long sum parses");
  assert.equal(ofFormula(sum), "none");
  assert.equal(ofFormula(`${sum}+{owner}`), "derived");
});

test("a column that many others read is worked out once", () => {
  // Two columns a step, each reading both of the next: every path would be 2^40 steps.
  const columns = Array.from({ length: 40 }, (_, i) =>
    ["a", "b"].map((side) => ({
      key: `${side}${i}`,
      type: "formula",
      formula: `=IF({a${i + 1}}={b${i + 1}},{a${i + 1}},{b${i + 1}})`,
    })),
  ).flat();
  columns.push({ key: "a40", type: "person" }, { key: "b40", type: "person" });
  let asked = 0;
  const origin = personOrigins((ref) => {
    asked += 1;
    return ref === "t" ? { columns } : null;
  });
  assert.equal(origin("t", "a0"), "person");
  assert.equal(origin("t", "b7"), "person");
  assert.equal(asked, 1);
});

test("a copy takes no name of a row that is gone, except a typed one", async () => {
  const [there, gone, person, store] = Array.from({ length: 4 }, (_, i) =>
    "11111111-1111-4111-8111-111111111111".replaceAll("1", `${i + 1}`),
  );
  const graph = createTableGraph({
    // The other table holds one row, whatever is asked for.
    tx: {
      query: async () => ({ rows: [{ id: there, cells: { name: "Here" } }] }),
    },
    open: async (documentId) => ({
      documentId,
      storeId: store,
      table: {
        title: "Firms",
        columns: [{ key: "name", type: "text", label: "Name" }],
      },
    }),
    today: 46000,
    limits: { tablesPerChain: 4 },
    icuReady: async () => true,
  });
  const node = graph.top({
    documentId: "visits",
    storeId: store,
    table: {
      title: "Visits",
      columns: [
        {
          key: "firm",
          type: "link",
          label: "Firm",
          table: `ws/${store}`,
          many: true,
        },
        {
          key: "loud",
          type: "formula",
          label: "Loud",
          formula: '=TEXTJOIN(",",TRUE,{firm})',
        },
      ],
    },
  });
  const rows = [
    {
      id: there,
      cells: {
        firm: [
          { id: there, t: person, p: true },
          { id: gone, t: person, p: true },
          { id: gone, t: "Typed" },
        ],
      },
    },
  ];
  const read = (options) =>
    graph.valuesOf(node, ["firm", "loud"], rows, options);
  assert.deepEqual(await read({ withoutGone: true }), [
    { firm: ["Here", "Typed"], loud: "Here,Typed" },
  ]);
  // The table itself goes on naming it, but a name that was a person's id is none.
  assert.deepEqual(await read(), [
    { firm: ["Here", "Typed"], loud: "Here,Typed" },
  ]);
  for (const [entry, names] of [
    [{ id: gone, t: "Firm", p: true }, ["Firm"]],
    [{ id: gone, t: person }, [person]],
    [{ t: `By ${person}`, p: true }, undefined],
  ]) {
    rows[0].cells.firm = [entry];
    assert.deepEqual((await read())[0].firm, names);
  }
});

/** Visits that link to firms, of which one row is there. */
function visitsOf({ named = "Here" } = {}) {
  const [there, store] = ["1", "2"].map((digit) =>
    "11111111-1111-4111-8111-111111111111".replaceAll("1", digit),
  );
  const graph = createTableGraph({
    tx: {
      query: async (text) => ({
        // No row has any of the typed names.
        rows: text.includes("WITH q AS")
          ? []
          : [{ id: there, cells: { name: named } }],
      }),
    },
    open: async (documentId) => ({
      documentId,
      storeId: store,
      table: {
        title: "Firms",
        columns: [{ key: "name", type: "text", label: "Name" }],
      },
    }),
    today: 46000,
    limits: { tablesPerChain: 4, charactersPerCell: 1000, linksPerCell: 10 },
    icuReady: async () => true,
  });
  const node = graph.top({
    documentId: "visits",
    storeId: store,
    table: {
      title: "Visits",
      columns: [
        {
          key: "firm",
          type: "link",
          label: "Firm",
          table: `ws/${store}`,
          many: true,
        },
      ],
    },
  });
  return { graph, node, there };
}

test("a cell shows a name Atlas took by the same pattern the database has", async () => {
  const { graph, node, there } = visitsOf();
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  for (const text of [
    id,
    id.toUpperCase(),
    `Ana (${id})`,
    `x${id}9`,
    id.slice(1),
    id.replaceAll("-", ""),
    id.replace("f", "g"),
    "North",
  ]) {
    const holds = new RegExp(ID_PATTERN, "i").test(text);
    const shown = async (entry) =>
      (
        await graph.valuesOf(
          node,
          ["firm"],
          [{ id: there, cells: { firm: [entry] } }],
        )
      )[0].firm;
    assert.deepEqual(
      await shown({ t: text, p: true }),
      holds ? undefined : [text],
      text,
    );
    assert.deepEqual(await shown({ t: text }), [text]);
  }
});

test("a name Atlas took that names no row stays its own when the cell is edited", async () => {
  const { graph, node, there } = visitsOf();
  const access = await graph.access(node);
  const edited = async (firm, held) =>
    (await graph.resolve(access, [{ id: there, cells: { firm } }], () => held))
      .rows[0].cells.firm;
  const held = [{ t: "North", p: true }, { t: "Mine" }];
  // Sent back as words, beside one that is new.
  assert.deepEqual(await edited("north; Mine; New", held), [
    { t: "north", p: true },
    { t: "Mine" },
    { t: "New" },
  ]);
  assert.deepEqual(await edited("North", []), [{ t: "North" }]);
});
