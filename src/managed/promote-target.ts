/**
 * DG-111 step 4: hosted "Promote lens to marketecture diagram". Local mode writes the promoted
 * file next to the source, and every tile drills into it with `ref: ws/<source path>`. Hosted
 * mode gives the same action this target, which creates a NEW document through the ordinary
 * create route (`POST /documents`, as Import file does for YAML) and opens nothing itself:
 *
 * - The folder is the source's own when the source is editable for this session, otherwise
 *   Personal/Diagrams (`importTargetFolder`, the rule Import file uses). The folder decides the kind, as
 *   in the Create dialog.
 * - A hosted `ws/` reference resolves only through an exact dependency pin, so the create call
 *   pins the tiles' one reference to the source's current (head) revision:
 *   `{kind:"diagram", reference:"ws/<source document ID>", source:{type:"revision", …}}`.
 *   The name after `ws/` is free; the source's document ID is the one stable name a hosted
 *   document has (it is also its `#m/doc/` address), it fits the contract's DiagramReference
 *   pattern, and it cannot clash with a `ws/components/…` path the source's own pins use. The
 *   render snapshot hands the pinned text back under `refFileOf(reference)`
 *   (`component-files.ts`), so the drill-in opens the source as in local mode.
 * - It is offered only when the drawn text is exactly the head revision's (every edit saved),
 *   so the pin names what was promoted, and when the session may create documents.
 *
 * The text sent is `promoteLens`'s, byte for byte. The server authorizes, validates and checks
 * the pin; a refusal is thrown to the caller, never retried elsewhere.
 */
import type {
  PromoteResult,
  PromoteTarget,
  PromoteWritten,
} from "../visual/promote-lens";
import { PROMOTE_UI } from "../visual/promote-lens";
import { managedPath } from "../state/managed-path";
import { AREA_LABELS } from "./areas";
import { importTargetFolder } from "./document-chrome";
import type { ShownManagedDocument } from "./document-store";
import { declaredVersion } from "./editing/managed-editing";
import {
  managedClient,
  managedNavActions,
  managedNavStore,
  personalDefaultFolder,
} from "./store";

/** Contract `DependencySelection`, diagram form, with a revision source. */
export interface HostedDiagramPin {
  kind: "diagram";
  reference: string;
  source: { type: "revision"; documentId: string; revisionId: string };
}

/** The reference every promoted tile carries for a hosted source: `ws/<document ID>`. */
export const hostedSourceRef = (documentId: string): string =>
  `ws/${documentId}`;

/** The pin that makes `hostedSourceRef` resolve: the source's head revision. */
export function promotedPins(
  shown: Pick<ShownManagedDocument, "document" | "head">,
): HostedDiagramPin[] {
  return [
    {
      kind: "diagram",
      reference: hostedSourceRef(shown.document.id),
      source: {
        type: "revision",
        documentId: shown.document.id,
        revisionId: shown.head.id,
      },
    },
  ];
}

/** The folder a promoted document goes in: the editable source's, otherwise the Personal top. */
function promotedFolder(shown: ShownManagedDocument): string {
  const folderId =
    importTargetFolder(shown) ?? personalDefaultFolder(managedNavStore.get());
  if (folderId === null)
    throw new Error(`${AREA_LABELS.personal} is not loaded yet.`);
  return folderId;
}

/**
 * The hosted target for the document on screen, or null when it cannot be promoted now: not
 * loaded, the session may not create documents, or `text` (what the canvas draws) is not the
 * saved head revision. `yamlTitle` is the source's `title`; the document title stands in for
 * it, as the file name does in local mode.
 */
export function hostedPromoteTarget(
  shown: ShownManagedDocument | null,
  text: string,
  yamlTitle: string | undefined,
): PromoteTarget | null {
  if (!shown || !shown.permissions.create || shown.head.yaml !== text)
    return null;
  const name =
    yamlTitle?.trim() || shown.document.title.trim() || shown.document.id;
  return {
    // `refFileOf(hostedSourceRef(id))`: promoteLens derives each tile's ref from this path.
    sourcePath: `${shown.document.id}.yaml`,
    title: name,
    async write(result: PromoteResult): Promise<PromoteWritten> {
      const folderId = promotedFolder(shown);
      const title = PROMOTE_UI.title(name);
      const created = await managedClient().createDocument({
        folderId,
        title,
        // DG-298: no folder makes a document a component; a promoted lens is a diagram.
        kind: "diagram",
        yaml: result.text,
        schemaVersion: declaredVersion(result.text) ?? "1",
        // The client's create input still types this as `[]` (no browser create pinned
        // anything before); the contract's CreateDocument takes DependencySelection[].
        dependencySelections: promotedPins(shown),
      });
      managedNavActions.refreshFolder(folderId);
      return { path: managedPath(created.id), label: title };
    },
  };
}
