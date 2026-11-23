/**
 * The profile-descriptor inspector (DG-260, RS-23 contract §1 and RS-22 §2):
 * the one pure check of a profile file (a project file now, a product file
 * from DG-256), whose only per-kind input is the kind's key table
 * (profile-kinds.mjs).
 *
 * `inspectProfileDescriptor(kind, text, tables?)` returns
 * `{ valid, diagnostics, profile, references }`:
 *
 * - `diagnostics`: stage `dialect`, severity `error`, each with the YAML
 *   `path` of its problem (`owner.subject`, `links[1].url`, `""` for the
 *   whole file) and a message; the server strips `path` where the contract's
 *   Diagnostic has none. Missing required keys come first, in table order;
 *   then every other problem in document order.
 * - `profile`: the well-formed fields (null when the text is not a mapping);
 *   a malformed field is left out, never guessed; a list keeps its
 *   well-formed, distinct items unless it is over its limit.
 * - `references`: the distinct `ws/` ids of the table's reference keys, in
 *   table order and then item order, each `{ id, role, path }` at its first
 *   well-formed occurrence; a list over its limit contributes none. These
 *   are what `references: "follow"` pins.
 *
 * The text is UTF-8 of at most the table's `maxBytes`, read with the
 * server's bounded, alias-free YAML reader (safe-yaml.mjs), so every input
 * takes bounded time and input beyond the bounds is a diagnostic, never an
 * exception. DG-443: before either reads it, the text is held to the YAML
 * write bounds (safe-yaml.mjs `yamlWriteProblem`); a file stored before
 * DG-64 past one is `content-unreadable`, its message the bound's sentence.
 * Pure: no I/O, no database; kinds, folders, people and
 * uniqueness are the server's checks (profile-checks.mjs).
 *
 * `tables` (default PROFILE_KINDS) exists so a test can inspect with a table
 * of its own; the server always uses the registry's.
 */
import { parseDocument, isMap, isSeq, isPair, isScalar } from "yaml";
import { PROFILE_KINDS } from "./profile-kinds.mjs";
import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";

const UTF8 = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ATTRIBUTE_KEY = /^[a-z][a-z0-9-]{0,63}$/;
const ATTRIBUTE_LIMITS = Object.freeze({ keys: 64, text: 2000, items: 64 });
const BAD_REF =
  "A ws/ reference is ws/ followed by one document id and nothing else.";

const issue = (code, path, message) => ({
  stage: "dialect",
  code,
  severity: "error",
  path,
  message,
});

/** Code points of well-formed text: UTF-16 units less one per surrogate pair. */
const characters = (text) =>
  text.length - (text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0);

const isMapping = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const join = (path, key) => (path ? `${path}.${key}` : key);

const wellFormed = (text) => {
  if (typeof text.isWellFormed === "function") return text.isWellFormed();
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
    text,
  );
};

/** The key table of `kind`, or null. */
export function profileTable(kind, tables = PROFILE_KINDS) {
  return (
    (typeof kind === "string" && Object.hasOwn(tables, kind) && tables[kind]) ||
    null
  );
}

/**
 * The reference rules of a kind's table by role: `{ [role]: { key, targets,
 * exclude, below, frontMatterKind } }`, for the server's checks.
 */
export function profileReferenceRules(kind, tables = PROFILE_KINDS) {
  const table = profileTable(kind, tables);
  if (!table) throw new TypeError("Unknown profile kind.");
  const rules = {};
  const add = (entry, key) => {
    if (entry.type === "object") {
      // DG-256: a mapping of references (a product's `defaults`).
      for (const child of entry.keys) add(child, `${key}.${child.key}`);
      return;
    }
    const spec = entry.type === "list" ? entry.item : entry;
    if (spec.type !== "ref") return;
    rules[spec.role] = Object.freeze({
      key,
      list: entry.type === "list",
      targets: spec.targets ?? null,
      exclude: spec.exclude ?? [],
      below: spec.below === true,
      children: spec.children === true,
      frontMatterKind: spec.frontMatterKind ?? null,
    });
  };
  for (const entry of table.keys) add(entry, entry.key);
  return Object.freeze(rules);
}

