/**
 * DG-537: Atlas links pasted on a board. A paste that is one link, or lines that are all links, of
 * this page's own address becomes the placements the picker and the Explorer drag make, side by
 * side and as one step. Everything else is pasted as text, as before: other words among the links,
 * a link to something a board cannot show (one version, a comparison, a page of Atlas), and a link
 * that does not open for the author. That is the same answer whatever the reason, so a paste never
 * tells whether a source exists.
 */
import { parseRoute } from "../../routes/use-hash";
import { managedDocumentId } from "../../state/managed-path";
import type { Point } from "../../spec/whiteboard-source.mjs";
import type { EditorController } from "./editor-controller";
import { freePoint, tileSize } from "./placement";

/** More lines than this are text. */
const MOST = 20;
/** Links not read by then are pasted as text. */
export const LINK_READ_MS = 10_000;

export interface AtlasLink {
  readonly assetId: string;
  /** Set for a story's own address: the scene it names, with its step perhaps; null for none. */
  readonly story?: { readonly at: string | null };
}

function atlasLink(
  line: string,
  page: Pick<Location, "origin" | "pathname">,
): AtlasLink | null {
  // An address has no space: what follows one is words that must not be lost.
  if (/\s/.test(line) || !URL.canParse(line)) return null;
  const url = new URL(line);
  if (url.origin !== page.origin || url.pathname !== page.pathname) return null;
  const route = parseRoute(url.hash);
  if (route.kind === "story")
    return route.revision || route.print
      ? null
      : { assetId: route.id, story: { at: route.at ?? null } };
  if (route.kind !== "doc" || route.history || route.compare) return null;
  const assetId = managedDocumentId(route.path);
  return assetId ? { assetId } : null;
}

/** The links `text` consists of, in its order; null when it is anything else. */
export function atlasLinks(
  text: string,
  page: Pick<Location, "origin" | "pathname">,
): AtlasLink[] | null {
  const lines = text
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (lines.length === 0 || lines.length > MOST) return null;
  const links: AtlasLink[] = [];
  for (const line of lines) {
    const link = atlasLink(line, page);
    if (!link) return null;
    links.push(link);
  }
  return links;
}

/** Runs `task` once no gesture is in progress and no text is being typed. */
export function whenFree(
  controller: EditorController,
  signal: AbortSignal,
  task: () => void,
): void {
  const { store } = controller;
  controller.whenIdle(() => {
    if (signal.aborted) return;
    if (!store.getEditing()) return task();
    const stop = store.subscribeEditing(() => {
      if (store.getEditing()) return;
      stop();
      // What was typed is written first.
      queueMicrotask(() => whenFree(controller, signal, task));
    });
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** What `read` answers within `LINK_READ_MS`, else null; its requests end then, and with `signal`. */
async function inTime<T>(
  signal: AbortSignal,
  read: (signal: AbortSignal) => Promise<T>,
): Promise<T | null> {
  const requests = new AbortController();
  const end = () => requests.abort();
  signal.addEventListener("abort", end, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
      end();
    }, LINK_READ_MS);
  });
  try {
    return await Promise.race([read(requests.signal), late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", end);
  }
}

/**
 * Pastes `text` at `point` (null: the view's centre): its links as placements, else as text.
 * Checking a link takes a request; after `signal` ends nothing is placed. What comes after a
 * request takes nothing away: once the author has taken another tool or selected something else,
 * both stay. The answer is whether the text was placed as text.
 */
export async function pasteOnBoard(
  controller: EditorController,
  text: string,
  point: Point | null,
  signal: AbortSignal,
): Promise<boolean> {
  const { assets } = controller;
  const links = assets?.readLinks ? atlasLinks(text, window.location) : null;
  if (
    !assets?.readLinks ||
    !links ||
    links.some(({ assetId }) => assetId === assets.selfId)
  ) {
    return controller.placeText(text, point) !== null;
  }
  // Where the paste was made, also when the board is moved meanwhile.
  const at = point ?? controller.viewCentre();
  const { store } = controller;
  const inHand = () => JSON.stringify([controller.tool, store.getSelection()]);
  const before = inHand();
  const readLinks = assets.readLinks;
  const items = await inTime(signal, (requests) => readLinks(links, requests));
  whenFree(controller, signal, () => {
    const { board } = store;
    // Another board in this editor meanwhile has other assets.
    if (!board || controller.assets !== assets) return;
    const how = { select: inHand() === before };
    if (!items) {
      controller.placeText(text, at, how);
      return;
    }
    const sizes = items.map(({ assetId, kind }) =>
      tileSize(kind, assets.aspectOf(assetId)),
    );
    controller.placeAssets(items, freePoint(board, sizes, at), how);
  });
  return false;
}
