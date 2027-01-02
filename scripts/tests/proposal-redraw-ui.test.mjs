/**
 * DG-610: approving a proposal whose Public copy is redrawn. The approver is told, reads the text
 * that will be published, and the approval names that text by its digest: no other, and never one
 * fetched at the click. The selected review is rendered as it is, over a scripted server.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import {
  managedValidator,
  respond,
  errorBody,
  uuid,
  CSRF,
} from "./helpers/managed-ui-fixtures.mjs";
import {
  publication,
  review,
} from "../../test-kit/fixtures/modules/managed-ui-collab.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
for (const name of [
  "Event",
  "CustomEvent",
  "KeyboardEvent",
  "MouseEvent",
  "FocusEvent",
])
  globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.CSS = { escape: (value) => value, supports: () => false };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const server = await ssrTestServer(root, {
  resolve: {
    alias: [
      {
        find: /^@elabs-ai\/components-editor$/,
        replacement: fileURLToPath(
          new URL("./helpers/diff-editor-stub.mjs", import.meta.url),
        ),
      },
    ],
  },
});
after(async () => {
  await server.close();
  window.close();
});
const load = (path) => server.ssrLoadModule(`/src/${path}`);
const { ReviewEntry } = await load("reviews/proposal-entry.tsx");
const { REDRAW_LABELS } = await load("reviews/reviews-model.ts");
const { REVIEW_LABELS } = await load("managed/reviews-view.tsx");
const { parseProposalMerge } = await load("managed/guards.ts");
const { Toaster } = await server.ssrLoadModule("@elabs-ai/components-ui");
const { proposalDecisionText } = await load("reviews/decision-block.tsx");
const { LOADER_LABELS, LOADER_TIMEOUT_MS } = await load(
  "managed/timed-loader.ts",
);
const { approveOwnChange } = await load("managed/publish-step.ts");
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const digest = (c) => c.repeat(64);
const diffOf = (before, after) =>
  `--- a\n+++ b\n@@ -1 +1 @@\n-${before}\n+${after}\n`;

/** A merge answer for `r`, its redraw ready unless said otherwise. */
function mergeOf(r, over = {}) {
  const body = {
    proposalId: r.proposal.id,
    status: "current",
    basePublicationId: null,
    currentPublicationId: null,
    yaml: null,
    exactYamlDiff: null,
    conflicts: [],
    conflictsTruncated: false,
    redraw: {
      design: "public-style",
      status: "ready",
      yaml: "title: Redrawn\n",
      exactYamlDiff: diffOf("title: Submitted", "title: Redrawn"),
    },
    publishedTextDigest: digest("a"),
    ...over,
  };
  assert.equal(
    managedValidator("ProposalMerge")(body),
    true,
    "the scripted merge answer follows the contract",
  );
  return body;
}

/** The server refuses an approver of an out-of-date proposal as `stale-base` (`approvalHint`). */
const asServed = (r) => {
  if (r.proposal.baseStatus === "stale")
    r.access.capabilities["publication.approve"] = {
      allowed: false,
      reason: "stale-base",
    };
  return r;
};
const redrawReview = (proposal = {}) => {
  const r = review();
  Object.assign(r.proposal, { redrawDesign: "public-style", ...proposal });
  return asServed(r);
};

let mounted = [];
const unmountAll = () => {
  for (const { reactRoot, host } of mounted.splice(0)) {
    act(() => reactRoot.unmount());
    host.remove();
  }
  document.body.innerHTML = "";
};
afterEach(unmountAll);
/** A test that stops waiting fails by name instead of holding the run. */
const LIMIT = { timeout: 30_000 };

const settle = async () => {
  for (let i = 0; i < 8; i += 1)
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
};

/**
 * One server for the reviews given: `merges[id]` lists the answers of its merge reads in order
 * (the last repeats), `approvals[id]` the answers of its approvals, `reads[id]` those of its
 * review reads (the review itself when not scripted). Anything else is a 404.
 */
