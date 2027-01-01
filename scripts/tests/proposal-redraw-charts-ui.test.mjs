/**
 * DG-610 with DG-557: one document that is redrawn when it is published and that places a chart.
 * One approval names both the text and the charts that were shown. The server answers a changed
 * text, changed charts and both with the same bare 409 (`review-services.mjs`, `requireShownText`
 * before `requireShownCharts`), so after it both are read again, once, and one approval more ends
 * it. The selected review is rendered as it is, over a server that compares as the real one does.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  CSRF,
  errorBody,
  managedValidator,
  respond,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { publication } from "../../test-kit/fixtures/modules/managed-ui-collab.mjs";

const dom = installDom();
globalThis.IntersectionObserver = class {
  constructor(report) {
    this.report = report;
  }
  observe() {
    this.report([{ isIntersecting: true }]);
  }
  unobserve() {}
  disconnect() {}
};
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  ssr: { noExternal: [/components-charts/, /@visx/] },
  resolve: {
    alias: [
      {
        find: /^@elabs-ai\/components-editor$/,
        replacement: `${root}scripts/tests/helpers/diff-editor-stub.mjs`,
      },
    ],
  },
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
  ],
});
after(async () => {
  await server.close();
  dom.window.close();
});
const load = (file) => server.ssrLoadModule(`${root}src/${file}`);
const { APPROVAL_CHART_LABELS: L, NO_SHOWN_CHARTS } = await load(
  "managed/approval-charts.ts",
);
const { REVIEW_LABELS } = await load("managed/reviews-view.tsx");
const { ReviewEntry } = await load("reviews/proposal-entry.tsx");
const { applyApprovalGate, applyRedrawGate, holdForCharts } = await load(
  "reviews/decision-block.tsx",
);
const { REDRAW_LABELS } = await load("reviews/reviews-model.ts");
const { createManagedClient } = await load("managed/client.ts");
const { configureManaged } = await load("managed/store.ts");
const { COMPARE_LABELS } = await load("history/compare/compare-review.tsx");
const { Toaster, TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

/** A test that stops waiting fails by name instead of holding the run. */
const LIMIT = { timeout: 45_000 };
const PROPOSAL = uuid(810);
const OTHER = uuid(811);
const REVISION = uuid(812);
const CHART = uuid(813);
const SUBJECT = uuid(814);
const DOC = uuid(815);
const PUBLICATION = uuid(816);
const LIVE = uuid(817);
const NOTE = "Looks right to me.";
const digest = (c) => c.repeat(64);
const YAML = `# Report\n\nProse.\n\n::chart-asset{ref=ws/${CHART}}\n`;
const headline = (state) => `Chart state ${state}`;
const publishedLine = (state) => `Redrawn state ${state}`;

const chartText = (title) =>
  JSON.stringify({
    chart: 1,
    title,
    form: "line",
    data: {
      columns: [
        { key: "month", label: "Month", type: "date" },
        { key: "share", label: "Share", type: "number" },
      ],
      rows: [
        ["2026-01", 91],
        ["2026-02", 92],
      ],
    },
    encoding: { x: "month", y: ["share"] },
    text: { headline: { text: title } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
  });
const valid = (schema, body) => {
  const validate = managedValidator(schema);
  assert.ok(validate(body), `${schema}: ${JSON.stringify(validate.errors)}`);
  return body;
};
const chartsAnswer = (state, fingerprint = digest(state)) =>
  valid("ApprovalCharts", {
    charts: [
      {
        position: 0,
        state: "published-with-this",
        readsTable: false,
        documentId: CHART,
        revisionId: uuid(820),
        contentHash: `sha256:${"c".repeat(64)}`,
        yaml: chartText(headline(state)),
      },
    ],
    total: 1,
    next: null,
    alongCharts: 0,
    publishedChartsDigest: fingerprint,
  });
const mergeAnswer = (id, state, over = {}) =>
  valid("ProposalMerge", {
    proposalId: id,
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
      yaml: `${publishedLine(state)}\n`,
      exactYamlDiff: `--- a\n+++ b\n@@ -1 +1 @@\n-# Report\n+${publishedLine(state)}\n`,
    },
    publishedTextDigest: digest(state),
    ...over,
  });
