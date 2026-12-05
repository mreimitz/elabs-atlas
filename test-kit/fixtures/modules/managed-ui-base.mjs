// The managed UI fixtures' shared ids and bodies (kit-internal): the deterministic ids, the three
// principals, a folder and a diagram text that the hosted UI response fixtures build on. One
// counter serves every builder, so scripts/tests/helpers/managed-ui-fixtures.mjs re-exports these
// (its bodies and this module's draw from the same sequence) and the kit's
// `fixtureModule("managed-ui-collab")` (managed-ui-collab.mjs) imports them, in a source checkout
// and in the builder image alike.

let counter = 0;
/** A deterministic, valid lowercase v4-shaped UUID. */
export function uuid(n = ++counter) {
  const hex = n.toString(16).padStart(12, "0");
  return `00000000-0000-4000-8000-${hex}`;
}

export const SUBJECT = uuid(9001);
export const TENANT = uuid(9002);
export const OTHER = uuid(9003);

export function folder(overrides = {}) {
  return {
    id: uuid(),
    parentId: null,
    name: "Team folder",
    accessMode: "inherited",
    ownerIds: [OTHER],
    policyRevision: "3",
    ...overrides,
  };
}

export const YAML =
  'diagram: "1"\ntitle: "Payments"\nnodes:\n  - id: api\n    type: service\n';
