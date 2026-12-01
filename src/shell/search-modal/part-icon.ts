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
import type { SearchPart } from "../../managed/guards";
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
