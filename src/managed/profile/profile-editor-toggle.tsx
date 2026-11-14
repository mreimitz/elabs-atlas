/**
 * DG-260: a profile page's Form/Source switch, at the end of a project's tab row while Edit is
 * on; DG-311 (owner review 2026-11-02): a Product's sits in the top bar's centre, where a
 * document's editor switch does, and in the compact bar's menu (`top-bar.tsx`). It sets the
 * same editor choice a document's Visual/Source switch sets (`editor-mode-store.ts`): Form is a
 * profile's visual editor.
 */
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { Code2, PanelsTopLeft } from "lucide-react";
import {
  editorModeActions,
  useEditorPreferences,
  type DocumentEditor,
} from "../../document-editor/editor-mode-store";

export const PROFILE_TOGGLE_LABELS = {
  group: "Edit with",
  form: "Form",
  source: "Source",
} as const;

const CHOICES: readonly {
  id: DocumentEditor;
  label: string;
  icon: typeof Code2;
}[] = [
  { id: "visual", label: PROFILE_TOGGLE_LABELS.form, icon: PanelsTopLeft },
  { id: "source", label: PROFILE_TOGGLE_LABELS.source, icon: Code2 },
];

export function ProfileEditorToggle() {
  const { editor } = useEditorPreferences();
  return (
    <ToggleGroup
      type="single"
      variant="segmented"
      size="sm"
      aria-label={PROFILE_TOGGLE_LABELS.group}
      value={editor}
      onValueChange={(value) => {
        if (value) editorModeActions.setEditor(value as DocumentEditor);
      }}
      data-slot="profile-editor-toggle"
    >
      {CHOICES.map(({ id, label, icon: Icon }) => (
        <ToggleGroupItem key={id} value={id} data-editor={id}>
          <Icon aria-hidden="true" />
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** The same choice as a radio group, for the compact bar's options menu. */
export function ProfileEditorMenuItems() {
  const { editor } = useEditorPreferences();
  return (
    <>
      <DropdownMenuLabel>{PROFILE_TOGGLE_LABELS.group}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={editor}
        onValueChange={(value) =>
          editorModeActions.setEditor(value as DocumentEditor)
        }
      >
        {CHOICES.map(({ id, label }) => (
          <DropdownMenuRadioItem key={id} value={id} data-editor={id}>
            {label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
}
