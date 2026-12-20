/**
 * DG-165: the kinds of a document block and the YAML definition each takes. A block is a
 * document-scoped asset in the document's Blocks folder (block-services.mjs, migration 096),
 * referenced from the body by `::block{ref="blk/<block id>"}`. Its definition is YAML; this
 * module is the one schema check per kind, pure (no I/O, no database), so the server, the MCP
 * tools and the hosted editor's form can run the same rules.
 *
 * Kinds (`BLOCK_KINDS`) and their definition keys; `*` marks a required key, every other key
 * is refused (`unknown key`):
 *
 *   chart        type* (BLOCK_CHART_TYPES), title, caption, width, align, height,
 *                design (a mapping, the chart head of chart-head.mjs), data* (CSV text)
 *   datatable    caption, rows (1-100), sortable (true|false), data* (CSV text)
 *   hero         title*, subtitle, variant (HERO_VARIANTS), image (an image src), tone
 *                light|dark|teal, align left|right, picture { src*, alt }, lead (text),
 *                links [{ label*, href* }] (at most 8)
 *   comparison   title, caption, columns* [{ name*, highlight }] (1-8),
 *                rows* [{ feature*, values* }] (1-200; one value per column: true, false,
 *                null or a text of at most 200 characters)
 *   pricing      title, caption, plans* [{ name*, price*, period, summary, features (at most
 *                40 texts), cta { label*, href* }, highlight }] (1-6; at most one highlighted)
 *   diagram-view ref* (ws/<document id>, a diagram or component), lens technical|visual,
 *                step (st-…), title, description, caption, height, crop, hide and highlight
 *                (lists of at most 200 element ids): a referenced diagram, modified
 *
 * Chart, datatable and hero have an inline form (DG-162). Their definition is checked by
 * writing that inline form (`blockMarkdown`) and reading it with the document grammar
 * (`parseDocumentBody`, and chart-head.mjs for a chart's design), so a block and an inline
 * directive accept exactly the same data and a block draws as its inline form would. A hero
 * block is checked as a standalone hero (one not first in the body), which needs a title.
 *
 * `validateBlockDefinition(kind, yamlText)` returns `{ ok: true, definition, markdown,
 * warnings }` (`markdown` the inline form, null for the other kinds; `warnings` the grammar's
 * warnings on it) or `{ ok: false, problems }`, each problem `{ path, message }` (`path` the
 * dotted key, "" for the whole definition; at most MAX_PROBLEMS). An unknown kind, a definition
 * over its kind's byte limit, YAML past a YAML write bound (DG-441), YAML that is not a plain
 * mapping and every schema violation are problems; nothing throws for user input. Messages are
 * fixed text and never quote a value.
 */
import { parseDocument, stringify } from "yaml";
import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";
import {
  BLOCK_CHART_TYPES,
  HERO_VARIANTS,
  IMAGE_SRC,
  isHttpUrl,
  parseDocumentBody,
} from "./document-references.mjs";
import { chartHeadDiagnostics } from "./chart-head.mjs";

export const BLOCK_KINDS = Object.freeze([
  "chart",
  "datatable",
  "comparison",
  "pricing",
  "diagram-view",
  "hero",
]);

/**
 * The bounds of one document's Blocks: at most `maxBlocks` live blocks, a title of 1 to
 * `titleCharacters` code points, and each kind's definition at most `definitionBytes[kind]`
 * UTF-8 bytes (a datatable holds up to 10000 CSV records, a chart 1000).
 */
export const BLOCK_LIMITS = Object.freeze({
  maxBlocks: 500,
  titleCharacters: 200,
  definitionBytes: Object.freeze({
    chart: 262_144,
    datatable: 1_048_576,
    comparison: 131_072,
    pricing: 65_536,
    "diagram-view": 16_384,
    hero: 16_384,
  }),
});

