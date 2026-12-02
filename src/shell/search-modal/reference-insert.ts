/**
 * DG-485 (RS-38 contract 4 section 7): what opens the search modal in insert mode. The reference
 * picker hands over its question with the target and its rules (`ReferenceRules`); the modal
 * asks objective `reference` with them and gives the chosen item back (`onChoose`), which the
 * picker completes as its own choice (`referenceChoice`).
 */
import type { SearchReference } from "../../managed/guards";
import {
  rulePartTypes,
  type ReferenceRules,
} from "../../managed/reference-picker/reference-choice";
import { REFERENCE_TABS, type ReferenceTabId } from "./model";

export interface ReferenceInsert {
  mode: "reference";
  /** The document the reference goes into: the context chip's title, `rules.target` its id. */
  target: { title: string };
  rules: ReferenceRules;
  /** A choose-only picker: "Choose", whole documents, nothing written. */
  choose?: boolean;
  /** The question the picker's field handed over. */
  query: string;
  /** The line a found item writes, as the picker writes it; null when the target cannot hold it. */
  lineOf: (item: SearchReference) => string | null;
  onChoose: (item: SearchReference) => void;
  onClose: () => void;
}

export interface InsertTab {
  id: ReferenceTabId;
  partTypes: readonly string[] | undefined;
}

/**
 * The tabs a target offers: each tab's part types under its rules. A tab with none left, or one
 * asking exactly what All asks, is left out (a choose-only picker has All alone, and no tab row).
 */
export function insertTabs(rules: ReferenceRules): InsertTab[] {
  const key = (types: readonly string[] | undefined) =>
    types ? [...types].sort().join(",") : "*";
  const all = key(rulePartTypes(undefined, rules));
  return REFERENCE_TABS.flatMap((tab) => {
    const partTypes = rulePartTypes(tab.partTypes, rules);
    if (partTypes && partTypes.length === 0) return [];
    if (tab.id !== "all" && key(partTypes) === all) return [];
    return [{ id: tab.id, partTypes }];
  });
}
