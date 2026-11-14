/**
 * DG-110 step 3: Publish component and the replacement review in hosted mode. The top bar shows
 * local mode's Draft/Published badge and Publish button for a hosted component document; Publish
 * saves, links, submits and (for an owner) approves with an Idempotency-Key; a republish first
 * saves the head with the current publication as its review base; the review is local mode's
 * list, grouped by document, every checkbox unchecked, with partial results as locally. Local
 * mode's control, review and replace body are unchanged. Static rendering and scripted clients.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  folder,
  managedSession,
  OTHER,
  revision,
  SUBJECT,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    origin: "http://x",
    replace(hash) {
      this.hash = hash;
    },
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

// Static rendering reads the client snapshot of `useSyncExternalStore` (as hosted-template-copy).
const SHIM = "/@hosted-component-publication-react-shim";
const plugins = [
  {
    name: "hosted-component-publication-react-shim",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/hosted-component-publication-entry.ts`,
    { root, configFile: false, logLevel: "error", plugins },
  )
).module;
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
};

const CATALOG = "catalog/aws/analytics/glue";
const DOC = uuid(501);
const HEAD = uuid(502);
const SAVED = uuid(503);
const PROPOSAL = uuid(504);
const P1 = uuid(505);
const P0 = uuid(506);
const PUBLIC = uuid(507);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const PERMISSIONS = {
  edit: true,
  readOnlyReason: null,
  history: true,
  submit: true,
  move: true,
  delete: true,
  copy: true,
  create: true,
};

function componentStatus(overrides = {}) {
  return {
    documentId: DOC,
    title: "Glue",
    componentState: "draft",
    hasPublished: false,
    catalogRef: CATALOG,
    headRevisionId: HEAD,
    publicationId: null,
    publishedRevisionId: null,
    publishedAt: null,
    ...overrides,
  };
}

/** A scripted `ManagedClient` that records every call in order. */
function fakeClient({
  document = documentBody({
    id: DOC,
    kind: "component",
    headRevisionId: HEAD,
  }),
  head = revision({ id: HEAD, documentId: DOC }),
  status = componentStatus(),
  approve = { allowed: true, reason: "allowed" },
  approveFailures = [],
  published = {},
} = {}) {
  const calls = [];
  const failures = [...approveFailures];
  const client = {
    async getComponentStatus(id) {
      calls.push(["getComponentStatus", id]);
      return { value: status, etag: '"d1"' };
    },
    async linkComponentCatalog(id, etag, input) {
      calls.push(["linkComponentCatalog", id, etag, input]);
      return {
        value: { ...status, catalogRef: input.catalogRef },
        etag: '"d2"',
      };
    },
    async getDocument(id) {
      calls.push(["getDocument", id]);
      return { value: document, etag: '"d1"' };
    },
    async getRevision(id, revisionId) {
      calls.push(["getRevision", id, revisionId]);
      return head;
    },
    async getPublishedDocument(id) {
      calls.push(["getPublishedDocument", id]);
      if (!Object.hasOwn(published, id))
        throw new ui.ManagedApiError(404, "not-found", "Not found.");
      return { document: { id, publicationId: published[id] } };
    },
    async saveRevision(id, input, etag) {
      calls.push(["saveRevision", id, input, etag]);
      return {
        value: revision({
          id: SAVED,
          documentId: id,
          parentRevisionId: input.expectedRevisionId,
          yaml: input.yaml,
          reviewBasePublicationId: Object.hasOwn(
            input,
            "reviewBasePublicationId",
          )
            ? input.reviewBasePublicationId
            : head.reviewBasePublicationId,
        }),
        etag: '"d3"',
      };
    },
    async submitProposal(input) {
      calls.push(["submitProposal", input]);
      return {
        id: PROPOSAL,
        authorId: SUBJECT,
        status: "submitted",
        createdAt: "2026-10-10T10:00:00.000Z",
        decisionActorId: null,
        decisionAt: null,
        ...input,
      };
    },
    async getReview(id) {
      calls.push(["getReview", id]);
      return {
        value: { access: { capabilities: { "publication.approve": approve } } },
        etag: '"p1"',
      };
    },
    async approveProposal(id, input, etag, key) {
      calls.push(["approveProposal", id, input, etag, key]);
      const failure = failures.shift();
      if (failure) throw failure;
      return { value: { id: P1, number: 1 }, etag: '"p2"' };
    },
  };
  return { client, calls };
}

