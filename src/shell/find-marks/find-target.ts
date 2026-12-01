/**
 * DG-484 (RS-38 contract 4 section 6a): the part of the shown asset its route names, where the
 * landing's first finding is looked for first (`landingIndex`). A section (`&section=<id>`) is
 * its drawn heading (`data-heading-line`, the line the document's text gives that id); a
 * focused element (`&focus=<id>`) is its drawn diagram nodes. Null when the route names
 * neither, or the target is not drawn.
 */
import type { Route } from "../../routes/use-hash";
import { headingLineOfId } from "../../managed/section-heading-line";
import type { FindTarget } from "./ranges";

/** The open Markdown document's text, and its path. */
export interface ShownText {
  path: string | null;
  text: string;
}

/** A value for an attribute selector, quoted. */
const quoted = (value: string) => JSON.stringify(value);

export function findTargetOf(
  root: Element,
  route: Route,
  shown: ShownText | null,
): FindTarget | null {
  if (route.kind !== "doc") return null;
  if (route.focus) {
    const elements = [
      ...root.querySelectorAll(
        `.react-flow__node[data-id=${quoted(route.focus)}]`,
      ),
    ];
    return elements.length > 0 ? { elements } : null;
  }
  if (route.section && shown && shown.path === route.path) {
    const line = headingLineOfId(shown.text, route.section);
    if (line === null) return null;
    const heading = root.querySelector(`[data-heading-line="${line}"]`);
    return heading ? { heading, root } : null;
  }
  return null;
}
