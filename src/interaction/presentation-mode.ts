/**
 * DG-18 — presentation mode lives in the URL: `#present`, or `#doc=…&present` beside a DG-16
 * share link, so a link opens straight into it and Back leaves it. The hash is read as
 * `&`-separated parts; `key=value` parts (DG-16 `doc`) are kept, a dev route (`#icons`) is not.
 */
import { isStoryVersionChanged } from "../story-player/page/story-version";
import { launchStory, refreshStory } from "../story-player/page/story-launch";
import { isCanonicalUuid } from "../managed/uuid";
import { popTopLayer } from "../shell/layer-stack";

export const PRESENT_PARAM = "present";

function parts(hash: string): string[] {
  const body = hash.replace(/^#/, "");
  return body ? body.split("&") : [];
}

const isPresentPart = (part: string) =>
  part === PRESENT_PARAM || part.startsWith(`${PRESENT_PARAM}=`);

/**
 * DG-289: the story player's `#story/…&present` is its own Present mode (DG-291), never DG-18's:
 * a diagram scene inside a story must not take on the document's presenting camera or chrome.
 */
// Kept in step with `parseRoute` (`src/routes/use-hash.ts`, which imports this module, so it
// cannot be imported back): `story/` followed by a canonical UUID segment.
const isStoryHead = (part: string) =>
  part.startsWith("story/") &&
  isCanonicalUuid(part.slice("story/".length).split("/")[0]);

export function isPresenting(hash: string): boolean {
  // The route head, as `parseRoute` finds it: the first non-empty part without `=` that is not
  // `present`.
  const head = parts(hash).find(
    (part) => part !== "" && !part.includes("=") && part !== PRESENT_PARAM,
  );
  if (head !== undefined && isStoryHead(head)) return false;
  return parts(hash).some(isPresentPart);
}

/** The hash that presents the current document. */
export function presentingHash(hash: string): string {
  const kept = parts(hash).filter(
    (part) => part.includes("=") && !isPresentPart(part),
  );
  return [...kept, PRESENT_PARAM].join("&");
}

/** The hash back in the editor. */
export function editingHash(hash: string): string {
  return parts(hash)
    .filter((part) => !isPresentPart(part))
    .join("&");
}

let returnToPresent = false;

/**
 * Owner 2026-11-12: Present on a story's page (and its `P` key) opens the story's own presenter
 * (DG-291, `#story/<id>&present`), never this module's diagram presentation: a story draws no
 * diagram graph to present. The top bar's Present control names the story it would open.
 */
let storyTarget: string | null = null;

export function setStoryPresentTarget(storyId: string | null): void {
  storyTarget = storyId;
}

/** The story the open page's Present opens, or null on any other page. */
export function storyPresentTarget(): string | null {
  return storyTarget;
}

/** The story presenter's hash for `storyId`, at its first scene. */
export function storyPresentHash(storyId: string): string {
  return `#story/${storyId}&${PRESENT_PARAM}`;
}

/**
 * Owner ruling 2026-11-22: Rehearse (the presenter view without an audience window) is the
 * document bar's More item on a story's page; the same launch as Present with `mode: "rehearse"`.
 * DG-371 (owner 2026-11-24): Play automatically sits beside it, `mode: "autoplay"`.
 */
export async function presentStory(
  storyId: string,
  mode: "present" | "rehearse" | "autoplay" = "present",
): Promise<void> {
  try {
    await launchStory(storyId, mode === "present" ? {} : { mode });
  } catch (error) {
    const { toast } = await import("@elabs-ai/components-ui");
    toast.error("Presentation could not start", {
      description:
        error instanceof Error
          ? error.message
          : "Save your changes and try again.",
      ...(isStoryVersionChanged(error)
        ? { action: { label: "Refresh story", onClick: refreshStory } }
        : {}),
    });
  }
}

export function enterPresentation(): void {
  window.location.hash = presentingHash(window.location.hash);
}

export function exitPresentation(): void {
  window.location.hash = editingHash(window.location.hash);
}

/** Presentation mode is showing: however it ends, focus returns to the Present button. */
export function markPresented(): void {
  returnToPresent = true;
}

/** `true` once after presentation mode ended. */
export function takePresentReturn(): boolean {
  const pending = returnToPresent;
  returnToPresent = false;
  return pending;
}

/**
 * What one Escape does while presenting (the shell's keymap is not mounted there): an open app
 * layer, such as a thread opened from a comment chip (DG-218), closes first and presenting goes
 * on (`"layer"`); a key a card or menu already used ends nothing (`"used"`); otherwise
 * presenting ends (`"exit"`). `null` for any other key.
 */
export function presentingEscape(
  event: Pick<KeyboardEvent, "key" | "defaultPrevented" | "preventDefault"> &
    Partial<Pick<KeyboardEvent, "stopPropagation">>,
): "layer" | "used" | "exit" | null {
  if (event.key !== "Escape") return null;
  if (popTopLayer(event)) return "layer";
  return event.defaultPrevented ? "used" : "exit";
}