const names = (calls) => calls.map(([name]) => name);
const settled = async () => true;

// ── Rendering ──────────────────────────────────────────────────────────────────────────────

function hosted({
  document = documentBody({ id: DOC, kind: "component" }),
  permissions = PERMISSIONS,
  session = managedSession(),
} = {}) {
  const path = ui.managedPath(document.id);
  ui.managedDocumentActions.show({
    path,
    document,
    head: revision({ id: document.headRevisionId, documentId: document.id }),
    permissions,
    settled: true,
  });
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: session },
      h(ui.HostedComponentPublication, { path }),
    ),
  );
}

function local(path = "components/glue.yaml") {
  ui.workspaceStore.set({
    current: { path, mtime: 1 },
    dirty: false,
    savedAt: null,
  });
  return renderToStaticMarkup(h(ui.ComponentPublicationControls));
}

test("a hosted component document shows local mode's badge and Publish component… button", () => {
  const markup = hosted();
  assert.match(markup, />Draft</);
  assert.match(markup, /aria-label="Publish component"/);
  assert.match(markup, /<\/svg>Publish component…<\/button>/);
  // The same component: the owner's hosted markup is local mode's markup.
  assert.equal(markup, local());
});

test("someone who cannot approve sees the hosted Propose changes words", () => {
  const markup = hosted({
    document: documentBody({ id: DOC, kind: "component", ownerId: OTHER }),
  });
  assert.match(markup, />Draft</);
  assert.match(
    markup,
    new RegExp(`aria-label="${ui.PROPOSAL_LABELS.submitTitle}"`),
  );
  assert.ok(markup.includes(`</svg>${ui.PROPOSAL_LABELS.submit}</button>`));
  assert.ok(!markup.includes('aria-label="Publish component"'));
  assert.equal(ui.SUBMIT_ONLY_LABELS.action, ui.PROPOSAL_LABELS.send);
});

test("a reader sees the badge only; a diagram shows neither", () => {
  const reader = hosted({ permissions: { ...PERMISSIONS, submit: false } });
  assert.match(reader, />Draft</);
  assert.ok(!reader.includes("<button"));
  assert.equal(
    hosted({ document: documentBody({ id: DOC, kind: "diagram" }) }),
    "",
  );
});

test("an owner of the document's folder or a folder above it approves", () => {
  const session = managedSession();
  const top = folder({ ownerIds: [SUBJECT] });
  const child = folder({ parentId: top.id, ownerIds: [OTHER] });
  const document = { ownerId: OTHER, folderId: child.id };
  assert.equal(ui.mayApprove(session, document, [top, child]), true);
  assert.equal(ui.mayApprove(session, document, [child]), false);
  assert.equal(
    ui.mayApprove(session, { ownerId: SUBJECT, folderId: child.id }, []),
    true,
  );
  assert.equal(ui.mayApprove(null, document, [top, child]), false);
});

// ── Publish ────────────────────────────────────────────────────────────────────────────────

test("Publish submits the head, then approves it with a fresh Idempotency-Key", async () => {
  const { client, calls } = fakeClient();
  const result = await ui.publishHostedComponent({
    client,
    documentId: DOC,
    catalogRef: CATALOG,
    me: SUBJECT,
    approve: true,
    settle: settled,
  });
  assert.equal(result.kind, "published");
  assert.deepEqual(names(calls), [
    "getComponentStatus",
    "getDocument",
    "getRevision",
    "submitProposal",
    "getReview",
    "approveProposal",
    "getComponentStatus",
  ]);
  assert.deepEqual(calls[3][1], {
    targetDocumentId: DOC,
    submittedDocumentId: DOC,
    submittedRevisionId: HEAD,
    expectedPublicationId: null,
    summary: "",
  });
  const [, id, input, etag, key] = calls[5];
  assert.equal(id, PROPOSAL);
  assert.deepEqual(input, {
    expectedPublicationId: null,
    submittedRevisionId: HEAD,
    comment: "",
  });
  assert.equal(etag, '"p1"');
  assert.match(key, UUID);
});

