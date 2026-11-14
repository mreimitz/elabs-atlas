/** Evaluator for the fixed trusted build schema's small draft-07 subset.
 * Not a general schema API: callers cannot supply schemas or executable validators.
 * Cross-checked against Ajv in authoring contract tests.
 */
import { BUILD_SCHEMA } from "./contract.mjs";
export function schemaDiagnostics(value) {
  const check = (schema, data, path) => {
    if (schema.$ref) return check(BUILD_SCHEMA.definitions.part, data, path);
    const fail = (message) => [{ code: "schema-invalid", path, message }];
    if (schema.oneOf) {
      const branches = schema.oneOf.map((s) => check(s, data, path));
      if (branches.filter((e) => e.length === 0).length === 1) return [];
      return branches.sort((a, b) => a.length - b.length)[0].length
        ? branches.sort((a, b) => a.length - b.length)[0]
        : fail("Input must match exactly one part form.");
    }
    if (Object.hasOwn(schema, "const") && data !== schema.const)
      return fail(`Supported value: ${schema.const}.`);
    if (schema.enum && !schema.enum.includes(data))
      return fail(`Supported values: ${schema.enum.join(", ")}.`);
    const type = Array.isArray(data)
      ? "array"
      : data === null
        ? "null"
        : typeof data;
    if (schema.type && type !== schema.type)
      return fail(`Must be ${schema.type}.`);
    if (type === "object" && schema.properties) {
      const errors = [];
      for (const k of schema.required ?? [])
        if (!Object.hasOwn(data, k)) errors.push(...checkMissing(path, k));
      for (const k of Object.keys(data)) {
        const childPath = `${path}/${k.replace(/~/g, "~0").replace(/\//g, "~1")}`;
        if (!Object.hasOwn(schema.properties, k))
          errors.push({
            code: "schema-invalid",
            path: childPath,
            message: "Unknown input property.",
          });
        else errors.push(...check(schema.properties[k], data[k], childPath));
        if (errors.length >= 12) break;
      }
      return errors.slice(0, 12);
    }
    if (type === "array" && schema.items) {
      if (data.length < schema.minItems || data.length > schema.maxItems)
        return fail(
          `Array length must be ${schema.minItems}..${schema.maxItems}.`,
        );
      return data
        .flatMap((item, i) => check(schema.items, item, `${path}/${i}`))
        .slice(0, 12);
    }
    if (type === "string") {
      const length = [...data].length;
      if (length < schema.minLength || length > schema.maxLength)
        return fail(
          `Text length must be ${schema.minLength}..${schema.maxLength}.`,
        );
      if (schema.pattern && !new RegExp(schema.pattern, "u").test(data))
        return fail("Text does not match the permitted format.");
    }
    if (type === "number") {
      if (
        !Number.isFinite(data) ||
        data < schema.minimum ||
        data > schema.maximum
      )
        return fail(`Number must be ${schema.minimum}..${schema.maximum}.`);
      if (schema.multipleOf && !Number.isInteger(data / schema.multipleOf))
        return fail(`Number must be a multiple of ${schema.multipleOf}.`);
    }
    return [];
  };
  return check(BUILD_SCHEMA, value, "");
}
const checkMissing = (path, key) => [
  {
    code: "schema-invalid",
    path: `${path}/${key}`,
    message: "Required property is missing.",
  },
];