const fail = (diagnostic) => ({
  valid: false,
  diagnostics: [diagnostic],
  profile: null,
  references: [],
});

export function inspectProfileDescriptor(kind, text, tables = PROFILE_KINDS) {
  const table = profileTable(kind, tables);
  if (!table) throw new TypeError("Unknown profile kind.");
  if (typeof text !== "string" || !wellFormed(text))
    return fail(
      issue(
        "content-unreadable",
        "",
        `A ${table.kind} file is UTF-8 text of at most ${table.maxBytes} bytes.`,
      ),
    );
  if (text.length > table.maxBytes || UTF8.encode(text).length > table.maxBytes)
    return fail(
      issue(
        "out-of-range",
        "",
        `A ${table.kind} file holds at most ${table.maxBytes} bytes.`,
      ),
    );
  const bound = yamlWriteProblem(text);
  if (bound !== null)
    return fail(issue("content-unreadable", "", bound.message));
  let read;
  try {
    read = safeYaml(text);
  } catch (error) {
    if (error?.code !== "read-budget-exceeded") throw error;
    return fail(
      issue(
        "content-unreadable",
        "",
        `The ${table.kind} file is beyond the YAML read limits.`,
      ),
    );
  }
  if (!read.ok) {
    const duplicate = duplicateKeyPath(text);
    return fail(
      duplicate === null
        ? issue(
            "yaml-syntax",
            "",
            `The ${table.kind} file is not readable YAML (no aliases, string keys, plain values).`,
          )
        : issue(
            "yaml-duplicate-key",
            duplicate,
            `The key ${duplicate || "(root)"} appears twice.`,
          ),
    );
  }
  if (!isMapping(read.value))
    return fail(
      issue(
        "content-unreadable",
        "",
        `A ${table.kind} file is one YAML mapping of its keys.`,
      ),
    );
  const ctx = { root: read.value, diagnostics: [], references: [] };
  const profile = checkObject(table.keys, read.value, "", ctx);
  const order = new Map(table.keys.map((entry, index) => [entry.key, index]));
  const seen = new Set();
  const references = ctx.references
    .map((reference, index) => ({ reference, index }))
    .sort(
      (a, b) =>
        order.get(a.reference.top) - order.get(b.reference.top) ||
        a.index - b.index,
    )
    .map(({ reference }) => reference)
    .filter((reference) => {
      if (seen.has(reference.id)) return false;
      seen.add(reference.id);
      return true;
    })
    .map(({ id, role, path }) => ({ id, role, path }));
  return {
    valid: ctx.diagnostics.length === 0,
    diagnostics: ctx.diagnostics,
    profile,
    references,
  };
}

function missing(entry, value) {
  if (value === undefined || value === null) return true;
  return (
    entry.type === "text" &&
    (entry.min ?? 0) > 0 &&
    typeof value === "string" &&
    value.trim() === ""
  );
}