test("a republish first saves the head with the current publication as its review base", async () => {
  const { client, calls } = fakeClient({
    document: documentBody({
      id: DOC,
      kind: "component",
      headRevisionId: HEAD,
      publicationId: P1,
    }),
    head: revision({ id: HEAD, documentId: DOC, reviewBasePublicationId: P0 }),
    status: componentStatus({
      componentState: "published",
      hasPublished: true,
      publicationId: P1,
    }),
  });
  await ui.publishHostedComponent({
    client,
    documentId: DOC,
    catalogRef: CATALOG,
    me: SUBJECT,
    approve: true,
    settle: settled,
  });
  const save = calls.find(([name]) => name === "saveRevision");
  assert.ok(save, "the reconciled revision is saved first");
  assert.equal(save[1], DOC);
  assert.equal(save[2].expectedRevisionId, HEAD);
  assert.equal(save[2].reviewBasePublicationId, P1);
  assert.equal(save[2].yaml, revision().yaml);
  assert.equal(save[3], '"d1"');
  const submit = calls.find(([name]) => name === "submitProposal")[1];
  assert.equal(submit.submittedRevisionId, SAVED);
  assert.equal(submit.expectedPublicationId, P1);
  assert.ok(
    names(calls).indexOf("saveRevision") <
      names(calls).indexOf("submitProposal"),
  );
  const approve = calls.find(([name]) => name === "approveProposal");
  assert.equal(approve[2].expectedPublicationId, P1);
  assert.equal(approve[2].submittedRevisionId, SAVED);
});

test("an original published into Public proposes to the Public document, based on its publication", async () => {
  // DG-128: the original's own publication stays null; its proposals target the Public
  // document (`publishedAs`), reviewed against that document's current publication.
  const original = documentBody({
    id: DOC,
    kind: "component",
    headRevisionId: HEAD,
    publicationId: null,
    publishedAs: PUBLIC,
  });
  for (const headBase of [null, P0]) {
    const { client, calls } = fakeClient({
      document: original,
      head: revision({
        id: HEAD,
        documentId: DOC,
        reviewBasePublicationId: headBase,
      }),
      published: { [PUBLIC]: P1 },
      approve: { allowed: false, reason: "forbidden" },
    });
    const result = await ui.publishHostedComponent({
      client,
      documentId: DOC,
      catalogRef: CATALOG,
      me: SUBJECT,
      approve: true,
      settle: settled,
    });
    assert.deepEqual(result, { kind: "submitted", proposalId: PROPOSAL });
    assert.deepEqual(
      calls.find(([name]) => name === "getPublishedDocument"),
      ["getPublishedDocument", PUBLIC],
    );
    const save = calls.find(([name]) => name === "saveRevision");
    assert.ok(save, "the head is saved again on the Public publication");
    assert.equal(save[2].reviewBasePublicationId, P1);
    const submit = calls.find(([name]) => name === "submitProposal")[1];
    assert.equal(submit.targetDocumentId, PUBLIC);
    assert.equal(submit.submittedDocumentId, DOC);
    assert.equal(submit.submittedRevisionId, SAVED);
    assert.equal(submit.expectedPublicationId, P1);
  }
  // A head the editor already based on that publication is proposed as it is.
  const { client, calls } = fakeClient({
    document: original,
    head: revision({ id: HEAD, documentId: DOC, reviewBasePublicationId: P1 }),
    published: { [PUBLIC]: P1 },
    approve: { allowed: false, reason: "forbidden" },
  });
  await ui.publishHostedComponent({
    client,
    documentId: DOC,
    catalogRef: CATALOG,
    me: SUBJECT,
    approve: true,
    settle: settled,
  });
  assert.ok(!names(calls).includes("saveRevision"));
  const submit = calls.find(([name]) => name === "submitProposal")[1];
  assert.equal(submit.targetDocumentId, PUBLIC);
  assert.equal(submit.submittedRevisionId, HEAD);
  assert.equal(submit.expectedPublicationId, P1);
});

test("a head someone else saved is saved again as the person's own, base unchanged", async () => {
  const { client, calls } = fakeClient({
    head: revision({ id: HEAD, documentId: DOC, actorId: OTHER }),
  });
  await ui.publishHostedComponent({
    client,
    documentId: DOC,
    catalogRef: CATALOG,
    me: SUBJECT,
    approve: true,
    settle: settled,
  });
  const save = calls.find(([name]) => name === "saveRevision");
  assert.ok(save);
  assert.ok(!Object.hasOwn(save[2], "reviewBasePublicationId"));
});

