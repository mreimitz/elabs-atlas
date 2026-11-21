/**
 * The elements of a rendered scene, as the pairing sees them (DG-366; RS-32 element identity
 * contract §2, §4, §5). Framework free: it reads DOM the slide renderer wrote
 * (`server/managed/story-render.mjs`) and hands descriptors to the one pairing function
 * (`src/spec/story-pairing.mjs`), so the stage and the compiler share the four rules.
 *
 * A slide renders into its own shadow root: `describeScene(root)` reads inside the shadow root
 * of `root` (or of the first host below it that holds a slide) when there is one. Describable
 * elements, in document order:
 * - every `[data-id]` (slides' boxes, embeds, primitives, content headings);
 * - `[data-region="title"]` and `[data-region="subtitle"]`, by their role;
 * - every `[data-block]` outside the title and subtitle (a top-level text block of a region),
 *   its text collapsed by the pairing;
 * - every `[data-embed]`, with its `data-ref` (an image embed's is on its picture).
 * `inside` is the nearest describable ancestor. The slide frame itself is never an element.
 *
 * Only the scene shown is read (DG-367 review): given the player's stage, the entering layer
 * (`[data-stage-layer="enter"]`) is read, never the layer leaving; inside a slide, an element of
 * the slide view's own outgoing layer (`[data-phase="leave"]`, a slide still fading out) is never
 * an element, so one id is never described twice.
 *
 * Exports
 * - `describeScene(root)` `{ descriptors, elements }`: the descriptors and the element of each key.
 * - `pairScenes(fromRoot, toRoot)` `{ pairs, enter, leave, geometry }` as elements: `pairs` are
 *   `[left, entered, rule]`, `geometry` the entered elements of the pairs that move themselves
 *   (only the outermost pair moves; a paired child travels with its paired ancestor).
 */
import {
  pairDescriptors,
  type ElementDescriptor,
  type PairingRule,
} from "../../spec/story-pairing.mjs";

const ROLES = new Set(["title", "subtitle"]);
const DESCRIBABLE =
  '[data-id], [data-region="title"], [data-region="subtitle"], [data-block], [data-embed]';
const SLIDE = ".pr-slide, [data-slide]";

export interface SceneElements {
  descriptors: ElementDescriptor[];
  /** The element each descriptor key names. */
  elements: Map<string, Element>;
}

export interface ScenePairing {
  pairs: [left: Element, entered: Element, rule: PairingRule][];
  enter: Element[];
  leave: Element[];
  geometry: Element[];
}

const hasShadow = (
  node: unknown,
): node is Element & { shadowRoot: ShadowRoot } =>
  !!node &&
  typeof (node as Element).shadowRoot === "object" &&
  (node as Element).shadowRoot !== null;

const LEAVING = '[data-phase="leave"], [data-stage-layer="leave"]';

/** Whether `el`, or an ancestor of it below `root` (in its own tree), is a layer leaving. */
function leavingBelow(el: Element, root: ParentNode): boolean {
  for (let at: Element | null = el; at && at !== root; at = at.parentElement)
    if (at.matches(LEAVING)) return true;
  return false;
}

/** The node a scene's elements live in: a shadow root holding a slide when there is one. */
function sceneRoot(start: ParentNode): ParentNode {
  const entering = start.querySelector?.(':scope > [data-stage-layer="enter"]');
  const root: ParentNode = entering ?? start;
  if (hasShadow(root)) return root.shadowRoot;
  if (root.querySelector(SLIDE)) return root;
  for (const host of Array.from(root.querySelectorAll("*")))
    if (
      hasShadow(host) &&
      !leavingBelow(host, root) &&
      host.shadowRoot.querySelector(SLIDE)
    )
      return host.shadowRoot;
  return root;
}

const attribute = (el: Element, name: string): string | undefined =>
  el.getAttribute(name) ?? undefined;

function describe(el: Element, key: string): ElementDescriptor {
  const region = el.getAttribute("data-region");
  const role = region && ROLES.has(region) ? region : undefined;
  const embed = attribute(el, "data-embed");
  const kind = role
    ? "heading"
    : (embed ??
      attribute(el, "data-block") ??
      attribute(el, "data-primitive") ??
      (el.hasAttribute("data-box") ? "box" : undefined) ??
      attribute(el, "data-container") ??
      "element");
  const descriptor: ElementDescriptor = { key, kind };
  const id = attribute(el, "data-id");
  if (id) descriptor.id = id;
  if (role) descriptor.role = role;
  if (role || el.hasAttribute("data-block"))
    descriptor.text = el.textContent ?? "";
  if (embed) {
    const ref =
      attribute(el, "data-ref") ??
      el.querySelector("[data-ref]")?.getAttribute("data-ref") ??
      undefined;
    if (ref) descriptor.ref = ref;
  }
  return descriptor;
}

/** The describable elements of the scene rendered in `root`, in document order. */
export function describeScene(root: ParentNode): SceneElements {
  const scope = sceneRoot(root);
  const found = Array.from(scope.querySelectorAll(DESCRIBABLE)).filter((el) => {
    if (leavingBelow(el, scope)) return false;
    if (!el.hasAttribute("data-block") || el.hasAttribute("data-id"))
      return true;
    // A title's or subtitle's own blocks are the role element's words, not elements.
    const region = el.closest("[data-region]");
    return !(region && ROLES.has(region.getAttribute("data-region") ?? ""));
  });
  const keys = new Map<Element, string>();
  found.forEach((el, index) => keys.set(el, String(index)));
  const descriptors: ElementDescriptor[] = [];
  const elements = new Map<string, Element>();
  for (const el of found) {
    const key = keys.get(el)!;
    const descriptor = describe(el, key);
    for (let up = el.parentElement; up; up = up.parentElement) {
      const inside = keys.get(up);
      if (inside !== undefined) {
        descriptor.inside = inside;
        break;
      }
    }
    descriptors.push(descriptor);
    elements.set(key, el);
  }
  return { descriptors, elements };
}

/** Pairs the elements of the scene left (`fromRoot`) with the scene entered (`toRoot`). */
export function pairScenes(
  fromRoot: ParentNode,
  toRoot: ParentNode,
): ScenePairing {
  const left = describeScene(fromRoot);
  const entered = describeScene(toRoot);
  const result = pairDescriptors(left.descriptors, entered.descriptors);
  const leftOf = (key: string) => left.elements.get(key)!;
  const enteredOf = (key: string) => entered.elements.get(key)!;
  return {
    pairs: result.pairs.map(([a, b, rule]) => [leftOf(a), enteredOf(b), rule]),
    enter: result.enter.map(enteredOf),
    leave: result.leave.map(leftOf),
    geometry: result.geometry.map(enteredOf),
  };
}
