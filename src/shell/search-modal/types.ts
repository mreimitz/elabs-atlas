/** DG-482: the rows the search modal holds, with what each local kind carries. */
import type { LucideIcon } from "lucide-react";
import type { RecentItem } from "../../managed/recent-store";
import type { ActionLike, Row, Section } from "./model";

/** An action row (after `>`, and in the empty state): what it is and what it does. */
export interface SearchAction extends ActionLike {
  icon: LucideIcon;
  /** The words a shortcut is written with, in `Shortcut.keys` form. */
  shortcut?: readonly string[];
  run: () => void;
}

export type ModalRow = Row<RecentItem, SearchAction>;
export type ModalSection = Section<RecentItem, SearchAction>;