/** `top`: the top-level key `value` is under (undefined at the root). */
function checkObject(keys, value, path, ctx, top) {
  if (!isMapping(value)) {
    ctx.diagnostics.push(
      issue("wrong-field-type", path, `\`${path}\` must be a mapping.`),
    );
    return undefined;
  }
  const byKey = new Map(keys.map((entry) => [entry.key, entry]));
  for (const entry of keys)
    if (entry.required && missing(entry, value[entry.key]))
      ctx.diagnostics.push(
        issue(
          "missing-field",
          join(path, entry.key),
          `\`${join(path, entry.key)}\` is required.`,
        ),
      );
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    const at = join(path, key);
    const entry = byKey.get(key);
    if (!entry) {
      ctx.diagnostics.push(
        issue(
          "unknown-prop",
          at,
          `Unknown key \`${key}\`; the keys are ${keys.map((k) => k.key).join(", ")}.`,
        ),
      );
      continue;
    }
    if (entry.onlyWhen && value[entry.onlyWhen.key] !== entry.onlyWhen.equals) {
      ctx.diagnostics.push(
        issue(
          "unknown-prop",
          at,
          `\`${at}\` is allowed only with \`${join(path, entry.onlyWhen.key)}: ${entry.onlyWhen.equals}\`.`,
        ),
      );
      continue;
    }
    if (entry.required ? missing(entry, child) : child === null) continue;
    const checked = checkValue(entry, child, at, ctx, top ?? key);
    if (checked !== undefined) out[key] = checked;
  }
  return out;
}

/** `top`: the top-level key the value is under (for reference order). */
function checkValue(spec, value, path, ctx, top) {
  const problem = (code, message) => {
    ctx.diagnostics.push(issue(code, path, message));
    return undefined;
  };
  switch (spec.type) {
    case "text":
      if (typeof value !== "string")
        return problem("wrong-field-type", `\`${path}\` must be text.`);
      if (characters(value) > spec.max)
        return problem(
          "out-of-range",
          `\`${path}\` holds at most ${spec.max} characters.`,
        );
      if ((spec.min ?? 0) > 0 && value.trim() === "")
        return problem("missing-field", `\`${path}\` is required.`);
      return value;
    case "pattern":
      if (typeof value !== "string")
        return problem("wrong-field-type", `\`${path}\` must be text.`);
      if (!new RegExp(spec.pattern).test(value))
        return problem(
          "not-in-enum",
          `\`${path}\` may hold lower-case letters, digits and hyphens.`,
        );
      return value;
    case "enum":
      if (typeof value !== "string")
        return problem("wrong-field-type", `\`${path}\` must be text.`);
      if (!spec.values.includes(value))
        return problem(
          "not-in-enum",
          `\`${path}\` is one of ${spec.values.join(", ")}.`,
        );
      return value;
    case "date":
      if (typeof value !== "string" || !isDate(value))
        return problem(
          "wrong-field-type",
          `\`${path}\` must be a date YYYY-MM-DD.`,
        );
      return value;
    case "url": {
      if (typeof value !== "string")
        return problem("wrong-field-type", `\`${path}\` must be text.`);
      if (characters(value) > spec.max)
        return problem(
          "out-of-range",
          `\`${path}\` holds at most ${spec.max} characters.`,
        );
      let url;
      try {
        url = new URL(value);
      } catch {
        return problem("bad-ref", `\`${path}\` is not a web address.`);
      }
      if (!spec.protocols.includes(url.protocol))
        return problem(
          "not-in-enum",
          `\`${path}\` must be an address starting with ${spec.protocols.map((p) => `${p}//`).join(" or ")}.`,
        );
      return value;
    }
    case "ref": {
      if (typeof value !== "string")
        return problem("wrong-field-type", `\`${path}\` must be text.`);
      // DG-311: a key that also takes a catalog entry (a product's
      // `defaults.icon`) checks a `catalog/` value as the `catalog` type
      // does; it is a reference, never a pin.
      const badRef = spec.catalog
        ? `\`${path}\` is ws/<document id> or a catalog entry reference catalog/<vendor>/<entry>, never catalog/lucide/.`
        : BAD_REF;
      if (spec.catalog && value.startsWith("catalog/"))
        return catalogShaped(spec.catalog, value)
          ? value
          : problem("bad-ref", badRef);
      if (!value.startsWith("ws/") || !UUID.test(value.slice(3)))
        return problem("bad-ref", badRef);
      ctx.references.push({ id: value, role: spec.role, path, top });
      return value;
    }
    case "object": {
      // A nested mapping with any problem is malformed as a whole (a link
      // without its kind is no link).
      const before = ctx.diagnostics.length;
      const checked = checkObject(spec.keys, value, path, ctx, top);
      return ctx.diagnostics.length === before ? checked : undefined;
    }
    case "catalog":
      if (typeof value !== "string")
        return problem("wrong-field-type", `\`${path}\` must be text.`);
      if (!catalogShaped(spec, value))
        return problem(
          "bad-ref",
          `\`${path}\` is a catalog entry reference catalog/<pack>/<entry>, never catalog/lucide/.`,
        );
      return value;
    case "map":
      return checkMap(spec, value, path, ctx, top);
    case "attributes":
      return checkAttributes(value, path, ctx);
    case "list":
      return checkList(spec, value, path, ctx, top);
    default:
      throw new TypeError(`Unknown profile key type ${spec.type}.`);
  }
}

