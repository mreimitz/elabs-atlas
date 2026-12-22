/**
 * DG-587: tables that go together. Pure text work on the definitions of a
 * workbook's tables, the same for the create window's preview, the server and
 * MCP: tables made from a template or a file, a table that leaves its
 * workbook, and the lists several tables share.
 *
 * Tables that do not exist yet name each other by a word instead of an id:
 * `table: ws/suppliers` where the tables are given as `{ key: "suppliers" }`.
 */
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import {
  columnUses,
  dropColumnMentions,
  loadTable,
  parseTable,
} from "./table-source.mjs";
import { rewriteMentions } from "./table-define.mjs";
import { TABLE_LIMITS } from "./table-schema.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The text of `doc`, its lists indented as `yaml` had them (as `defineTable` writes). */
const written = (doc, yaml) =>
  doc.toString({
    lineWidth: 0,
    indentSeq: !/^columns:[ \t]*\r?\n-/m.test(String(yaml)),
  });

/** The table a column points to, without `ws/`, or null. */
export const tablePointedAt = (column) =>
  ["link", "rollup"].includes(column?.type) &&
  typeof column.table === "string" &&
  column.table.startsWith("ws/")
    ? column.table.slice(3)
    : null;

function open(yaml) {
  const doc = parseDocument(String(yaml ?? ""), { maxAliasCount: 0 });
  if (doc.errors.length || !isMap(doc.contents))
    throw new TypeError("the table text does not load.");
  return doc;
}
const columnItems = (doc) => {
  const seq = doc.get("columns", true);
  return isSeq(seq) ? seq.items.filter((item) => isMap(item)) : [];
};
/** What the rows hold of a column that turned into text: nothing of its link. */
const TEXT_KEEPS = new Set(["key", "label", "about", "internal", "width"]);

function removeColumn(doc, key) {
  const seq = doc.get("columns", true);
  seq.items = seq.items.filter(
    (item) => !(isMap(item) && item.get("key") === key),
  );
  dropColumnMentions(doc, key);
  // A board grouped by a column that is gone is no board any more.
  const views = doc.get("views", true);
  if (isSeq(views))
    for (const view of views.items)
      if (isMap(view) && view.get("group") === key) {
        view.set("kind", "grid");
        view.delete("group");
      }
}

/**
 * The tables `[{ key, yaml }]` as they can be made together: a connection to a
 * table that is not among them (left out of a template) becomes a text column
 * holding the names, and every column that reads through it, or reads a column
 * that went, goes too. A connection to a table that exists (`ws/<id>`) stays.
 * Answers `{ tables: [{ key, yaml, source }], changed: [{ table, column,
 * label, now: "text" | "gone" }] }`; text no change touches is returned as it
 * was. Throws TypeError for a text that does not load as a table.
 */
export function tablesTogether(given) {
  const docs = given.map(({ key, yaml }) => ({
    key,
    yaml,
    doc: open(yaml),
    touched: false,
  }));
  const byKey = new Map(docs.map((table) => [table.key, table]));
  const changed = [];
  const note = (table, column, now) =>
    changed.push({
      table: table.key,
      column: column.key,
      label: column.label ?? column.key,
      now,
    });
  // Which columns went, by table: a table made elsewhere reads them no more.
  const gone = new Set();
  for (let again = true; again;) {
    again = false;
    for (const table of docs) {
      const source = table.doc.toJS() ?? {};
      const columns = Array.isArray(source.columns) ? source.columns : [];
      const types = new Map(columns.map((column) => [column?.key, column]));
      for (const column of columns) {
        const to = tablePointedAt(column);
        const missing = to !== null && !UUID.test(to) && !byKey.has(to);
        if (column?.type === "link" && missing) {
          const item = columnItems(table.doc).find(
            (entry) => entry.get("key") === column.key,
          );
          item.set("type", "text");
          for (const field of Object.keys(column))
            if (field !== "type" && !TEXT_KEEPS.has(field)) item.delete(field);
          note(table, column, "text");
        } else if (
          (column?.type === "rollup" &&
            (missing ||
              (byKey.has(to) &&
                (gone.has(`${to}/${column.column}`) ||
                  gone.has(`${to}/${column.where?.key}`) ||
                  !byKey
                    .get(to)
                    .doc.toJS()
                    .columns?.some(
                      (other) =>
                        other?.key === column.link && other.type === "link",
                    ))))) ||
          (column?.type === "lookup" &&
            (types.get(column.via)?.type !== "link" ||
              gone.has(
                `${tablePointedAt(types.get(column.via))}/${column.column}`,
              )))
        ) {
          drop(table, column, source);
        } else continue;
        table.touched = true;
        again = true;
        break;
      }
    }
  }
  function drop(table, column, source) {
    const readers = columnUses(source, column.key).filter(
      (use) => use.what === "column",
    );
    removeColumn(table.doc, column.key);
    gone.add(`${table.key}/${column.key}`);
    note(table, column, "gone");
    for (const reader of readers) {
      const now = table.doc.toJS();
      const next = now.columns.find((entry) => entry.key === reader.id);
      if (next) drop(table, next, now);
    }
  }
  return {
    tables: docs.map(({ key, yaml, doc, touched }) => {
      const text = touched ? written(doc, yaml) : yaml;
      return { key, yaml: text, source: parseTable(text).value };
    }),
    changed,
  };
}

