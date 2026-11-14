import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  ProjectionValidationError,
  validateManagedModel,
} from "../../server/managed/projections.mjs";
import {
  regroup,
  storedDiagnostics,
  versionCheck,
  versionStep,
} from "../../server/managed/story-templates.mjs";
import { TEMPLATE_EVENTS } from "../../server/managed/notification-services.mjs";

/**
 * DG-228 D3: the template inbox entries are InboxEntry values (the inbox validates every entry
 * against it and withholds what fails), the version step of an entry, and the per-slide grouping
 * of stored migration diagnostics.
 */
const schema = JSON.parse(
  await readFile(new URL("../../schema/managed-api.v1.json", import.meta.url)),
);
const ids = {
  entry: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
  story: "1b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b31",
  template: "2b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b32",
  publication: "3b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b33",
};
const published = {
  id: ids.entry,
  event: "template-published",
  createdAt: "2026-11-07T10:00:00.000Z",
  read: false,
  document: { documentId: ids.story, title: "Q4 pitch" },
  template: {
    kind: "story-template",
    documentId: ids.template,
    title: "House brand",
    name: "house-brand",
    version: "1.1.0",
    step: "minor",
    publicationId: ids.publication,
    publicationNumber: 2,
  },
};
const migration = {
  ...published,
  event: "template-migration",
  template: { ...published.template, version: "2.0.0", step: "major" },
  migration: { valid: false, diagnosticTotal: 3, slides: 2 },
};
const rejects = (name, value) =>
  assert.throws(
    () => validateManagedModel(name, value),
    ProjectionValidationError,
  );

test("the server writes exactly the template events the schema names", () => {
  const inbox = schema.components.schemas.InboxEntry;
  const template = schema.components.schemas.TemplateInboxEntry;
  assert.deepEqual([...TEMPLATE_EVENTS], template.properties.event.enum);
  for (const event of TEMPLATE_EVENTS)
    assert.ok(inbox.properties.event.enum.includes(event), event);
});

test("template entries are InboxEntry and TemplateInboxEntry values", () => {
  for (const entry of [published, migration]) {
    assert.deepEqual(validateManagedModel("InboxEntry", entry), entry);
    assert.deepEqual(validateManagedModel("TemplateInboxEntry", entry), entry);
  }
});

test("InboxEntry refuses a template entry outside its exact shape", () => {
  // template-published carries no migration; template-migration needs one.
  rejects("InboxEntry", { ...published, migration: migration.migration });
  const { migration: _dropped, ...bare } = migration;
  rejects("InboxEntry", bare);
  // Both name the story and the template.
  const { template: _t, ...noTemplate } = published;
  rejects("InboxEntry", noTemplate);
  const { document: _d, ...noDocument } = published;
  rejects("InboxEntry", noDocument);
  // No field of another event, and no unknown template field.
  rejects("InboxEntry", { ...published, proposalId: ids.publication });
  rejects("InboxEntry", { ...published, actor: { id: ids.story } });
  rejects("InboxEntry", {
    ...published,
    template: { ...published.template, pinned: true },
  });
  rejects("InboxEntry", {
    ...published,
    template: { ...published.template, step: "none" },
  });
  rejects("InboxEntry", {
    ...migration,
    migration: { ...migration.migration, slides: 101 },
  });
  rejects("InboxEntry", {
    ...migration,
    migration: { ...migration.migration, outcome: "moved" },
  });
  for (const outcome of ["follows", "stays"]) {
    const entry = {
      ...migration,
      migration: { ...migration.migration, outcome },
    };
    assert.deepEqual(validateManagedModel("InboxEntry", entry), entry);
  }
});

test("other inbox events refuse the template fields", () => {
  for (const branch of schema.components.schemas.InboxEntry.oneOf) {
    const event = branch.properties.event;
    const names = event.enum ?? [event.const];
    if (names.some((name) => TEMPLATE_EVENTS.includes(name))) continue;
    assert.equal(branch.properties.template, false, names.join());
    assert.equal(branch.properties.migration, false, names.join());
  }
});

test("versionStep names the step from one version to a greater one", () => {
  assert.equal(versionStep("1.0.0", "1.0.1"), "patch");
  assert.equal(versionStep("1.0.0", "1.1.0"), "minor");
  assert.equal(versionStep("1.4.2", "2.0.0"), "major");
  assert.equal(versionStep("1.0.0", "1.0.0"), null);
  assert.equal(versionStep("1.1.0", "1.0.9"), null);
});