/** Whether `value` is a catalog entry reference under `{ pattern, max, refused }`. */
function catalogShaped(spec, value) {
  return (
    characters(value) <= spec.max &&
    new RegExp(spec.pattern).test(value) &&
    !spec.refused.some((prefix) => value.startsWith(prefix))
  );
}

function checkList(spec, value, path, ctx, top) {
  if (!Array.isArray(value)) {
    ctx.diagnostics.push(
      issue("wrong-field-type", path, `\`${path}\` must be a list.`),
    );
    return undefined;
  }
  if (value.length > spec.max) {
    ctx.diagnostics.push(
      issue(
        "out-of-range",
        path,
        `\`${path}\` holds at most ${spec.max} items.`,
      ),
    );
    return undefined;
  }
  const out = [];
  const seen = new Set();
  const other = spec.distinctFrom ? valueAt(ctx.root, spec.distinctFrom) : null;
  value.forEach((item, index) => {
    const at = `${path}[${index}]`;
    const checked = checkValue(spec.item, item, at, ctx, top);
    if (checked === undefined) return;
    if (spec.unique) {
      const identity = JSON.stringify(checked);
      if (seen.has(identity)) {
        ctx.diagnostics.push(
          issue("duplicate-id", at, `\`${at}\` repeats ${checked}.`),
        );
        return;
      }
      seen.add(identity);
    }
    if (spec.uniqueBy) {
      const id = checked[spec.uniqueBy];
      const idPath = `${at}.${spec.uniqueBy}`;
      if (typeof id === "string" && (seen.has(id) || id === other)) {
        ctx.diagnostics.push(
          issue(
            "duplicate-id",
            idPath,
            seen.has(id)
              ? `\`${idPath}\` repeats ${id}.`
              : `\`${idPath}\` repeats ${id}, which is \`${spec.distinctFrom}\`.`,
          ),
        );
        return;
      }
      if (typeof id === "string") seen.add(id);
    }
    out.push(checked);
  });
  return out;
}

function checkMap(spec, value, path, ctx, top) {
  if (!isMapping(value)) {
    ctx.diagnostics.push(
      issue("wrong-field-type", path, `\`${path}\` must be a mapping.`),
    );
    return undefined;
  }
  const entries = Object.entries(value);
  if (entries.length > spec.maxKeys) {
    ctx.diagnostics.push(
      issue(
        "out-of-range",
        path,
        `\`${path}\` holds at most ${spec.maxKeys} keys.`,
      ),
    );
    return undefined;
  }
  const pattern = new RegExp(spec.keyPattern);
  const out = {};
  for (const [key, item] of entries) {
    const at = join(path, key);
    if (!pattern.test(key)) {
      ctx.diagnostics.push(
        issue(
          "not-in-enum",
          at,
          `\`${at}\` may hold lower-case letters, digits and hyphens.`,
        ),
      );
      continue;
    }
    if (item === null) continue;
    const checked = checkValue(spec.value, item, at, ctx, top);
    if (checked !== undefined) out[key] = checked;
  }
  return out;
}

