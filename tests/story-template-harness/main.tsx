/**
 * DG-228 D4 test harness: the template UI on a static page, served by a throwaway Vite server
 * (scripts/tests/story-template-browser.mjs, port 5307). It draws the shipped parts over the
 * pilot story on the workspace template, with a stand-in client that answers from
 * fixtures.mjs (each answer is checked against the contract by the browser test):
 *
 * - `view=panel`: the real Properties window (`DocumentPropertiesDialog`) of a story whose own
 *   slides pin 1.0.0 and whose shared section's story pins 1.1.0, so its Template section lists
 *   both, and Compare draws each slide under its own version;
 * - `view=inbox`: the inbox panel with a story's two template entries (one a major migration
 *   with problems on 20 slides) and another story's entry;
 * - `view=review`: a template proposal's Stories tab (`TemplateProposalReview`).
 *
 * Stand-ins: the client is `configureManaged`'s test seam; the text store is a page variable
 * that records every written text (`harness.edits`) in place of `markdownTextActions.setText`;
 * template contracts come from `contractFromManifest` with the contract fixture's icon sets in
 * place of `GET /api/v1/story-contract`.
 *
 * Query: `theme=light|dark`, `view=panel|inbox|review`, `reader=1` (the panel read-only).
 */
import { harnessTheme } from "../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../src/index.css";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { useState } from "react";
import { createRoot } from "react-dom/client";
const pilotText = packCheckText("presentations/pilot-ai-analysis.md");
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import { ManagedApiError, type ManagedClient } from "../../src/managed/client";
import { DocumentPropertiesDialog } from "../../src/managed/document-properties-dialog";
import {
  managedDocumentActions,
  type ShownManagedDocument,
} from "../../src/managed/document-store";
import { parseInboxPage } from "../../src/managed/guards";
import { InboxPanel } from "../../src/managed/inbox-button";
import { configureManaged } from "../../src/managed/store";
import { TemplateProposalReview } from "../../src/managed/template-proposal-review";
import * as F from "./fixtures.mjs";
import { packCheckText } from "../pack-content";
// The generic contract and version samples (core, every pack): the case is the same under any pack.
import fixtureContract from "../fixtures/presentation-contract/corporate.mjs";
import {
  corporateAt100,
  corporateTest110,
} from "../fixtures/presentation-contract/corporate-sample-versions.mjs";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const view = params.get("view") ?? "panel";
const reader = params.get("reader") === "1";

const icons = Object.fromEntries(
  (
    fixtureContract as { icons: { sets: { id: string; icons: string[] }[] } }
  ).icons.sets.map((set) => [set.id, set.icons]),
);
// 1.0.0 is the shipped text set back to 1.0.0; the proposal under review a test 1.1.0 whose
// cover title moved (corporate-sample-versions.mjs).
const firstText = corporateAt100();
const nextText = corporateTest110();
const contractOf = (text: string) => {
  const parsed = parseTemplate(text);
  if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
  return contractFromManifest(parsed.manifest, { icons });
};
const templates: Record<string, string> = {
  [F.PUB_10]: firstText,
  [F.PUB_11]: nextText,
};
const texts: Record<string, string> = {
  [F.LINKED]: F.linkedText(pilotText),
  [F.REVIEW_A]: F.storyText(pilotText),
  [F.REVIEW_B]: F.linkedText(pilotText),
  [F.STORY]: F.longStoryText(pilotText),
};
const reads: string[] = [];
const fake = {
  async getStoryTemplatePanel(id: string) {
    reads.push(`panel ${id}`);
    return F.panels[id];
  },
  async getDocument(id: string) {
    return { value: { id, headRevisionId: `head-${id}` }, etag: "x" };
  },
  async getRevision(documentId: string) {
    reads.push(`revision ${documentId}`);
    return { yaml: texts[documentId] };
  },
  async getTemplatePublicationContract(publicationId: string) {
    reads.push(`contract ${publicationId}`);
    return { contract: contractOf(templates[publicationId]!) };
  },
  async getPublicationSnapshot(publicationId: string) {
    return { snapshot: { root: { yaml: templates[publicationId] } } };
  },
  async getTemplateMigrationDetail() {
    return F.migrationDetail(pilotText);
  },
  async getTemplateProposalReview() {
    return F.proposalReview();
  },
  async getProposalStoryContract() {
    reads.push("proposal contract");
    return { contract: contractOf(nextText) };
  },
  // The Design area this tenant has not opened: the template pickers list no other design.
  async getDesignArea() {
    throw new ManagedApiError(404, "not-found", "No design area.");
  },
} as unknown as ManagedClient;
configureManaged({ client: fake });

// The story's own contract read (`GET /api/v1/story-contract`, story-contract-client.ts) answers
// from the same two versions: 1.0.0 and 1.1.0, the newest when the story names none.
const versions: Record<string, string> = {
  "1.0.0": F.PUB_10,
  "1.1.0": F.PUB_11,
};
const pageFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(
    typeof input === "string" || input instanceof URL ? input : input.url,
    location.href,
  );
  if (url.pathname !== "/api/v1/story-contract") return pageFetch(input, init);
  const version = url.searchParams.get("version") ?? "1.1.0";
  const publicationId = versions[version];
  reads.push(`story contract ${version}`);
  if (!publicationId)
    return Response.json(
      { error: "No such version.", code: "not-found" },
      { status: 404 },
    );
  return Response.json({
    template: url.searchParams.get("template"),
    version,
    publicationId,
    documentId: F.TEMPLATE,
    contract: contractOf(templates[publicationId]!),
  });
};

const edits: string[] = [];
declare global {
  interface Window {
    harness: { edits: string[]; reads: string[]; text: () => string };
  }
}
let current = F.storyText(pilotText);
window.harness = { edits, reads, text: () => current };

function Panel() {
  const [text, setText] = useState(current);
  return (
    <DocumentPropertiesDialog
      text={text}
      readOnly={reader}
      onChange={(next) => {
        edits.push(next);
        current = next;
        setText(next);
      }}
    />
  );
}

function Inbox() {
  const items = parseInboxPage({
    items: F.inboxEntries(pilotText),
    nextCursor: null,
  }).items;
  return (
    <div className="mx-auto w-full max-w-sm rounded-md border border-border bg-popover p-2">
      <InboxPanel
        headingId="inbox-heading"
        count={{ unread: 2, more: false }}
        list={{
          items,
          cursor: null,
          status: "ready",
          error: null,
          emptyContinuation: false,
        }}
        onRetry={() => undefined}
        onMore={() => undefined}
        onMarkRead={async () => true}
        onMarkAllRead={async () => true}
        onNavigate={() => undefined}
      />
    </div>
  );
}

function Review() {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col p-4">
      <TemplateProposalReview
        proposalId={F.PROPOSAL}
        currentPublicationId={F.PUB_10}
        submittedYaml={nextText}
      />
    </div>
  );
}

if (view === "panel") {
  managedDocumentActions.show({
    path: "managed/story",
    document: { id: F.STORY, kind: "story", title: F.LONG_TITLE },
  } as unknown as ShownManagedDocument);
  managedDocumentActions.openDialog("properties");
}

createRoot(document.getElementById("app")!).render(
  <TooltipProvider>
    <main className="flex flex-1 flex-col p-4">
      {view === "inbox" ? (
        <Inbox />
      ) : view === "review" ? (
        <Review />
      ) : (
        <Panel />
      )}
    </main>
  </TooltipProvider>,
);
document.documentElement.dataset.harness = "ready";
