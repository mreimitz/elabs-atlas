/**
 * DG-158 (owner decision 2026-10-18): a document's view controls, in the top bar's centre as
 * a diagram's are, with the same segmented groups:
 * - the layout of Edit: the editor alone, the editor beside the result, the result alone;
 * - the editor: visual or Markdown source;
 * - the result's view: web (DG-247, the default) or pages (`preview-view-store.ts`; DG-252
 *   retired the continuous view).
 * In the view mode only the result's view applies. A group that does not apply to the current
 * layout stays in its place, disabled, so nothing moves.
 */
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import {
  BookOpen,
  Code2,
  Columns2,
  Globe,
  PanelLeft,
  PanelRight,
  PenLine,
} from "lucide-react";
import {
  editorModeActions,
  phoneLayout,
  useEditorPreferences,
  type DocumentEditor,
  type DocumentLayout,
} from "./editor-mode-store";
import {
  previewViewActions,
  usePreviewPreferences,
  type PreviewView,
} from "../managed/preview-view-store";
import { WithTooltip } from "../shell/with-tooltip";
import { useCompareDocked } from "../shell/use-workspace-layout";

/**
 * DG-284 (RS-24 §"Pane policy": the mode selector describes the arrangement drawn): a phone, or
 * a row too narrow for Compare's two panes, offers the editor or the result, one at a time.
 */
function useOnePane(phone: boolean): boolean {
  const docked = useCompareDocked();
  return phone || !docked;
}

export const DOCUMENT_VIEW_LABELS = {
  layout: "Layout",
  editorOnly: "Editor only",
  split: "Editor and result",
  resultOnly: "Result only",
  editor: "Editor",
  visual: "Visual editor",
  source: "Markdown source",
  result: "Result view",
  web: "Web",
  paged: "Pages",
} as const;

const LAYOUTS: { id: DocumentLayout; label: string; icon: typeof PanelLeft }[] =
  [
    { id: "editor", label: DOCUMENT_VIEW_LABELS.editorOnly, icon: PanelLeft },
    { id: "split", label: DOCUMENT_VIEW_LABELS.split, icon: Columns2 },
    { id: "result", label: DOCUMENT_VIEW_LABELS.resultOnly, icon: PanelRight },
  ];
const EDITORS: { id: DocumentEditor; label: string; icon: typeof PenLine }[] = [
  { id: "visual", label: DOCUMENT_VIEW_LABELS.visual, icon: PenLine },
  { id: "source", label: DOCUMENT_VIEW_LABELS.source, icon: Code2 },
];
/** The result's views, with the labels and icons every place that switches them draws (DG-194). */
export const PREVIEW_VIEWS: {
  id: PreviewView;
  label: string;
  icon: typeof Globe;
}[] = [
  { id: "web", label: DOCUMENT_VIEW_LABELS.web, icon: Globe },
  { id: "paged", label: DOCUMENT_VIEW_LABELS.paged, icon: BookOpen },
];