function serve(reviews, merges, approvals = {}, reads = {}) {
  const sent = [];
  const decided = [];
  const reviewReads = {};
  const mergeReads = {};
  globalThis.fetch = async (input, init = {}) => {
    const path = String(input);
    if (path === "/api/auth/csrf") return respond(200, { token: CSRF });
    for (const r of reviews) {
      const base = `/api/v1/proposals/${r.proposal.id}`;
      if (path === `${base}/review`) {
        const n = (reviewReads[r.proposal.id] ??= 0);
        reviewReads[r.proposal.id] = n + 1;
        const list = reads[r.proposal.id];
        return list
          ? list[Math.min(n, list.length - 1)]()
          : respond(200, r, { ETag: '"p-1"' });
      }
      if (path === `${base}/decision`) {
        const { decision, comment } = JSON.parse(init.body);
        decided.push({ decision, comment });
        return respond(200, r.proposal, { ETag: '"p-2"' });
      }
      if (path === `${base}/merge`) {
        const n = (mergeReads[r.proposal.id] ??= 0);
        mergeReads[r.proposal.id] = n + 1;
        const list = merges[r.proposal.id] ?? [];
        const next = list[Math.min(n, list.length - 1)];
        return next ? next() : respond(500, errorBody("internal-error", "No."));
      }
      if (path === `${base}/approve`) {
        const body = JSON.parse(init.body);
        assert.equal(managedValidator("ApproveRequest")(body), true);
        sent.push({
          id: r.proposal.id,
          body,
          mergeReads: mergeReads[r.proposal.id],
        });
        const answer = approvals[r.proposal.id]?.shift();
        return answer ? answer() : respond(201, publication(), { ETag: '"x"' });
      }
    }
    if (path.includes("/comments?"))
      return respond(200, {
        threads: [THREAD],
        truncated: false,
        people: [],
      });
    return respond(404, errorBody("not-found"));
  };
  return { sent, decided, mergeReads, reviewReads };
}
const ok = (body) => () => respond(200, body);
const failure = () => respond(500, errorBody("internal-error", "No."));
/** An answer the test gives when it chooses. */
const later = () => {
  let give;
  const promise = new Promise((resolve) => (give = resolve));
  return { answer: () => promise, give: (answer) => give(answer()) };
};
const AUTHOR = { id: uuid(), displayName: "Dana Petersen", markerColor: null };
const WHEN = "2026-10-27T09:00:00Z";
const THREAD_ID = uuid();
/** One open thread on the proposal, in the shape the comment list answers. */
const THREAD = {
  id: THREAD_ID,
  documentId: uuid(),
  anchor: { kind: "element", elementId: "api" },
  anchorLabel: "API",
  revisionId: uuid(),
  publicationId: null,
  publicationNumber: null,
  proposalId: uuid(),
  mode: "comment",
  status: "open",
  createdBy: AUTHOR.id,
  author: AUTHOR,
  createdAt: WHEN,
  resolvedBy: null,
  resolvedAt: null,
  resolvedNote: null,
  resolvedRevisionId: null,
  orphaned: false,
  orphanedRevisionId: null,
  patch: null,
  firstEntry: {
    id: uuid(),
    threadId: THREAD_ID,
    authorId: AUTHOR.id,
    author: AUTHOR,
    body: "Is this right?",
    mentions: [],
    mentionGroups: [],
    pictureId: null,
    createdAt: WHEN,
    editedAt: null,
    deletedAt: null,
  },
  entryCount: 1,
  participantIds: [AUTHOR.id],
  participantCount: 1,
  participants: [AUTHOR],
  lastReadAt: WHEN,
  muted: false,
};
const conflict = () =>
  respond(409, errorBody("conflict", "Request conflicts with current state."));

/** The server's answer to texts that clash (routes/domain.mjs). */
const mergeConflict = () =>
  respond(
    409,
    errorBody(
      "merge-conflict",
      "The current version changed since this suggestion and the changes clash. The person who suggested it updates it to the current version and suggests it again.",
    ),
  );
/** The merge read of a clash: no merged text and no digest, the redraw of the submission only. */
const clash = {
  status: "conflicts",
  currentPublicationId: uuid(),
  yaml: null,
  conflicts: [
    {
      path: [7],
      base: "Card is charged.\n",
      ours: "Card is charged once.\n",
      theirs: "Card is charged later.\n",
    },
  ],
  publishedTextDigest: null,
};

const SUBJECT = uuid();

async function show(r) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  mounted.push({ reactRoot, host });
  const render = (next) =>
    act(() =>
      reactRoot.render(
        h(
          "div",
          null,
          h(ReviewEntry, {
            selection: { kind: "proposal", id: next.proposal.id },
            subjectId: SUBJECT,
          }),
          h(Toaster),
        ),
      ),
    );
  render(r);
  await settle();
  return { host, render };
}

// Assert on `!slot(…)`, never on the element: formatting a rendered node for a failure message
// (React's fibres hang off it) keeps the process busy past every time limit.
const slot = (name) => document.querySelector(`[data-slot="${name}"]`);
const text = (name) => slot(name)?.textContent ?? null;
const button = (scope, name) =>
  [...(slot(scope)?.querySelectorAll("button") ?? [])].find(
    (b) => b.textContent === name,
  );
