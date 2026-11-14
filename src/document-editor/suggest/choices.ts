/**
 * DG-191: the one item source behind the slash menu and the toolbar's Insert palette. Both read
 * the Insert tool's choices (`documentToolGroups`) through `choiceSuggestions`, so the two list
 * the same items in the same groups with the same aliases.
 */
import { isEnabled, type ToolChoice, type ToolGroup } from "../toolbar/tools";
import type { Suggestion } from "./engine";

/** A tool's choices as suggestions, leaving out those not enabled for `context`. */
export function choiceSuggestions<C>(
  choices: readonly ToolChoice<C>[],
  context: C,
): Suggestion<ToolChoice<C>>[] {
  return choices
    .filter((choice) => isEnabled(choice, context))
    .map((choice) => ({
      id: choice.id,
      title: choice.label,
      subtext: choice.subtext,
      icon: choice.icon,
      group: choice.group,
      aliases: choice.aliases,
      preview: choice.preview,
      value: choice,
    }));
}

/** The choices of the tool `id` among `groups` (the document editor's Insert: "insert"). */
export function toolChoices<C>(
  groups: readonly ToolGroup<C>[],
  id: string,
): ToolChoice<C>[] {
  return (
    groups.flatMap((group) => group.tools).find((tool) => tool.id === id)
      ?.choices ?? []
  );
}
