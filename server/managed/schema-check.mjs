/**
 * A small JSON Schema (2020-12) interpreter for the manifests Atlas validates itself (DG-222's
 * story-template manifest, DG-320's theme and document design): no Node APIs, no I/O, and it
 * never throws on user input. It implements exactly `SCHEMA_KEYWORDS` of story-template.mjs
 * (tests hold every schema that uses it to that list and to ajv on the same manifests), and
 * resolves only local `#/$defs/<name>` references of the schema it was made for.
 *
 * `createSchemaCheck(root, code)` returns `check(value, node = root, path = "", out = [])`,
 * which appends `{ code, severity: "error", keyword, path, message }` diagnostics to `out`
 * (`path` a JSON pointer into the value) and returns `out`.
 */

export const pointer = (path, key) =>
  `${path}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`;
export const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const regexes = new Map();
const regex = (source) => {
  if (!regexes.has(source)) regexes.set(source, new RegExp(source, "u"));
  return regexes.get(source);
};
export const describeValue = (value) =>
  value === undefined ? "none" : (JSON.stringify(value)?.slice(0, 60) ?? "");
export function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function createSchemaCheck(root, code) {
  function resolveRef(ref) {
    const name = ref.replace(/^#\/\$defs\//, "");
    return root.$defs[name];
  }
  function typeMatches(value, type) {
    switch (type) {
      case "object":
        return isObject(value);
      case "array":
        return Array.isArray(value);
      case "string":
        return typeof value === "string";
      case "integer":
        return Number.isInteger(value);
      case "number":
        return typeof value === "number" && Number.isFinite(value);
      case "boolean":
        return typeof value === "boolean";
      case "null":
        return value === null;
      default:
        return false;
    }
  }

  /** Appends the schema problems of `value` at `path` to `out`. */
  function checkNode(value, node, path, out) {
    if (node.$ref) return checkNode(value, resolveRef(node.$ref), path, out);
    const fail = (keyword, message, at = path) =>
      out.push({
        code,
        severity: "error",
        keyword,
        path: at,
        message,
      });
    if ("const" in node && !same(value, node.const))
      return fail("const", `Must be ${describeValue(node.const)}.`);
    if (node.enum && !node.enum.some((option) => same(option, value)))
      return fail(
        "enum",
        `${describeValue(value)} is not one of ${node.enum.join(", ")}.`,
      );
    if (node.type) {
      const types = Array.isArray(node.type) ? node.type : [node.type];
      if (!types.some((type) => typeMatches(value, type)))
        return fail("type", `Must be ${types.join(" or ")}.`);
    }
    if (node.anyOf) {
      const attempts = node.anyOf.map((branch) => {
        const problems = [];
        checkNode(value, branch, path, problems);
        return problems;
      });
      if (!attempts.some((problems) => problems.length === 0))
        out.push(...attempts[0]);
    }
    if (node.oneOf) {
      const attempts = node.oneOf.map((branch) => {
        const problems = [];
        checkNode(value, branch, path, problems);
        return problems;
      });
      const passed = attempts.filter(
        (problems) => problems.length === 0,
      ).length;
      if (passed !== 1) {
        // The branch the value's own `type` names explains the failure best.
        const named = node.oneOf.findIndex((branch) => {
          const own = (branch.$ref ? resolveRef(branch.$ref) : branch)
            .properties?.type;
          return (
            isObject(value) &&
            own &&
            ("const" in own
              ? own.const === value.type
              : own.enum?.includes(value.type))
          );
        });
        if (passed === 0 && named !== -1) out.push(...attempts[named]);
        else
          fail(
            "oneOf",
            passed === 0
              ? `${describeValue(value)} matches none of the allowed forms.`
              : `${describeValue(value)} matches more than one form.`,
          );
      }
    }
    if (typeof value === "string") {
      const length = [...value].length;
      if (node.minLength !== undefined && length < node.minLength)
        fail("minLength", `Must be at least ${node.minLength} characters.`);
      if (node.maxLength !== undefined && length > node.maxLength)
        fail("maxLength", `Must be at most ${node.maxLength} characters.`);
      if (node.pattern !== undefined && !regex(node.pattern).test(value))
        fail(
          "pattern",
          `${describeValue(value)} does not match ${node.pattern}.`,
        );
    }
    if (typeof value === "number") {
      if (node.minimum !== undefined && value < node.minimum)
        fail("minimum", `Must be at least ${node.minimum}.`);
      if (node.maximum !== undefined && value > node.maximum)
        fail("maximum", `Must be at most ${node.maximum}.`);
    }
    if (Array.isArray(value)) {
      if (node.minItems !== undefined && value.length < node.minItems)
        fail("minItems", `Needs at least ${node.minItems} entries.`);
      if (node.maxItems !== undefined && value.length > node.maxItems)
        fail("maxItems", `Takes at most ${node.maxItems} entries.`);
      if (node.uniqueItems) {
        const seen = new Set();
        value.forEach((item, index) => {
          const key = JSON.stringify(item);
          if (seen.has(key))
            fail(
              "uniqueItems",
              `${describeValue(item)} is listed twice.`,
              pointer(path, index),
            );
          seen.add(key);
        });
      }
      if (node.items)
        value.forEach((item, index) =>
          checkNode(item, node.items, pointer(path, index), out),
        );
    }
    if (isObject(value)) {
      const keys = Object.keys(value);
      if (node.minProperties !== undefined && keys.length < node.minProperties)
        fail("minProperties", `Needs at least ${node.minProperties} entries.`);
      if (node.maxProperties !== undefined && keys.length > node.maxProperties)
        fail("maxProperties", `Takes at most ${node.maxProperties} entries.`);
      for (const name of node.required ?? [])
        if (!Object.hasOwn(value, name))
          fail("required", `${name} is required.`, pointer(path, name));
      for (const key of keys) {
        const at = pointer(path, key);
        if (node.propertyNames) {
          const problems = [];
          checkNode(key, node.propertyNames, at, problems);
          if (problems.length) {
            fail(
              "propertyNames",
              `${describeValue(key)} is not a valid name.`,
              at,
            );
            continue;
          }
        }
        if (node.properties && Object.hasOwn(node.properties, key))
          checkNode(value[key], node.properties[key], at, out);
        else if (node.additionalProperties === false)
          fail("additionalProperties", `${key} is not a known field.`, at);
        else if (isObject(node.additionalProperties))
          checkNode(value[key], node.additionalProperties, at, out);
      }
    }
  }

  return (value, node = root, path = "", out = []) => {
    checkNode(value, node, path, out);
    return out;
  };
}
