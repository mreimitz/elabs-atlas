/**
 * DG-58 `#m/pub/<publicationId>`: one pinned publication snapshot, read-only. The server decides
 * who may read it (`GET /publications/{id}/snapshot`, `publication.read`, against the folder's
 * current access); a missing, refused or expired read gets its own screen, never partial content.
 * Later changes to shared components do not reach it: the snapshot carries its own pinned parts.
 */
import { useEffect, useMemo, useState } from "react";
import { Link2 } from "lucide-react";
import { Button, StatePanel, Text, toast } from "@elabs-ai/components-ui";
import { navigate } from "../routes/use-hash";
import { loginUrl } from "./session-api";
import { isAbort, managedErrorMessage } from "./client";
import { snapshotCatalog, snapshotComponentFiles } from "./component-files";
import { DOCUMENT_KINDS, type PublicationSnapshot } from "./guards";
import {
  PUBLICATION_LINK_LABELS as L,
  publicationLinkProblem,
  publicationLinkUrl,
  type PublicationLinkProblem,
} from "./publication-link";
import { RevisionBody } from "./revision-body";
import { formatWhen } from "./session";
import { managedClient } from "./store";

type PageState =
  | { kind: "loading" }
  | { kind: "problem"; problem: PublicationLinkProblem; message: string }
  | { kind: "ready"; value: PublicationSnapshot };

const TITLES: Record<PublicationLinkProblem, string> = {
  expired: L.expiredTitle,
  denied: L.deniedTitle,
  missing: L.missingTitle,
  unsupported: L.unsupportedTitle,
  unavailable: L.unavailableTitle,
};
const DETAILS: Record<PublicationLinkProblem, string | null> = {
  expired: L.expiredDetail,
  denied: L.deniedDetail,
  missing: L.missingDetail,
  unsupported: L.unsupportedDetail,
  unavailable: null,
};

export function ManagedPublicationPage({ id }: { id: string }) {
  const [state, setState] = useState<PageState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    managedClient()
      .getPublicationSnapshot(id, controller.signal)
      .then(
        (value) => {
          if (!controller.signal.aborted) setState({ kind: "ready", value });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setState({
            kind: "problem",
            problem: publicationLinkProblem(error),
            message: managedErrorMessage(error),
          });
        },
      );
    return () => controller.abort();
  }, [id, attempt]);

  // DG-557: the publication whose sealed chart versions a document's placed charts show.
  const placedFrom = useMemo(
    () =>
      state.kind === "ready"
        ? { publicationId: state.value.publication.id }
        : undefined,
    [state],
  );

  if (state.kind === "loading")
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <StatePanel kind="loading" title={L.loading} />
      </div>
    );
  if (state.kind === "problem") {
    const { problem } = state;
    return (
      <div
        data-slot="managed-publication-link"
        data-problem={problem}
        className="flex flex-1 items-center justify-center p-6"
      >
        <StatePanel
          kind="error"
          titleAs="h1"
          title={TITLES[problem]}
          description={DETAILS[problem] ?? state.message}
          actions={
            problem === "expired" ? (
              <Button
                onClick={() =>
                  window.location.assign(loginUrl(window.location))
                }
              >
                {L.signIn}
              </Button>
            ) : (
              <>
                {problem === "unavailable" ? (
                  <Button onClick={() => setAttempt((n) => n + 1)}>
                    {L.retry}
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  onClick={() => navigate({ kind: "home" })}
                >
                  {L.home}
                </Button>
              </>
            )
          }
        />
      </div>
    );
  }

  const { publication, snapshot } = state.value;
  const kind = (DOCUMENT_KINDS as readonly string[]).includes(publication.kind)
    ? publication.kind
    : undefined;
  const copy = () => {
    const url = publicationLinkUrl(publication.id, window.location);
    navigator.clipboard.writeText(url).then(
      () => toast.success(L.copied),
      () => toast.error(L.copyFailed),
    );
  };
  return (
    <div
      data-slot="managed-publication-link"
      data-problem="none"
      className="flex min-h-0 flex-1 flex-col"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2">
        <h1 className="text-body font-medium">{publication.title}</h1>
        <Text variant="meta" tone="muted">
          {L.readOnly} {publication.number}
          {", "}
          <time dateTime={publication.createdAt}>
            {formatWhen(publication.createdAt)}
          </time>
        </Text>
        <Button variant="outline" className="ml-auto" onClick={copy}>
          <Link2 aria-hidden="true" />
          {L.copyLink}
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">
        <RevisionBody
          key={publication.id}
          title={publication.title}
          revision={{
            yaml: snapshot.root.yaml,
            diagnostics: [],
            convertedCharts: snapshot.root.convertedCharts,
          }}
          components={snapshotComponentFiles(snapshot)}
          catalog={snapshotCatalog(snapshot)}
          kind={kind}
          placedFrom={placedFrom}
          chartVersion={{
            documentId: publication.documentId,
            publicationId: publication.id,
          }}
        />
      </div>
    </div>
  );
}