/** The merge of a proposal that is decided or withdrawn: nothing would publish, no redraw. */
const decidedMerge = (id) => {
  const { redraw: _none, ...merge } = mergeAnswer(id, "a", {
    status: "unavailable",
    publishedTextDigest: null,
  });
  return valid("ProposalMerge", merge);
};
const conflict = () =>
  respond(409, errorBody("conflict", "Request conflicts with current state."));

/**
 * The server's state: the text and the charts an approval would publish now, each by one letter.
 * An approval is checked in the real order: the tag, then the text, then the charts; a digest
 * that is not sent is not checked. Once it is no longer submitted its charts are a 404, and once
 * it is decided or withdrawn its merge has no redraw (`proposalCharts`, `mergePreview`). `hold.merge`/`hold.charts` may answer a read instead.
 */
function atlas(given = {}) {
  const state = {
    text: "a",
    charts: "a",
    etag: '"1"',
    status: "submitted",
    redrawDesign: "public-style",
    proposal: {},
    hold: {},
    rest: {},
    ...given,
  };
  const sent = [];
  const reads = { review: 0, merge: 0, charts: 0 };
  const reviewOf = (id) => ({
    proposal: {
      id,
      kind: "doc",
      status: state.status,
      baseStatus: "current",
      targetDocumentId: null,
      targetFolderId: null,
      targetFolderPath: null,
      createdDocumentId: null,
      expectedPublicationId: null,
      submittedRevisionId: REVISION,
      submittedTitle: "Report",
      summary: "",
      author: { id: uuid(821), displayName: "Ada" },
      createdAt: "2026-12-30T10:00:00.000Z",
      decisionActor: null,
      decisionAt: null,
      decisionComment: null,
      redrawDesign: state.redrawDesign,
      ...state.proposal,
    },
    access: { capabilities: {} },
    submitted: {
      root: { yaml: YAML, diagnostics: [] },
      components: [],
      catalog: [],
      assets: [],
    },
    base: null,
    comparison: {
      exactYamlDiff: "",
      changes: [],
      semanticStatus: "unchanged",
    },
  });
  const real = createManagedClient(async (input, init = {}) => {
    const url = String(input);
    if (url === "/api/auth/csrf") return respond(200, { token: CSRF });
    const [, id, what] = /\/proposals\/([^/]+)\/(\w+)$/.exec(url) ?? [];
    if (what === "merge") {
      reads.merge += 1;
      return (
        state.hold.merge?.(reads.merge) ??
        respond(
          200,
          ["submitted", "changes-requested"].includes(state.status)
            ? mergeAnswer(id, state.text)
            : decidedMerge(id),
        )
      );
    }
    if (what === "charts") {
      reads.charts += 1;
      return (
        state.hold.charts?.(reads.charts) ??
        (state.status === "submitted"
          ? respond(200, chartsAnswer(state.charts))
          : respond(404, errorBody("not-found")))
      );
    }
    if (what === "approve") {
      const body = valid("ApproveRequest", JSON.parse(init.body));
      sent.push(body);
      if (state.refuses) return state.refuses();
      if (new Headers(init.headers).get("If-Match") !== state.etag)
        return respond(412, errorBody("precondition-failed", "Changed."));
      for (const [given, now] of [
        [body.publishedTextDigest, state.text],
        [body.publishedChartsDigest, state.charts],
      ])
        if (given !== undefined && given !== digest(now)) return conflict();
      return respond(201, publication(), { ETag: '"9"' });
    }
    return respond(404, errorBody("not-found"));
  });
  configureManaged({
    client: {
      getProposalCharts: real.getProposalCharts,
      getProposalMerge: real.getProposalMerge,
      approveProposal: real.approveProposal,
      getReview: async (id) => {
        reads.review += 1;
        return { value: reviewOf(id), etag: state.etag };
      },
      ...state.rest,
    },
  });
  return { state, sent, reads };
}

const tick = () => act(() => new Promise((done) => setTimeout(done, 20)));
async function until(condition, what) {
  const deadline = Date.now() + 20_000;
  while (!condition() && Date.now() < deadline) await tick();
  assert.ok(condition(), what);
}
const rest = async () => {
  for (let i = 0; i < 6; i += 1) await tick();
};
const later = () => {
  let settle;
  const promise = new Promise((resolve) => (settle = resolve));
  return { promise, settle: (value) => act(async () => settle(value)) };
};