test("stored diagnostics are grouped under their slide, in slide order, capped at 100", () => {
  const text =
    "---\ntemplate: house-brand\ntitle: Q4\n---\n\n--- {#s-a layout=section}\n# A\n\n--- {#s-b layout=section}\n# B\n";
  const at = (needle) => {
    const start = text.indexOf(needle);
    return [start, start + needle.length];
  };
  const issue = (range, code = "unknown-layout") => ({
    severity: "error",
    stage: "validate",
    code,
    range,
    message: "Layout section is not in the template.",
  });
  // Given out of order: s-b first, then the front matter, then s-a.
  const issues = [
    issue(at("{#s-b")),
    issue(at("template: house-brand")),
    issue(at("{#s-a")),
    issue(at("# B")),
  ];
  const { total, stored } = storedDiagnostics(text, issues);
  assert.equal(total, 4);
  assert.deepEqual(
    stored.map((d) => d.slide),
    [null, "s-a", "s-b", "s-b"],
  );
  for (const d of stored) assert.equal("message" in d, true);
  const groups = regroup(stored);
  assert.deepEqual(
    groups.map((g) => [g.slide, g.diagnostics.length]),
    [
      [null, 1],
      ["s-a", 1],
      ["s-b", 2],
    ],
  );
  for (const group of groups)
    for (const d of group.diagnostics) assert.equal("slide" in d, false);
  validateManagedModel("TemplateDiagnosticGroups", groups);

  const check = versionCheck(text, { valid: false, issues });
  assert.deepEqual(check, { valid: false, diagnosticTotal: 4, slides: groups });
  validateManagedModel("TemplateVersionCheck", check);

  // At most 100 stored, the total counts all.
  const many = Array.from({ length: 130 }, () => issue(at("# A")));
  const capped = storedDiagnostics(text, many);
  assert.equal(capped.total, 130);
  assert.equal(capped.stored.length, 100);
  validateManagedModel("TemplateDiagnosticGroups", regroup(capped.stored));
});

// Owner rule: no ids in user-facing text. The compiler's own messages name kinds, layouts and
// regions by their ids; a stored migration diagnostic (shown in the inbox migration detail and
// the template proposal review) keeps those ids only in its machine fields (`code`, `range`,
// `slide`) and says a plain sentence instead.
test("stored migration diagnostics carry no kind, layout or region id in their message", () => {
  const text =
    "---\nkind: customer-pitch\ntemplate: house-brand\ntitle: Q4\n---\n\n--- {#s-a layout=title-content}\n# A\n\n::: body\nText\n:::\n";
  const at = (needle) => {
    const start = text.indexOf(needle);
    return [start, start + needle.length];
  };
  const ids = ["customer-pitch", "title-content", "body", "house-brand"];
  const issues = [
    {
      severity: "error",
      stage: "validate",
      code: "L-001",
      range: at("kind: customer-pitch"),
      message: "Kind customer-pitch was removed.",
    },
    {
      severity: "error",
      stage: "validate",
      code: "L-003",
      range: at("::: body"),
      message: "Layout title-content has no region body.",
    },
    {
      severity: "warning",
      stage: "validate",
      range: at("# A"),
      message: "Template house-brand: layout title-content is crowded.",
    },
  ];
  const { stored } = storedDiagnostics(text, issues);
  assert.equal(stored.length, 3);
  for (const d of stored) {
    assert.equal(typeof d.message, "string");
    assert.ok(d.message.length > 0);
    for (const id of ids)
      assert.equal(d.message.includes(id), false, `${id} in "${d.message}"`);
  }
  // The machine fields keep what the message no longer says.
  assert.deepEqual(
    stored.map((d) => [d.slide, d.code ?? null, d.range]),
    [
      [null, "L-001", at("kind: customer-pitch")],
      ["s-a", "L-003", at("::: body")],
      ["s-a", null, at("# A")],
    ],
  );
  for (const group of regroup(stored))
    for (const d of group.diagnostics)
      for (const id of ids) assert.equal(d.message.includes(id), false);
});

// The sentence says what sort of entry the template change affects, by the compiler's code.
test("stored migration diagnostics say in plain words what the template change affects", () => {
  const text =
    "---\nkind: customer-pitch\ntemplate: house-brand\ntitle: Q4\n---\n\n--- {#s-a layout=title-content}\n# A\n";
  const at = (needle) => {
    const start = text.indexOf(needle);
    return [start, start + needle.length];
  };
  const { stored } = storedDiagnostics(text, [
    {
      severity: "error",
      stage: "validate",
      code: "L-002",
      range: at("layout=title-content"),
      message: "Layout title-content is not in the template.",
    },
    {
      severity: "warning",
      stage: "validate",
      range: at("# A"),
      message: "Layout title-content is crowded.",
    },
  ]);
  assert.deepEqual(
    stored.map((d) => [d.slide, d.code ?? null, d.message]),
    [
      [
        "s-a",
        "L-002",
        "A layout this story uses is no longer in the template.",
      ],
      ["s-a", null, "The selected content has a validation warning."],
    ],
  );
  validateManagedModel("TemplateDiagnosticGroups", regroup(stored));
});