export function DocumentViewControls({
  edit,
  visualAvailable = true,
  phone = false,
}: {
  /** Edit mode: the layout and editor groups show; otherwise the result's view alone. */
  edit: boolean;
  /** False for an Image asset's descriptor, which has the source only. */
  visualAvailable?: boolean;
  /** A phone shows one pane: no "editor and result" (`phoneLayout`). */
  phone?: boolean;
}) {
  const { editor, layout: stored } = useEditorPreferences();
  const { view } = usePreviewPreferences();
  const onePane = useOnePane(phone);
  const layout = phoneLayout(stored, onePane);
  const shownEditor = visualAvailable ? editor : "source";
  // Only what applies is shown (owner 2026-10-18): the editor group while an editor is on
  // screen, the result's view while the result is.
  const editorShown = !edit || layout !== "result";
  const resultShown = !edit || layout !== "editor";
  return (
    <div data-slot="document-view-controls" className="flex items-center gap-2">
      {edit ? (
        <>
          <ToggleGroup
            type="single"
            variant="segmented"
            size="sm"
            aria-label={DOCUMENT_VIEW_LABELS.layout}
            value={layout}
            onValueChange={(value) => {
              if (value) editorModeActions.setLayout(value as DocumentLayout);
            }}
          >
            {LAYOUTS.filter(({ id }) => !(onePane && id === "split")).map(
              ({ id, label, icon: Icon }) => (
                <WithTooltip key={id} label={label}>
                  <ToggleGroupItem value={id} data-layout={id}>
                    <Icon aria-hidden="true" />
                  </ToggleGroupItem>
                </WithTooltip>
              ),
            )}
          </ToggleGroup>
          {editorShown ? (
            <ToggleGroup
              type="single"
              variant="segmented"
              size="sm"
              aria-label={DOCUMENT_VIEW_LABELS.editor}
              value={shownEditor}
              onValueChange={(value) => {
                if (value) editorModeActions.setEditor(value as DocumentEditor);
              }}
            >
              {EDITORS.map(({ id, label, icon: Icon }) => (
                <WithTooltip key={id} label={label}>
                  <ToggleGroupItem
                    value={id}
                    data-editor={id}
                    disabled={!visualAvailable && id === "visual"}
                  >
                    <Icon aria-hidden="true" />
                  </ToggleGroupItem>
                </WithTooltip>
              ))}
            </ToggleGroup>
          ) : null}
        </>
      ) : null}
      {resultShown ? (
        <ToggleGroup
          type="single"
          variant="segmented"
          size="sm"
          aria-label={DOCUMENT_VIEW_LABELS.result}
          value={view}
          onValueChange={(value) => {
            if (value) previewViewActions.setView(value as PreviewView);
          }}
        >
          {PREVIEW_VIEWS.map(({ id, label, icon: Icon }) => (
            <WithTooltip key={id} label={label}>
              <ToggleGroupItem value={id} data-preview-view={id}>
                <Icon aria-hidden="true" />
              </ToggleGroupItem>
            </WithTooltip>
          ))}
        </ToggleGroup>
      ) : null}
    </div>
  );
}

/**
 * The same choices as radio groups for the compact bar's options menu (a phone, a narrow
 * window), where the centre controls have no room. Only the groups that apply are listed.
 */
export function DocumentViewMenuItems({
  edit,
  visualAvailable = true,
  phone = false,
}: {
  edit: boolean;
  visualAvailable?: boolean;
  phone?: boolean;
}) {
  const { editor, layout: stored } = useEditorPreferences();
  const { view } = usePreviewPreferences();
  const onePane = useOnePane(phone);
  const layout = phoneLayout(stored, onePane);
  const editorShown = !edit || layout !== "result";
  const resultShown = !edit || layout !== "editor";
  return (
    <>
      {edit ? (
        <>
          <DropdownMenuLabel>{DOCUMENT_VIEW_LABELS.layout}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={layout}
            onValueChange={(value) =>
              editorModeActions.setLayout(value as DocumentLayout)
            }
          >
            {LAYOUTS.filter(({ id }) => !(onePane && id === "split")).map(
              ({ id, label }) => (
                <DropdownMenuRadioItem key={id} value={id} data-layout={id}>
                  {label}
                </DropdownMenuRadioItem>
              ),
            )}
          </DropdownMenuRadioGroup>
          {editorShown ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>
                {DOCUMENT_VIEW_LABELS.editor}
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={visualAvailable ? editor : "source"}
                onValueChange={(value) =>
                  editorModeActions.setEditor(value as DocumentEditor)
                }
              >
                {EDITORS.map(({ id, label }) => (
                  <DropdownMenuRadioItem
                    key={id}
                    value={id}
                    data-editor={id}
                    disabled={!visualAvailable && id === "visual"}
                  >
                    {label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </>
          ) : null}
        </>
      ) : null}
      {resultShown ? (
        <>
          {edit ? <DropdownMenuSeparator /> : null}
          <DropdownMenuLabel>{DOCUMENT_VIEW_LABELS.result}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={view}
            onValueChange={(value) =>
              previewViewActions.setView(value as PreviewView)
            }
          >
            {PREVIEW_VIEWS.map(({ id, label }) => (
              <DropdownMenuRadioItem key={id} value={id} data-preview-view={id}>
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </>
      ) : null}
    </>
  );
}