// Assert on `!slot(…)`, never on the element: see proposal-redraw-ui.test.mjs.
const slot = (name) => document.querySelector(`[data-slot="${name}"]`);
const text = (name) => slot(name)?.textContent ?? null;
const says = (words) => document.body.textContent.includes(words);
const button = (scope, label) =>
  [...(scope?.querySelectorAll("button") ?? [])].find(
    (node) => node.textContent === label,
  );
const click = async (node) => {
  assert.ok(node, "the control is there");
  await act(async () => node.click());
  await tick();
};
const tabOf = (label) =>
  [...document.querySelectorAll('[role="tab"]')].find(
    (node) => node.textContent === label,
  );
const selected = (label) =>
  tabOf(label)?.getAttribute("aria-selected") === "true";
async function openTab(label) {
  const tab = tabOf(label);
  assert.ok(tab, `the ${label} tab`);
  await act(async () =>
    tab.dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    ),
  );
  await tick();
}
const approveButton = () =>
  button(slot("reviews-decision"), REVIEW_LABELS.approve);
const free = () => approveButton()?.disabled === false;
const note = () => document.getElementById("managed-decision-comment");
const write = (value) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    ).set.call(note(), value);
    note().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const approve = async () => {
  assert.ok(free(), "Approve is offered");
  approveButton().focus();
  await click(approveButton());
  await until(() => Boolean(slot("managed-decision-confirm")), "the question");
  await click(slot("managed-decision-confirm"));
};
const named = (sent) =>
  sent.map((body) => [body.publishedTextDigest, body.publishedChartsDigest]);
const chartShown = (state) => says(headline(state));
const seeChart = async (state = "a") => {
  await openTab(REVIEW_LABELS.submitted);
  await until(() => chartShown(state), "the chart");
};

async function shown(run) {
  // The threads beside the review have a client of their own; they are not this file's subject.
  const priorFetch = globalThis.fetch;
  globalThis.fetch = async () => respond(403, errorBody("forbidden"));
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  const show = (id) =>
    act(async () =>
      app.render(
        h(
          ThemeProvider,
          { storageKey: null, motionStorageKey: null },
          h(
            TooltipProvider,
            null,
            h(ReviewEntry, {
              selection: { kind: "proposal", id },
              subjectId: SUBJECT,
            }),
            h(Toaster),
          ),
        ),
      ),
    );
  try {
    await show(PROPOSAL);
    await until(() => Boolean(approveButton()), "the decision");
    await run({ show });
  } finally {
    await act(async () => app.unmount());
    host.remove();
    globalThis.fetch = priorFetch;
  }
}

test(
  "one approval names the text and the charts that were shown, and neither when there is none",
  LIMIT,
  async () => {
    for (const [given, looks, expected] of [
      [{}, true, [digest("a"), digest("b")]],
      [{}, false, [digest("a"), undefined]],
      [{ redrawDesign: null }, true, [undefined, digest("b")]],
      [{ redrawDesign: null }, false, [undefined, undefined]],
    ]) {
      const { sent } = atlas({ charts: "b", ...given });
      await shown(async () => {
        if (looks) await seeChart("b");
        await until(free, "Approve");
        await approve();
        assert.deepEqual(named(sent), [expected]);
        assert.deepEqual(
          [
            "publishedTextDigest" in sent[0],
            "publishedChartsDigest" in sent[0],
          ],
          expected.map((value) => value !== undefined),
        );
      });
    }
  },
);

