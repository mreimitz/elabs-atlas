/**
 * DG-605 (lead decision 2026-12-19, option A): the Logos page's per-ground upload and the
 * Artwork page's "+" reuse the theme editor's artwork upload; there is no route of their own.
 *
 * One upload: start or reopen the person's draft of the system's theme (`POST
 * /api/v1/design-drafts` with the theme's current publication; a packaged theme opens the
 * package's draft, the open one if there is one), store the picture for that draft (`POST
 * /api/v1/documents/{draftId}/theme-artwork`, `uploadThemeArtwork`), write one new
 * `artwork.<slug>` block into the draft's head text (`addArtworkPiece`) and, for a logo, the
 * ground's slot (`logos.primary` for light, `logos.inverse` for dark, `setScalar`), then save that
 * text as the draft's next revision under its ETag and head (`saveRevision`). The published system
 * does not change until the draft is approved, so the page says "Added to your draft" and offers
 * to open it. MCP does the same with `design` `artwork-add` (kind logo) and `write`.
 *
 * Who sees the controls (`artworkUploadTheme`) follows the Colours page's create actions
 * (`colourCreateActions`, DG-604): never for base or unfiled designs, never on a phone, never in a
 * restricted or read-only state, only for someone who may change themes. The server decides again
 * on every request. React free: tests pass fakes for the client and the upload.
 */
import type { ManagedClient } from "../managed/client";
import type { DesignSystem } from "../managed/guards";
import { UNFILED_DESIGN_SYSTEM } from "../routes/use-hash";
import { addArtworkPiece } from "../spec/artwork-splice.mjs";
import { readAt, setScalar } from "../spec/design-splice.mjs";
import type { DesignData } from "./design-data";
import type { Ground } from "./system-artwork-logos-model";
import {
  artworkFileRefusal,
  likelyArtworkKind,
  uploadThemeArtwork,
  type UploadArtwork,
} from "./theme-artwork-client";

/**
 * The publication of the theme an upload goes into, or null where no upload control shows: the
 * same rule as `colourCreateActions` (DG-604), and only for a system whose theme is known.
 */
export function artworkUploadTheme(
  data: Pick<DesignData, "changes">,
  system: Pick<DesignSystem, "id" | "members"> | null,
  view: { canEdit: boolean; phone?: boolean; state?: string },
): string | null {
  if (!system) return null;
  if (system.id === "base" || system.id === UNFILED_DESIGN_SYSTEM) return null;
  if (view.phone) return null;
  if (view.state === "restricted" || view.state === "readonly") return null;
  if (!(data.changes ? data.changes.themes : view.canEdit)) return null;
  return (
    system.members.find((member) => member.kind === "theme")?.publicationId ??
    null
  );
}

/** The words the upload shows. */
export const ARTWORK_UPLOAD_LABELS = {
  added: "Added to your draft",
  open: "Open draft",
  description:
    "It shows here once the draft is approved. Send the draft for review when it is ready.",
  refused:
    "You can no longer change this design system's theme. Nothing was added.",
  changed:
    "Your draft changed while the picture was stored, so nothing was written. Try again.",
  unreadable:
    "Your draft's text has a mistake, so the picture could not be added. Open the draft and fix it in Source.",
  failed: "The picture could not be added. Try again in a moment.",
} as const;

/** The name a new piece gets: a logo says its ground, other artwork the file's name. */
export function uploadName(file: Pick<File, "name">, ground: Ground | null) {
  if (ground) return ground === "dark" ? "Logo on dark" : "Logo";
  const stem = file.name.replace(/\.[^.]*$/, "").replace(/[_\s]+/g, " ");
  const words = stem.trim().slice(0, 60);
  // A logo slot names a piece starting with a letter; keep every name that shape.
  return /^[a-z]/i.test(words) ? words : `Artwork ${words}`.trim();
}

/** What the caller does next: open the draft, or say why nothing was added. */
export type UploadOutcome =
  | { ok: true; slug: string; draftId: string; openId: string }
  | { ok: false; message: string };

const MAX_NAME_TRIES = 20;

/**
 * Adds `file` to the person's draft of the theme `themePublicationId`: as a logo for `ground`
 * (written into that ground's slot), or, with `ground` null, as a piece of the kind the file most
 * likely is. A name already used in the draft gets a number ("Logo on dark 2").
 */
export async function addToThemeDraft(
  op: { themePublicationId: string; file: File; ground: Ground | null },
  deps: { client: ManagedClient; upload?: UploadArtwork },
): Promise<UploadOutcome> {
  const kind = op.ground ? "logo" : likelyArtworkKind(op.file);
  const refusal = artworkFileRefusal(op.file, kind);
  if (refusal) return { ok: false, message: refusal };
  const { client, upload = uploadThemeArtwork } = deps;
  try {
    const draft = await client.createDesignDraft({
      sourcePublicationId: op.themePublicationId,
    });
    const tagged = await client.getDocument(draft.id);
    const head = await client.getRevision(
      draft.id,
      tagged.value.headRevisionId,
    );
    const stored = await upload(draft.id, op.file);
    const base = uploadName(op.file, op.ground);
    let added: { text: string; slug: string } | null = null;
    for (let n = 1; n <= MAX_NAME_TRIES && !added; n += 1) {
      const name = n === 1 ? base : `${base} ${n}`;
      const result = addArtworkPiece(head.yaml, {
        name,
        image: stored.image,
        format: stored.format,
        ...(kind === "element" ? {} : { kind }),
        read: null,
      });
      if (result.ok) added = { text: result.text, slug: result.slug };
      else if (result.reason !== "taken")
        return {
          ok: false,
          message:
            result.reason === "changed"
              ? ARTWORK_UPLOAD_LABELS.changed
              : ARTWORK_UPLOAD_LABELS.unreadable,
        };
    }
    if (!added) return { ok: false, message: ARTWORK_UPLOAD_LABELS.failed };
    let text = added.text;
    if (op.ground) {
      const path = ["logos", op.ground === "dark" ? "inverse" : "primary"];
      const seen = readAt(text, path);
      if (!seen.ok)
        return { ok: false, message: ARTWORK_UPLOAD_LABELS.unreadable };
      const slotted = setScalar(text, {
        path,
        value: added.slug,
        read: seen.value,
      });
      if (!slotted.ok)
        return { ok: false, message: ARTWORK_UPLOAD_LABELS.unreadable };
      text = slotted.text;
    }
    await client.saveRevision(
      draft.id,
      {
        expectedRevisionId: head.id,
        yaml: text,
        schemaVersion: head.schemaVersion,
        summary: op.ground
          ? `Added a logo for ${op.ground} grounds`
          : `Added the artwork ${added.slug}`,
      },
      tagged.etag,
    );
    return {
      ok: true,
      slug: added.slug,
      draftId: draft.id,
      openId: draft.packageDraftId ?? draft.id,
    };
  } catch (error) {
    // The upload's own sentence (a refused picture, a busy store) says it best.
    if (error instanceof Error && error.name === "ThemeArtworkError")
      return { ok: false, message: error.message };
    const status =
      error && typeof error === "object" && "status" in error
        ? (error as { status: unknown }).status
        : null;
    if (status === 403 || status === 404)
      return { ok: false, message: ARTWORK_UPLOAD_LABELS.refused };
    if (status === 409 || status === 412)
      return { ok: false, message: ARTWORK_UPLOAD_LABELS.changed };
    return { ok: false, message: ARTWORK_UPLOAD_LABELS.failed };
  }
}