/** `yaml` with every `ws/<key>` of `ids` (a Map) pointing at `ws/<ids.get(key)>`, and without example rows. */
export function pointedAt(yaml, ids) {
  const doc = open(yaml);
  let touched = doc.delete("examples");
  for (const item of columnItems(doc)) {
    const to = item.get("table");
    const id =
      typeof to === "string" && to.startsWith("ws/")
        ? ids.get(to.slice(3))
        : undefined;
    if (id === undefined) continue;
    item.set("table", `ws/${id}`);
    touched = true;
  }
  return touched ? written(doc, yaml) : yaml;
}

/** The keys of `tables` (`[{ key, source }]`), each after the tables it links to where that is possible. */
export function targetsFirst(tables) {
  const out = [];
  const byKey = new Map(tables.map((table) => [table.key, table]));
  const seen = new Set();
  const visit = (table) => {
    if (seen.has(table.key)) return;
    seen.add(table.key);
    for (const column of table.source?.columns ?? []) {
      const to = column?.type === "link" ? tablePointedAt(column) : null;
      if (to !== null && byKey.has(to)) visit(byKey.get(to));
    }
    out.push(table.key);
  };
  for (const table of tables) visit(table);
  return out;
}

/** The shared lists a table's columns name: `[{ list, key, label }]`. */
export const listsNamed = (source) =>
  (source?.columns ?? [])
    .filter((column) => column?.type === "choice" && column.list !== undefined)
    .map(({ key, label, list }) => ({ list, key, label }));

/**
 * `yaml` with the choice columns that name a list of `lists` (the workbook's,
 * `{ name: { options } }`) holding that list's options: a table carries both,
 * so that it is read alone. A column naming no list of the workbook keeps its
 * options and names none.
 */
export function withLists(yaml, lists) {
  const doc = open(yaml);
  let touched = false;
  for (const item of columnItems(doc)) {
    const name = item.get("list");
    if (item.get("type") !== "choice" || name === undefined) continue;
    const kept = Object.hasOwn(lists ?? {}, name) ? lists[name].options : null;
    if (!kept) {
      item.delete("list");
      touched = true;
      continue;
    }
    if (JSON.stringify(item.toJSON().options ?? null) === JSON.stringify(kept))
      continue;
    const node = doc.createNode(kept);
    node.flow = true;
    item.set("options", node);
    touched = true;
  }
  return touched ? written(doc, yaml) : yaml;
}

/** A table's text outside a workbook: its choices are its own from now on. */
export const withoutLists = (yaml) => withLists(yaml, {});

/** The lists of a workbook's text, `{ name: { options } }`; none for a text that does not load. */
export function listsOf(yaml) {
  const loaded = loadTable(String(yaml ?? ""));
  return loaded.kind === "workbook" ? (loaded.source?.lists ?? {}) : {};
}

/**
 * Why the shared choices renamed by `renames` (`[{ key, from, to }]`, `key`
 * the list's name, in order) do not fit the workbook's text before and after,
 * or null. The rules are a table's own (`renamesFit`): a name the list has, a
 * new one it has not, and the new word in the saved text.
 */