test(
  "Approve is free only when the text and the charts both are, and one reason is said at a time",
  LIMIT,
  async () => {
    for (const textFirst of [true, false]) {
      const merge = later();
      const charts = later();
      atlas({
        hold: { merge: () => merge.promise, charts: () => charts.promise },
      });
      await shown(async () => {
        await openTab(REVIEW_LABELS.submitted);
        await until(() => says(L.placeLoading), "the charts load");
        assert.ok(!free());
        assert.equal(text("reviews-approve-waiting"), REDRAW_LABELS.loading);
        assert.ok(!says(L.waiting), "the text's reason stands alone");
        if (textFirst) {
          await merge.settle(respond(200, mergeAnswer(PROPOSAL, "a")));
          await until(() => says(L.waiting), "the charts' reason");
          assert.ok(!free());
          assert.equal(
            text("reviews-approve-waiting"),
            "",
            "not announced as available while the charts hold it",
          );
          await charts.settle(respond(200, chartsAnswer("a")));
        } else {
          await charts.settle(respond(200, chartsAnswer("a")));
          await until(() => chartShown("a"), "the chart");
          assert.ok(!free());
          assert.equal(text("reviews-approve-waiting"), REDRAW_LABELS.loading);
          await merge.settle(respond(200, mergeAnswer(PROPOSAL, "a")));
        }
        await until(free, "Approve");
        assert.ok(!says(L.waiting));
      });
    }
  },
);

test("the design report still holds Approve beside a readable text, and the order is text, report, charts", () => {
  const choices = [{ value: "approve", label: "A", action: "A" }];
  const proposal = { targetFolderId: null, baseStatus: "current" };
  const merge = { status: "ready", merge: mergeAnswer(PROPOSAL, "a") };
  const loading = { ...NO_SHOWN_CHARTS, status: "loading" };
  const gate = (read, reason, charts) => {
    const [{ waiting, held }] = holdForCharts(
      applyRedrawGate(applyApprovalGate(choices, { reason }), read, proposal),
      charts,
    );
    return [waiting ?? null, held ?? null];
  };
  assert.deepEqual(gate({ status: "loading" }, "Report.", loading), [
    REDRAW_LABELS.loading,
    null,
  ]);
  assert.deepEqual(gate(merge, "Report.", loading), ["Report.", null]);
  assert.deepEqual(gate(merge, null, loading), [null, L.waiting]);
  assert.deepEqual(gate(merge, null, NO_SHOWN_CHARTS), [null, null]);
});

for (const [what, now, words] of [
  ["both", { text: "b", charts: "c" }, REDRAW_LABELS.changedWithCharts],
  ["only the text", { text: "b" }, REDRAW_LABELS.changedWithCharts],
  ["only the charts", { charts: "c" }, REDRAW_LABELS.checkChartsAgain],
])
  test(
    `refused because ${what} changed: both are read again, it is said once, and the next approval goes through`,
    LIMIT,
    async () => {
      const { state, sent, reads } = atlas();
      await shown(async () => {
        await seeChart();
        // They look elsewhere before they decide: the refusal brings them back.
        await openTab(REVIEW_LABELS.changes);
        await write(NOTE);
        await until(free, "Approve");
        const landings = [];
        const onFocus = ({ target }) => {
          if (!target.closest('[data-slot="managed-decision"]'))
            landings.push(target.dataset.slot ?? target.tagName);
        };
        Object.assign(state, now);
        const before = { ...reads };
        approveButton().focus();
        document.addEventListener("focusin", onFocus);
        try {
          await approve();
          await until(() => Boolean(slot("reviews-redraw-changed")), "why");
          await until(() => chartShown(state.charts), "the charts as they are");
          await until(free, "Approve is back");
          await rest();
        } finally {
          document.removeEventListener("focusin", onFocus);
        }
        assert.equal(sent.length, 1, "nothing is approved for them");
        assert.ok(!slot("managed-decision"), "the question is closed");
        assert.equal(text("reviews-redraw-changed"), words);
        assert.equal(document.querySelectorAll('[role="alert"]').length, 1);
        assert.ok(!says(L.changedSince), "not said the charts' way as well");
        assert.ok(says(publishedLine(state.text)), "the text as it is");
        assert.ok(selected(REVIEW_LABELS.submitted), "where they looked");
        assert.deepEqual(
          reads,
          {
            review: before.review + 1,
            merge: before.merge + 1,
            charts: before.charts + 1,
          },
          "each is read again once",
        );
        assert.equal(note().value, NOTE);
        assert.deepEqual(landings, ["reviews-redraw-changed"], "one landing");
        assert.ok(document.activeElement === slot("reviews-redraw-changed"));
        await approve();
        assert.deepEqual(named(sent), [
          [digest("a"), digest("a")],
          [digest(state.text), digest(state.charts)],
        ]);
        assert.equal(sent[1].comment, NOTE);
        await until(() => !slot("reviews-redraw-changed"), "it is over");
      });
    },
  );

