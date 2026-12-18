/**
 * DG-485 (RS-38 contract 4 section 7): the reference picker's rules for the search modal's insert
 * mode. The modal asks the server (`searchReferences`) for what the target may reference: the
 * target goes as `target` (the server leaves out the target and every document that includes it:
 * no self-reference, no cycle), the kinds the target takes as `kinds`, the part types a slide
 * may hold as `partTypes`. Nothing is filtered in the browser. A found item becomes the picker's
 * own choice (`referenceChoice`), so Insert writes the bytes the picker writes for it
 * (`directiveFor`, `directiveLine`) and the modal's "Writes this line" shows exactly them.
 */
import type { SearchReference } from "../guards";
import { documentKindsFor } from "../authoring/items";
import {
  defaultForm,
  directiveFor,
  directiveLine,
  formReady,
  wantOf,
  type ChooseRule,
  type EmbedForm,
  type KindFilter,
  type PartPick,
  type PickContext,
} from "./model";

/** A story step id as the grammar writes it (the server's `STEP_ID`). */
const STEP_ID = /^st-[a-z0-9]{3,8}$/;

export type WorkspacePick = Extract<PartPick, { source: "ws" }>;

/** What a found item inserts: the picker's pick and the form it is embedded with. */
export interface ReferenceChoice {
  pick: WorkspacePick;
  form: EmbedForm;
}

/**
 * The picker's choice for a found item in `context`, or null when the target cannot hold it: a
 * part with no id, an element id with a dot (a path into an embedded component), a step id the
 * grammar refuses, and on a slide anything but a whole document or a scene (a slide places a
 * diagram by how it appears and a story by one scene; `formsFor`). A part type with no form of
 * its own (flow, card, route, slide, root, lead) inserts its document, as the server's
 * `referenceItemDirective` writes it.
 */
export function referenceChoice(
  item: Pick<SearchReference, "id" | "title" | "kind" | "part">,
  context: PickContext = {},
): ReferenceChoice | null {
  const pick: WorkspacePick = {
    source: "ws",
    documentId: item.id,
    title: item.title,
    kind: item.kind,
  };
  // DG-540: a slide places no whiteboard.
  if (item.kind === "whiteboard" && context.slide) return null;
  const part = item.part;
  const whole = { pick, form: defaultForm(pick, context) };
  if (!part) return whole;
  const id = part.id ?? "";
  switch (part.type) {
    case "element":
      return !context.slide && id !== "" && !id.includes(".")
        ? { pick, form: { form: "element", node: id } }
        : null;
    case "step":
      return !context.slide && STEP_ID.test(id)
        ? { pick, form: { form: "story", step: id } }
        : null;
    case "section":
      if (id === "" || context.slide) return null;
      return item.kind === "story"
        ? { pick, form: { form: "section", section: id } }
        : { pick, form: { form: "include", section: id } };
    case "scene":
      return id !== "" ? { pick, form: { form: "scene", scene: id } } : null;
    default:
      return whole;
  }
}

/** The line a choice writes, as the picker writes it. */
export function choiceLine(choice: ReferenceChoice): string {
  return directiveLine(directiveFor(choice.pick, choice.form));
}

/**
 * Whether a choice inserts as it is (Enter in the modal), or the picker's next step follows
 * first: how a diagram appears on a slide, or which scene of a whole story a slide shows.
 */
export function choiceNeedsStep(choice: ReferenceChoice): boolean {
  // DG-540: a whiteboard always shows its scope page ("Show in document") first.
  return (
    choice.form.form === "slide" ||
    choice.form.form === "whiteboard" ||
    !formReady(choice.form)
  );
}

/**
 * The document kinds a target takes: a choose-only rule's own, else the picker's kind view's
 * (`documentKindsFor`, the completion's rule: no image, no catalog entry).
 */
export function referenceKinds(
  filter: KindFilter,
  rule?: Pick<ChooseRule, "kinds"> | null,
): readonly string[] {
  return rule ? rule.kinds : documentKindsFor(wantOf(filter));
}

/** The part types a slide may hold: a whole document and a story's scene. */
export const SLIDE_PART_TYPES: readonly string[] = ["asset", "scene"];

/** What the insert mode sends besides the question and the tab's part types. */
export interface ReferenceRules {
  /** The document the reference goes into; absent when there is none yet. */
  target?: string;
  kinds: readonly string[];
  withinFolderId?: string;
  /** Inserting into a slide (DG-224). */
  slide?: boolean;
  /** A choose-only picker: whole documents only, nothing is written. */
  wholeOnly?: boolean;
}

/**
 * The part types a tab asks for under `rules`: the tab's own (absent: every type) narrowed to
 * whole documents for a choose-only picker and to `SLIDE_PART_TYPES` on a slide. `[]` means the
 * tab has nothing the target may hold.
 */
export function rulePartTypes(
  tabTypes: readonly string[] | undefined,
  rules: Pick<ReferenceRules, "slide" | "wholeOnly">,
): readonly string[] | undefined {
  const allowed = rules.wholeOnly
    ? ["asset"]
    : rules.slide
      ? SLIDE_PART_TYPES
      : undefined;
  if (!allowed) return tabTypes;
  return (tabTypes ?? allowed).filter((type) => allowed.includes(type));
}