test("a changed catalog reference is linked under the document ETag first", async () => {
  const { client, calls } = fakeClient({
    status: componentStatus({ catalogRef: null }),
  });
  await ui.publishHostedComponent({
    client,
    documentId: DOC,
    catalogRef: CATALOG,
    me: SUBJECT,
    approve: true,
    settle: settled,
  });
  assert.deepEqual(calls[1], [
    "linkComponentCatalog",
    DOC,
    '"d1"',
    { expectedRevisionId: HEAD, catalogRef: CATALOG },
  ]);
});

test("submit-only and a refused approval leave a submitted proposal", async () => {
  const only = fakeClient();
  const submitted = await ui.publishHostedComponent({
    client: only.client,
    documentId: DOC,
    catalogRef: CATALOG,
    me: SUBJECT,
    approve: false,
    settle: settled,
  });
  assert.deepEqual(submitted, { kind: "submitted", proposalId: PROPOSAL });
  assert.ok(!names(only.calls).includes("getReview"));
  assert.ok(!names(only.calls).includes("approveProposal"));

  const refused = fakeClient({
    approve: { allowed: false, reason: "forbidden" },
  });
  const result = await ui.publishHostedComponent({
    client: refused.client,
    documentId: DOC,
    catalogRef: CATALOG,
    me: SUBJECT,
    approve: true,
    settle: settled,
  });
  assert.equal(result.kind, "submitted");
  assert.ok(!names(refused.calls).includes("approveProposal"));
});

test("unsaved edits stop Publish before any request", async () => {
  const { client, calls } = fakeClient();
  await assert.rejects(
    ui.publishHostedComponent({
      client,
      documentId: DOC,
      catalogRef: CATALOG,
      me: SUBJECT,
      approve: true,
      settle: async () => false,
    }),
    new RegExp(ui.SAVE_FIRST),
  );
  assert.equal(calls.length, 0);
});

test("a dropped approval retries once with the same key", async () => {
  const { client, calls } = fakeClient({
    approveFailures: [
      new ui.ManagedApiError(0, "network", "Atlas could not reach the server."),
    ],
  });
  await ui.publishHostedComponent({
    client,
    documentId: DOC,
    catalogRef: CATALOG,
    me: SUBJECT,
    approve: true,
    settle: settled,
  });
  const approvals = calls.filter(([name]) => name === "approveProposal");
  assert.equal(approvals.length, 2);
  assert.equal(approvals[0][4], approvals[1][4]);
});

test("errors show the server's message, which names an unpublished dependency", () => {
  const named =
    "Publish ws/00000000-0000-4000-8000-000000000777 first: it has no publication.";
  assert.equal(
    ui.hostedErrorText(new ui.ManagedApiError(409, "conflict", named)),
    named,
  );
  assert.equal(
    ui.hostedErrorText(new ui.ManagedApiError(403, "forbidden", "Forbidden.")),
    "You do not have permission to do this.",
  );
});

// ── Replacement review ─────────────────────────────────────────────────────────────────────

const A = uuid(601);
const B = uuid(602);
const RA = uuid(603);
const RB = uuid(604);
const REVIEW = {
  componentDocumentId: DOC,
  publicationId: P1,
  publishedAt: "2026-10-10T10:00:00.000Z",
  source: CATALOG,
  reference: `ws/${DOC}`,
  documents: [
    {
      documentId: A,
      title: "Data platform",
      kind: "diagram",
      revisionId: RA,
      occurrences: [
        { key: "k1", id: "etl", title: "ETL", ref: CATALOG, blocked: null },
        { key: "k2", id: "jobs", title: "Jobs", ref: CATALOG, blocked: null },
      ],
    },
    {
      documentId: B,
      title: "Lakehouse",
      kind: "component",
      revisionId: RB,
      occurrences: [
        {
          key: "k3",
          id: "glue",
          title: "Glue",
          ref: CATALOG,
          blocked: "Anchored references require a manual edit.",
        },
      ],
    },
  ],
  problems: [],
  complete: true,
  nextCursor: null,
};

