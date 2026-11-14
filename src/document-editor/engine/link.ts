/**
 * DG-194: the link popover's edits as transactions. The popover opens over a selection or over
 * a link the selection touches; for a link it acts on the whole linked run (`linkAt`), so a
 * caret inside a link changes or removes all of it. Each function returns the transaction to
 * dispatch, or null when it does not apply.
 */
import type { MarkType } from "@milkdown/kit/prose/model";
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";

export interface LinkRange {
  from: number;
  to: number;
  /** The link's address; empty for a selection that has no link yet. */
  href: string;
}

function linkType(state: EditorState): MarkType | null {
  return state.schema.marks.link ?? null;
}

/**
 * The linked run the selection starts in (the whole run, from its first to its last
 * character), or null when the selection's start has no link.
 */
export function linkAt(state: EditorState): LinkRange | null {
  const type = linkType(state);
  if (!type) return null;
  const { $from, empty } = state.selection;
  const parent = $from.parent;
  if (!parent.isTextblock) return null;
  // The linked runs of the text block: neighbours with the same address are one run.
  const runs: LinkRange[] = [];
  let offset = 0;
  parent.forEach((child) => {
    const mark = type.isInSet(child.marks);
    const href = mark ? String(mark.attrs.href ?? "") : null;
    const last = runs[runs.length - 1];
    if (href !== null) {
      if (last && last.to === offset && last.href === href)
        last.to = offset + child.nodeSize;
      else runs.push({ from: offset, to: offset + child.nodeSize, href });
    }
    offset += child.nodeSize;
  });
  // The character the selection starts on; a caret right after a link's last character is in it.
  const at = $from.parentOffset;
  const run = runs.find(
    (r) => (at >= r.from && at < r.to) || (empty && at === r.to),
  );
  if (!run) return null;
  const start = $from.start();
  return { from: start + run.from, to: start + run.to, href: run.href };
}

/** Links `from`..`to` to `href` (replacing any link there); null for an empty address. */
export function setLink(
  state: EditorState,
  from: number,
  to: number,
  href: string,
): Transaction | null {
  const type = linkType(state);
  const address = href.trim();
  if (!type || !address || from >= to) return null;
  return state.tr
    .removeMark(from, to, type)
    .addMark(from, to, type.create({ href: address }));
}

/** Removes the link from `from`..`to`, keeping the text. */
export function removeLink(
  state: EditorState,
  from: number,
  to: number,
): Transaction | null {
  const type = linkType(state);
  if (!type || from >= to) return null;
  return state.tr.removeMark(from, to, type);
}

/**
 * DG-285: the schemes a reader can follow. The reading renderer keeps a link only when its
 * address is relative (`#heading`, a path) or uses one of these (the published Markdown
 * renderer's sanitiser: hast-util-sanitize's `href` protocols); any other scheme reaches the
 * reader as plain text.
 */
const READABLE_SCHEMES = new Set([
  "http",
  "https",
  "mailto",
  "irc",
  "ircs",
  "xmpp",
]);

/** Endings that name a file rather than a top-level domain. */
const FILE_EXTENSIONS = new Set(
  "md html htm pdf txt png jpg jpeg gif svg webp yaml yml json csv xml zip".split(
    " ",
  ),
);

/** Why the link form cannot apply an address. */
export type LinkAddressProblem = "scheme" | "no-scheme";

/**
 * DG-285: the link form's inline check. Null when the address can be applied (or is empty,
 * which leaves Apply unavailable without a message); `scheme` for a scheme readers cannot
 * follow (`javascript:`, `ftp:`, `file:`); `no-scheme` for a bare web address
 * (`www.example.com`, `example.com/page`), which would otherwise become a broken link relative
 * to the document.
 */
export function linkAddressProblem(href: string): LinkAddressProblem | null {
  const address = href.trim();
  if (!address) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(address)?.[1];
  if (scheme)
    return READABLE_SCHEMES.has(scheme.toLowerCase()) ? null : "scheme";
  if (/^www\./i.test(address)) return "no-scheme";
  // A host name (labels and a top-level domain) alone or before a path; a file name such as
  // `notes.md` stays a relative address.
  const host = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.([a-z]{2,})(?:[/?#:]|$)/i.exec(
    address,
  );
  if (host?.[1] && !FILE_EXTENSIONS.has(host[1].toLowerCase()))
    return "no-scheme";
  return null;
}
