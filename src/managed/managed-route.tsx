import { lazy, Suspense, type ReactNode } from "react";
import type { Route } from "../routes/use-hash";
import { useManagedSession } from "./session";
import { ManagedReviewsAndTrashPage } from "./reviews-and-trash-page";
import { ReviewsRouteRedirect } from "../reviews/reviews-modal";
import { ManagedProjectsPage } from "./project/projects-board";
import { ManagedPublicationPage } from "./publication-view";
import { DesignAreaPage } from "../design/design-area-page";
import { DocumentBlockPage } from "./block-page";

const HowToBuildPage = lazy(() =>
  import("../how-to-build/guide").then(({ HowToBuildPage }) => ({
    default: HowToBuildPage,
  })),
);

/**
 * A managed page for a managed session; anything else renders `fallback` unchanged. A managed
 * document is a document route (`app.tsx` renders `ManagedDocumentPage`), never this one.
 */
export function ManagedRoute({
  route,
  fallback,
}: {
  route: Extract<Route, { kind: "managed" }>;
  fallback: ReactNode;
}) {
  const session = useManagedSession();
  if (!session) return <>{fallback}</>;
  switch (route.view) {
    case "how-to-build":
      return (
        <Suspense fallback={null}>
          <HowToBuildPage exampleId={route.example} />
        </Suspense>
      );
    case "trash":
    case "reviews-and-trash":
      return (
        <ManagedReviewsAndTrashPage
          tab={route.view === "trash" ? "trash" : "reviews"}
        />
      );
    // DG-215: existing review links open the contextual Reviews modal.
    case "reviews":
      return <ReviewsRouteRedirect selection={null} />;
    case "review":
      return (
        <ReviewsRouteRedirect selection={{ kind: "proposal", id: route.id }} />
      );
    case "folder-review":
      return (
        <ReviewsRouteRedirect selection={{ kind: "folder", id: route.id }} />
      );
    case "projects":
      return <ManagedProjectsPage />;
    case "publication":
      return <ManagedPublicationPage key={route.id} id={route.id} />;
    case "document":
      return <>{fallback}</>;
    // DG-165: one block of a document's Blocks, opened alone.
    case "block":
      return (
        <DocumentBlockPage
          key={`${route.documentId}:${route.blockId}`}
          documentId={route.documentId}
          blockId={route.blockId}
        />
      );
    // DG-325: the Design area's overview and read screens.
    case "design":
      return <DesignAreaPage route={route} />;
  }
}
