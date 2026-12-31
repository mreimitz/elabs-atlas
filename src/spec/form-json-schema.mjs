/**
 * The published JSON Schema of a form source, version 1 (DG-590), as schema/form.v1.json. It is
 * the form of the table family's schema (table-json-schema.mjs) on its own, so the two files
 * cannot differ. It states the shape only; form-source.mjs is the gate and adds the rules.
 */
import tableSchema from "./table-json-schema.mjs";

const { form, key, label, ref } = tableSchema.$defs;

const schema = {
  $schema: tableSchema.$schema,
  $id: "https://atlas.invalid/schema/form.v1.json",
  title: "Atlas form (version 1)",
  description:
    "Questions taken from one table, the words around them, and what happens after sending. Rules that cross keys (a required question that is not asked, a question asked twice, a date that does not exist, columns of the table) are checked by the format's validator.",
  ...form,
  $defs: { key, label, ref },
};

export default Object.freeze(schema);
