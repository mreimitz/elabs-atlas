/**
 * DG-325 test harness: hosted Atlas's Design area page (`DesignAreaPage`, the component
 * `managed-route.tsx` draws for `#m/design[/section[/id]]`) on a static page, served by a
 * throwaway Vite server (scripts/tests/design-area-browser.mjs). Its data comes from the real
 * managed client over HTTP; the browser test answers every `/api/` request (request
 * interception), so the page reads, parses and draws exactly what the hosted server would send.
 *
 * Query: `theme=light|dark`, `subject=<person's id>&name=<their name>` (a hosted session for them). The
 * address's hash is the page's route, as in the product. The Reviews modal is mounted as the hosted
 * shell mounts it, for DG-326's report (scripts/tests/design-review-browser.mjs). `trash=<id>` also
 * opens the Move to Trash dialog for that document, for the refusal a published draft gets.
 * `announce=suggest|folder|component&source=<id>` draws what asks for a review of that document or
 * folder, for the toast that shows as the Reviews modal opens; `own=1` makes them the document's
 * owner, who publishes at once.
 */
import { harnessTheme } from "../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../src/index.css";
import "../../src/compat/monaco-environment";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import {
  appThemes as packThemes,
  installSchemeMarker,
} from "../../src/themes/app-theme";
import { PageCacheProvider } from "../../src/managed/page-cache";
import { modeActions, HOME_TAB } from "../../src/shell/mode-store";
import { Toaster } from "@elabs-ai/components-ui";
import { DiagramShell } from "../../src/shell/diagram-shell";
import { DesignAreaPage } from "../../src/design/design-area-page";
import { hostedPublicationSource } from "../../src/managed/component-publication";
import { DeleteDocumentDialog } from "../../src/managed/delete-document";
import type {
  ManagedDocument,
  ManagedFolder,
  ManagedRevision,
} from "../../src/managed/guards";
import { SubmitProposalDialog } from "../../src/managed/proposals";
import { PublishFolderDialog } from "../../src/managed/publish-folder-dialog";
import { managedClient } from "../../src/managed/store";
import { ReviewsModal } from "../../src/reviews/reviews-modal";
import { reviewsActions, useReviews } from "../../src/reviews/reviews-store";
import { setManagedRoutes, useRoute } from "../../src/routes/use-hash";
import { GateSessionProvider } from "../../src/shell/sign-in-screen";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
// DG-619: the neutral scheme marker follows the theme, as in the app (src/main.tsx); without it a
// dark run kept the page's light marker and no dark-only rule applied.
installSchemeMarker();
setManagedRoutes(true);

if (params.has("shell")) {
  modeActions.addTab(HOME_TAB);
  modeActions.addTab("ws/00000000-0000-4000-8000-00000000abcd");
}

const subject =
  params.get("subject") ??
  (params.has("shell") ? "00000000-0000-4000-8000-00000000c001" : null);
const session = subject
  ? ({
      version: 2,
      mode: "managed",
      subject: {
        id: subject,
        tenantId: subject,
        displayName: params.get("name") ?? "Test person",
      },
      userAuthorizationEnforced: true,
      deploymentRole: "web",
      capabilities: {
        "folder.read": { allowed: true, reason: "allowed" },
        "proposal.read": { allowed: true, reason: "allowed" },
        "document.deleted.read": { allowed: true, reason: "allowed" },
      },
    } as const)
  : null;

const trash = params.get("trash");
// As a link or a notification opens a folder request: the modal, on that entry.
const folder = params.get("folder");
if (folder) reviewsActions.open({ selection: { kind: "folder", id: folder } });

const announce = params.get("announce");
const source = params.get("source") ?? "";

/** What asks for a review, each with its real code: the server's answers come as any other's. */
function Announcing({ way }: { way: string }) {
  const [open, setOpen] = useState(true);
  if (way === "suggest")
    return (
      <SubmitProposalDialog
        open={open}
        onOpenChange={setOpen}
        document={
          {
            id: source,
            kind: "diagram",
            lineage: null,
            publishedAs: null,
            ownerId: params.get("own") ? subject : null,
          } as ManagedDocument
        }
        head={{ id: source, reviewBasePublicationId: null } as ManagedRevision}
      />
    );
  if (way === "folder")
    return (
      <PublishFolderDialog
        folder={
          open
            ? ({ id: source, name: "Platform diagrams" } as ManagedFolder)
            : null
        }
        onOpenChange={setOpen}
      />
    );
  return (
    <button
      type="button"
      data-harness-publish=""
      onClick={() =>
        void hostedPublicationSource({
          client: managedClient,
          documentId: source,
          me: subject ?? "",
          approve: false,
          settle: () => Promise.resolve(true),
        }).publish("")
      }
    >
      Publish the component
    </button>
  );
}

/** The dialog as Documents holds it: asked to close, it goes. */
function TrashDialog({ id }: { id: string }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <DeleteDocumentDialog
      target={{
        id,
        title: "A draft that published",
        folderId: id,
        etag: '"1"',
      }}
      onOpenChange={setOpen}
    />
  );
}

function Harness() {
  const route = useRoute();
  const reviewsOpen = useReviews((state) => state.open);
  return (
    <GateSessionProvider value={session}>
      <Toaster />
      <ReviewsModal open={reviewsOpen} />
      {trash ? <TrashDialog id={trash} /> : null}
      {announce ? <Announcing way={announce} /> : null}
      {route.kind === "managed" && route.view === "design" ? (
        params.has("shell") ? (
          <ThemeProvider
            themes={packThemes}
            defaultTheme={harnessTheme(params.get("theme"))}
            storageKey="atlas-design-shell-test-theme"
          >
            <PageCacheProvider>
              <DiagramShell>
                <DesignAreaPage route={route} />
              </DiagramShell>
            </PageCacheProvider>
          </ThemeProvider>
        ) : (
          <DesignAreaPage route={route} />
        )
      ) : (
        <p data-harness-route="">Not a Design address: {location.hash}</p>
      )}
    </GateSessionProvider>
  );
}

const container = document.getElementById("app");
if (container) {
  createRoot(container).render(<Harness />);
  requestAnimationFrame(() => {
    document.documentElement.dataset.harness = "ready";
  });
}
