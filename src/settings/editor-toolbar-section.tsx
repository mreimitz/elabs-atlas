/**
 * Settings → Personal → Document editor (DG-194, owner decision 2026-10-24): the visual
 * editor's toolbar, the top bar plus the bubble over a selection (the default) or the top bar
 * only. The choice moved here from a menu in the toolbar; it is remembered for the signed-in
 * person (`editor-mode-store`, per-account storage) and applies at once to an open editor.
 */
import {
  DialogSection,
  Label,
  RadioGroup,
  RadioGroupItem,
} from "@elabs-ai/components-ui";
import { useId } from "react";
import {
  editorModeActions,
  useEditorPreferences,
} from "../document-editor/editor-mode-store";
import type { ToolbarPresentation } from "../document-editor/visual-editor";

export const EDITOR_TOOLBAR_LABELS = {
  title: "Document editor",
  description: "How the visual editor shows its formatting tools.",
  toolbar: "Toolbar",
  choices: {
    both: [
      "Top bar + bubble",
      "Text formatting appears next to what you select.",
    ],
    fixed: ["Top bar only", "Every tool stays in the bar above the text."],
  } satisfies Record<ToolbarPresentation, readonly [string, string]>,
} as const;

const ORDER: readonly ToolbarPresentation[] = ["both", "fixed"];

export function EditorToolbarSection() {
  const { presentation } = useEditorPreferences();
  const id = useId();
  return (
    <DialogSection
      data-settings-section="editor-toolbar"
      title={EDITOR_TOOLBAR_LABELS.title}
      description={EDITOR_TOOLBAR_LABELS.description}
    >
      <div className="flex flex-col gap-2">
        <Label id={`${id}-label`}>{EDITOR_TOOLBAR_LABELS.toolbar}</Label>
        <RadioGroup
          value={presentation}
          onValueChange={(value) =>
            editorModeActions.setPresentation(value as ToolbarPresentation)
          }
          aria-labelledby={`${id}-label`}
          className="flex flex-col gap-2"
        >
          {ORDER.map((choice) => {
            const [label, hint] = EDITOR_TOOLBAR_LABELS.choices[choice];
            const optionId = `${id}-${choice}`;
            return (
              <div key={choice} className="flex items-start gap-2">
                <RadioGroupItem
                  id={optionId}
                  value={choice}
                  data-toolbar-presentation={choice}
                  className="mt-0.5"
                />
                <Label
                  htmlFor={optionId}
                  className="flex flex-col items-start gap-0.5 font-normal"
                >
                  <span className="text-body font-medium text-foreground">
                    {label}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    {hint}
                  </span>
                </Label>
              </div>
            );
          })}
        </RadioGroup>
      </div>
    </DialogSection>
  );
}