test(
  "a row they had closed opens again after such a refusal",
  LIMIT,
  async () => {
    const { state } = atlas();
    await shown(async () => {
      await seeChart();
      await click(document.querySelector("[data-expanded] button"));
      assert.ok(!chartShown("a"));
      state.charts = "c";
      await approve();
      await until(() => chartShown("c"), "the charts as they are now");
    });
  },
);

test(
  "charts that cannot be read again do not refuse for ever: the next approval leaves them out",
  LIMIT,
  async () => {
    const { state, sent } = atlas({
      hold: {
        charts: (n) =>
          n > 1 ? respond(503, errorBody("store-unavailable")) : undefined,
      },
    });
    await shown(async () => {
      await seeChart();
      state.charts = "c";
      await approve();
      await until(() => says(L.approveWithout), "what it means");
      assert.equal(text("reviews-redraw-changed"), REDRAW_LABELS.checkAgain);
      await approve();
      assert.deepEqual(named(sent), [
        [digest("a"), digest("a")],
        [digest("a"), undefined],
      ]);
    });
  },
);

test(
  "a changed text beside charts that cannot be read asks only for the text to be read",
  LIMIT,
  async () => {
    const { state } = atlas({
      hold: {
        charts: (n) =>
          n > 1 ? respond(503, errorBody("store-unavailable")) : undefined,
      },
    });
    await shown(async () => {
      await seeChart();
      state.text = "b";
      await approve();
      await until(() => says(L.approveWithout), "the charts have failed");
      assert.equal(text("reviews-redraw-changed"), REDRAW_LABELS.changed);
    });
  },
);

test(
  "the same text and charts refused twice cannot go through; other charts start the count again",
  LIMIT,
  async () => {
    const { state, sent } = atlas({ refuses: conflict });
    await shown(async () => {
      await seeChart();
      const refusedWith = async (words) => {
        const before = sent.length;
        await until(free, "Approve");
        await approve();
        await until(
          () => text("reviews-redraw-changed") === words && free(),
          words,
        );
        assert.equal(sent.length, before + 1);
      };
      const cannot = `${REDRAW_LABELS.refusedAgain} ${REDRAW_LABELS.otherDecisions}`;
      await refusedWith(REDRAW_LABELS.checkChartsAgain);
      // The charts move on after this refusal, so the next approval names others.
      state.charts = "c";
      await refusedWith(REDRAW_LABELS.checkChartsAgain);
      await until(() => chartShown("c"), "the charts as they are now");
      assert.equal(
        text("reviews-redraw-changed"),
        REDRAW_LABELS.checkChartsAgain,
      );
      await refusedWith(REDRAW_LABELS.checkChartsAgain);
      await refusedWith(cannot);
      assert.deepEqual(
        sent.map((body) => body.publishedChartsDigest),
        [digest("a"), digest("a"), digest("c"), digest("c")],
      );
    });
  },
);