const approveButton = () => button("reviews-decision", REVIEW_LABELS.approve);
const press = async (element) => {
  assert.ok(element, "the control is there");
  await act(async () => element.click());
  await settle();
};
const typeNote = async (value) => {
  const field = document.getElementById("managed-decision-comment");
  const set = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value",
  ).set;
  await act(async () => {
    set.call(field, value);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
};
const noteValue = () =>
  document.getElementById("managed-decision-comment").value;
const radios = () => [
  ...slot("reviews-decision").querySelectorAll('[role="radio"]'),
];
const says = (words) => document.body.textContent.includes(words);
const retries = () =>
  [...document.querySelectorAll("button")].filter(
    (b) => b.textContent === REVIEW_LABELS.retry,
  );
const focused = (name) => document.activeElement === slot(name);
const times = (words) => document.body.textContent.split(words).length - 1;
/** What a screen reader is told with Approve. */
const describedBy = () =>
  (approveButton().getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent);
const approve = async () => {
  await press(approveButton());
  await press(button("managed-decision", REVIEW_LABELS.confirmApprove));
};

test(
  "a redraw is said by name, its text is shown, and the approval names that text",
  LIMIT,
  async () => {
    const r = redrawReview();
    const server = serve([r], {
      [r.proposal.id]: [
        ok(mergeOf(r)),
        ok(mergeOf(r, { publishedTextDigest: digest("b") })),
      ],
    });
    await show(r);
    assert.equal(
      text("reviews-redraw-notice"),
      REDRAW_LABELS.notice("public-style"),
    );
    assert.match(text("reviews-redrawn"), /title: Submitted\ntitle: Redrawn/);
    assert.ok(!slot("reviews-redrawn").querySelector('[role="tablist"]'));
    const differs = slot("diff-stub");
    const heading = slot("reviews-redrawn").querySelector("h4");
    assert.equal(heading?.textContent, REDRAW_LABELS.textHeading);
    assert.equal(
      differs.getAttribute("aria-label"),
      REDRAW_LABELS.differsEditor,
    );
    assert.ok(
      differs.compareDocumentPosition(heading) &
        window.Node.DOCUMENT_POSITION_FOLLOWING,
      "what differs comes first",
    );
    assert.equal(text("reviews-redrawn-text"), "title: Redrawn\n");
    assert.equal(approveButton().disabled, false);
    await press(approveButton());
    assert.ok(
      text("managed-decision").includes(
        "Readers will see the redrawn text shown in this review as the new published version.",
      ),
    );
    assert.equal(server.mergeReads[r.proposal.id], 1, "read once, when shown");
    // A read at the click would get the next answer, with another digest.
    await press(button("managed-decision", REVIEW_LABELS.confirmApprove));
    assert.equal(server.sent.length, 1);
    assert.equal(server.sent[0].body.publishedTextDigest, digest("a"));
    assert.equal(
      server.sent[0].mergeReads,
      1,
      "no read between click and send",
    );
  },
);

test(
  "a stale redraw the server can merge is approved with the merged text's digest",
  LIMIT,
  async () => {
    const r = redrawReview({ baseStatus: "stale" });
    const merged = mergeOf(r, {
      status: "merged",
      basePublicationId: uuid(),
      currentPublicationId: uuid(),
      yaml: "title: Merged\n",
      exactYamlDiff: diffOf("title: Current", "title: Merged"),
      publishedTextDigest: digest("c"),
    });
    const server = serve([r], { [r.proposal.id]: [ok(merged)] });
    await show(r);
    assert.ok(
      document.body.textContent.includes(REDRAW_LABELS.mergedStaleBody),
    );
    assert.ok(!document.body.textContent.includes(REVIEW_LABELS.staleBody));
    assert.match(text("reviews-redrawn"), /title: Current\ntitle: Merged/);
    assert.equal(
      slot("diff-stub").getAttribute("aria-label"),
      REDRAW_LABELS.differsMergedEditor,
    );
    await approve();
    assert.equal(server.sent[0].body.publishedTextDigest, digest("c"));
  },
);

test(
  "Approve alone waits while the text loads and when it cannot publish",
  LIMIT,
  async () => {
    const blocked = async (answers, reason) => {
      const r = redrawReview();
      serve([r], { [r.proposal.id]: answers(r) });
      await show(r);
      assert.equal(text("reviews-approve-waiting"), reason);
      assert.equal(approveButton().disabled, true);
      assert.ok(!slot("reviews-redrawn"), "nothing is offered as the text");
      const radios = [
        ...slot("reviews-decision").querySelectorAll('[role="radio"]'),
      ];
      assert.equal(radios.length, 3);
      assert.ok(radios.every((radio) => !radio.disabled));
      // Another decision is open at once.
      await press(radios[1]);
      assert.equal(
        button("reviews-decision", REVIEW_LABELS.requestChanges).disabled,
        false,
      );
      await press(radios[0]);
      return r;
    };
    await blocked(
      () => [() => new Promise(() => undefined)],
      REDRAW_LABELS.loading,
    );
    unmountAll();
    await blocked(
      (r) => [
        ok(
          mergeOf(r, {
            redraw: {
              design: "public-style",
              status: "unavailable",
              yaml: null,
              exactYamlDiff: null,
            },
            publishedTextDigest: null,
          }),
        ),
      ],
      REDRAW_LABELS.outdated,
    );
    unmountAll();
    await blocked((r) => [ok(mergeOf(r, clash))], REDRAW_LABELS.blocked);
  },
);

test(
  "after a 409 the new text is read, the note stays and the person approves again",
  LIMIT,
  async () => {
    const r = redrawReview();
    const server = serve(
      [r],
      {
        [r.proposal.id]: [
          ok(mergeOf(r)),
          ok(
            mergeOf(r, {
              redraw: {
                design: "public-style",
                status: "ready",
                yaml: "title: Redrawn again\n",
                exactYamlDiff: diffOf("title: Submitted", "title: Again"),
              },
              publishedTextDigest: digest("b"),
            }),
          ),
        ],
      },
      { [r.proposal.id]: [conflict] },
    );
    await show(r);
    await typeNote("Looks right");
    await approve();
    assert.ok(!slot("managed-decision"), "the confirmation closed");
    assert.equal(text("reviews-redraw-changed"), REDRAW_LABELS.changed);
    assert.equal(text("reviews-redrawn-text"), "title: Redrawn again\n");
    assert.ok(focused("reviews-redraw-changed"), "focus is on the notice");
    assert.equal(server.sent.length, 1, "nothing approved again by itself");
    assert.equal(server.mergeReads[r.proposal.id], 2);
    assert.equal(noteValue(), "Looks right");
    await approve();
    assert.equal(server.sent.length, 2);
    assert.equal(server.sent[1].body.publishedTextDigest, digest("b"));
    assert.equal(server.sent[1].body.comment, "Looks right");
  },
);

test(
  "another proposal never gets the first one's text or digest",
  LIMIT,
  async () => {
    const first = redrawReview();
    const second = redrawReview();
    const server = serve([first, second], {
      [first.proposal.id]: [ok(mergeOf(first))],
      [second.proposal.id]: [() => new Promise(() => undefined)],
    });
    const view = await show(first);
    view.render(second);
    await settle();
    assert.ok(!slot("reviews-redrawn"));
    assert.equal(text("reviews-approve-waiting"), REDRAW_LABELS.loading);
    assert.equal(approveButton().disabled, true);
    assert.equal(server.sent.length, 0);
  },
);

test(
  "a proposal without a redraw reads no merge and sends no digest",
  LIMIT,
  async () => {
    const r = review();
    const server = serve([r], {});
    await show(r);
    assert.ok(!slot("reviews-redraw-notice"));
    assert.ok(!slot("reviews-approve-waiting"));
    await approve();
    assert.equal(server.mergeReads[r.proposal.id], undefined);
    assert.deepEqual(Object.keys(server.sent[0].body).sort(), [
      "comment",
      "expectedPublicationId",
      "submittedRevisionId",
    ]);
  },
);

test(
  "publishing your own change never approves a redraw nobody was shown",
  LIMIT,
  async () => {
    const calls = [];
    const client = {
      getReview: async () => {
        calls.push("review");
        return { value: redrawReview(), etag: '"p-1"' };
      },
      approveProposal: async () => {
        calls.push("approve");
        return { value: publication() };
      },
    };
    assert.deepEqual(
      await approveOwnChange(client, {
        ...redrawReview().proposal,
      }),
      { kind: "submitted", error: null },
    );
    assert.deepEqual(calls, []);
  },
);

test(
  "a 409 after another publication shows the merge and keeps the note",
  LIMIT,
  async () => {
    const r = redrawReview();
    const stale = structuredClone(r);
    stale.proposal.baseStatus = "stale";
    asServed(stale);
    const server = serve(
      [r],
      {
        [r.proposal.id]: [
          ok(mergeOf(r)),
          ok(
            mergeOf(r, {
              status: "merged",
              basePublicationId: uuid(),
              currentPublicationId: uuid(),
              yaml: "title: Merged\n",
              exactYamlDiff: diffOf("title: Current", "title: Merged"),
              publishedTextDigest: digest("c"),
            }),
          ),
        ],
      },
      { [r.proposal.id]: [conflict] },
      {
        [r.proposal.id]: [
          () => respond(200, r, { ETag: '"p-1"' }),
          () => respond(200, stale, { ETag: '"p-2"' }),
        ],
      },
    );
    await show(r);
    await typeNote("Looks right");
    await approve();
    assert.ok(says(REDRAW_LABELS.mergedStaleBody), "the merge is explained");
    assert.equal(noteValue(), "Looks right");
    // Approve is still there, and now names the merged text.
    assert.equal(approveButton().disabled, false);
    await approve();
    assert.deepEqual(
      server.sent.map((sent) => sent.body.publishedTextDigest),
      [digest("a"), digest("c")],
    );
  },
);

/** Approves, is refused, and the merge then answers `next`: no text to read again. */
async function refusedWithoutText(
  next,
  reason,
  { refusal = conflict, textShown = false } = {},
) {
  const r = redrawReview();
  const server = serve(
    [r],
    { [r.proposal.id]: [ok(mergeOf(r)), ok(mergeOf(r, next))] },
    { [r.proposal.id]: [refusal] },
  );
  await show(r);
  await typeNote("Looks right");
  await approve();
  assert.equal(
    text("reviews-redraw-changed"),
    `${REDRAW_LABELS.notRecorded} ${REDRAW_LABELS.otherDecisions}`,
  );
  assert.equal(text("reviews-approve-waiting"), reason);
  assert.equal(
    Boolean(slot("reviews-redrawn")),
    textShown,
    "there is no new result to read",
  );
  assert.equal(approveButton().disabled, true);
  assert.equal(noteValue(), "Looks right");
  assert.ok(focused("reviews-redraw-changed"));
  assert.equal(server.sent.length, 1);
}

test(
  "a refusal because the design changed says so and asks for nothing to be read",
  LIMIT,
  () =>
    refusedWithoutText(
      {
        status: "unavailable",
        redraw: {
          design: "public-style",
          status: "unavailable",
          yaml: null,
          exactYamlDiff: null,
        },
        publishedTextDigest: null,
      },
      REDRAW_LABELS.outdated,
    ),
);

test(
  "a refusal because the texts clash says so and asks for nothing to be read",
  LIMIT,
  () =>
    refusedWithoutText(clash, REDRAW_LABELS.blocked, {
      refusal: mergeConflict,
    }),
);

test(
  "a merge that is not valid content leaves Approve off on the text already shown",
  LIMIT,
  () =>
    // The merge read is advisory: it still says merged, with the digest the approval named.
    refusedWithoutText({}, REDRAW_LABELS.blocked, {
      refusal: mergeConflict,
      textShown: true,
    }),
);

/** A merge answer of a stale proposal, its merged text named by `c`. */
const mergedAs = (r, c) =>
  ok(
    mergeOf(r, {
      status: "merged",
      basePublicationId: uuid(),
      currentPublicationId: uuid(),
      yaml: "title: Merged\n",
      exactYamlDiff: diffOf("title: Current", "title: Merged"),
      publishedTextDigest: digest(c),
    }),
  );
const staleWarning = () =>
  [...document.querySelectorAll('[role="alert"]')]
    .map((node) => node.textContent)
    .find((words) => words.includes(REVIEW_LABELS.staleTitle));

test(
  "a stale proposal whose merged text was refused no longer says it will be merged",
  LIMIT,
  async () => {
    const r = redrawReview({ baseStatus: "stale" });
    serve(
      [r],
      { [r.proposal.id]: [mergedAs(r, "c")] },
      { [r.proposal.id]: [mergeConflict] },
    );
    await show(r);
    assert.ok(staleWarning().includes(REDRAW_LABELS.mergedStaleBody));
    await approve();
    assert.ok(!says(REDRAW_LABELS.mergedStaleBody), "no merge is promised");
    assert.ok(staleWarning().includes(REVIEW_LABELS.staleBody));
    assert.equal(times(REDRAW_LABELS.blocked), 1, "said once");
    assert.deepEqual(describedBy(), [REDRAW_LABELS.blocked]);
    assert.equal(approveButton().disabled, true);
  },
);

test(
  "a merged text other than the refused one is said to be merged again",
  LIMIT,
  async () => {
    const r = redrawReview({ baseStatus: "stale" });
    serve(
      [r],
      { [r.proposal.id]: [mergedAs(r, "c"), mergedAs(r, "d")] },
      { [r.proposal.id]: [mergeConflict] },
    );
    await show(r);
    await approve();
    assert.ok(staleWarning().includes(REDRAW_LABELS.mergedStaleBody));
    assert.ok(!says(REDRAW_LABELS.blocked));
    assert.equal(approveButton().disabled, false);
  },
);

test(
  "after Try again ends without a text the reason stands once and Approve names it",
  LIMIT,
  async () => {
    const r = redrawReview();
    serve([r], {
      [r.proposal.id]: [
        failure,
        ok(
          mergeOf(r, {
            redraw: {
              design: "public-style",
              status: "unavailable",
              yaml: null,
              exactYamlDiff: null,
            },
            publishedTextDigest: null,
          }),
        ),
      ],
    });
    await show(r);
    await press(retries()[0]);
    const described = (approveButton().getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent);
    assert.deepEqual(described, [REDRAW_LABELS.outdated]);
    assert.equal(
      document.body.textContent.split(REDRAW_LABELS.outdated).length - 1,
      1,
    );
    const heading = slot("reviews-redrawn-pending")?.querySelector("h3");
    assert.equal(heading?.textContent, REDRAW_LABELS.heading);
    assert.ok(document.activeElement === heading, "the focus is not lost");
  },
);

/** `run` with the read limit held: `expire` lets every limit started so far run out. */
async function heldLimits(run) {
  const limits = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, ms, ...args) => {
    if (ms !== LOADER_TIMEOUT_MS) return realSetTimeout(callback, ms, ...args);
    limits.push(callback);
    return realSetTimeout(() => undefined, 0);
  };
  try {
    await run(async () => {
      await act(async () => limits.splice(0).forEach((limit) => limit()));
      await settle();
    });
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
}
const never = () => new Promise(() => undefined);

test(
  "a read of the text that is never answered fails in time and says so",
  LIMIT,
  () =>
    heldLimits(async (expire) => {
      const r = redrawReview();
      serve([r], { [r.proposal.id]: [never] });
      await show(r);
      assert.equal(text("reviews-approve-waiting"), REDRAW_LABELS.loading);
      await expire();
      assert.ok(
        text("reviews-redrawn-failed")?.includes(LOADER_LABELS.timedOut),
        "the failed panel",
      );
      assert.equal(text("reviews-approve-waiting"), REDRAW_LABELS.waitsFailed);
      assert.equal(approveButton().disabled, true);
      assert.ok(slot("reviews-redrawn-failed").contains(retries()[0]));
    }),
);

test(
  "after the time limit Try again reads anew, and the late answer changes nothing",
  LIMIT,
  () =>
    heldLimits(async (expire) => {
      const r = redrawReview();
      const late = later();
      const server = serve([r], {
        [r.proposal.id]: [
          late.answer,
          ok(mergeOf(r, { publishedTextDigest: digest("b") })),
        ],
      });
      await show(r);
      await expire();
      await press(retries()[0]);
      assert.equal(text("reviews-redrawn-text"), "title: Redrawn\n");
      late.give(ok(mergeOf(r)));
      await settle();
      await expire();
      assert.equal(approveButton().disabled, false);
      await approve();
      assert.equal(server.sent[0].body.publishedTextDigest, digest("b"));
    }),
);

test(
  "a proposal decided meanwhile whose review is never answered does not load for ever",
  LIMIT,
  () =>
    heldLimits(async (expire) => {
      const r = redrawReview();
      const other = decidedElsewhere(r);
      serve(
        [r],
        { [r.proposal.id]: [other.merge] },
        {},
        { [r.proposal.id]: [answers(r), never, other.review] },
      );
      await show(r);
      assert.equal(text("reviews-approve-waiting"), REDRAW_LABELS.rereading);
      await expire();
      assert.equal(text("reviews-approve-waiting"), REDRAW_LABELS.waitsUnread);
      assert.ok(says(REDRAW_LABELS.rereadFailed));
      assert.equal(retries().length, 1, "one Try again, the review's");
      await press(retries()[0]);
      assert.ok(!slot("reviews-decision"), "the decision is read at last");
    }),
);

const CANNOT_GO_THROUGH = `${REDRAW_LABELS.refusedAgain} ${REDRAW_LABELS.otherDecisions}`;

test(
  "the same approval refused twice is said not to go through, with what can still be done",
  LIMIT,
  async () => {
    const r = redrawReview();
    serve(
      [r],
      { [r.proposal.id]: [ok(mergeOf(r))] },
      { [r.proposal.id]: [conflict, conflict, conflict] },
    );
    await show(r);
    await approve();
    assert.equal(text("reviews-redraw-changed"), REDRAW_LABELS.checkAgain);
    for (let again = 0; again < 2; again += 1) {
      await approve();
      assert.equal(text("reviews-redraw-changed"), CANNOT_GO_THROUGH);
      assert.ok(focused("reviews-redraw-changed"));
    }
  },
);

test(
  "another text and another proposal start the count of refusals again",
  LIMIT,
  async () => {
    const r = redrawReview();
    const other = redrawReview();
    const as = (c) => ok(mergeOf(r, { publishedTextDigest: digest(c) }));
    serve(
      [r, other],
      {
        [r.proposal.id]: [as("a"), as("a"), as("a"), as("b"), as("b"), as("b")],
        [other.proposal.id]: [
          ok(mergeOf(other, { publishedTextDigest: digest("b") })),
        ],
      },
      {
        [r.proposal.id]: Array(5).fill(conflict),
        [other.proposal.id]: [conflict],
      },
    );
    const view = await show(r);
    const said = [];
    for (let n = 0; n < 5; n += 1) {
      await approve();
      said.push(text("reviews-redraw-changed"));
    }
    assert.deepEqual(said, [
      REDRAW_LABELS.checkAgain,
      CANNOT_GO_THROUGH,
      REDRAW_LABELS.changed,
      REDRAW_LABELS.checkAgain,
      CANNOT_GO_THROUGH,
    ]);
    view.render(other);
    await settle();
    await approve();
    assert.equal(text("reviews-redraw-changed"), REDRAW_LABELS.checkAgain);
  },
);

test(
  "the sentences say which text is meant, also where that text is not on screen",
  LIMIT,
  () => {
    const said = (targetFolderPath) =>
      proposalDecisionText(
        "approve",
        { targetFolderPath, redrawDesign: "public-style" },
        null,
      ).description;
    assert.equal(
      said(null),
      "Readers will see the redrawn text shown in this review as the new published version.",
    );
    assert.match(
      said(["Public", "Guides"]),
      /^Readers will see the redrawn text shown in this review as a new document in /,
    );
    assert.equal(
      REDRAW_LABELS.changed,
      "The text that will be published has changed. Read the new result, then approve again.",
    );
    assert.equal(
      REDRAW_LABELS.changedWithCharts,
      "The text that will be published has changed. Read the new result and look at the charts again, then approve again.",
    );
  },
);

test(
  "a bare refusal with the same text says only what is true",
  LIMIT,
  async () => {
    const r = redrawReview();
    const server = serve(
      [r],
      { [r.proposal.id]: [ok(mergeOf(r))] },
      { [r.proposal.id]: [conflict] },
    );
    await show(r);
    await approve();
    assert.equal(text("reviews-redraw-changed"), REDRAW_LABELS.checkAgain);
    assert.equal(approveButton().disabled, false);
    assert.equal(server.sent.length, 1);
  },
);

/** Approves, is refused, and the review then has `status`; the merge is as the server gives it. */
async function refusedAndMovedOn(status, merge, said) {
  const r = redrawReview();
  const now = structuredClone(r);
  now.proposal.status = status;
  serve(
    [r],
    { [r.proposal.id]: [ok(mergeOf(r)), merge(r)] },
    { [r.proposal.id]: [conflict] },
    {
      [r.proposal.id]: [
        () => respond(200, r, { ETag: '"p-1"' }),
        () => respond(200, now, { ETag: '"p-2"' }),
      ],
    },
  );
  await show(r);
  await approve();
  assert.ok(says(said), said);
  assert.ok(!says(REDRAW_LABELS.changed));
}

test(
  "a refusal because somebody else requested changes says so, not to try again",
  LIMIT,
  () =>
    // Still open: the server answers the redraw ready, with the same digest.
    refusedAndMovedOn(
      "changes-requested",
      (r) => ok(mergeOf(r)),
      REDRAW_LABELS.changesRequested,
    ),
);

test("a refusal because the author withdrew says it was withdrawn", LIMIT, () =>
  refusedAndMovedOn(
    "withdrawn",
    (r) => decidedElsewhere(r).merge,
    REDRAW_LABELS.withdrawn,
  ),
);

test(
  "a late review read shows nothing over the next proposal",
  LIMIT,
  async () => {
    const first = redrawReview();
    const second = redrawReview();
    const other = decidedElsewhere(first);
    const held = later();
    serve(
      [first, second],
      {
        [first.proposal.id]: [ok(mergeOf(first))],
        [second.proposal.id]: [ok(mergeOf(second))],
      },
      { [first.proposal.id]: [conflict] },
      {
        [first.proposal.id]: [
          () => respond(200, first, { ETag: '"p-1"' }),
          held.answer,
        ],
      },
    );
    const view = await show(first);
    await approve();
    view.render(second);
    await settle();
    held.give(other.review);
    await settle();
    assert.ok(!says(REDRAW_LABELS.alreadyDecided));
    assert.equal(approveButton().disabled, false);
  },
);

test(
  "identical texts are said to be so, with no empty comparison",
  LIMIT,
  async () => {
    const r = redrawReview();
    const same = mergeOf(r);
    same.redraw.exactYamlDiff = "";
    serve([r], { [r.proposal.id]: [ok(same)] });
    await show(r);
    assert.ok(says(REDRAW_LABELS.identical));
    // The review's own comparison has an editor of its own: only this section counts.
    assert.ok(
      !slot("reviews-redrawn").querySelector(
        '[data-slot="diff-stub"], pre[aria-label]',
      ),
    );
  },
);

test(
  "after Try again the focus is on the section, not lost with the button",
  LIMIT,
  async () => {
    for (const second of [(r) => ok(mergeOf(r)), () => failure]) {
      const r = redrawReview();
      serve([r], { [r.proposal.id]: [failure, second(r)] });
      await show(r);
      retries()[0].focus();
      await press(retries()[0]);
      assert.equal(
        document.activeElement?.textContent,
        REDRAW_LABELS.heading,
        "focus is on the heading",
      );
      unmountAll();
    }
  },
);

/** The review and the merge of a proposal somebody else has rejected. */
function decidedElsewhere(r) {
  const review = structuredClone(r);
  Object.assign(review.proposal, {
    status: "rejected",
    decisionComment: "Not this one",
  });
  const merge = mergeOf(r, {
    status: "unavailable",
    yaml: null,
    publishedTextDigest: null,
  });
  delete merge.redraw;
  return {
    review: () => respond(200, review, { ETag: '"p-2"' }),
    merge: ok(merge),
  };
}

test(
  "a refusal because somebody else decided reloads the review with the decision",
  LIMIT,
  async () => {
    const r = redrawReview();
    const other = decidedElsewhere(r);
    const server = serve(
      [r],
      { [r.proposal.id]: [ok(mergeOf(r)), other.merge] },
      { [r.proposal.id]: [conflict] },
      {
        [r.proposal.id]: [
          () => respond(200, r, { ETag: '"p-1"' }),
          other.review,
        ],
      },
    );
    await show(r);
    await approve();
    assert.ok(!slot("reviews-decision"), "nothing is left to decide");
    assert.ok(!says(REDRAW_LABELS.blocked));
    assert.ok(says(REDRAW_LABELS.alreadyDecided));
    assert.equal(server.sent.length, 1);
  },
);

test(
  "a proposal decided while the page was opening is read again",
  LIMIT,
  async () => {
    const r = redrawReview();
    const other = decidedElsewhere(r);
    serve(
      [r],
      { [r.proposal.id]: [other.merge] },
      {},
      {
        [r.proposal.id]: [
          () => respond(200, r, { ETag: '"p-1"' }),
          other.review,
        ],
      },
    );
    await show(r);
    assert.ok(!slot("reviews-decision"), "nothing is left to decide");
    assert.ok(!says(REDRAW_LABELS.blocked));
    assert.ok(!says(REDRAW_LABELS.alreadyDecided), "nobody had approved");
  },
);

test(
  "a failed read leaves the rest of the review usable and keeps the note",
  LIMIT,
  async () => {
    const decide = async (index, action, confirm, decision) => {
      const r = redrawReview();
      const server = serve([r], { [r.proposal.id]: [failure] });
      await show(r);
      assert.ok(says(THREAD.firstEntry.body), "the threads are there");
      await typeNote("Not yet");
      await press(retries()[0]);
      assert.equal(server.mergeReads[r.proposal.id], 2);
      assert.equal(server.reviewReads[r.proposal.id], 1, "only the merge");
      assert.equal(noteValue(), "Not yet");
      await press(radios()[index]);
      await press(button("reviews-decision", action));
      await press(button("managed-decision", confirm));
      assert.deepEqual(server.decided, [{ decision, comment: "Not yet" }]);
      unmountAll();
    };
    await decide(
      1,
      REVIEW_LABELS.requestChanges,
      REVIEW_LABELS.confirmRequestChanges,
      "request-changes",
    );
    await decide(
      2,
      REVIEW_LABELS.reject,
      REVIEW_LABELS.confirmReject,
      "reject",
    );
  },
);

test(
  "Approve waits with its reason until the text has been read, however often that fails",
  LIMIT,
  async () => {
    const r = redrawReview();
    serve([r], { [r.proposal.id]: [failure, failure, ok(mergeOf(r))] });
    await show(r);
    const waits = () => {
      assert.equal(text("reviews-approve-waiting"), REDRAW_LABELS.waitsFailed);
      assert.equal(approveButton().disabled, true);
      assert.ok(!slot("reviews-redrawn"));
      assert.ok(
        !slot("reviews-decision").contains(retries()[0]),
        "the decision block has no control for it",
      );
    };
    waits();
    await press(retries()[0]);
    waits();
    await press(retries()[0]);
    assert.ok(slot("reviews-redrawn"));
    assert.equal(approveButton().disabled, false);
    assert.equal(retries().length, 0);
  },
);

test(
  "a failed read shows one Try again, where the text would stand",
  LIMIT,
  async () => {
    const r = redrawReview();
    serve([r], { [r.proposal.id]: [failure] });
    await show(r);
    assert.equal(retries().length, 1);
    assert.ok(slot("reviews-redrawn-failed")?.contains(retries()[0]));
    assert.ok(says(REDRAW_LABELS.failed));
    unmountAll();
    serve([r], {}, {}, { [r.proposal.id]: [failure] });
    await show(r);
    assert.equal(retries().length, 1);
    assert.ok(!slot("reviews-redrawn-failed"));
  },
);

test(
  "an answer that arrives after another proposal is opened is neither shown nor sent",
  LIMIT,
  async () => {
    const first = redrawReview();
    const second = redrawReview();
    const slow = later();
    const server = serve([first, second], {
      [first.proposal.id]: [slow.answer],
      [second.proposal.id]: [
        ok(mergeOf(second, { publishedTextDigest: digest("b") })),
      ],
    });
    const view = await show(first);
    view.render(second);
    await settle();
    slow.give(
      ok(
        mergeOf(first, {
          redraw: {
            design: "public-style",
            status: "ready",
            yaml: "title: Late\n",
            exactYamlDiff: diffOf("title: Submitted", "title: Late"),
          },
        }),
      ),
    );
    await settle();
    assert.equal(text("reviews-redrawn-text"), "title: Redrawn\n");
    await approve();
    assert.equal(server.sent.length, 1);
    assert.equal(server.sent[0].id, second.proposal.id);
    assert.equal(server.sent[0].body.publishedTextDigest, digest("b"));
  },
);

test("a malformed merge answer is refused", LIMIT, () => {
  const good = mergeOf(redrawReview());
  assert.equal(parseProposalMerge(good).publishedTextDigest, digest("a"));
  const without = { ...good };
  delete without.publishedTextDigest;
  for (const bad of [
    without,
    { ...good, publishedTextDigest: "A".repeat(64) },
    { ...good, publishedTextDigest: "abc" },
    { ...good, status: "done" },
    { ...good, extra: true },
    { ...good, redraw: { ...good.redraw, extra: true } },
  ])
    assert.throws(() => parseProposalMerge(bad));
});

// ── The review's own read is bounded ───────────────────────────────────────────────────

/** The signal of every review read, in the order they were sent. */
function reviewSignals() {
  const signals = [];
  const scripted = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    if (String(input).endsWith("/review")) signals.push(init.signal);
    return scripted(input, init);
  };
  return signals;
}
const answers =
  (r, etag = '"p-1"') =>
  () =>
    respond(200, r, { ETag: etag });