test("the review groups occurrences by document and starts with every box unchecked", () => {
  const model = ui.hostedReview({}, DOC, REVIEW);
  const markup = renderToStaticMarkup(
    h(ui.ReplacementList, {
      review: model,
      selected: new Set(),
      busy: false,
      onToggle() {},
    }),
  );
  assert.equal(markup.match(/<fieldset/g)?.length, 2);
  assert.match(markup, /<legend[^>]*>Data platform<\/legend>/);
  assert.match(markup, /<legend[^>]*>Lakehouse<\/legend>/);
  assert.ok(markup.includes(`${CATALOG} → ws/${DOC}`));
  const boxes = markup.match(/role="checkbox"[^>]*/g) ?? [];
  assert.equal(boxes.length, 3);
  assert.ok(boxes.every((box) => box.includes('aria-checked="false"')));
  assert.equal(boxes.filter((box) => /disabled=""/.test(box)).length, 1);
  assert.ok(markup.includes("an existing release stays unchanged"));
  assert.ok(!markup.includes("could not be searched"));
  const partial = renderToStaticMarkup(
    h(ui.ReplacementList, {
      review: ui.hostedReview({}, DOC, { ...REVIEW, complete: false }),
      selected: new Set(),
      busy: false,
      onToggle() {},
    }),
  );
  assert.ok(partial.includes("Some files could not be searched."));
});

/** A scripted review client: `pages` answers in order; every request is recorded. */
function pagedClient(pages) {
  const requests = [];
  return {
    requests,
    async previewComponentReplacements(id, options = {}) {
      requests.push([id, options.cursor ?? null]);
      const next = pages.shift();
      if (next instanceof Error) throw next;
      return structuredClone(next);
    },
  };
}
const [DOC_A, DOC_B] = REVIEW.documents;
const pageOf = (documents, nextCursor, extra = {}) => ({
  ...REVIEW,
  documents,
  problems: [],
  complete: nextCursor === null,
  nextCursor,
  ...extra,
});

test("a hosted review loads every page and is complete only after the last", async () => {
  const problem = { documentId: B, title: "Lakehouse", error: "Pinned." };
  const client = pagedClient([
    pageOf([DOC_A], "c1"),
    pageOf([], "c2", { problems: [problem] }),
    pageOf([DOC_B], null),
  ]);
  const review = await ui.loadHostedReview(client, DOC);
  assert.deepEqual(client.requests, [
    [DOC, null],
    [DOC, "c1"],
    [DOC, "c2"],
  ]);
  assert.deepEqual(
    review.documents.map((d) => d.documentId),
    [A, B],
  );
  assert.deepEqual(review.problems, [problem]);
  assert.equal(review.complete, true);
  assert.equal(review.nextCursor, null);
  // The shared list shows the union; only the page's problem is "not searched".
  const markup = renderToStaticMarkup(
    h(ui.ReplacementList, {
      review: ui.hostedReview({}, DOC, review),
      selected: new Set(),
      busy: false,
      onToggle() {},
    }),
  );
  assert.equal(markup.match(/<fieldset/g)?.length, 2);
  assert.ok(
    markup.includes("Some files could not be searched: Lakehouse: Pinned."),
  );
});

test("a hosted review past its page cap is never presented as complete", async () => {
  const client = pagedClient([pageOf([DOC_A], "c1"), pageOf([], "c2")]);
  const review = await ui.loadHostedReview(client, DOC, undefined, 2);
  assert.equal(client.requests.length, 2);
  assert.equal(review.complete, false);
  const markup = renderToStaticMarkup(
    h(ui.ReplacementList, {
      review: ui.hostedReview({}, DOC, review),
      selected: new Set(),
      busy: false,
      onToggle() {},
    }),
  );
  assert.ok(markup.includes("Some files could not be searched."));
});

test("a refused review cursor starts the review again, at most twice", async () => {
  const refused = () =>
    new ui.ManagedApiError(400, "invalid-cursor", "The cursor is invalid.");
  const client = pagedClient([
    pageOf([DOC_A], "c1"),
    refused(),
    pageOf([DOC_A], "c3"),
    pageOf([DOC_B], null),
  ]);
  const review = await ui.loadHostedReview(client, DOC);
  assert.deepEqual(client.requests, [
    [DOC, null],
    [DOC, "c1"],
    [DOC, null],
    [DOC, "c3"],
  ]);
  assert.deepEqual(
    review.documents.map((d) => d.documentId),
    [A, B],
  );
  assert.equal(review.complete, true);
  // A page of another publication is never merged: it restarts as well.
  const republished = pagedClient([
    pageOf([DOC_A], "c1"),
    pageOf([DOC_B], null, { publicationId: uuid(506) }),
    pageOf([DOC_B], null, { publicationId: uuid(506) }),
  ]);
  const fresh = await ui.loadHostedReview(republished, DOC);
  assert.equal(fresh.publicationId, uuid(506));
  assert.deepEqual(
    fresh.documents.map((d) => d.documentId),
    [B],
  );
  const always = pagedClient([
    pageOf([], "c1"),
    refused(),
    pageOf([], "c1"),
    refused(),
    pageOf([], "c1"),
    refused(),
  ]);
  await assert.rejects(ui.loadHostedReview(always, DOC), {
    code: "invalid-cursor",
  });
  assert.equal(always.requests.length, 6);
});