export function listRenamesFit(headYaml, nextYaml, renames) {
  if (!Array.isArray(renames) || renames.length === 0)
    return "no option is renamed.";
  const now = new Map(
    Object.entries(listsOf(headYaml)).map(([name, { options }]) => [
      name,
      [...options],
    ]),
  );
  for (const { key, from, to } of renames) {
    const options = now.get(key);
    if (!options) return `the workbook has no list ${key}.`;
    const at = options.indexOf(from);
    if (at < 0) return `${key} has no option ${JSON.stringify(from)}.`;
    if (typeof to !== "string" || to.trim() === "" || to !== to.trim())
      return `the new word for ${JSON.stringify(from)} is empty or starts or ends with a space.`;
    if (options.includes(to))
      return `${key} already has the option ${JSON.stringify(to)}.`;
    options[at] = to;
  }
  const next = listsOf(nextYaml);
  for (const [index, { key, to }] of renames.entries()) {
    let word = to;
    for (const later of renames.slice(index + 1))
      if (later.key === key && later.from === word) word = later.to;
    if (!next[key]?.options.includes(word))
      return `the saved text has no option ${JSON.stringify(word)} in ${key}.`;
  }
  return null;
}

/**
 * The columns of `tables` (`[{ id, yaml }]`) that show the words of a shared
 * list: those that use it, and those that look such a column up in one of the
 * other tables. Answers `Map<"<table id>/<column key>", list>`.
 */
export function listColumns(tables) {
  const shown = new Map();
  const lookups = [];
  for (const { id, yaml } of tables) {
    const source = parseTable(String(yaml)).value;
    for (const { key, list } of listsNamed(source))
      shown.set(`${id}/${key}`, list);
    const links = new Map(
      (source?.columns ?? []).map((column) => [column?.key, column]),
    );
    for (const column of links.values())
      if (column?.type === "lookup") {
        const to = tablePointedAt(links.get(column.via));
        if (to) lookups.push([`${id}/${column.key}`, `${to}/${column.column}`]);
      }
  }
  // A lookup may show another table's lookup.
  for (let more = true; more;) {
    more = false;
    for (const [at, from] of lookups)
      if (!shown.has(at) && shown.has(from)) {
        shown.set(at, shown.get(from));
        more = true;
      }
  }
  return shown;
}

/**
 * A table's text after its workbook's lists became `lists` with the options
 * of `renames` (`[{ key: list, from, to }]`) renamed: the options of the
 * columns that use them, and the filters and colour rules that name a renamed
 * one. With the table's `id` and `shown` (`listColumns` of the workbook's
 * tables) also those on a column that looks such a word up, and the columns
 * that count or add up the rows holding it. Answers `{ yaml, renames }`, the
 * renames by the key of a column whose cells hold the word. The text is the
 * given one when nothing of it changes.
 */