test(
  "a review that does not answer says so, and Try again reads it anew",
  LIMIT,
  () =>
    heldLimits(async (expire) => {
      const r = redrawReview();
      const first = later();
      const server = serve(
        [r],
        { [r.proposal.id]: [ok(mergeOf(r))] },
        {},
        { [r.proposal.id]: [first.answer, never, answers(r)] },
      );
      const signals = reviewSignals();
      await show(r);
      assert.ok(says(REVIEW_LABELS.reviewLoading));
      await expire();
      assert.ok(says(REVIEW_LABELS.reviewFailed));
      assert.ok(says(LOADER_LABELS.timedOut));
      assert.equal(signals[0].aborted, true, "the request is abandoned");
      assert.ok(!slot("reviews-decision"), "nothing to approve");
      retries()[0].focus();
      await press(retries()[0]);
      assert.equal(server.reviewReads[r.proposal.id], 2, "a new request");
      assert.ok(focused("reviews-entry"), "the focus is handed on");
      first.give(answers(r));
      await settle();
      assert.ok(!slot("reviews-decision"), "a late answer changes nothing");
      await expire();
      retries()[0].focus();
      await press(retries()[0]);
      assert.equal(approveButton().disabled, false);
      assert.ok(focused("reviews-entry"));
    }),
);

