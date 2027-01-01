/**
 * What a person reads when a story is refused or unfinished, mounted on its own: the approval's
 * refusal and its way on (F10), the proposal list's person (F12), the Validation tab's sentences
 * and way to the stop (F13, P8, P16), the phone's refused save (F11), a manifest read that did not
 * answer (P17) and the Public strip (P9). The hosted proof walks the same parts in the real app
 * (storyStudioWireWalk).
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "no-css",
  enforce: "pre",
  load(id) {
    if (id.split("?")[0].endsWith(".css")) return "";
  },
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());

const { CommentDecisionDialog, REVIEW_LABELS } = await server.ssrLoadModule(
  "/src/managed/reviews-view.tsx",
);
const { refusalDetail } = await server.ssrLoadModule("/src/managed/client.ts");
const { ProposalRow } = await server.ssrLoadModule(
  "/src/reviews/proposal-list.tsx",
);
const {
  AccessUnchecked,
  HOSTED_STUDIO_LABELS,
  HostedValidation,
  PhoneRefusal,
  readingWhilePending,
  useHeadManifest,
} = await server.ssrLoadModule("/src/managed/story-studio-extensions.tsx");
const { managedEditing } = await server.ssrLoadModule(
  "/src/managed/editing/use-managed-editing.ts",
);
const { PublicLiveStrip } = await server.ssrLoadModule(
  "/src/managed/public-edit-dialog.tsx",
);
const { PublishedProblems } = await server.ssrLoadModule(
  "/src/managed/markdown-document-workspace.tsx",
);
const { usePublishedProblems } = await server.ssrLoadModule(
  "/src/shell/edit-problems-store.ts",
);
const { managedPath } = await server.ssrLoadModule(
  "/src/state/managed-path.ts",
);
const { toast } = await server.ssrLoadModule("@elabs-ai/components-ui");

const DOC = "22222222-2222-4222-8222-222222222222";
const PATH = managedPath(DOC);
const SENTENCE = "Stop 3, “Pricing”: the content area is empty.";
const REFUSED = "Stop 2, “Long”: the title is 77 characters long.";

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const wait = (ms) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
const mount = async (element) => {
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  await act(async () => tree.render(element));
  await settle();
  return {
    host,
    close: async () => {
      await act(async () => tree.unmount());
      host.remove();
    },
  };
};
const click = (element) =>
  act(async () => {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
const slot = (name, within = document) =>
  within.querySelector(`[data-slot="${name}"]`);

const context = (opened = []) => ({
  path: PATH,
  model: { story: { sections: [] }, diagnostics: [] },
  open: (id) => opened.push(id),
});

function setRefusal(status) {
  const { store } = managedEditing();
  store.set({
    documentId: status ? DOC : null,
    status: status ?? { kind: "saved" },
  });
}
after(() => setRefusal(null));

test("an approval refused for its content shows why, cannot be sent again and offers the way on (F10)", async () => {
  const way = [];
  const view = await mount(
    h(CommentDecisionDialog, {
      text: {
        title: "Approve and publish?",
        description: "Readers see it at once.",
        confirm: "Approve and publish",
      },
      onOpenChange() {},
      run: async () => {
        throw new Error("refused");
      },
      refusal: () => ({
        message: `This story cannot be published. ${SENTENCE}`,
        stale: false,
        blocked: true,
      }),
      wayOn: { label: "Request changes…", run: () => way.push("asked") },
      onDone() {},
      onStale() {},
    }),
  );
  const confirm = slot("managed-decision-confirm");
  assert.equal(confirm.disabled, false, "before a refusal, confirm is open");
  assert.match(confirm.className, /\bbg-primary\b/);
  assert.equal(slot("managed-decision-way-on"), null);
  await click(confirm);
  await settle();
  const alert = slot("managed-decision-blocked");
  assert.ok(alert, "the refusal stands in an alert");
  // P12: the dialog's title says it cannot be published; the alert starts at what is wrong.
  assert.equal(alert.textContent, SENTENCE);
  assert.equal(slot("managed-decision-confirm").disabled, true);
  // Critic round 3, POLISH 1: the refused confirm steps back to an outline and the way on, the
  // one thing that can be done, carries the primary colour.
  assert.doesNotMatch(
    slot("managed-decision-confirm").className,
    /\bbg-primary\b/,
  );
  assert.match(
    slot("managed-decision-confirm").className,
    /\bborder-button-outline-border\b/,
  );
  assert.match(slot("managed-decision-way-on").className, /\bbg-primary\b/);
  const dialog = document.querySelector('[role="dialog"]');
  assert.match(dialog.textContent, new RegExp(REVIEW_LABELS.blockedTitle));
  assert.doesNotMatch(dialog.textContent, /Approve and publish\?/);
  await click(slot("managed-decision-way-on"));
  assert.deepEqual(way, ["asked"]);
  await view.close();
});

test("the way on from a refused approval shows the reviewer's note, editable, moves the radio to Request changes and sends what the dialog shows (N7)", async () => {
  const { ProposalDecisionBlock } = await server.ssrLoadModule(
    "/src/reviews/decision-block.tsx",
  );
  const { configureManaged, managedClient } = await server.ssrLoadModule(
    "/src/managed/store.ts",
  );
  const { ManagedApiError } = await server.ssrLoadModule(
    "/src/managed/client.ts",
  );
  const before = managedClient();
  const decided = [];
  configureManaged({
    client: {
      ...before,
      approveProposal: async () => {
        throw new ManagedApiError(422, "validation-failed", SENTENCE);
      },
      decideProposal: async (id, body) => {
        decided.push(body);
        return { value: {} };
      },
    },
  });
  const type = (element, value) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      ).set.call(element, value);
      element.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  const picked = () =>
    document
      .querySelector(
        '[data-slot="reviews-decision"] [role="radio"][data-state="checked"]',
      )
      ?.getAttribute("value");
  const done = [];
  const view = await mount(
    h(ProposalDecisionBlock, {
      review: {
        proposal: {
          id: "33333333-3333-4333-8333-333333333333",
          status: "submitted",
          baseStatus: "current",
          author: { id: "a", displayName: "Ada" },
          targetFolderPath: null,
          targetFolderId: null,
          expectedPublicationId: null,
          submittedRevisionId: "r",
        },
        access: { capabilities: {} },
      },
      etag: '"e"',
      subjectId: "b",
      openThreads: 0,
      onDone: () => done.push("done"),
      onStale() {},
    }),
  );
  try {
    assert.equal(picked(), "approve");
    await type(
      document.querySelector("#managed-decision-comment"),
      "Approved?",
    );
    const block = slot("reviews-decision");
    const action = [...block.querySelectorAll("button")].find((b) =>
      /^Approve and publish/.test(b.textContent),
    );
    await click(action);
    await settle();
    assert.equal(
      slot("managed-decision-note"),
      null,
      "the approval's confirmation only confirms",
    );
    await click(slot("managed-decision-confirm"));
    await settle();
    assert.ok(slot("managed-decision-blocked"), "the approval is refused");
    await click(slot("managed-decision-way-on"));
    await settle();
    const shown = slot("managed-decision-note");
    assert.ok(shown, "the dialog shows the note it will send");
    assert.equal(shown.value, "Approved?", "prefilled with what was typed");
    assert.equal(picked(), "request-changes", "the side form follows");
    await type(shown, "Fill the Pricing stop, please.");
    const showing = slot("managed-decision-note").value;
    await click(slot("managed-decision-confirm"));
    await settle();
    assert.deepEqual(decided, [
      { decision: "request-changes", comment: showing },
    ]);
    assert.deepEqual(done, ["done"]);
  } finally {
    configureManaged({ client: before });
    await view.close();
  }
});

test("an unfinished story's decision starts on Request changes, and another proposal starts on its own default (N8)", async () => {
  const { ProposalDecisionBlock } = await server.ssrLoadModule(
    "/src/reviews/decision-block.tsx",
  );
  const { UnfinishedSubmitWarning } = await server.ssrLoadModule(
    "/src/managed/proposals.tsx",
  );
  const reviewOf = (id, unfinished) => ({
    proposal: {
      id,
      status: "submitted",
      baseStatus: "current",
      author: { id: "a", displayName: "Ada" },
      targetFolderPath: null,
      targetFolderId: null,
      expectedPublicationId: null,
      submittedRevisionId: "r",
    },
    access: { capabilities: {} },
    ...(unfinished ? { unfinished } : {}),
  });
  const picked = () =>
    document
      .querySelector(
        '[data-slot="reviews-decision"] [role="radio"][data-state="checked"]',
      )
      ?.getAttribute("value");
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  const show = (review) =>
    act(async () =>
      tree.render(
        h(ProposalDecisionBlock, {
          review,
          etag: '"e"',
          subjectId: "b",
          openThreads: 0,
          onDone() {},
          onStale() {},
        }),
      ),
    );
  try {
    await show(reviewOf("44444444-4444-4444-8444-444444444444", [SENTENCE]));
    await settle();
    assert.equal(picked(), "request-changes", "an unfinished story");
    await show(reviewOf("55555555-5555-4555-8555-555555555555"));
    await settle();
    assert.equal(picked(), "approve", "a finished one starts on Approve");
    await show(reviewOf("44444444-4444-4444-8444-444444444444", [SENTENCE]));
    await settle();
    assert.equal(picked(), "request-changes", "and back again");
  } finally {
    await act(async () => tree.unmount());
    host.remove();
  }
  // The reviewer's warning is the submit warning, named for its place, the stop by its sentence.
  const markup = renderToStaticMarkup(
    h(UnfinishedSubmitWarning, {
      sentences: [SENTENCE],
      slot: "reviews-unfinished",
    }),
  );
  assert.match(markup, /data-slot="reviews-unfinished"/);
  assert.ok(markup.includes(SENTENCE));
  assert.match(
    markup,
    /\[&amp;&gt;svg\]:text-warning-text|\[&>svg\]:text-warning-text/,
  );
});

test("a refusal that is only its lead keeps it (P12)", () => {
  const only =
    "This story cannot be published: it would break stories that use its sections.";
  assert.equal(refusalDetail(only), only);
  assert.equal(
    refusalDetail(
      "This version cannot be published. Version 3 is out of date.",
    ),
    "Version 3 is out of date.",
  );
});

test("a refusal that may pass on retry leaves confirm open (F10)", async () => {
  const view = await mount(
    h(CommentDecisionDialog, {
      text: { title: "Approve?", description: "", confirm: "Approve" },
      onOpenChange() {},
      run: async () => {
        throw new Error("refused");
      },
      refusal: () => ({ message: "Try again.", stale: false }),
      onDone() {},
      onStale() {},
    }),
  );
  await click(slot("managed-decision-confirm"));
  await settle();
  assert.equal(slot("managed-decision-blocked"), null);
  assert.equal(slot("managed-decision-confirm").disabled, false);
  await view.close();
});

test("the proposal list's row shows the person's avatar beside their name (F12)", () => {
  const html = renderToStaticMarkup(
    h(ProposalRow, {
      current: false,
      proposal: {
        id: "p1",
        submittedTitle: "A story",
        status: "submitted",
        baseStatus: "current",
        author: { id: "u1", displayName: "Alex Admin" },
        createdAt: "2026-11-09T10:00:00Z",
        targetFolderId: null,
        summary: "",
      },
    }),
  );
  assert.match(html, /Alex Admin/);
  assert.match(html, />AA</, "the avatar's initials stand in the row");
});

test("Validation names each unfinished stop, gives the way to it and an icon, in the singular for one (F13, P8, P16)", async () => {
  const opened = [];
  const view = await mount(
    h(HostedValidation, {
      context: context(opened),
      restricted: new Set(),
      unfinished: [{ sentence: SENTENCE, sceneId: "s-price" }],
    }),
  );
  const alert = slot("studio-unfinished");
  assert.match(alert.textContent, /A stop needs content/);
  assert.match(alert.textContent, /Until it is filled/);
  assert.match(alert.textContent, /Stop 3, “Pricing”/);
  assert.ok(alert.querySelector("svg"), "the warning has its triangle");
  const open = slot("studio-open-problem", alert);
  assert.equal(open.textContent, HOSTED_STUDIO_LABELS.openStop);
  await click(open);
  assert.deepEqual(opened, ["s-price"]);
  await view.close();
  const two = await mount(
    h(HostedValidation, {
      context: context(),
      restricted: new Set(),
      unfinished: [
        { sentence: SENTENCE, sceneId: "a" },
        { sentence: "Stop 4, “End”: the content area is empty.", sceneId: "b" },
      ],
    }),
  );
  assert.match(
    slot("studio-unfinished").textContent,
    /Stops that need content/,
  );
  assert.match(slot("studio-unfinished").textContent, /Until these are filled/);
  await two.close();
});

test("Validation shows a refused save beside what is unfinished, each with the way to its stop (F13)", async () => {
  setRefusal({
    kind: "invalid",
    message: `${REFUSED} It saves again once that is fixed.`,
    problems: [{ message: REFUSED, sceneId: "s-long", line: 3 }],
  });
  const opened = [];
  const view = await mount(
    h(HostedValidation, {
      context: context(opened),
      restricted: new Set(),
      unfinished: [{ sentence: SENTENCE, sceneId: "s-price" }],
    }),
  );
  const refused = slot("studio-save-refused");
  assert.match(refused.textContent, /This change is not saved/);
  assert.match(refused.textContent, /It saves again once that is fixed/);
  assert.ok(refused.querySelector("svg"));
  await click(slot("studio-open-problem", refused));
  assert.deepEqual(opened, ["s-long"]);
  assert.ok(slot("studio-unfinished"), "both stand together");
  await view.close();
  setRefusal(null);
});

test("a phone's refused save is a titled, lasting toast with the way to its stop (F11)", async () => {
  const shown = [];
  const real = toast.error;
  toast.error = (title, options) => shown.push({ title, options });
  try {
    setRefusal({
      kind: "invalid",
      message: `${REFUSED} It saves again once that is fixed.`,
      problems: [{ message: REFUSED, sceneId: "s-long", line: 3 }],
    });
    const opened = [];
    const view = await mount(h(PhoneRefusal, { context: context(opened) }));
    assert.equal(shown.length, 1);
    const [{ title, options }] = shown;
    assert.equal(title, HOSTED_STUDIO_LABELS.refusedTitle);
    assert.match(options.description, /Stop 2, “Long”/);
    assert.equal(options.duration, Number.POSITIVE_INFINITY);
    assert.equal(options.action.label, HOSTED_STUDIO_LABELS.openStop);
    options.action.onClick();
    assert.deepEqual(opened, ["s-long"]);
    await view.close();
  } finally {
    toast.error = real;
    setRefusal(null);
  }
});

test("a manifest read that did not answer is said, and Retry asks again (P17)", async () => {
  const realFetch = globalThis.fetch;
  let reads = 0;
  globalThis.fetch = async () => {
    reads += 1;
    throw new TypeError("Failed to fetch");
  };
  let seen = null;
  function Probe() {
    seen = useHeadManifest(DOC, "rev-1", true);
    return seen.failed
      ? h(AccessUnchecked, { retry: seen.retry, phone: false })
      : null;
  }
  const view = await mount(h(Probe));
  try {
    await wait(500);
    assert.equal(seen.failed, true);
    const said = slot("studio-access-unchecked", view.host);
    assert.ok(said, "the failure is said");
    assert.match(said.textContent, /Could not check access/);
    assert.equal(said.getAttribute("role"), "status");
    const before = reads;
    await click(slot("studio-access-retry", view.host));
    await wait(500);
    assert.equal(reads, before + 1, "Retry reads again");
  } finally {
    await view.close();
    globalThis.fetch = realFetch;
  }
});

test("the Public strip names the stop that holds the story back (P9)", () => {
  const named = renderToStaticMarkup(
    h(PublicLiveStrip, { held: true, sentence: SENTENCE }),
  );
  assert.match(named, /Stop 3, “Pricing”/);
  assert.match(named, /Readers keep the last good version/);
  const quiet = renderToStaticMarkup(h(PublicLiveStrip, {}));
  assert.doesNotMatch(quiet, /Readers keep the last good version/);
});

test("a shared section whose source is on its way reads as reading, never as no view (N3)", () => {
  const view = () => ({ state: "available", title: "Brief", scenes: [] });
  const linked = readingWhilePending((link) => link === "ws/a#se", view);
  assert.deepEqual(linked({ id: "in-a", kind: "linked", link: "ws/a#se" }), {
    state: "reading",
  });
  assert.equal(
    linked({ id: "in-b", kind: "linked", link: "ws/b#se" }).title,
    "Brief",
  );
});

test("a document's refused save that names its problems is in the problem list at its line", async () => {
  let shown = null;
  function Probe() {
    shown = usePublishedProblems(PATH);
    return null;
  }
  const message = "Remove this line. It saves again once that is fixed.";
  setRefusal({
    kind: "invalid",
    message,
    // The server's list: one entry for each refused line.
    problems: [3, 5, 7].map((line) => ({
      message: "Remove this line.",
      sceneId: null,
      line,
    })),
  });
  const view = await mount(
    h(
      "div",
      null,
      h(Probe),
      h(PublishedProblems, {
        path: PATH,
        savedIssues: [],
        descriptor: false,
        sourceOnly: false,
        story: false,
      }),
    ),
  );
  const refused = () =>
    (shown?.issues ?? []).filter((issue) => issue.code === "save-refused");
  assert.deepEqual(
    refused().map((issue) => [issue.range.start.line, issue.message]),
    [
      [3, message],
      [5, "Remove this line."],
      [7, "Remove this line."],
    ],
  );
  // A refusal that names nothing stays the status line's sentence alone.
  await act(async () => setRefusal({ kind: "invalid", message: "Refused." }));
  await settle();
  assert.equal(refused().length, 0);
  await view.close();
  await act(async () => setRefusal(null));
});

test("DG-593: approving says so when names became ordinary text, and only then", async () => {
  const { ProposalDecisionBlock } = await server.ssrLoadModule(
    "/src/reviews/decision-block.tsx",
  );
  const { configureManaged, managedClient } = await server.ssrLoadModule(
    "/src/managed/store.ts",
  );
  const { COLUMN_LABELS } = await server.ssrLoadModule(
    "/src/managed/tables/labels.ts",
  );
  const before = managedClient(),
    success = toast.success;
  const said = [];
  toast.success = (message) => said.push(message);
  try {
    for (const namesWritten of [true, undefined]) {
      configureManaged({
        client: {
          ...before,
          approveProposal: async () => ({
            value: { number: 3, ...(namesWritten ? { namesWritten } : {}) },
          }),
        },
      });
      const view = await mount(
        h(ProposalDecisionBlock, {
          review: {
            proposal: {
              id: "33333333-3333-4333-8333-333333333333",
              status: "submitted",
              baseStatus: "current",
              author: { id: "a", displayName: "Ada" },
              targetFolderPath: null,
              targetFolderId: null,
              expectedPublicationId: null,
              submittedRevisionId: "r",
            },
            access: { capabilities: {} },
          },
          etag: '"e"',
          subjectId: "b",
          openThreads: 0,
          onDone() {},
          onStale() {},
        }),
      );
      const action = [
        ...slot("reviews-decision").querySelectorAll("button"),
      ].find((b) => /^Approve and publish/.test(b.textContent));
      await click(action);
      await settle();
      await click(slot("managed-decision-confirm"));
      await settle();
      await view.close();
    }
    assert.equal(said.length, 2);
    assert.equal(said[0], `${said[1]}. ${COLUMN_LABELS.namesWritten}`);
  } finally {
    toast.success = success;
    configureManaged({ client: before });
  }
});