const MAX_PROBLEMS = 50;
const UTF8 = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STEP_ID = /^st-[a-z0-9]{3,8}$/;
const AUTHORED_ID = /^[A-Za-z_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?$/;
const CROP =
  /^(?:0|0?\.[0-9]{1,4}|1(?:\.0{1,4})?)(?:,(?:0|0?\.[0-9]{1,4}|1(?:\.0{1,4})?)){3}$/;
// C0 and C1 controls other than tab; a one-line text holds no line break either.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

/**
 * Whether `title` is a block title: trimmed, 1-200 code points, one line, no
 * controls, well-formed UTF-16 (a lone surrogate is no code point of UTF-8).
 */
export function isBlockTitle(title) {
  return (
    typeof title === "string" &&
    title.isWellFormed() &&
    title === title.trim() &&
    title.length > 0 &&
    [...title].length <= BLOCK_LIMITS.titleCharacters &&
    !/[\r\n\t]/.test(title) &&
    !CONTROL.test(title)
  );
}

/** A collector of problems, bounded to MAX_PROBLEMS. */
function problemList() {
  const problems = [];
  const add = (path, message) => {
    if (problems.length < MAX_PROBLEMS) problems.push({ path, message });
  };
  return { problems, add };
}

const isMapping = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const join = (path, key) => (path ? `${path}.${key}` : String(key));

/**
 * Checks `value` against `fields` (`{ key: check }`, a check `(value, path, add) => void`) and
 * `required`; an unknown key is a problem. Returns whether `value` was a mapping.
 */
function mapping(value, path, add, fields, required = []) {
  if (!isMapping(value)) {
    add(path, "This must be a mapping of keys to values.");
    return false;
  }
  for (const key of Object.keys(value))
    if (!Object.hasOwn(fields, key))
      add(join(path, key), "This key is not part of this block's definition.");
  for (const key of required)
    if (!Object.hasOwn(value, key) || value[key] === null)
      add(join(path, key), "This key is required.");
  for (const [key, check] of Object.entries(fields))
    if (Object.hasOwn(value, key) && value[key] !== null)
      check(value[key], join(path, key), add);
  return true;
}

/** A text of `min`-`max` code points; `line` refuses line breaks. */
// `brackets: false`: a text the inline form writes inside `[...]` (a hero
// picture's alt, a link's label), where a `[` or `]` would end or open a
// link and lose the picture or the link (`a](javascript:x) [b`).
const text =
  (max, { min = 0, line = true, brackets = true } = {}) =>
  (value, path, add) => {
    if (typeof value !== "string") return add(path, "This must be a text.");
    const length = [...value].length;
    if (length < min || length > max)
      return add(
        path,
        min > 0
          ? `This text has ${min} to ${max} characters.`
          : `This text has at most ${max} characters.`,
      );
    if (line && /[\r\n]/.test(value))
      return add(path, "This text is one line.");
    if (CONTROL.test(value.replace(/\r?\n/g, "")))
      return add(path, "This text holds a control character.");
    if (!brackets && /[[\]]/.test(value))
      add(path, "This text holds no [ or ].");
  };
const oneOf = (values) => (value, path, add) => {
  if (!values.includes(value))
    add(path, `This is one of ${values.join(", ")}.`);
};
const boolean = (value, path, add) => {
  if (typeof value !== "boolean") add(path, "This is true or false.");
};
const integer = (min, max) => (value, path, add) => {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    add(path, `This is a whole number from ${min} to ${max}.`);
};
const pattern = (re, message) => (value, path, add) => {
  if (typeof value !== "string" || !re.test(value)) add(path, message);
};
const list =
  (item, { min = 0, max }) =>
  (value, path, add) => {
    if (!Array.isArray(value)) return add(path, "This must be a list.");
    if (value.length < min || value.length > max)
      return add(
        path,
        min > 0
          ? `This list has ${min} to ${max} entries.`
          : `This list has at most ${max} entries.`,
      );
    value.forEach((entry, index) => item(entry, join(path, index), add));
  };
const record =
  (fields, required = []) =>
  (value, path, add) =>
    mapping(value, path, add, fields, required);
const href = (value, path, add) => {
  if (!isHttpUrl(value))
    add(path, "This is an absolute http:// or https:// address.");
};
const imageSrc = pattern(
  IMAGE_SRC,
  "This is asset:<picture id> (an attached picture) or ws/<document id> (an Image asset).",
);

const ONE_LINE = text(200, { min: 1 });
const CAPTION = text(1000);

/** The schema of each kind: its fields, required keys and any check of the whole. */
const SCHEMAS = {
  chart: {
    fields: {
      type: oneOf(BLOCK_CHART_TYPES),
      title: text(200),
      caption: CAPTION,
      width: text(16),
      align: oneOf(["left", "center", "right", "full"]),
      height: integer(1, 10000),
      design: (value, path, add) => {
        if (!isMapping(value))
          add(path, "This must be a mapping (the chart's design head).");
      },
      data: text(BLOCK_LIMITS.definitionBytes.chart, { min: 1, line: false }),
    },
    required: ["type", "data"],
  },
  datatable: {
    fields: {
      caption: CAPTION,
      rows: integer(1, 100),
      sortable: boolean,
      data: text(BLOCK_LIMITS.definitionBytes.datatable, {
        min: 1,
        line: false,
      }),
    },
    required: ["data"],
  },
  hero: {
    fields: {
      title: ONE_LINE,
      subtitle: text(300),
      variant: oneOf(HERO_VARIANTS),
      image: imageSrc,
      tone: oneOf(["light", "dark", "teal"]),
      align: oneOf(["left", "right"]),
      picture: record({ src: imageSrc, alt: text(300, { brackets: false }) }, [
        "src",
      ]),
      lead: text(4000, { line: false }),
      links: list(
        record({ label: text(80, { min: 1, brackets: false }), href }, [
          "label",
          "href",
        ]),
        { max: 8 },
      ),
    },
    required: ["title"],
  },
  comparison: {
    fields: {
      title: text(200),
      caption: CAPTION,
      columns: list(
        record({ name: text(80, { min: 1 }), highlight: boolean }, ["name"]),
        { min: 1, max: 8 },
      ),
      rows: list(
        record(
          {
            feature: ONE_LINE,
            values: (value, path, add) =>
              list(
                (cell, at, put) => {
                  if (cell === null || typeof cell === "boolean") return;
                  text(200)(cell, at, put);
                },
                { min: 1, max: 8 },
              )(value, path, add),
          },
          ["feature", "values"],
        ),
        { min: 1, max: 200 },
      ),
    },
    required: ["columns", "rows"],
    whole(definition, add) {
      const columns = Array.isArray(definition.columns)
        ? definition.columns.length
        : null;
      if (columns === null || !Array.isArray(definition.rows)) return;
      definition.rows.forEach((row, index) => {
        if (Array.isArray(row?.values) && row.values.length !== columns)
          add(`rows.${index}.values`, "A row has one value for each column.");
      });
    },
  },
  pricing: {
    fields: {
      title: text(200),
      caption: CAPTION,
      plans: list(
        record(
          {
            name: text(80, { min: 1 }),
            price: (value, path, add) => {
              if (typeof value === "number" && Number.isFinite(value)) return;
              text(40, { min: 1 })(value, path, add);
            },
            period: text(40),
            summary: text(300),
            features: list(ONE_LINE, { max: 40 }),
            cta: record({ label: text(40, { min: 1 }), href }, [
              "label",
              "href",
            ]),
            highlight: boolean,
          },
          ["name", "price"],
        ),
        { min: 1, max: 6 },
      ),
    },
    required: ["plans"],
    whole(definition, add) {
      if (
        Array.isArray(definition.plans) &&
        definition.plans.filter((p) => p?.highlight === true).length > 1
      )
        add("plans", "At most one plan is highlighted.");
    },
  },
  "diagram-view": {
    fields: {
      ref: (value, path, add) => {
        if (
          typeof value !== "string" ||
          !value.startsWith("ws/") ||
          !UUID.test(value.slice(3))
        )
          add(path, "This is ws/<document id>, a diagram or a component.");
      },
      lens: oneOf(["technical", "visual"]),
      step: pattern(STEP_ID, "This is a story step id, st- and 3-8 letters."),
      title: text(200),
      description: CAPTION,
      caption: CAPTION,
      height: integer(1, 10000),
      crop: pattern(CROP, "This is x,y,w,h, four fractions from 0 to 1."),
      hide: list(pattern(AUTHORED_ID, "This is an element id."), {
        max: 200,
      }),
      highlight: list(pattern(AUTHORED_ID, "This is an element id."), {
        max: 200,
      }),
    },
    required: ["ref"],
  },
};

/** A directive attribute value, quoted, with `&` and `"` written as references. */
const attribute = (key, value) =>
  `${key}="${String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`;
const attributes = (pairs) => {
  const written = pairs
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => attribute(key, value));
  return written.length ? `{${written.join(" ")}}` : "";
};
/** A CSV or lead text as body lines: line endings normalized, no trailing blank lines. */
const bodyLines = (value) => value.replace(/\r\n?/g, "\n").replace(/\n+$/, "");