test(
  "a reread without an answer keeps the review and the note, and nothing is approved on it",
  LIMIT,
  () =>
    heldLimits(async (expire) => {
      const r = redrawReview();
      const slow = later();
      const server = serve(
        [r],
        { [r.proposal.id]: [ok(mergeOf(r))] },
        { [r.proposal.id]: [conflict] },
        { [r.proposal.id]: [answers(r), slow.answer, answers(r, '"p-9"')] },
      );
      const signals = reviewSignals();
      await show(r);
      await typeNote("Looks right");
      await approve();
      const held = (reason) => {
        assert.equal(text("reviews-approve-waiting"), reason);
        assert.deepEqual(describedBy(), [reason]);
        assert.equal(approveButton().disabled, true);
        assert.equal(text("reviews-redrawn-text"), "title: Redrawn\n");
        assert.equal(noteValue(), "Looks right");
      };
      held(REDRAW_LABELS.rereading);
      assert.equal(retries().length, 0);
      await expire();
      held(REDRAW_LABELS.waitsUnread);
      assert.ok(says(REDRAW_LABELS.rereadFailed));
      assert.ok(says(LOADER_LABELS.timedOut));
      assert.equal(signals[1].aborted, true);
      assert.equal(retries().length, 1);
      slow.give(answers(r, '"p-8"'));
      await settle();
      held(REDRAW_LABELS.waitsUnread);
      retries()[0].focus();
      await press(retries()[0]);
      assert.equal(server.reviewReads[r.proposal.id], 3);
      assert.ok(focused("reviews-side"), "the focus is handed on");
      assert.ok(!says(REDRAW_LABELS.rereadFailed));
      assert.equal(approveButton().disabled, false);
      assert.equal(noteValue(), "Looks right");
    }),
);