test(
  "refused twice over charts that were not looked at again, the page does not say it cannot go through",
  LIMIT,
  async () => {
    const held = [later(), later(), later()];
    const { state, sent } = atlas({
      hold: { charts: (n) => held[n - 2]?.promise },
    });
    await shown(async () => {
      await seeChart();
      state.charts = "c";
      await approve();
      await until(
        () => text("reviews-redraw-changed") === REDRAW_LABELS.checkChartsAgain,
        "the first refusal",
      );
      // Away before the charts have loaded: the approval names the old ones once more.
      await openTab(REVIEW_LABELS.changes);
      const said = new Set();
      const watch = new window.MutationObserver(() =>
        said.add(text("reviews-redraw-changed")),
      );
      watch.observe(document.body, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      await approve();
      await until(
        () => text("reviews-redraw-changed") === REDRAW_LABELS.notRecorded,
        "nothing more is known while the charts load",
      );
      assert.equal(sent.length, 2);
      // Away once more: the last fingerprint shown is still the refused one.
      await openTab(REVIEW_LABELS.changes);
      await until(
        () => text("reviews-redraw-changed") === REDRAW_LABELS.checkChartsAgain,
        "the charts are still to be looked at",
      );
      await openTab(REVIEW_LABELS.submitted);
      await held[2].settle(respond(200, chartsAnswer("c")));
      await until(() => chartShown("c") && free(), "the charts as they are");
      assert.equal(
        text("reviews-redraw-changed"),
        REDRAW_LABELS.checkChartsAgain,
      );
      watch.disconnect();
      assert.ok(
        ![...said].some((words) => words?.includes(REDRAW_LABELS.refusedAgain)),
        "never said on the way",
      );
      await approve();
      assert.deepEqual(named(sent), [
        [digest("a"), digest("a")],
        [digest("a"), digest("a")],
        [digest("a"), digest("c")],
      ]);
      assert.ok(!slot("reviews-redraw-changed"), "the third is accepted");
    });
  },
);

test(
  "without charts shown, a refused text is said as before and the page stays where it is",
  LIMIT,
  async () => {
    const { state, reads } = atlas();
    await shown(async () => {
      await until(free, "Approve");
      state.text = "b";
      await approve();
      await until(
        () => text("reviews-redraw-changed") === REDRAW_LABELS.changed,
        "why",
      );
      assert.ok(selected(REVIEW_LABELS.changes));
      assert.equal(reads.charts, 0);
    });
  },
);

test(
  "a new state of the review goes the reload's way, and the old text is never approvable meanwhile",
  LIMIT,
  async () => {
    const second = later();
    const { state, sent } = atlas({
      hold: {
        merge: (n) =>
          n > 1 ? second.promise.then((answer) => answer()) : undefined,
      },
    });
    await shown(async () => {
      await seeChart();
      await write(NOTE);
      await until(free, "Approve");
      Object.assign(state, { etag: '"2"', text: "b", charts: "c" });
      await approve();
      const reload = button(slot("managed-decision"), REVIEW_LABELS.reload);
      assert.ok(reload, "the reload");
      assert.ok(!slot("reviews-redraw-changed"), "not both ways");
      await click(reload);
      await until(() => chartShown("c"), "the charts as they are now");
      assert.ok(!free(), "the text is not read yet");
      assert.ok(!says(publishedLine("a")));
      // A fresh answer per read: the reload starts one read, drops it and starts the next.
      await second.settle(() => respond(200, mergeAnswer(PROPOSAL, "b")));
      await until(free, "Approve is back");
      assert.equal(note().value, NOTE);
      await approve();
      assert.deepEqual(named(sent).at(-1), [digest("b"), digest("c")]);
    });
  },
);

test(
  "another proposal starts without the note, the notice and the charts of the last",
  LIMIT,
  async () => {
    const { state, sent } = atlas();
    await shown(async ({ show }) => {
      await seeChart();
      await write(NOTE);
      await until(free, "Approve");
      Object.assign(state, { text: "b", charts: "c" });
      await approve();
      await until(() => Boolean(slot("reviews-redraw-changed")), "why");
      assert.equal(note().value, NOTE);
      await show(OTHER);
      await until(free, "the other proposal");
      assert.equal(note().value, "");
      assert.ok(!slot("reviews-redraw-changed"));
      await approve();
      assert.deepEqual(named(sent).at(-1), [digest("b"), undefined]);
    });
  },
);

test(
  "refused because it was decided meanwhile: only the decided proposal's heading takes the focus",
  LIMIT,
  async () => {
    const { state } = atlas();
    await shown(async () => {
      await seeChart();
      await until(free, "Approve");
      Object.assign(state, { text: "b", charts: "c", status: "rejected" });
      await approve();
      await until(() => !slot("reviews-decision"), "nothing to decide");
      await until(() => says(REDRAW_LABELS.alreadyDecided), "what happened");
      await rest();
      assert.equal(document.activeElement?.tagName, "H2");
      assert.ok(document.activeElement.isConnected);
      assert.ok(!slot("reviews-redraw-changed"));
    });
  },
);

test(
  "a merged text that cannot be published: one reason keeps Approve off, and a null fingerprint is never sent",
  LIMIT,
  async () => {
    // The merge read knows it: nothing can be approved, whatever the charts are doing.
    const charts = later();
    const merge = mergeAnswer(PROPOSAL, "a", {
      status: "conflicts",
      currentPublicationId: PUBLICATION,
      yaml: null,
      conflicts: [{ path: [0], base: "A\n", ours: "B\n", theirs: "C\n" }],
      publishedTextDigest: null,
    });
    const known = atlas({
      proposal: { baseStatus: "stale" },
      hold: {
        merge: () => respond(200, merge),
        charts: () => charts.promise,
      },
    });
    await shown(async () => {
      await openTab(REVIEW_LABELS.submitted);
      await until(() => says(L.placeLoading), "the charts load");
      const oneReason = () => {
        assert.ok(!free());
        assert.equal(text("reviews-approve-waiting"), REDRAW_LABELS.blocked);
        assert.ok(!slot("reviews-approve-hint"), "no second reason");
      };
      oneReason();
      await charts.settle(respond(200, chartsAnswer("a", null)));
      await until(() => chartShown("a"), "the chart");
      oneReason();
      assert.equal(known.sent.length, 0);
    });
    // Only the approval finds out: the fingerprint is left out, and the same one reason follows.
    const late = atlas({
      hold: { charts: () => respond(200, chartsAnswer("a", null)) },
      refuses: () => respond(409, errorBody("merge-conflict", "They clash.")),
    });
    await shown(async () => {
      await seeChart();
      await until(free, "Approve");
      await approve();
      await until(() => Boolean(slot("reviews-redraw-changed")), "why");
      assert.deepEqual(named(late.sent), [[digest("a"), undefined]]);
      assert.ok(!("publishedChartsDigest" in late.sent[0]));
      assert.ok(!free());
      assert.equal(text("reviews-approve-waiting"), REDRAW_LABELS.blocked);
      assert.ok(!slot("reviews-approve-hint"), "no second reason");
      assert.ok(!slot("managed-decision"));
    });
  },
);

test(
  "in the comparison a refusal opens the Visual tab again with the charts as they are now",
  LIMIT,
  async () => {
    const revision = (id) => ({
      id,
      documentId: DOC,
      yaml: id === LIVE ? "# Report\n" : YAML,
      diagnostics: [],
      createdAt: "2026-12-30T10:00:00.000Z",
      author: { id: uuid(821), displayName: "Ada" },
    });
    const { state, sent, reads } = atlas({
      proposal: { targetDocumentId: DOC, expectedPublicationId: PUBLICATION },
      rest: {
        getPublication: async () => ({
          id: PUBLICATION,
          documentId: DOC,
          revisionId: LIVE,
          number: 1,
        }),
        getDocumentViews: async () => {
          throw new Error("no views");
        },
        historyCompare: async (_id, from, to) => ({
          fromRevisionId: from,
          toRevisionId: to,
          semanticStatus: "unavailable",
          summary: {
            added: 0,
            changed: 0,
            removed: 0,
            linesAdded: 1,
            linesRemoved: 0,
            resolvedThreads: 0,
          },
          structured: [],
          structuredTruncated: false,
          hunks: [],
          hunksTruncated: false,
          visual: { before: null, after: null, marks: [] },
          resolvedThreads: [],
        }),
        getRevision: async (_id, id) => revision(id),
        documentReferences: async (_id, revisionId, view) => ({
          view,
          documentId: DOC,
          revisionId,
          publicationId: null,
          changedSinceApproval: 0,
          embeds: [],
        }),
      },
    });
    await shown(async () => {
      await until(() => Boolean(tabOf(COMPARE_LABELS.visual)), "the tabs");
      await openTab(COMPARE_LABELS.visual);
      await until(() => chartShown("a"), "the chart");
      // Twice: the second refusal finds the page already told to open there.
      for (const next of ["c", "d"]) {
        await openTab(COMPARE_LABELS.text);
        await until(free, "Approve");
        state.charts = next;
        const before = reads.charts;
        await approve();
        await until(() => chartShown(next), "the charts as they are now");
        assert.ok(selected(COMPARE_LABELS.visual));
        assert.equal(reads.charts, before + 1);
      }
      await until(free, "Approve");
      await approve();
      assert.deepEqual(named(sent).at(-1), [digest("a"), digest("d")]);
    });
  },
);