/**
 * The inline directive a chart, datatable or hero definition stands for (DG-162's form), or
 * null for any other kind. `definition` must have passed its kind's schema.
 */
export function blockMarkdown(kind, definition) {
  const d = definition;
  if (kind === "chart") {
    const head =
      d.design && Object.keys(d.design).length
        ? `${stringify(d.design).replace(/\n+$/, "")}\n---\n`
        : "";
    return `:::chart${attributes([
      ["type", d.type],
      ["title", d.title],
      ["caption", d.caption],
      ["width", d.width],
      ["align", d.align],
      ["height", d.height],
    ])}\n${head}${bodyLines(d.data)}\n:::\n`;
  }
  if (kind === "datatable")
    return `:::datatable${attributes([
      ["caption", d.caption],
      ["rows", d.rows],
      ["sortable", d.sortable],
    ])}\n${bodyLines(d.data)}\n:::\n`;
  if (kind === "hero") {
    const lines = [];
    if (d.picture) lines.push(`![${d.picture.alt ?? ""}](${d.picture.src})`);
    if (d.lead) lines.push(bodyLines(d.lead));
    for (const link of d.links ?? [])
      lines.push(`[${link.label}](${link.href})`);
    return `:::hero${attributes([
      ["title", d.title],
      ["subtitle", d.subtitle],
      ["variant", d.variant],
      ["image", d.image],
      ["tone", d.tone],
      ["align", d.align],
    ])}\n${lines.join("\n")}\n:::\n`;
  }
  return null;
}