test("leaving the review abandons its read and shows no error", LIMIT, () =>
  heldLimits(async (expire) => {
    for (const rereading of [false, true]) {
      const first = redrawReview();
      const second = redrawReview();
      serve(
        [first, second],
        {
          [first.proposal.id]: [ok(mergeOf(first))],
          [second.proposal.id]: [ok(mergeOf(second))],
        },
        { [first.proposal.id]: [conflict] },
        {
          [first.proposal.id]: rereading ? [answers(first), never] : [never],
        },
      );
      const signals = reviewSignals();
      const view = await show(first);
      if (rereading) await approve();
      const open = signals.at(-1);
      assert.equal(open.aborted, false);
      view.render(second);
      await settle();
      assert.equal(open.aborted, true);
      await expire();
      assert.equal(retries().length, 0);
      assert.ok(!says(LOADER_LABELS.timedOut));
      assert.equal(approveButton().disabled, false);
      unmountAll();
    }
  }),
);

test(
  "a decided review that did not answer lands on its heading after Try again",
  LIMIT,
  () =>
    heldLimits(async (expire) => {
      const r = redrawReview();
      const decided = structuredClone(r);
      decided.proposal.status = "changes-requested";
      serve(
        [r],
        { [r.proposal.id]: [ok(mergeOf(r))] },
        {},
        { [r.proposal.id]: [answers(r), never, answers(decided, '"p-2"')] },
      );
      await show(r);
      await press(radios()[1]);
      await press(button("reviews-decision", REVIEW_LABELS.requestChanges));
      await press(
        button("managed-decision", REVIEW_LABELS.confirmRequestChanges),
      );
      await expire();
      assert.ok(says(LOADER_LABELS.timedOut));
      retries()[0].focus();
      await press(retries()[0]);
      assert.equal(document.activeElement?.tagName, "H2");
    }),
);

test(
  "Try again that finds the proposal decided lands on its heading",
  LIMIT,
  () =>
    heldLimits(async (expire) => {
      const r = redrawReview();
      const decided = structuredClone(r);
      decided.proposal.status = "changes-requested";
      serve(
        [r],
        { [r.proposal.id]: [ok(mergeOf(r))] },
        { [r.proposal.id]: [conflict] },
        { [r.proposal.id]: [answers(r), never, answers(decided, '"p-2"')] },
      );
      await show(r);
      await approve();
      await expire();
      assert.ok(says(REDRAW_LABELS.rereadFailed));
      retries()[0].focus();
      await press(retries()[0]);
      assert.ok(!slot("reviews-decision"), "nothing left to decide");
      assert.equal(document.activeElement?.tagName, "H2");
    }),
);
