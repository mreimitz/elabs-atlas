/** DG-482: the icon of a part's type (RS-38 build spec section 6). */
import {
  Hash,
  LayoutGrid,
  ListOrdered,
  Presentation,
  Spline,
  Square,
  type LucideIcon,
} from "lucide-react";
import type { CommentSearchPart, SearchPart } from "../../managed/guards";
import { SEARCH_LABELS } from "./labels";

const ICONS: Record<SearchPart["type"], LucideIcon> = {
  section: Hash,
  lead: Hash,
  root: Hash,
  element: Square,
  flow: Spline,
  step: Spline,
  slide: Presentation,
  scene: Presentation,
  route: ListOrdered,
  card: LayoutGrid,
  asset: Square,
};

export const partIcon = (type: SearchPart["type"]): LucideIcon => ICONS[type];
export const partWord = (type: SearchPart["type"]): string =>
  SEARCH_LABELS.partWords[type];

/**
 * DG-486: the icon of the part a found comment thread is anchored to, from the same set: an
 * element or an area of a drawing, a story step, a catalog entry, a document's text, block,
 * chart or figure, which all sit in a section, a table row and a place on a whiteboard.
 */
const COMMENT_ICONS: Record<CommentSearchPart["type"], LucideIcon> = {
  element: Square,
  rect: Square,
  story: ListOrdered,
  entry: LayoutGrid,
  text: Hash,
  block: Hash,
  chart: Hash,
  embed: Hash,
  row: ListOrdered,
  whiteboard: LayoutGrid,
};

export const commentPartIcon = (type: CommentSearchPart["type"]): LucideIcon =>
  COMMENT_ICONS[type];