// A hero block is read as a standalone hero: some text stands before it.
const HERO_PREFIX = "Block.\n\n";
const readYaml = (yaml) => safeYaml(yaml);

/** The inline form read with the document grammar: its problems and warnings. */
function inlineProblems(kind, markdown, add) {
  const prefix = kind === "hero" ? HERO_PREFIX : "";
  const text = `${prefix}${markdown}`;
  const parsed = parseDocumentBody(text, 0);
  const diagnostics = [
    ...parsed.diagnostics,
    ...(kind === "chart"
      ? chartHeadDiagnostics(text, parsed, { readYaml })
      : []),
  ];
  const at = kind === "hero" ? "" : "data";
  // The whole text must be this one block: a body line that closes it or opens another
  // directive leaves more than one directive.
  if (
    parsed.directives.length !== 1 ||
    parsed.directives[0].name !== kind ||
    parsed.directives[0].range[1] < text.trimEnd().length
  )
    add(
      at,
      "A line of this block's data closes the block or opens another one.",
    );
  const warnings = [];
  for (const d of diagnostics)
    if (d.severity === "error") add(at, d.message);
    else warnings.push({ path: at, message: d.message });
  return warnings;
}

/**
 * DG-557 slice 1 (orchestrator decision 2026-12-20): no new chart block is made. A new chart is
 * a chart asset; a chart block that exists can still be read, changed and renamed until the
 * conversion reaches it. `createBlock` refuses `kind: "chart"` with this sentence.
 */
export const NEW_CHART_BLOCK_MESSAGE =
  'A new chart is a chart asset, not a block: make one with Insert › Chart (or the chart tool) and place it with ::chart-asset{ref="ws/<chart id>"}. Chart blocks that exist can still be changed.';