test("a closed review stops loading pages", async () => {
  const controller = new AbortController();
  const client = pagedClient([pageOf([DOC_A], "c1"), pageOf([DOC_B], null)]);
  const first = client.previewComponentReplacements.bind(client);
  client.previewComponentReplacements = async (id, options) => {
    const page = await first(id, options);
    controller.abort();
    return page;
  };
  await assert.rejects(
    ui.loadHostedReview(client, DOC, controller.signal),
    (error) => error.name === "AbortError",
  );
  assert.equal(client.requests.length, 1);
});

test("replace sends only the selection and reports written and failed documents", async () => {
  const sent = [];
  const client = {
    async replaceComponentOccurrences(id, input) {
      sent.push([id, input]);
      return {
        written: [{ documentId: A, revisionId: uuid(), count: 2 }],
        failed: [
          {
            documentId: B,
            code: "conflict",
            error: "Request conflicts with current state.",
          },
        ],
      };
    },
  };
  const model = ui.hostedReview(client, DOC, REVIEW);
  const outcome = await model.replace([
    { file: A, keys: ["k1", "k2"] },
    { file: B, keys: ["k3"] },
  ]);
  assert.deepEqual(sent, [
    [
      DOC,
      {
        publicationId: P1,
        documents: [
          { documentId: A, revisionId: RA, keys: ["k1", "k2"] },
          { documentId: B, revisionId: RB, keys: ["k3"] },
        ],
      },
    ],
  ]);
  assert.deepEqual(ui.replaceSummary(outcome), {
    result: "Replaced 2 occurrence(s) in 1 file(s).",
    error: "Lakehouse: Request conflicts with current state.",
  });
});

// ── Local mode unchanged ───────────────────────────────────────────────────────────────────

test("local mode's control, review and replace body are unchanged", async () => {
  const markup = local();
  assert.match(markup, />Draft</);
  assert.match(markup, /aria-label="Publish component"/);
  assert.equal(local("diagrams/a.yaml"), "");
  const requests = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    requests.push([url, init?.method, JSON.parse(init?.body ?? "null")]);
    return new Response(
      JSON.stringify({
        written: [{ path: "diagrams/a.yaml", count: 1 }],
        failed: [{ path: "diagrams/b.yaml", error: "Stale revision." }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const model = ui.localReview("components/glue.yaml", {
      component: "components/glue.yaml",
      source: CATALOG,
      publishedAt: 1234,
      files: [
        {
          path: "diagrams/a.yaml",
          title: "A",
          revision: "r1",
          kind: "diagram",
          occurrences: [
            { key: "k1", id: "etl", title: "ETL", ref: CATALOG, blocked: null },
          ],
        },
      ],
      problems: [{ path: "diagrams/c.yaml", error: "Unreadable." }],
    });
    assert.equal(model.target, "ws/components/glue");
    assert.equal(model.files[0].detail, "diagrams/a.yaml");
    const list = renderToStaticMarkup(
      h(ui.ReplacementList, {
        review: model,
        selected: new Set(),
        busy: false,
        onToggle() {},
      }),
    );
    assert.ok(
      list.includes(
        "Some files could not be searched: diagrams/c.yaml: Unreadable.",
      ),
    );
    const outcome = await model.replace([
      { file: "diagrams/a.yaml", keys: ["k1"] },
    ]);
    assert.deepEqual(requests, [
      [
        "/api/workspace/components/replace",
        "POST",
        {
          path: "components/glue.yaml",
          publishedAt: 1234,
          files: [{ path: "diagrams/a.yaml", revision: "r1", keys: ["k1"] }],
        },
      ],
    ]);
    assert.deepEqual(ui.replaceSummary(outcome), {
      result: "Replaced 1 occurrence(s) in 1 file(s).",
      error: "diagrams/b.yaml: Stale revision.",
    });
  } finally {
    globalThis.fetch = previous;
  }
});
