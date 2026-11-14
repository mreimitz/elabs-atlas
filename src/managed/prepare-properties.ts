/**
 * DG-329: what Properties needs, started when the menu that holds it opens: the panel's code, so the
 * window's shape is soon the panel's own, and the designs while this page has not read them, so the
 * count kept from an earlier visit (the opening's guess at whether Switch design is offered) is
 * set right before the window opens. A read made here answers the opening that follows it: one
 * read, not two. A menu opened and left costs one read per page at most.
 */
import type { HostedDesign } from "../design/design-source";
import { designsReadHere, rememberDesignCounts } from "./design-count";
import { loadDesigns } from "./design-default";
import { managedClient } from "./store";

const KEPT_FOR_MS = 60_000;

let prepared: { at: number; read: Promise<HostedDesign> } | null = null;

const fresh = () => prepared !== null && Date.now() - prepared.at < KEPT_FOR_MS;

/** Called when a menu holding Properties opens, for the document of `kind` on show. */
export function prepareProperties(
  kind: string | null | undefined,
  read: () => Promise<HostedDesign> = () => loadDesigns(managedClient()),
): void {
  // A failed load is the panel's to report, when it is opened: Suspense retries it there.
  if (kind === "story") void import("./story-template-panel").catch(() => null);
  else if (kind === "doc" || kind === "diagram")
    void import("./design-properties").catch(() => null);
  const section =
    kind === "story" ? "story" : kind === "doc" ? "document" : null;
  if (section === null || designsReadHere() || fresh()) return;
  let held: { at: number; read: Promise<HostedDesign> };
  try {
    held = { at: Date.now(), read: read() };
  } catch {
    return;
  }
  prepared = held;
  held.read.then(
    (hosted) => rememberDesignCounts(hosted.data),
    () => {
      if (prepared === held) prepared = null;
    },
  );
}

/** The read the menu started, once, if it is recent. */
export function takePreparedDesigns(): Promise<HostedDesign> | null {
  const read = fresh() ? prepared!.read : null;
  prepared = null;
  return read;
}
