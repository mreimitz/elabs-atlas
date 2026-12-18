// DG-570: an approved design draft leaves the lists, and an open proposal
// keeps its draft out of the Trash. The database behaviour (three approvals,
// trash and restore, the 409, MCP against HTTP) is proven in
// scripts/integration/hosted-design-review.test.mjs; this checks the policy
// code, its sentence, the folder refusal and the SQL each list sends.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { folderBlockedMessage } from "../../server/managed/folder-trash.mjs";
import { readModelRepositories } from "../../server/managed/repositories/read-models.mjs";
import {
  facetsStatement,
  namedStatement,
} from "../../server/managed/search-query.mjs";
import { RECENT_CANDIDATES_SQL } from "../../server/managed/view-services.mjs";
import {
  OPEN_PROPOSAL_SQL,
  notArchivedDraftSql,
  proposalOpenMessage,
  proposalOpenRefusal,
} from "../../server/managed/archived-drafts.mjs";
import {
  fixture,
  NOW,
  documentResource as d,
} from "./managed-policy-fixtures.mjs";

const ARCHIVED = (alias) =>
  `NOT (${alias}.visibility='private' AND ${alias}.kind IN ('story-template','theme','document-design') AND EXISTS(SELECT 1 FROM public.proposals ap WHERE ap.submitted_document_id=${alias}.id AND ap.submitted_revision_id=${alias}.head_revision_id AND ap.status='approved'))`;

/** The fixture's `shared`, which carol may trash, with its deletion facts. */
function trashing(references) {
  const f = fixture();
  f.facts.complete.deletionReferences = true;
  f.facts.deletionReferences = {
    shared: {
      complete: true,
      hasRetainedForeignPublication: false,
      ...references,
    },
  };
  return evaluatePolicy({
    actor: f.actors.carol,
    facts: f.facts,
    now: NOW,
    action: "document.delete",
    resource: d(),
    operation: {},
  });
}
const OPEN = { id: "q1", authorId: "carol", designTitle: "Annual report" };

test("an open proposal refuses the Trash with proposal-open; none, or a missing fact, allows it", () => {
  assert.equal(trashing({}).allowed, true, "no openProposal fact is none");
  assert.equal(trashing({ openProposal: null }).allowed, true);
  const refused = trashing({ openProposal: OPEN });
  assert.equal(refused.allowed, false);
  assert.equal(refused.code, "proposal-open");
  // A retained foreign publication is still the first refusal.
  assert.equal(
    trashing({ hasRetainedForeignPublication: true, openProposal: OPEN }).code,
    "document-in-use",
  );
});

test("only a submitted proposal of a design draft counts as open", () => {
  assert.match(OPEN_PROPOSAL_SQL, /p\.status IN \('submitted'\)/);
  for (const status of [
    "changes-requested",
    "approved",
    "rejected",
    "withdrawn",
  ])
    assert.ok(!OPEN_PROPOSAL_SQL.includes(`'${status}'`), status);
  assert.match(
    OPEN_PROPOSAL_SQL,
    /s\.kind IN \('story-template','theme','document-design'\)/,
  );
  assert.match(OPEN_PROPOSAL_SQL, /p\.submitted_document_id=\$1/);
});

test("the refusal is a 409 conflict that names the design to the proposal's author", () => {
  const facts = { deletionReferences: { draft: { openProposal: OPEN } } };
  const refuse = (actor) => {
    let thrown;
    try {
      requireDecision(
        { allowed: false, code: "proposal-open" },
        {
          refusal: (code) => {
            assert.equal(code, "proposal-open");
            return proposalOpenRefusal(facts, "draft", actor);
          },
        },
      );
    } catch (error) {
      thrown = error;
    }
    assert.equal(thrown?.code, "proposal-open");
    return writeError(thrown);
  };
  const author = refuse({ id: "carol" });
  assert.equal(author.status, 409);
  assert.equal(author.code, "conflict");
  assert.equal(
    author.message,
    "This draft is proposed as a change to Annual report. Withdraw the proposal first, then move the draft to the Trash.",
  );
  // Anyone else learns no design title.
  assert.equal(
    refuse({ id: "dana" }).message,
    "This draft is proposed as a design change. Withdraw the proposal first, then move the draft to the Trash.",
  );
  // Without a refusal callback the code still passes through.
  assert.throws(
    () => requireDecision({ allowed: false, code: "proposal-open" }),
    (error) => {
      assert.equal(error.code, "proposal-open");
      assert.equal(writeError(error).status, 409);
      return true;
    },
  );
  // A tombstone stays the one not-found.
  assert.throws(
    () =>
      requireDecision(
        { allowed: false, code: "proposal-open" },
        { tombstone: true },
      ),
    { code: "not-found" },
  );
});