export function withListChange(
  yaml,
  { lists, renames = [], id = "", shown = null },
) {
  const named = listsNamed(parseTable(String(yaml)).value);
  const mine = renames.flatMap(({ key: list, from, to }) =>
    named
      .filter((column) => column.list === list)
      .map(({ key }) => ({ key, from, to })),
  );
  let text = withLists(yaml, lists);
  if (renames.length) {
    const doc = open(text);
    let touched = false;
    const columns = columnItems(doc);
    const mentions = shown
      ? renames.flatMap(({ key: list, from, to }) =>
          columns
            .map((column) => column.get("key"))
            .filter((key) => shown.get(`${id}/${key}`) === list)
            .map((key) => ({ key, from, to })),
        )
      : mine;
    for (const rename of mentions)
      touched = rewriteMentions(doc, rename).any || touched;
    for (const { key: list, from, to } of shown ? renames : [])
      for (const column of columns) {
        const where = column.get("where", true);
        const table = String(column.get("table") ?? "").replace(/^ws\//, "");
        if (
          isMap(where) &&
          shown.get(`${table}/${where.get("key")}`) === list &&
          where.get("value") === from
        ) {
          where.set("value", to);
          touched = true;
        }
      }
    if (touched) text = written(doc, text);
  }
  return { yaml: text, renames: mine };
}

/**
 * A workbook's text with the options of its list `name` as `options`, or null
 * when it has no such list. An option that stays keeps its line and comments;
 * with as many options as before, one that differs is written over the old one.
 */
export function withList(yaml, name, options) {
  const doc = open(yaml);
  const seq = doc.getIn(["lists", name, "options"], true);
  if (!isSeq(seq)) return null;
  const words = seq.toJSON();
  if (JSON.stringify(words) === JSON.stringify(options)) return yaml;
  const before = [...seq.items];
  const same = words.length === options.length;
  seq.items = options.map((word, index) => {
    const at = words.indexOf(word);
    if (at >= 0) return before[at];
    if (same && !options.includes(words[index]) && isScalar(before[index])) {
      before[index].value = word;
      return before[index];
    }
    return doc.createNode(word);
  });
  return written(doc, yaml);
}

/**
 * What a table of a workbook may not say on its own: a choice column that
 * names one of the workbook's `lists` with other options than the list has,
 * or a list that is not there. A column left as it was in `headYaml` passes.
 * Answers `[{ index, label, list }]`.
 */
export function listsLeft(headYaml, nextYaml, lists) {
  const was = new Map(
    (parseTable(String(headYaml)).value?.columns ?? []).map((column) => [
      column?.key,
      column,
    ]),
  );
  const same = (a, b) =>
    JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return (parseTable(String(nextYaml)).value?.columns ?? []).flatMap(
    (column, index) => {
      if (column?.type !== "choice" || column.list === undefined) return [];
      const { key, label, list, options } = column;
      const before = was.get(key);
      if (before?.list === list && same(before.options, options)) return [];
      const shared = Object.hasOwn(lists, list) ? lists[list].options : null;
      return shared && same(shared, options) ? [] : [{ index, label, list }];
    },
  );
}

/** A workbook's text with `about` (null takes it away). */
export function withPurpose(yaml, about) {
  const doc = open(yaml);
  if (about === null || about.trim() === "") doc.delete("about");
  else doc.set("about", about.trim());
  return written(doc, yaml);
}

/** The text of a new workbook. */
export function newWorkbookText({ title, about = null, lists = null }) {
  const doc = parseDocument("workbook: 1\n");
  doc.set("title", title);
  if (about) doc.set("about", about);
  if (lists && Object.keys(lists).length) doc.set("lists", lists);
  return doc.toString({ lineWidth: 0 });
}

/** How a template's table names another of the same template. */
const templateRef = /^ws\/<([a-z]+)>$/;
/** Filters and colours whose value is something of the author's own rows, by column type. */
const OF_THE_ROWS = new Set(["person", "link", "lookup"]);

/** Short words of small letters for `titles`, no two the same: how a template's tables name each other. */
function templateKeys(titles) {
  const used = new Set();
  return titles.map((title) => {
    const base =
      String(title)
        .normalize("NFKD")
        .toLowerCase()
        .replace(/[^a-z]+/g, "")
        .slice(0, 30) || "table";
    let key = base;
    for (let n = 0; used.has(key); n++)
      key =
        base + String.fromCharCode(98 + (n % 25)).repeat(1 + ((n / 25) | 0));
    used.add(key);
    return key;
  });
}

/**
 * DG-587: the text of a template made from tables that exist
 * (`[{ id, yaml, rows }]`; `rows` as they are answered, `[{ column: cell }]`,
 * or null for none). It holds copies: every table under a word instead of its
 * id, connected only to the others here. A connection to any other table is a
 * text column, as where a table is left out. Never in it: comments, who may
 * change rows, a person, a value from a column that is only for the authors,
 * and a filter or colour that names a person or a row.
 */
export function newTemplateText({ title, about = null, lists = null, tables }) {
  const sources = tables.map(({ yaml }) => parseTable(yaml).value ?? {});
  const keys = templateKeys(sources.map((source) => source.title));
  const ids = new Map(tables.map(({ id }, index) => [id, keys[index]]));
  const outside = new Map(ids);
  for (const source of sources)
    for (const column of source.columns ?? []) {
      const to = tablePointedAt(column);
      if (to !== null && !outside.has(to)) outside.set(to, "elsewhere-");
    }
  const together = tablesTogether(
    tables.map(({ yaml }, index) => ({
      key: keys[index],
      yaml: pointedAt(yaml, outside),
    })),
  ).tables.map((table, index) => ({ ...table, rows: tables[index].rows }));
  const plain = (cell) =>
    Array.isArray(cell)
      ? cell.filter((entry) => entry && !entry.deleted).map(({ text }) => text)
      : cell;
  const examples = new Map(
    together.map(({ key, source, rows }) => {
      const given = (rows ?? []).slice(0, TABLE_LIMITS.examples);
      const typed = source.columns.filter(
        ({ type, internal }) =>
          internal !== true &&
          !["formula", "lookup", "rollup", "person"].includes(type),
      );
      return [
        key,
        given.map((row) =>
          Object.fromEntries(
            typed.flatMap((column) => {
              const value = plain(row[column.key]);
              return value === undefined ||
                value === null ||
                value === "" ||
                (Array.isArray(value) && value.length === 0)
                ? []
                : [[column.key, value]];
            }),
          ),
        ),
      ];
    }),
  );
  const nameOf = new Map(
    together.map(({ key, source }) => [
      key,
      new Set(examples.get(key).map((row) => row[source.columns[0].key])),
    ]),
  );
  const made = {};
  for (const { key, source } of together) {
    const types = new Map(source.columns.map((c) => [c.key, c]));
    const keeps = (rule) =>
      !OF_THE_ROWS.has(types.get(rule.key)?.type) ||
      rule.value === undefined ||
      rule.value === "@me";
    const { rows: _rights, examples: _none, ...table } = source;
    table.columns = source.columns.map((column) => {
      const to = tablePointedAt(column);
      return to === null ? column : { ...column, table: `ws/<${to}>` };
    });
    table.views = source.views.map((view) =>
      view.filters ? { ...view, filters: view.filters.filter(keeps) } : view,
    );
    if (source.colours) table.colours = source.colours.filter(keeps);
    const shown = examples.get(key).flatMap((row) => {
      const cells = Object.entries(row).flatMap(([name, value]) => {
        const column = types.get(name);
        if (!Array.isArray(value)) return [[name, value]];
        // A name that is no row of the template would point at nothing.
        const names =
          column.type === "link"
            ? value.filter((text) =>
                nameOf.get(tablePointedAt(column))?.has(text),
              )
            : value;
        if (!names.length) return [];
        return [
          [
            name,
            column.type === "link" && column.many !== true
              ? names[0]
              : names.join(column.type === "link" ? "; " : ", "),
          ],
        ];
      });
      return cells.length ? [Object.fromEntries(cells)] : [];
    });
    if (shown.length) table.examples = shown;
    made[key] = table;
  }
  const doc = parseDocument(newWorkbookText({ title, about, lists }));
  doc.set("tables", doc.createNode(made, { aliasDuplicateObjects: false }));
  return doc.toString({ lineWidth: 0 });
}

/**
 * What a template's text holds, its tables as the Create window and
 * `createWorkbook` take them: `{ title, about, lists, tables: [{ key, title,
 * yaml }] }`. Null for a text that is no template.
 */
export function templateParts(yaml) {
  const loaded = loadTable(String(yaml ?? ""));
  if (loaded.kind !== "workbook" || !loaded.source?.tables) return null;
  const { title, about = null, lists = {}, tables } = loaded.source;
  return {
    title,
    about,
    lists,
    tables: Object.entries(tables).map(([key, table]) => {
      const doc = parseDocument("");
      doc.contents = doc.createNode(
        {
          ...table,
          columns: table.columns.map((column) => {
            const to = templateRef.exec(column.table ?? "")?.[1];
            return to === undefined ? column : { ...column, table: `ws/${to}` };
          }),
        },
        { aliasDuplicateObjects: false },
      );
      return { key, title: table.title, yaml: doc.toString({ lineWidth: 0 }) };
    }),
  };
}

/** Whether `yaml` loads as `kind` without an error. */
export function loadsAs(yaml, kind) {
  const loaded = loadTable(yaml);
  return loaded.kind === kind && loaded.diagnostics.length === 0;
}
