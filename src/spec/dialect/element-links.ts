/**
 * DG-286 M6: an architecture element's `links` (concept §7.2): what opens from it, any number,
 * in the order readers see them. Each link is a target, or `{ to, title }` with the title the
 * author chose (the chooser writes the target's title at that moment, so a reader who may not
 * open it still sees what was meant, §8.3).
 *
 * A target is a workspace item (`ws/<id>`), one section of a hosted document (the `docs`
 * grammar, `ws/<id>#section:<heading id>` or `ws/<id>#part:<part path>/section:<heading id>`),
 * a diagram's story (`ws/<id>#story`, or `ws/<id>#story:<step id>` from one step), or an
 * `https://` address. Anything else is a `link-target` warning, never an error, like `docs`:
 * the value simply opens nothing. React-free.
 */
import { parseDocumentLink } from "../../../server/managed/research-bundle.mjs";
import { STORY_STEP_ID_RE, type ElementLink } from "./types";

export type { ElementLink };

/** One link as the file writes it: a plain target when it has no title. */
export type LinkItem =
  string | { readonly to: string; readonly title?: string };

/** What a link's target names. */
export type LinkTarget =
  | { kind: "web"; url: string }
  | { kind: "asset"; id: string }
  | { kind: "section"; id: string; part?: string; section: string }
  | { kind: "story"; id: string; step?: string };

const STORY = /^(ws\/[^#]+)#story(?::(.*))?$/;

/** The target a link names, or `null` when it opens nothing. */
export function linkTarget(to: unknown): LinkTarget | null {
  if (typeof to !== "string" || to.trim() !== to || to === "") return null;
  if (to.startsWith("https://")) {
    try {
      const url = new URL(to);
      return url.protocol === "https:" && url.hostname !== ""
        ? { kind: "web", url: url.href }
        : null;
    } catch {
      return null;
    }
  }
  const story = STORY.exec(to);
  if (story) {
    const asset = parseDocumentLink(story[1]);
    if (!asset || asset.part !== undefined || asset.section !== undefined)
      return null;
    if (story[2] === undefined) return { kind: "story", id: asset.documentId };
    return STORY_STEP_ID_RE.test(story[2])
      ? { kind: "story", id: asset.documentId, step: story[2] }
      : null;
  }
  const link = parseDocumentLink(to);
  if (!link) return null;
  if (link.section !== undefined)
    return link.part === undefined
      ? { kind: "section", id: link.documentId, section: link.section }
      : {
          kind: "section",
          id: link.documentId,
          part: link.part,
          section: link.section,
        };
  // A part with no section is no link target (the `docs` grammar has no part-only link).
  return link.part === undefined
    ? { kind: "asset", id: link.documentId }
    : null;
}

/** The written links as the AST holds them; `undefined` for anything not a list. */
export function readLinks(raw: unknown): ElementLink[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.flatMap((item): ElementLink[] => {
    if (typeof item === "string") return [{ to: item }];
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const { to, title } = item as { to?: unknown; title?: unknown };
      if (typeof to !== "string") return [];
      return [typeof title === "string" ? { to, title } : { to }];
    }
    return [];
  });
}

/** A link as the file writes it: the target alone when there is no title. */
export function linkItem(link: ElementLink): LinkItem {
  return link.title === undefined || link.title === ""
    ? link.to
    : { to: link.to, title: link.title };
}

/** The `link-target` warning's text (dialect-v1.md). */
export const LINK_TARGET_MESSAGE =
  "A link opens a workspace item (ws/<id>), one section of a document (ws/<id>#section:<heading id>), a diagram's story (ws/<id>#story, or ws/<id>#story:<step id> from one step) or a web address (https://…). This value opens nothing.";