function checkAttributes(value, path, ctx) {
  if (!isMapping(value)) {
    ctx.diagnostics.push(
      issue("wrong-field-type", path, `\`${path}\` must be a mapping.`),
    );
    return undefined;
  }
  const entries = Object.entries(value);
  if (entries.length > ATTRIBUTE_LIMITS.keys) {
    ctx.diagnostics.push(
      issue(
        "out-of-range",
        path,
        `\`${path}\` holds at most ${ATTRIBUTE_LIMITS.keys} keys.`,
      ),
    );
    return undefined;
  }
  const out = {};
  const scalar = (item, at) => {
    if (typeof item === "number" || typeof item === "boolean") return true;
    if (typeof item === "string") {
      if (characters(item) <= ATTRIBUTE_LIMITS.text) return true;
      ctx.diagnostics.push(
        issue(
          "out-of-range",
          at,
          `\`${at}\` holds at most ${ATTRIBUTE_LIMITS.text} characters.`,
        ),
      );
      return false;
    }
    ctx.diagnostics.push(
      issue(
        "wrong-field-type",
        at,
        `\`${at}\` must be text, a number, true or false.`,
      ),
    );
    return false;
  };
  for (const [key, item] of entries) {
    const at = join(path, key);
    if (!ATTRIBUTE_KEY.test(key)) {
      ctx.diagnostics.push(
        issue(
          "not-in-enum",
          at,
          `\`${at}\` may hold lower-case letters, digits and hyphens.`,
        ),
      );
      continue;
    }
    if (Array.isArray(item)) {
      if (item.length > ATTRIBUTE_LIMITS.items) {
        ctx.diagnostics.push(
          issue(
            "out-of-range",
            at,
            `\`${at}\` holds at most ${ATTRIBUTE_LIMITS.items} items.`,
          ),
        );
        continue;
      }
      const ok = item.map((element, index) =>
        scalar(element, `${at}[${index}]`),
      );
      if (ok.every(Boolean)) out[key] = item;
      continue;
    }
    if (isMapping(item) || item === null) {
      ctx.diagnostics.push(
        issue(
          "wrong-field-type",
          at,
          `\`${at}\` must be text, a number, true or false, or a list of them.`,
        ),
      );
      continue;
    }
    if (scalar(item, at)) out[key] = item;
  }
  return out;
}

function isDate(text) {
  const match = DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function valueAt(root, dotted) {
  let value = root;
  for (const key of dotted.split(".")) {
    if (!isMapping(value)) return null;
    value = value[key];
  }
  return typeof value === "string" ? value : null;
}

/**
 * The YAML path of the first repeated mapping key, or null when the text has
 * any other YAML problem (or none). Only called after safeYaml refused the
 * text without exceeding its read limits, so the parse is bounded; the walk
 * keeps safeYaml's node and depth limits.
 */
function duplicateKeyPath(text) {
  let doc;
  try {
    doc = parseDocument(text, {
      uniqueKeys: false,
      maxAliasCount: 0,
      prettyErrors: false,
      strict: true,
    });
  } catch {
    return null;
  }
  if (doc.errors.length) return null;
  let nodes = 0;
  function find(node, path, depth) {
    if (++nodes > 25000 || depth > 48) return null;
    if (isMap(node)) {
      const seen = new Set();
      for (const pair of node.items) {
        if (!isPair(pair) || !isScalar(pair.key)) return null;
        const key = String(pair.key.value);
        const at = join(path, key);
        if (seen.has(key)) return at;
        seen.add(key);
        const found = find(pair.value, at, depth + 1);
        if (found !== null) return found;
      }
      return null;
    }
    if (isSeq(node)) {
      for (let index = 0; index < node.items.length; index++) {
        const found = find(node.items[index], `${path}[${index}]`, depth + 1);
        if (found !== null) return found;
      }
    }
    return null;
  }
  return find(doc.contents, "", 0);
}