test("the design title is quoted only when it is fit to show", () => {
  const plain =
    "This draft is proposed as a design change. Withdraw the proposal first, then move the draft to the Trash.";
  for (const designTitle of [null, undefined, "", "   ", "a\u0000b", "a\nb", 7])
    assert.equal(
      proposalOpenMessage({ designTitle }),
      plain,
      String(designTitle),
    );
  assert.equal(proposalOpenMessage(), plain);
  const long = "x".repeat(250);
  assert.equal(
    proposalOpenMessage({ designTitle: `  ${long}  ` }),
    `This draft is proposed as a change to ${"x".repeat(200)}. Withdraw the proposal first, then move the draft to the Trash.`,
  );
});

test("a folder holding a draft under an open proposal names it and says to withdraw first", () => {
  assert.equal(
    folderBlockedMessage({
      name: "Box",
      documents: [{ title: "Theme (draft)", inUse: false, proposed: true }],
    }),
    "Atlas can't move “Box” to the Trash: “Theme (draft)” is a design draft still proposed; withdraw its proposal first.",
  );
  assert.equal(
    folderBlockedMessage({
      name: "Box",
      documents: [
        { title: "Plan", inUse: false },
        { title: "A (draft)", inUse: false, proposed: true },
        { title: "B (draft)", inUse: false, proposed: true },
      ],
    }),
    "Atlas can't move “Box” to the Trash: you can't delete the document “Plan”; “A (draft)” and “B (draft)” are design drafts still proposed; withdraw their proposals first.",
  );
});

/** Read models over a fake transaction that records every query. */
function recording() {
  const sent = [];
  const tx = {
    async query(text, values) {
      if (text.includes("to_regclass"))
        return { rows: [{ design_packages: true }] };
      sent.push({ text, values });
      return { rows: [] };
    },
  };
  return { reads: readModelRepositories(tx).readModels, sent };
}

test("the documents list leaves archived design drafts out unless archived: true", async () => {
  const tenantId = randomUUID();
  const ask = async (extra) => {
    const { reads, sent } = recording();
    await reads.documents.listCandidates({
      tenantId,
      visibility: "private",
      authorId: randomUUID(),
      after: null,
      limit: 5,
      ...extra,
    });
    return sent[0].text;
  };
  const listed = await ask({});
  assert.ok(listed.includes(ARCHIVED("documents")), listed);
  const all = await ask({ archived: true });
  assert.ok(!all.includes("ap.status='approved'"), all);
  // The owned-chart rule is independent of it.
  const owned = await ask({ owned: true });
  assert.ok(owned.includes(ARCHIVED("documents")), owned);
  for (const archived of [false, "yes", 1])
    await assert.rejects(ask({ archived }), { code: "invalid-input" });
});

test("ranked search and Home recent work leave archived design drafts out", () => {
  assert.equal(notArchivedDraftSql("d"), ARCHIVED("d"));
  const scope = {
    drafts: [randomUUID()],
    readable: [],
    unsettled: [],
    actorId: randomUUID(),
  };
  const q = { all: "'cloud'", any: "'cloud'", termWords: ["cloud"] };
  for (const filters of [{}, { kinds: ["theme"] }, { sort: "updated" }]) {
    const [sql] = namedStatement({
      q,
      scope,
      filters,
      page: { offset: 0, limit: 5 },
      now: "2026-12-18T00:00:00.000Z",
    });
    assert.ok(sql.includes(ARCHIVED("d")), JSON.stringify(filters));
    const [facets] = facetsStatement({ stage: "all", q, scope, filters });
    assert.ok(
      facets.includes(ARCHIVED("d")),
      `facets ${JSON.stringify(filters)}`,
    );
  }
  assert.ok(RECENT_CANDIDATES_SQL.includes(ARCHIVED("d")));
});