/** Checks a block definition (YAML text) against its kind's schema; see the module note. */
export function validateBlockDefinition(kind, yamlText) {
  const { problems, add } = problemList();
  if (typeof kind !== "string" || !BLOCK_KINDS.includes(kind)) {
    add("kind", `A block kind is one of ${BLOCK_KINDS.join(", ")}.`);
    return { ok: false, problems };
  }
  if (typeof yamlText !== "string") {
    add("", "A block definition is YAML text.");
    return { ok: false, problems };
  }
  // A lone surrogate is no character of UTF-8: it would be stored as U+FFFD.
  if (!yamlText.isWellFormed()) {
    add("", "A block definition is well-formed Unicode text.");
    return { ok: false, problems };
  }
  const max = BLOCK_LIMITS.definitionBytes[kind];
  if (UTF8.encode(yamlText).length > max) {
    add("", `A ${kind} block's definition is at most ${max} bytes.`);
    return { ok: false, problems };
  }
  // DG-441: a definition is held to the YAML write bounds (safe-yaml.mjs `yamlWriteProblem`,
  // `YAML_WRITE_LIMITS`) before `safeYaml` parses it, a stored one included (its pins, its
  // view): past one (its key comparisons, a %YAML 1.1 directive) it is the problem naming
  // that bound, fixed text, never parsed.
  const bound = yamlWriteProblem(yamlText);
  if (bound !== null) {
    add("", bound.message);
    return { ok: false, problems };
  }
  let read;
  try {
    read = safeYaml(yamlText);
  } catch {
    read = { ok: false };
  }
  if (!read.ok || !isMapping(read.value)) {
    add(
      "",
      "A block definition is a YAML mapping of plain keys to texts, numbers, true, false, lists and mappings.",
    );
    return { ok: false, problems };
  }
  const definition = read.value;
  const schema = SCHEMAS[kind];
  mapping(definition, "", add, schema.fields, schema.required);
  if (!problems.length) schema.whole?.(definition, add);
  if (problems.length) return { ok: false, problems };
  const markdown = blockMarkdown(kind, definition);
  const warnings = markdown === null ? [] : inlineProblems(kind, markdown, add);
  if (problems.length) return { ok: false, problems };
  return { ok: true, definition, markdown, warnings };
}

const ATTACHED =
  /^asset:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/**
 * The attached pictures (`asset:<id>`) a block definition names, in order, each once: a
 * valid hero's `image` and `picture.src`. Every other kind, and a definition that is not
 * valid (it draws no picture), names none. Pure; a save links these into the document
 * revision that pins the block (asset-services.mjs `createDocumentImages`).
 */
export function blockImageIds(kind, yamlText) {
  if (kind !== "hero") return [];
  const checked = validateBlockDefinition(kind, yamlText);
  if (!checked.ok) return [];
  const ids = [];
  for (const src of [
    checked.definition.image,
    checked.definition.picture?.src,
  ]) {
    const id = typeof src === "string" ? ATTACHED.exec(src)?.[1] : undefined;
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * The document a diagram view block draws: the id in a valid `diagram-view` definition's
 * `ref` (`ws/<document id>`, a diagram or a component), else null (every other kind, and a
 * definition that is not valid, draws none). Pure; a save pins it as it pins a `::diagram`
 * target (block-pins.mjs `pinnedBlockFacts`, source-selection.mjs `documentReferences`).
 */
export function blockViewTarget(kind, yamlText) {
  if (kind !== "diagram-view") return null;
  const checked = validateBlockDefinition(kind, yamlText);
  if (!checked.ok) return null;
  const ref = checked.definition.ref;
  return typeof ref === "string" && UUID.test(ref.slice(3))
    ? ref.slice(3)
    : null;
}

/**
 * DG-165 with DG-315: a block definition as a document published along with the parts it
 * names stores it. A valid `diagram-view` definition whose `ref` names a key of `ids` (a
 * source document id to the id of the Public document standing for it, lower case) comes
 * back with that `ref` naming the Public document and every other byte (comments, quoting,
 * order) kept; every other definition comes back unchanged. Null when the `ref` cannot be
 * rewritten in place (an escaped scalar): the caller refuses rather than store a view of a
 * document no reader of the copy may see. Pure.
 */
export function rewriteBlockViewRef(kind, yamlText, ids) {
  const from = blockViewTarget(kind, yamlText);
  const to = from === null ? undefined : ids?.[from];
  if (typeof to !== "string") return yamlText;
  const node = parseDocument(yamlText, { uniqueKeys: true }).contents?.get?.(
    "ref",
    true,
  );
  const range = node?.range;
  if (!Array.isArray(range)) return null;
  const at = yamlText.slice(range[0], range[1]).indexOf(`ws/${from}`);
  if (at < 0) return null;
  const start = range[0] + at;
  const next = `${yamlText.slice(0, start)}ws/${to.toLowerCase()}${yamlText.slice(start + 3 + from.length)}`;
  return blockViewTarget(kind, next) === to.toLowerCase() ? next : null;
}
