/**
 * The placeholder adapter (DG-289 scope 4): what the stage shows for a scene the reader cannot
 * read (restricted, withdrawn, missing, and the resolver's cycle / too-deep / over-budget statuses), and,
 * as the static fallback adapter, for a scene whose own adapter failed to load.
 *
 * It renders the DG-288 placeholder (`placeholderCard`, the one description every host draws):
 * the neutral "Content unavailable" plus the consuming author's fallback, identical for every
 * status (no title, thumbnail or source of the unreadable scene exists in the manifest to leak).
 * Text is set with `textContent`, never as markup: the fallback is author data.
 *
 * DG-290: this is the one card for a scene that cannot be shown, whatever the reason: a manifest
 * placeholder, a readable scene the manifest does not let the stage show (`placeholderForScene`,
 * used by every native adapter) and a failed load (`createStaticFallbackAdapter`). On the stage it
 * fills the scene and draws itself with the app's tokens, so no caller styles it; other hosts
 * (DG-224 document and slide parts) draw the same description in their own frame.
 */
import type { SceneAdapter, StaticFallback } from "./adapter";
import type { PlaceholderEntry, ReadableScene } from "./manifest";
import { UNAVAILABLE_TITLE } from "./navigation";

/**
 * One node of the placeholder card. The card is described once, here, as data; each host draws
 * this description and nothing of its own: the stage through `mountPlaceholderCard` (DOM), a
 * document's story part (DG-224, `src/managed/figures/story-part.tsx`) through a structure-blind
 * React mapping. So a reader sees the same placeholder on the stage, in a slide and in a
 * document. `slot` names the node for a host's own frame styling; it is never drawn.
 */
export interface PlaceholderNode {
  readonly slot: "card" | "title" | "text";
  readonly tag: "div" | "p";
  readonly className: string;
  readonly role?: "group";
  readonly label?: string;
  readonly tabIndex?: number;
  readonly text?: string;
  readonly children: readonly PlaceholderNode[];
}

/**
 * The placeholder card: `heading` and, when the trimmed `fallback` is not empty, the author's
 * text below it. Both are author or fixed data, drawn as text by every host, never as markup.
 */
export function placeholderCard(
  heading: string,
  fallback: string | null | undefined,
): PlaceholderNode {
  const text = fallback?.trim() ?? "";
  const children: PlaceholderNode[] = [
    {
      slot: "title",
      tag: "p",
      className: "story-placeholder-title",
      text: heading,
      children: [],
    },
  ];
  if (text)
    children.push({
      slot: "text",
      tag: "p",
      className: "story-placeholder-text",
      text,
      children: [],
    });
  return {
    slot: "card",
    tag: "div",
    className: "story-placeholder",
    role: "group",
    label: text ? `${heading}. ${text}` : heading,
    tabIndex: -1,
    children,
  };
}

/** The DG-288 placeholder of an unreadable scene: the neutral heading and the author's fallback. */
export function scenePlaceholderCard(
  fallback: string | null | undefined,
): PlaceholderNode {
  return placeholderCard(UNAVAILABLE_TITLE, fallback);
}

/** Draws a placeholder card into `doc` as elements; text through `textContent` only. */
export function mountPlaceholderCard(
  doc: Document,
  node: PlaceholderNode,
): HTMLElement {
  const el = doc.createElement(node.tag);
  el.className = node.className;
  if (node.role) el.setAttribute("role", node.role);
  if (node.label !== undefined) el.setAttribute("aria-label", node.label);
  if (node.tabIndex !== undefined) el.tabIndex = node.tabIndex;
  if (node.text !== undefined) el.textContent = node.text;
  for (const child of node.children)
    el.append(mountPlaceholderCard(doc, child));
  return el;
}

// Not `NO_CAPABILITIES`: adapter.ts imports this file, so a value import back would be a cycle.
const NONE = Object.freeze({
  beats: false,
  capture: false,
  native: false,
  frame: false,
  media: false,
});

/** The stage around the card: fills the scene's container, centres the card. */
const STAGE_CLASS =
  "story-stage-placeholder grid size-full place-items-center bg-background p-6 text-foreground";
const CARD_CLASS =
  "story-placeholder grid max-w-lg gap-2 rounded-lg border border-dashed bg-card p-6 " +
  "text-center outline-none focus-visible:ring-2 focus-visible:ring-ring";

function createCardAdapter(
  card: PlaceholderNode,
  fallback: StaticFallback | null,
): SceneAdapter {
  let stage: HTMLElement | null = null;
  let group: HTMLElement | null = null;
  const description = card.label ?? "";
  return {
    capabilities: NONE,
    async load() {},
    render(container) {
      const doc = container.ownerDocument;
      const box = doc.createElement("div");
      box.className = STAGE_CLASS;
      box.setAttribute("data-slot", "story-stage-placeholder");
      const element = mountPlaceholderCard(doc, card);
      element.className = CARD_CLASS;
      element
        .querySelector(".story-placeholder-title")
        ?.classList.add("text-subtitle");
      element
        .querySelector(".story-placeholder-text")
        ?.classList.add("text-body", "text-muted-foreground");
      box.append(element);
      container.replaceChildren(box);
      stage = box;
      group = element;
    },
    focus() {
      group?.focus({ preventScroll: true });
    },
    pause() {},
    dispose() {
      stage?.remove();
      stage = null;
      group = null;
    },
    staticFallback: () => fallback,
    accessibleDescription: () => description,
  };
}

/** The placeholder for an unreadable scene: neutral heading plus the authored fallback. */
export function createPlaceholderAdapter(
  entry: PlaceholderEntry,
): SceneAdapter {
  return createCardAdapter(
    scenePlaceholderCard(entry.fallback),
    entry.fallback ? { text: entry.fallback } : null,
  );
}

/** The static fallback for a readable scene whose adapter failed (blocked frame, no network). */
export function createStaticFallbackAdapter(
  title: string,
  fallback: StaticFallback,
): SceneAdapter {
  return createCardAdapter(placeholderCard(title, fallback.text), fallback);
}

/**
 * The placeholder for a readable scene the manifest does not let the stage show (no `show`, or
 * no fixed revision): status `restricted`, so it is the very card a restricted, withdrawn or
 * missing target gets, with nothing of the scene but the author's fallback.
 */
export function placeholderForScene(scene: ReadableScene): SceneAdapter {
  return createPlaceholderAdapter({
    id: scene.id,
    status: "restricted",
    fallback: scene.fallback ?? "",
  });
}
