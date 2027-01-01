/**
 * DG-322: the theme editor (concept §5.1). Role groups as tabs; every row says whether its
 * value is inherited (and from which layer or role) or overridden here, with a contrast verdict
 * per scheme. A colour edit writes CSS variables on the preview root inside the input handler,
 * so the preview repaints without React rendering it again (§6: under 100 ms).
 *
 * Undo (§6, `useUndoHistory`): a swatch pick, "Use inherited", Discard draft and the Compare
 * choices are one step each; the keystrokes of one hex field are one step until it loses focus
 * (inside the field the browser's own undo applies). Undo reopens the role and group it changed.
 *
 * DG-327 step 2, on a theme draft's page: the editor draws the draft's text and writes every
 * change into it as one splice (`theme-edit.mjs`), read against what it drew, so a change made
 * in Source is never overwritten; a refused splice is a note, never a crash. A row says whether
 * the draft sets its colour, inherits it, or changed it from the published version. Undo there
 * is one stack of the page's text (`useTextHistory`), emptied when the text changes elsewhere.
 */
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  SegmentedField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatePanel,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import {
  CircleCheck,
  FileCode2,
  GitCompare,
  Info,
  TriangleAlert,
} from "lucide-react";
import { parse } from "yaml";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  HEX_EXAMPLE,
  ROLES,
  THEME_CONFLICT_THEIRS as THEIRS,
  THEME_SEED_DRAFTS as SEED_DRAFTS,
  type ArtworkPiece,
} from "./design-fixtures";
import { themeLabelIn, useDesignData } from "./design-data";
import {
  changeSummary,
  draftVersions,
  contrastVerdict,
  emptyHistory,
  foldedContrast,
  isColour,
  normalizeColour,
  recordStep,
  redoStep,
  resolveRole,
  roleVariable,
  shortVersion,
  themeChain,
  themeVariables,
  undoKey,
  undoStep,
  type RoleDefinition,
  type RoleGroupId,
  type RoleValue,
  type Scheme,
  type ThemeDraft as Draft,
  type ThemeLayer,
} from "./design-model";
import {
  BlockedAction,
  ContrastChip,
  DesignBar,
  type DesignCrumb,
  DesignError,
  PartError,
  PersonName,
  PhoneReadOnlyNote,
  ProposeDialog,
  ReadOnlyNotice,
  TabLabelSkeleton,
  RestrictedNotice,
  SuggestDialog,
  Swatch,
  TextSkeleton,
  UNMEASURED_REASONS,
  UndoRedoButtons,
  type UndoControls,
  ownsUndo,
  undoPause,
  useDesignView,
  useLastGood,
  useReturnFocus,
  useUndoHistory,
} from "./design-shared";
import {
  copiedBaseline,
  themesWithDraft,
  type DesignDraftSource,
} from "./design-draft";
import {
  colourChanges,
  matchesQuery,
  pickerSuggestions,
  roleWords,
  wasText,
  type ColourChange,
  type PreviewScheme,
} from "./theme-editor-view";
import {
  SHIPPED_FONTS,
  editThemeFont,
  editThemeLogo,
  editThemeRole,
  roleStorage,
  sameColour,
  themeSourcePath,
} from "./theme-edit.mjs";
import { sourcePlace } from "./story-design-text.mjs";
import { ThemeDraftArtwork } from "./artwork-editor";
import { RowCheck, useRowChecks } from "./row-checks";
import { colourMark, fontMark, logoMark } from "./row-checks-model";
import type { SpliceReason, SpliceResult } from "../spec/design-splice.mjs";
import { editorModeActions } from "../document-editor/editor-mode-store";
import { ThemePreview, applyThemeVariables } from "./theme-preview";

export const GROUPS: { id: RoleGroupId; label: string }[] = [
  { id: "brand", label: "Brand" },
  { id: "slide", label: "Slides" },
  { id: "document", label: "Documents" },
  { id: "diagram", label: "Diagrams" },
  { id: "illustration", label: "Illustrations" },
];

/**
 * The role groups' tabs. DG-327: the theme's fonts and logos are part of its brand, so they close
 * the Brand tab rather than add a sixth tab (a phone keeps every group's label whole, unscrolled).
 */
const TABS = GROUPS;

function withDraft(
  themes: readonly ThemeLayer[],
  name: string,
  draft: Draft,
  clearOwn: boolean,
): ThemeLayer[] {
  return themes.map((theme) => {
    if (theme.name !== name) return theme;
    const values: Record<string, RoleValue> = clearOwn
      ? {}
      : { ...theme.values };
    for (const [id, edit] of Object.entries(draft)) {
      const next: RoleValue = { ...values[id] };
      for (const scheme of ["light", "dark"] as const) {
        if (edit[scheme] === null) delete next[scheme];
        else if (edit[scheme]) next[scheme] = edit[scheme];
      }
      values[id] = next;
    }
    return { ...theme, values };
  });
}

const roleLabel = (id: string) =>
  ROLES.find((role) => role.id === id)?.label ?? id;

const THEME_NOTICE =
  "Published versions never change. Content that follows the latest version moves when a new one is published.";

const PREVIEW_CAPTION = "Every content type, drawn from this theme only";

/**
 * DG-608 (C3): a draft's page shows the design system's own tabs (RS-50): every colour in one
 * list under its group's heading, the fonts and logos, the artwork, and where the layouts live.
 * The Design area keeps the role groups as tabs.
 */
const DRAFT_TABS = [
  { id: "colours", label: "Colours" },
  { id: "type", label: "Type" },
  { id: "artwork", label: "Artwork" },
  { id: "layouts", label: "Layouts" },
] as const;
type DraftTab = (typeof DRAFT_TABS)[number]["id"];
const SEARCH_LABEL = "Find a colour, font or part";
const NO_CHANGES: ReadonlyMap<string, ColourChange> = new Map();

/** A role row's grid: name and status, then hint and chip; on a phone the chip sits under the hint. */
const ROLE_ROW_GRID =
  "grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(1.5rem,auto)_minmax(1.375rem,auto)] items-center gap-x-3 gap-y-0.5 px-2 py-2.5 sm:grid-cols-[auto_minmax(0,1fr)_fit-content(45%)]";

/**
 * The theme editor before it has read anything; only the trail is known. It draws the panes the
 * editor lands on, on a phone the single scroller. `notice` draws the read-only notice's block,
 * for a screen where that notice is certain to land.
 */
export function ThemeEditorSkeleton({
  trail,
  notice = false,
}: {
  trail: DesignCrumb[];
  notice?: boolean;
}) {
  const { phone } = useDesignView();
  const rows = ROLES.filter((role) => role.group === GROUPS[0]?.id);
  const roleList = (
    <div className="flex min-h-0 max-w-xl flex-col">
      {/* The landed row: a quiet label per group, sized as the tabs are. The theme's tab style
          decides both (DG-619): segmented tabs stand 36 px with no rule, underlined ones 49 px
          on their hairline. */}
      <div
        className="flex h-9 w-full items-center overflow-hidden tabs-underline:h-[49px] tabs-underline:border-b tabs-underline:border-rule"
        data-skeleton-tabs=""
        data-skeleton-first={notice ? undefined : ""}
      >
        {TABS.map((entry) => (
          <span
            key={entry.id}
            className="flex min-w-0 flex-auto justify-center px-2 sm:flex-1 sm:px-4"
          >
            <TabLabelSkeleton>{entry.label}</TabLabelSkeleton>
          </span>
        ))}
      </div>
      <ul className="mt-3 flex flex-col">
        {rows.map((role) => (
          <li
            key={role.id}
            className="border-b border-border last:border-b-0"
            data-skeleton-role=""
          >
            <div className={ROLE_ROW_GRID}>
              <Skeleton className="col-start-1 row-span-2 row-start-1 h-5 w-10.5 self-center" />
              <Skeleton className="col-start-2 row-start-1 h-4 w-24 max-w-full" />
              <Skeleton className="col-start-2 row-start-2 h-3 w-40 max-w-full" />
              {/* On a phone every row lands with a third line, its status (and a role read on
                  a surface, its chip): drawn for every row (DG-619). From sm the status stands
                  beside the name and only a chip takes the line under it. */}
              <Skeleton
                className={cn(
                  "col-start-2 row-start-3 mt-1 h-5.5 w-24 justify-self-start",
                  role.readOn
                    ? "sm:col-start-3 sm:row-start-2 sm:mt-0 sm:justify-self-end"
                    : "sm:hidden",
                )}
              />
            </div>
          </li>
        ))}
      </ul>
      {/* DG-327: the Brand tab closes with the theme's fonts and logos (TypeList's anatomy), so a
          phone's stacked preview lands where its skeleton stood. */}
      {GROUPS[0]?.id === "brand" ? (
        <div className="mt-6" data-skeleton-type="">
          <div className="border-b border-rule pb-2">
            <TextSkeleton className="text-subtitle font-semibold">
              {TYPE_SECTION}
            </TextSkeleton>
          </div>
          <ul className="flex flex-col">
            {TYPE_SLOTS.map((slot) => (
              <li
                key={slot}
                className="grid gap-2 border-b border-border px-2 py-3 last:border-b-0"
              >
                <span className="flex min-w-0 flex-col">
                  <TextSkeleton className="truncate text-body font-medium">
                    {TYPE_LABELS[slot]}
                  </TextSkeleton>
                  <TextSkeleton className="truncate text-caption">
                    {TYPE_HINTS[slot]}
                  </TextSkeleton>
                </span>
                {slot === "display" || slot === "body" ? (
                  <TextSkeleton
                    className={cn(
                      "truncate",
                      slot === "display"
                        ? "text-subtitle font-semibold"
                        : "text-body",
                    )}
                  >
                    {FONT_SAMPLES[slot]}
                  </TextSkeleton>
                ) : (
                  <Skeleton className="h-12 w-40" />
                )}
                <TextSkeleton className="text-body">
                  {TYPE_LABELS[slot]}
                </TextSkeleton>
              </li>
            ))}
          </ul>
          <TextSkeleton className="mt-2 px-2 text-caption">
            {FONT_RIGHTS}
          </TextSkeleton>
        </div>
      ) : null}
    </div>
  );
  // The preview's own anatomy: its heading row, then a caption above each tile.
  const preview = (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TextSkeleton className="text-caption">{PREVIEW_CAPTION}</TextSkeleton>
        <Skeleton className="h-8 w-28" />
      </div>
      <div className="grid grid-cols-1 content-start gap-4 sm:grid-cols-2">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="flex min-w-0 flex-col gap-1.5">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="aspect-video w-full" data-skeleton-tile="" />
          </div>
        ))}
      </div>
    </div>
  );
  const placeholder = (
    <ReadOnlyNotice version="1.0" placeholder>
      {THEME_NOTICE}
    </ReadOnlyNotice>
  );
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      aria-busy="true"
      data-editor-skeleton=""
    >
      <DesignBar trail={trail} />
      {notice && !phone ? (
        <div className="flex flex-col gap-3 px-4 py-3">{placeholder}</div>
      ) : null}
      {phone ? (
        <div className="relative flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 [&>*]:shrink-0">
          {notice ? placeholder : null}
          {roleList}
          {preview}
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[46fr_54fr]">
          <div
            className="h-full min-h-0 overflow-y-auto border-r border-border p-4"
            data-skeleton-roles=""
          >
            {roleList}
          </div>
          <div className="h-full min-h-0 overflow-y-auto bg-muted/40 p-4">
            {preview}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * DG-327: `draft` is a theme draft on its document page: the editor draws the draft's text (its
 * layer over the published themes), its controls follow `draft.editable`, and the page's bar
 * stands for the editor's own (`DesignView.embedded`). `name` is then the page's title, the
 * label a text without one draws with; the theme's name is the text's own.
 */
export function ThemeEditor({
  name: named,
  draft: draftSource,
}: {
  name: string;
  draft?: DesignDraftSource;
}) {
  const { state, canEdit: viewCanEdit, phone, navigate } = useDesignView();
  // DG-325: the screen's data (hosted or the prototype's fixtures).
  const {
    themes: published,
    themeSummaries: THEME_SUMMARIES,
    owners: DESIGN_OWNERS,
    conflictBy,
    artwork,
  } = useDesignData();
  const draftText = draftSource?.text;
  // What the editor draws, with the text it was drawn from: the snapshot every splice reads.
  const drafted = useLastGood(
    useMemo(() => {
      if (draftText === undefined) return null;
      const read = themesWithDraft(published, draftText, named);
      return read ? { ...read, text: draftText } : null;
    }, [published, draftText, named]),
  );
  const THEMES = draftSource ? (drafted?.themes ?? published) : published;
  const name = draftSource ? (drafted?.layer.name ?? named) : named;
  const canEdit = draftSource ? draftSource.editable : viewCanEdit;
  /**
   * DG-327: what "Changed in this draft" compares with, on a draft's page: the published layer of
   * the same theme (`undefined` for a theme not published yet: no published value differs, so
   * what it sets reads "Overridden"). `null` in the Design area, where the prototype's local
   * draft says what changed.
   */
  const sourceText = draftSource?.sourceText;
  /**
   * DG-629: a theme draft copied as a new theme, never published itself, compares with the
   * publication it was copied from, the same as a next version with its published one.
   */
  const compared = useMemo(
    () =>
      sourceText === undefined ||
      published.some((candidate) => candidate.name === name)
        ? null
        : copiedBaseline(published, sourceText, name),
    [sourceText, published, name],
  );
  const baseline: ThemeLayer | undefined | null = draftSource
    ? (published.find((candidate) => candidate.name === name) ??
      compared?.find((candidate) => candidate.name === name))
    : null;
  const layerLabel = (layer: string) => themeLabelIn(THEMES, layer);
  const theme = THEMES.find((candidate) => candidate.name === name);
  const summary = THEME_SUMMARIES.find((candidate) => candidate.name === name);
  const isBase = theme?.extends === null;
  const readOnly = state === "readonly" || isBase;
  // §6: a phone reads and reviews; it never shows editing controls (the story editor's rule).
  const editable = canEdit && !readOnly && !phone;
  // A draft page's edits start from its text; only the Design area's states seed a draft.
  const [draft, setDraft] = useState<Draft>(() =>
    draftSource ||
    state === "empty" ||
    state === "restricted" ||
    state === "readonly"
      ? {}
      : (SEED_DRAFTS[name] ?? {}),
  );
  // A role opens by itself only because the draft changed it; a page with nothing changed rests
  // closed, so no row looks hovered for no reason.
  const [firstChanged] = useState(() =>
    ROLES.find((role) => draft[role.id] !== undefined),
  );
  const [group, setGroup] = useState<RoleGroupId>(
    firstChanged?.group ?? "brand",
  );
  const [selected, setSelected] = useState<string | null>(
    firstChanged?.id ?? null,
  );
  const [scheme, setScheme] = useState<Scheme>("light");
  // DG-608 (C6): on a draft's page the preview may show both schemes side by side; the scheme
  // being edited (contrast, the stand-in) stays the last one chosen.
  const [shownScheme, setShownScheme] = useState<PreviewScheme>("light");
  // DG-608 (C3): the draft page's search, tab and "Only changed" switch.
  const [query, setQuery] = useState("");
  const [draftTab, setDraftTab] = useState<DraftTab>("colours");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [proposeOpen, setProposeOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [rebased, setRebased] = useState(false);
  const [sendFailed, setSendFailed] = useState(state === "part-error");
  // DG-327: why the last change on a draft's page was not written (a designed state, never a crash).
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const focus = useReturnFocus();
  const previewRef = useRef<HTMLDivElement>(null);

  // The draft's text as this editor last wrote or saw it, and the text it drew: an edit splices
  // the first with a snapshot read from the second. Both follow the page after every render.
  const textRef = useRef(draftText ?? "");
  const drawnRef = useRef(drafted?.text ?? "");
  useLayoutEffect(() => {
    textRef.current = draftText ?? "";
  }, [draftText]);
  const drawnText = drafted?.text;
  useLayoutEffect(() => {
    drawnRef.current = drawnText ?? "";
  }, [drawnText]);
  // A refusal speaks of the text it met; once the text moves on, so does the note.
  const shownRefusal =
    refusal && refusal.text === (draftText ?? "") ? refusal : null;

  // The scrollers' scroll padding is where the list rests under the stuck tabs: the tabs' 16 px
  // inset, their row and the list's 12 px gap. Segmented tabs: 16 + 36 + 12 = 64 px
  // (`scroll-pt-16`); underlined ones: 16 + 49 + 12 = 77 px (`scroll-pt-19.25`). A padding
  // taller than the rest left a phone's list short of the stuck tabs after `scrollIntoView`
  // (DG-619).
  // A new group starts at its first role once the old list has moved past its rest under the
  // stuck tabs, however little. At rest it stays put, so a phone's notice is not scrolled away.
  const roleListRef = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const list = roleListRef.current;
    const tabs = list?.previousElementSibling;
    if (
      list &&
      tabs &&
      list.getBoundingClientRect().top <
        tabs.getBoundingClientRect().bottom +
          parseFloat(getComputedStyle(list).marginTop) -
          0.5
    )
      list.scrollIntoView({ block: "start" });
  }, [group]);

  const history = useUndoHistory<{
    draft: Draft;
    group: RoleGroupId;
    selected: string | null;
  }>({
    snapshot: () => ({ draft, group, selected }),
    restore: (state) => {
      setDraft(state.draft);
      setGroup(state.group);
      setSelected(state.selected);
      setSent(false);
    },
    reveal: (current, target) => ({
      ...current,
      group: target.group,
      selected: target.selected,
    }),
    // On a draft's page the text history below is the one stack.
    enabled: editable && !draftSource,
  });

  const textHistory = useTextHistory({
    text: draftText ?? "",
    enabled: editable && Boolean(draftSource),
    snapshot: () => ({ text: textRef.current, group, selected }),
    restore: (step) => {
      textRef.current = step.text;
      drawnRef.current = step.text;
      setRefusal(null);
      setGroup(step.group);
      setSelected(step.selected);
      draftSource?.apply(step.text);
    },
  });

  const themes = useMemo(
    () => withDraft(THEMES, name, draft, state === "empty"),
    [THEMES, name, draft, state],
  );

  // `phone` swaps the layout around the preview, which mounts anew without these variables.
  useLayoutEffect(() => {
    applyThemeVariables(previewRef.current, {
      ...themeVariables(ROLES, themes, name, scheme),
      ...fontVariables(themes, name),
    });
  }, [themes, name, scheme, state, phone]);

  // DG-608 (C4): what the draft changed against the package's current publication.
  const onDraftPage = Boolean(draftSource);
  const changes = useMemo(
    () =>
      onDraftPage
        ? colourChanges(ROLES, themes, compared ?? published, name)
        : NO_CHANGES,
    [onDraftPage, themes, compared, published, name],
  );

  // A draft's text the Form never drew (it was opened on a text that does not parse, or names no
  // theme): say so and offer Source, never "did not load" (the store answered; the text is wrong).
  if (draftSource && !drafted)
    return <UnreadableDraft text={draftSource.text} />;
  if (!theme) return <DesignError what="This theme" />;
  const baseVersion = theme.version;
  // Once Dana has published the next number (the conflict state), the draft proposes the one after.
  const versions = draftVersions(baseVersion, state === "conflict");
  const proposed = shortVersion(versions.proposed);
  const theirs = versions.theirs ? shortVersion(versions.theirs) : proposed;
  const edited = Object.keys(draft).filter((id) =>
    Object.values(draft[id] ?? {}).some((value) => value !== undefined),
  );
  const parent = theme.extends ? layerLabel(theme.extends) : null;

  /**
   * DG-327: writes one splice's result into the draft (one undo step, `group` merging a run), or
   * keeps the refusal to say why nothing was written. The text history learns the new text first,
   * so the page's echo of it is not taken for a change made elsewhere.
   */
  const commit = (
    result: SpliceResult,
    what: string,
    target: string,
    group: string | null,
  ): boolean => {
    if (!draftSource) return false;
    if (!result.ok) {
      setRefusal({
        reason: result.reason,
        detail: result.detail ?? null,
        what,
        target,
        text: textRef.current,
      });
      // The preview took the change before the splice: it draws the text again.
      applyThemeVariables(previewRef.current, {
        ...themeVariables(ROLES, themes, name, scheme),
        ...fontVariables(themes, name),
      });
      return false;
    }
    setRefusal(null);
    if (result.text === textRef.current) return true;
    textHistory.record(group);
    textHistory.wrote(result.text);
    textRef.current = result.text;
    drawnRef.current = result.text;
    draftSource.apply(result.text);
    return true;
  };

  /**
   * DG-328: writes a text the artwork editor built (a splice of its own) into the draft, as one
   * undo step, as `commit` does for a role.
   */
  const commitArtworkText = (next: string) => {
    if (!draftSource || next === textRef.current) return;
    textHistory.record(null);
    textHistory.wrote(next);
    textRef.current = next;
    drawnRef.current = next;
    draftSource.apply(next);
  };

  /**
   * DG-327 (critic round 3): a refusal's "Open in Source" opens the page's Source with the cursor
   * on the refused role's or slot's line, as the story editor's does. Absent without a Source.
   */
  const openSource = draftSource?.reveal
    ? (target: string) => {
        const path = themeSourcePath(target);
        draftSource.reveal?.(
          path ? sourcePlace(textRef.current, path) : { line: 1, col: 1 },
        );
      }
    : undefined;

  /** Paints one role's next value on the preview before React renders (§6: under 100 ms). */
  const paint = (
    roleId: string,
    which: Scheme | "both",
    value: string | null,
  ) => {
    if (which !== "both" && which !== scheme) return;
    applyThemeVariables(
      previewRef.current,
      themeVariables(
        ROLES,
        withDraft(THEMES, name, { [roleId]: { [scheme]: value } }, false),
        name,
        scheme,
      ),
    );
  };

  /**
   * The fast path: variables first, synchronously; React state after. `typing` groups one hex
   * field's keystrokes into one undo step. On a draft's page `which` may be both schemes, and the
   * change is a splice of the draft's text.
   */
  const edit = (
    roleId: string,
    which: Scheme | "both",
    value: string | null,
    typing = false,
  ): boolean => {
    if (draftSource) {
      paint(roleId, which, value);
      return commit(
        editThemeRole(textRef.current, drawnRef.current, roleId, which, value),
        roleLabel(roleId),
        roleId,
        typing ? `hex:${roleId}:${which}` : null,
      );
    }
    if (which === "both") return false;
    if (
      (draft[roleId]?.[which] ?? undefined) === (value ?? undefined) &&
      value !== null
    )
      return true;
    history.record(typing ? `hex:${roleId}:${which}` : null);
    const next: Draft = {
      ...draft,
      [roleId]: { ...draft[roleId], [which]: value },
    };
    if (which === scheme)
      applyThemeVariables(
        previewRef.current,
        themeVariables(
          ROLES,
          withDraft(THEMES, name, next, state === "empty"),
          name,
          scheme,
        ),
      );
    setDraft(next);
    setSent(false);
    return true;
  };

  /** A font family or a logo, set (a value) or back to the parent's (`null`). */
  const editType = (
    what: "font" | "logo",
    slot: FontSlot | LogoSlot,
    value: string | null,
  ) => {
    if (!draftSource) return;
    if (what === "font") {
      const family = value ?? inheritedFont(THEMES, name, slot as FontSlot);
      applyThemeVariables(previewRef.current, {
        [FONT_VARIABLE[slot as FontSlot]]: fontStack(family),
      });
    }
    commit(
      what === "font"
        ? editThemeFont(
            textRef.current,
            drawnRef.current,
            slot as FontSlot,
            value,
          )
        : editThemeLogo(
            textRef.current,
            drawnRef.current,
            slot as LogoSlot,
            value,
          ),
      TYPE_LABELS[slot],
      slot,
      null,
    );
  };

  const openDialog = (open: (value: boolean) => void) => {
    focus.remember();
    open(true);
  };

  const trail = [
    { label: "Design", route: { surface: "overview" as const } },
    { label: "Themes", route: { surface: "themes" as const } },
    { label: theme.label },
  ];

  if (state === "loading") return <ThemeEditorSkeleton trail={trail} />;
  if (state === "error")
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DesignBar trail={trail} />
        <DesignError what={theme.label} />
      </div>
    );

  // The story and document editors' rule: who cannot edit here (a phone, a reader) sees the
  // published version, never a draft they cannot act on.
  const status = readOnly ? (
    <Badge variant="outline">
      {isBase ? "Shipped with Atlas" : `Published ${shortVersion(baseVersion)}`}
    </Badge>
  ) : sent ? (
    <Badge variant="info">In review · {proposed}</Badge>
  ) : editable ? (
    <Badge variant="outline" data-draft-badge="">
      Draft {proposed} · {changeSummary(edited.length)}
    </Badge>
  ) : (
    <Badge variant="outline">Version {shortVersion(baseVersion)}</Badge>
  );

  // §6: the primary appears once there is something to propose; while it cannot act (a
  // conflict), it says why.
  const blocked = state === "conflict" && !rebased;
  const propose = (
    <Button
      size="sm"
      disabled={blocked}
      onClick={() => openDialog(setProposeOpen)}
    >
      Propose version {proposed}
    </Button>
  );
  const actions = editable ? (
    <>
      <UndoRedoButtons controls={history} />
      {edited.length && !sent ? (
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              history.record();
              setDraft({});
            }}
          >
            Discard draft
          </Button>
          {blocked ? (
            <BlockedAction
              reason={`Compare your draft with version ${theirs} first`}
            >
              {propose}
            </BlockedAction>
          ) : (
            propose
          )}
        </>
      ) : null}
    </>
  ) : null;

  const groupRoles = ROLES.filter((role) => role.group === group);
  // A draft's page with a text that sets nothing yet is the empty state.
  const draftSetsNothing = Boolean(
    draftSource &&
    drafted &&
    Object.keys(drafted.layer.values).length === 0 &&
    !drafted.layer.fonts &&
    !drafted.layer.logos,
  );
  // DG-327 (critic round 1): View says why its rows hold no field; a phone says so above.
  // What a reader is told instead of the controls, for the thing `subject` names.
  const noteFor = (subject: string) =>
    draftSource && !editable && !phone && !readOnly
      ? draftSource.mayEdit
        ? draftSource.inSource
          ? `Choose Form to change ${subject} here.`
          : `Choose Edit to change ${subject}.`
        : `Only this draft’s editors change ${subject}.`
      : null;
  const viewNote = noteFor("colours");
  const typeNote = noteFor("fonts and logos");
  const artworkNote = noteFor("artwork");
  const draftEditable = editable && Boolean(draftSource);

  const typeList = (
    <TypeList
      themes={themes}
      themeName={name}
      baseline={baseline}
      artwork={artwork}
      editable={draftEditable}
      note={typeNote}
      refusal={shownRefusal}
      onOpenSource={openSource}
      onEdit={editType}
      query={query}
    />
  );
  const artworkList = draftSource ? (
    <ThemeDraftArtwork
      text={draftText ?? ""}
      target={{
        text: () => textRef.current,
        apply: commitArtworkText,
        documentId: draftSource.documentId,
      }}
      editable={draftEditable}
      note={artworkNote}
      phone={phone && !readOnly && draftSource.mayEdit}
      label={theme.label}
      query={query}
      onOpenSource={
        draftSource.reveal
          ? () => {
              const at = sourcePlace(textRef.current, ["artwork"]);
              draftSource.reveal?.(at ?? { line: 1, col: 1 });
            }
          : undefined
      }
    />
  ) : null;

  const roleRow = (role: RoleDefinition) => (
    <RoleRow
      key={role.id}
      role={role}
      themes={themes}
      themeName={name}
      draft={draft}
      baseline={baseline}
      open={selected === role.id}
      editable={editable}
      viewNote={viewNote}
      refusal={shownRefusal?.target === role.id ? shownRefusal : null}
      onOpenSource={openSource}
      onToggle={() =>
        setSelected((current) => (current === role.id ? null : role.id))
      }
      onShow={(roleId) => {
        const target = ROLES.find((entry) => entry.id === roleId);
        if (!target) return;
        setGroup(target.group);
        setSelected(roleId);
        setQuery("");
        setOnlyChanged(false);
        // A colour found from another tab is shown on Colours, where its row is.
        setDraftTab("colours");
      }}
      onEdit={edit}
      onFieldDone={draftSource ? textHistory.seal : history.seal}
      onFieldCancel={draftSource ? textHistory.cancel : undefined}
      was={draftSource ? wasText(changes.get(role.id), scheme) : null}
    />
  );

  const roleList = (
    <div className="flex min-h-0 max-w-xl flex-col">
      {/* Stays with the list as the story editor's tabs do, so a long group need not be scrolled
          back to change group. It stops at the list's end, so a phone's preview gets the screen.
          The ground reaches over the scroller's padding, so no row shows above the tabs. */}
      <Tabs
        value={group}
        onValueChange={(value) => setGroup(value as RoleGroupId)}
        className="sticky -top-4 z-10 -mt-4 flex min-w-0 flex-row items-center gap-1 bg-background pt-4 tabs-underline:border-b tabs-underline:border-rule"
      >
        <TabsList
          aria-label="Role groups"
          className="w-full min-w-0 max-w-full flex-1 justify-start overflow-x-auto tabs-underline:-mb-px"
        >
          {TABS.map((entry) => (
            <TabsTrigger
              key={entry.id}
              value={entry.id}
              className="min-w-0 flex-auto px-2! sm:flex-1 sm:px-4!"
            >
              {entry.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <ul
        ref={roleListRef}
        className="mt-3 flex flex-col"
        aria-label={`${GROUPS.find((entry) => entry.id === group)?.label} roles`}
      >
        {groupRoles.map(roleRow)}
      </ul>
      {group === "brand" ? (
        <section className="mt-6" data-type-section="">
          <h3 className="border-b border-rule pb-2 text-subtitle font-semibold text-foreground">
            {TYPE_SECTION}
          </h3>
          {typeList}
        </section>
      ) : null}
    </div>
  );

  // DG-608 (C3, C4): a draft's page. One search finds colours, fonts and logos, and artwork
  // across the tabs; "Only changed" keeps the colours the draft changed against the publication.
  const searching = query.trim() !== "";
  const colourShown = (role: RoleDefinition) =>
    (searching || !onlyChanged || changes.has(role.id)) &&
    matchesQuery(
      query,
      roleWords(role, [
        resolveRole(ROLES, themes, name, role.id, "light").value,
        resolveRole(ROLES, themes, name, role.id, "dark").value,
      ]),
    );
  const colourSections = GROUPS.flatMap((entry) => {
    const roles = ROLES.filter(
      (role) => role.group === entry.id && colourShown(role),
    );
    if (!roles.length) return [];
    const id = `colour-group-${entry.id}`;
    return [
      <section
        key={entry.id}
        aria-labelledby={id}
        className="mt-4 first:mt-3"
        data-colour-group={entry.id}
      >
        <h3
          id={id}
          className="border-b border-rule pb-2 text-subtitle font-semibold text-foreground"
        >
          {entry.label}
        </h3>
        <ul className="flex flex-col" aria-label={`${entry.label} roles`}>
          {roles.map(roleRow)}
        </ul>
      </section>,
    ];
  });
  const quiet = (text: string, slot: string) => (
    <p
      className="mt-4 text-body text-muted-foreground"
      {...{ [`data-${slot}`]: "" }}
    >
      {text}
    </p>
  );
  // The note of a theme that sets no colour, with its one way forward. A draft's page draws it on
  // Colours, where the accent's row is: on another tab it would stand beside that tab's own empty
  // state, over a button whose row is not shown (DG-619).
  const followsNote =
    (state === "empty" || draftSetsNothing) && editable ? (
      <div
        data-design-empty=""
        data-theme-follows=""
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 rounded-sm border border-dashed border-border px-4 py-3",
          draftSource && "mt-4",
        )}
      >
        <p className="text-body text-foreground">
          {theme.label} follows {parent} for every colour. Override one to make
          it its own.
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setGroup("brand");
            setSelected("brand.accent");
            // Every colour is listed again, so the row it opens is there to see.
            setOnlyChanged(false);
          }}
        >
          Override the accent
        </Button>
      </div>
    ) : null;
  const coloursPanel = (
    <>
      {followsNote}
      {colourSections.length
        ? colourSections
        : searching
          ? null
          : quiet(
              "Nothing changed against the published version yet.",
              "only-changed-empty",
            )}
    </>
  );
  const layoutsPanel = (
    <div className="mt-4 flex flex-col items-start gap-3" data-draft-layouts="">
      <p className="text-body text-muted-foreground">
        Slide and page layouts belong to the story design, which takes these
        colours, fonts and artwork.
      </p>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => navigate({ surface: "stories" })}
      >
        Open story designs
      </Button>
    </div>
  );
  const draftBody = (
    <div className="flex min-h-0 max-w-xl flex-col" data-system-editor="">
      <Input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={SEARCH_LABEL}
        aria-label={SEARCH_LABEL}
        autoComplete="off"
        spellCheck={false}
        data-system-search=""
      />
      {searching ? (
        <div data-system-search-results="">
          {colourSections}
          <section className="mt-4" aria-label={TYPE_SECTION}>
            {typeList}
          </section>
          {artworkList}
          {!colourSections.length
            ? quiet(`No colour matches “${query.trim()}”.`, "search-empty")
            : null}
        </div>
      ) : (
        <Tabs
          value={draftTab}
          onValueChange={(value) => setDraftTab(value as DraftTab)}
          className="mt-3 flex min-w-0 flex-col"
        >
          {/* Sticks as the Design area's tabs do. The row draws the tabs' rule, so it runs under
              the switch and Undo as well. */}
          <div className="sticky -top-4 z-10 flex min-w-0 flex-row items-center gap-2 bg-background tabs-underline:border-b tabs-underline:border-rule">
            <TabsList
              aria-label="Design system parts"
              className="min-w-0 flex-1 justify-start overflow-x-auto tabs-underline:-mb-px"
            >
              {DRAFT_TABS.map((entry) => (
                <TabsTrigger
                  key={entry.id}
                  value={entry.id}
                  className="min-w-0 px-2! sm:px-3!"
                  data-system-tab={entry.id}
                >
                  {entry.label}
                </TabsTrigger>
              ))}
            </TabsList>
            {draftEditable ? <UndoRedoButtons controls={textHistory} /> : null}
          </div>
          {/* Without a published version (or, DG-629, a copy's readable source) there is nothing
              to have changed against, so no switch (C4): it would only ever say "Only changed (0)". */}
          {draftTab === "colours" && baseline ? (
            <div className="mt-3 flex items-center gap-2" data-only-changed="">
              <Switch
                id="theme-only-changed"
                checked={onlyChanged}
                onCheckedChange={setOnlyChanged}
              />
              <Label
                htmlFor="theme-only-changed"
                className="text-caption font-normal"
              >
                Only changed ({changes.size})
              </Label>
            </div>
          ) : null}
          {/* Every part stays drawn, the others hidden, so a tab keeps what it was doing (an
              artwork dialog's place, a font list's scroll) and a static page holds them all.
              TabsContent names each panel by its tab (role tabpanel, aria-labelledby, the id
              the tab's aria-controls points at); `hidden` after forceMount hides the others. */}
          <TabsContent
            value="colours"
            forceMount
            hidden={draftTab !== "colours"}
            className="mt-0"
            data-system-panel="colours"
          >
            {coloursPanel}
          </TabsContent>
          <TabsContent
            value="type"
            forceMount
            hidden={draftTab !== "type"}
            className="mt-3"
            data-system-panel="type"
          >
            {typeList}
          </TabsContent>
          <TabsContent
            value="artwork"
            forceMount
            hidden={draftTab !== "artwork"}
            className="mt-0"
            data-system-panel="artwork"
          >
            {artworkList}
          </TabsContent>
          <TabsContent
            value="layouts"
            forceMount
            hidden={draftTab !== "layouts"}
            className="mt-0"
            data-system-panel="layouts"
          >
            {layoutsPanel}
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
  const listPane = draftSource ? draftBody : roleList;

  const preview = (
    <section aria-label="Preview" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-caption text-muted-foreground">{PREVIEW_CAPTION}</p>
        <SegmentedField
          label="Preview scheme"
          className="[&>label]:sr-only"
          value={draftSource ? shownScheme : scheme}
          onValueChange={(value) => {
            const next = value as PreviewScheme;
            setShownScheme(next);
            if (next !== "both") setScheme(next);
          }}
          options={[
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
            // DG-608 (C6): a draft's page also draws its samples in both schemes at once.
            ...(draftSource?.samples
              ? [{ value: "both", label: "Side by side" }]
              : []),
          ]}
        />
      </div>
      {/* DG-327: the slide and page samples draw the theme's fonts (headings are the bold text). */}
      <ThemePreview
        ref={previewRef}
        scheme={scheme}
        className={PREVIEW_FONTS}
      />
      {/* DG-608 (C6): the stand-in above repaints at once; the draft's real samples below follow
          each saved version. */}
      {draftSource?.samples?.(shownScheme) ?? null}
    </section>
  );

  // A sentence read once: on a phone it scrolls away with the list, and keeps the screen for it.
  const readOnlyNotice =
    state === "readonly" ? (
      <ReadOnlyNotice version={shortVersion(baseVersion)}>
        {THEME_NOTICE}
      </ReadOnlyNotice>
    ) : null;

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      data-surface="theme-editor"
    >
      <DesignBar trail={trail} status={status} actions={actions} />
      <div className="flex flex-col gap-3 px-4 py-3 empty:hidden">
        {state === "restricted" ? (
          <RestrictedNotice onPropose={() => openDialog(setSuggestOpen)} />
        ) : null}
        {sendFailed && !sent ? (
          <PartError
            title={`Version ${proposed} was not sent for review`}
            description="Atlas could not reach the design store. Your draft is kept here; nothing was lost."
            onRetry={() => {
              setSendFailed(false);
              setSent(true);
            }}
          />
        ) : null}
        {phone && (draftSource ? draftSource.mayEdit : canEdit) && !readOnly ? (
          <PhoneReadOnlyNote>
            Change this theme on a larger screen. Here you can look through its
            colours, fonts and logos.
          </PhoneReadOnlyNote>
        ) : null}
        {phone ? null : readOnlyNotice}
        {state === "conflict" && !rebased ? (
          <Alert variant="warning" data-design-notice="conflict">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>
              {conflictBy?.themes ? (
                <>
                  <PersonName
                    person={conflictBy.themes}
                    line={`Published version ${theirs}`}
                  />{" "}
                  published version {theirs} while you were editing
                </>
              ) : (
                <>Version {theirs} was published while you were editing</>
              )}
            </AlertTitle>
            <AlertDescription>
              <p>
                Your changes will be proposed as {proposed}. Your draft is kept;
                compare both versions and choose, role by role, what to keep
                before you propose.
              </p>
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={() => openDialog(setCompareOpen)}
              >
                <GitCompare aria-hidden="true" />
                Compare versions
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        {state === "conflict" && rebased ? (
          <Alert variant="success">
            <CircleCheck aria-hidden="true" />
            <AlertTitle>Your draft now builds on version {theirs}</AlertTitle>
            <AlertDescription>
              Nothing was overwritten. Propose when you are ready.
            </AlertDescription>
          </Alert>
        ) : null}
        {sent ? (
          <Alert variant="success">
            <CircleCheck aria-hidden="true" />
            <AlertTitle>Version {proposed} is waiting for review</AlertTitle>
            <AlertDescription>
              {DESIGN_OWNERS.map((owner) => owner.person.name).join(" and ")}{" "}
              were asked to review it. Nothing changes for content until it is
              published.
            </AlertDescription>
          </Alert>
        ) : null}
        {draftSource ? null : followsNote}
      </div>
      {phone ? (
        <div className="relative flex min-h-0 flex-1 scroll-pt-16 tabs-underline:scroll-pt-19.25 flex-col gap-6 overflow-y-auto p-4 [&>*]:shrink-0">
          {readOnlyNotice}
          {listPane}
          {preview}
        </div>
      ) : (
        <ResizablePanelGroup direction="horizontal" className="min-h-0 flex-1">
          <ResizablePanel id="roles" order={1} defaultSize={46} minSize={34}>
            <div className="relative h-full scroll-pt-16 tabs-underline:scroll-pt-19.25 overflow-y-auto p-4">
              {listPane}
            </div>
          </ResizablePanel>
          <ResizableHandle withHandle aria-label="Resize the role list" />
          <ResizablePanel id="preview" order={2} defaultSize={54} minSize={36}>
            <div className="relative h-full overflow-y-auto bg-muted/40 p-4">
              {preview}
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>
      )}

      <ProposeDialog
        open={proposeOpen}
        onOpenChange={setProposeOpen}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        version={proposed}
        placeholder="A brighter accent so dark slides read on the stage screen."
        changes={edited.map((id) => (
          <ChangeLine
            key={id}
            id={id}
            before={THEMES}
            after={themes}
            themeName={name}
          />
        ))}
        onSend={() => {
          setSent(true);
          setSendFailed(false);
          setProposeOpen(false);
        }}
      />

      <SuggestDialog
        open={suggestOpen}
        onOpenChange={setSuggestOpen}
        subject={theme.label}
        noun="theme"
        placeholder="The footer text is hard to read on the projector."
        onCloseAutoFocus={focus.onCloseAutoFocus}
      />

      <CompareDialog
        open={compareOpen}
        onOpenChange={setCompareOpen}
        draft={draft}
        themes={themes}
        themeName={name}
        theirsVersion={theirs}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        onApply={(next) => {
          history.record();
          setDraft(next);
          setRebased(true);
          setCompareOpen(false);
        }}
      />
      {summary?.draft && !readOnly && state === "filled" ? (
        <p className="sr-only">
          Draft started by {summary.draft.by.name}, {summary.draft.since}
        </p>
      ) : null}
    </div>
  );
}

const CHANGED = "Changed in this draft";

/**
 * A role's value for one scheme and where it comes from. `baseline` (a draft's page): the
 * published layer (`undefined` for a theme not published yet). On a draft's page a row says what
 * the text says: a role it does not set is inherited (or follows another role), one it sets is
 * "Changed in this draft" when a published version holds another value, else "Overridden". `null`
 * (the Design area): the prototype's local draft says what changed.
 */
function provenance(
  role: RoleDefinition,
  themes: readonly ThemeLayer[],
  themeName: string,
  draft: Draft,
  scheme: Scheme,
  baseline: ThemeLayer | undefined | null,
) {
  const resolved = resolveRole(ROLES, themes, themeName, role.id, scheme);
  const changed =
    resolved.overridden &&
    (baseline === null
      ? draft[role.id]?.[scheme] != null
      : baseline !== undefined &&
        !sameColour(
          themes.find((theme) => theme.name === themeName)?.values[role.id]?.[
            scheme
          ],
          baseline.values[role.id]?.[scheme],
        ));
  if (resolved.overridden)
    return {
      resolved,
      text: changed ? CHANGED : "Overridden",
      overridden: true,
      changed,
    };
  if (resolved.writtenBy)
    return {
      resolved,
      text: `Inherited from ${themeLabelIn(themes, resolved.writtenBy)}`,
      overridden: false,
      changed,
    };
  return {
    resolved,
    text: `Follows ${resolved.via ? roleLabel(resolved.via) : "the base"}`,
    overridden: false,
    changed,
  };
}

/** Says `false` when a draft's text refused the change, so a field shows the stored value again. */
type RoleEdit = (
  roleId: string,
  scheme: Scheme | "both",
  value: string | null,
  typing?: boolean,
) => boolean;

/** One role's row. Exported for its unit test. */
export function RoleRow({
  role,
  themes,
  themeName,
  draft,
  baseline,
  open,
  editable,
  viewNote,
  refusal,
  onOpenSource,
  onToggle,
  onShow,
  onEdit,
  onFieldDone,
  onFieldCancel,
  was = null,
}: {
  role: RoleDefinition;
  themes: readonly ThemeLayer[];
  themeName: string;
  draft: Draft;
  baseline: ThemeLayer | undefined | null;
  open: boolean;
  editable: boolean;
  /** Why an open row holds no field, in View on a draft's page. */
  viewNote: string | null;
  /** DG-327 (critic round 2): why this row's last change was not written, said in the row. */
  refusal: Refusal | null;
  /** DG-327 (critic round 3): opens Source on the refused target's line; absent without one. */
  onOpenSource?: (target: string) => void;
  onToggle: () => void;
  /** Opens another role (the one a role with no stored colour follows). */
  onShow: (roleId: string) => void;
  onEdit: RoleEdit;
  onFieldDone: () => void;
  /** DG-327: Escape in a field takes back what it wrote since it took focus (a draft's page). */
  onFieldCancel?: (group: string) => void;
  /** DG-608 (C4): "was #RRGGBB", the published colour of a role the draft changed. */
  was?: string | null;
}) {
  const light = provenance(role, themes, themeName, draft, "light", baseline);
  const dark = provenance(role, themes, themeName, draft, "dark", baseline);
  const overridden =
    light.overridden || dark.overridden || light.changed || dark.changed;
  // DG-327: on a draft's page one field may set both schemes; it starts so when they agree.
  const [together, setTogether] = useState(() =>
    sameColour(light.resolved.value, dark.resolved.value),
  );
  // A role a theme stores no colour for (three document roles) follows its brand role only.
  const stored = baseline === null || roleStorage(role.id) !== null;
  const surfaceOf = (scheme: Scheme) =>
    role.readOn
      ? resolveRole(ROLES, themes, themeName, role.readOn.role, scheme).value
      : null;
  // The row says its status once. Open with a line per scheme, each line says its own scheme's
  // status when the two differ (DG-327 critic round 3: the scheme this draft changed says so,
  // not the other); when they agree, or one field sets both, the row's status speaks for them.
  const schemesDiffer = light.text !== dark.text;
  // DG-327 (critic round 5): Edit sets both schemes from one field while the switch is on; a
  // read-only row draws one "Light and dark" line when the two colours agree, as Edit does.
  const canEdit = editable && stored && baseline !== null;
  const agree = sameColour(light.resolved.value, dark.resolved.value);
  const oneField = canEdit ? together : agree;
  const status =
    light.changed || dark.changed
      ? CHANGED
      : light.overridden || dark.overridden
        ? "Overridden"
        : light.text;
  // Folded, the row speaks for both schemes (`foldedContrast`); open, each scheme shows its own.
  const weaker = (() => {
    const readOn = role.readOn;
    if (!readOn) return null;
    const entry = (scheme: Scheme) => ({
      scheme,
      ink: (scheme === "light" ? light : dark).resolved.value,
      surface: resolveRole(ROLES, themes, themeName, readOn.role, scheme).value,
    });
    return foldedContrast([entry("light"), entry("dark")], readOn.kind);
  })();
  const panelId = `role-${role.id.replace(".", "-")}`;
  const mark = colourMark(useRowChecks()?.marks ?? [], role.id);
  // DG-608 (C5): a draft's page offers the system's own colours first, then the base's.
  const offer = (scheme: Scheme) =>
    baseline === null
      ? themeSwatches(themes, themeName, scheme)
      : pickerSuggestions(ROLES, themes, themeName, scheme);
  return (
    <li
      className={cn(
        "border-b border-border last:border-b-0",
        open && "bg-muted/50",
      )}
      data-role={role.id}
      data-overridden={overridden ? "" : undefined}
      data-changed={was ? "" : undefined}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className={cn(
          ROLE_ROW_GRID,
          "focus-ring rounded-sm text-start transition-colors duration-fast ease-standard hover:bg-muted/60",
        )}
      >
        <span className="col-start-1 row-span-2 row-start-1 flex shrink-0 gap-0.5 self-center">
          <Swatch
            value={light.resolved.value}
            label={`${role.label}, light: ${light.resolved.value}`}
          />
          <Swatch
            value={dark.resolved.value}
            label={`${role.label}, dark: ${dark.resolved.value}`}
          />
        </span>
        <span className="col-start-2 row-start-1 min-w-0 truncate text-body font-medium text-foreground">
          {role.label}
        </span>
        <span
          className="col-start-2 row-start-2 min-w-0 truncate text-caption text-muted-foreground"
          title={was ? `${was} · ${role.hint}` : role.hint}
          data-role-hint=""
        >
          {was ? (
            <>
              <span
                className="font-mono tabular-nums text-foreground"
                data-role-was=""
              >
                {was}
              </span>
              {" · "}
            </>
          ) : null}
          {role.hint}
        </span>
        {/* Line 1 is the label and its status, line 2 the hint and its chip, both ending at the
            row's right edge. On a phone the chip and the status share a third line under the
            hint, chip first (DG-327 critic round 5: a phone row still says what a draft
            changes); from sm the wrapper steps aside and each takes its own cell. */}
        <span
          className="col-start-2 row-start-3 mt-1 flex min-w-0 flex-wrap items-center gap-1.5 sm:contents"
          data-row-meta=""
        >
          {weaker && !open ? (
            <span
              className="flex min-w-0 justify-self-start whitespace-nowrap sm:col-start-3 sm:row-start-2 sm:justify-self-end"
              data-chip-slot=""
            >
              <ContrastChip
                ink={weaker.ink}
                surface={weaker.surface}
                kind={role.readOn?.kind ?? "text"}
                scheme={weaker.scheme === "light" ? "Light" : "Dark"}
              />
            </span>
          ) : null}
          {/* The status gives way before the row's name: a long parent theme truncates here, at
              most 45% of the row (the column above), with the whole text on hover. */}
          <span
            className="block min-w-0 max-w-full truncate text-caption sm:col-start-3 sm:row-start-1 sm:justify-self-end"
            title={status}
            data-row-status=""
          >
            {overridden ? (
              // The chip's own fill is the open row's in light: a step of the rule colour keeps
              // its shape in both schemes.
              <Badge
                variant="secondary"
                className={open ? "bg-border/60" : undefined}
              >
                {status}
              </Badge>
            ) : (
              <span className="text-muted-foreground">{status}</span>
            )}
          </span>
        </span>
      </button>
      {/* DG-609: an imported colour still to check says so under its row, the button above
          being a button itself. */}
      <RowCheck mark={mark} name={role.label} className="px-2 pb-2" />
      {open ? (
        <div id={panelId} className="col-span-full grid gap-4 px-2 pb-4 pt-1">
          {stored ? null : (
            <div
              className="flex flex-wrap items-center justify-between gap-2"
              data-role-unstored=""
            >
              <p className="text-caption text-muted-foreground">
                Documents draw this in{" "}
                {role.follows ? roleLabel(role.follows) : "the base"}, so a
                theme changes it there.
              </p>
              {role.follows ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onShow(role.follows!)}
                >
                  Show {roleLabel(role.follows)}
                </Button>
              ) : null}
            </div>
          )}
          {canEdit ? (
            <div className="flex items-center gap-2">
              <Switch
                id={`${panelId}-together`}
                checked={together}
                onCheckedChange={setTogether}
              />
              <Label
                htmlFor={`${panelId}-together`}
                className="text-caption font-normal"
              >
                One colour for light and dark
              </Label>
            </div>
          ) : null}
          {oneField ? (
            <SchemeField
              role={role}
              scheme="both"
              value={light.resolved.value}
              // DG-327 (critic round 6): turning the switch on writes nothing. While the two
              // schemes still hold different colours the one field starts empty and says both;
              // the colour typed there sets both, as one undoable edit.
              apart={
                agree
                  ? null
                  : { light: light.resolved.value, dark: dark.resolved.value }
              }
              provenance={null}
              overridden={light.overridden || dark.overridden}
              surfaces={{ light: surfaceOf("light"), dark: surfaceOf("dark") }}
              swatches={offer("light")}
              editable={canEdit}
              onEdit={onEdit}
              onFieldDone={onFieldDone}
              onFieldCancel={onFieldCancel}
            />
          ) : (
            (["light", "dark"] as const).map((scheme) => {
              const entry = scheme === "light" ? light : dark;
              return (
                <SchemeField
                  key={scheme}
                  role={role}
                  scheme={scheme}
                  value={entry.resolved.value}
                  provenance={schemesDiffer ? entry.text : null}
                  overridden={entry.overridden}
                  surfaces={{ [scheme]: surfaceOf(scheme) }}
                  swatches={offer(scheme)}
                  editable={editable && stored}
                  onEdit={onEdit}
                  onFieldDone={onFieldDone}
                  onFieldCancel={onFieldCancel}
                />
              );
            })
          )}
          {refusal ? (
            <RefusalNote
              refusal={refusal}
              onOpenSource={
                onOpenSource ? () => onOpenSource(refusal.target) : undefined
              }
            />
          ) : viewNote && stored ? (
            <p className="text-caption text-muted-foreground" data-view-note="">
              {viewNote}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** The theme's own colours for a scheme, once each: what the swatch picker offers. */
export function themeSwatches(
  themes: readonly ThemeLayer[],
  themeName: string,
  scheme: Scheme,
) {
  const seen = new Map<string, string>();
  for (const role of ROLES) {
    if (role.group !== "brand") continue;
    const { value } = resolveRole(ROLES, themes, themeName, role.id, scheme);
    if (!seen.has(value)) seen.set(value, role.label);
  }
  return [...seen].map(([value, label]) => ({ value, label }));
}

/**
 * The colour field: one hex input, led by a swatch-only trigger that offers the theme's own
 * colours. brand-ui's ColorPicker offers only its token names or a second hex box, so the trigger
 * is its Popover and ToggleGroup; a visual spectrum picker is a brand-ui follow-up (§9).
 */
function SwatchTrigger({
  label,
  value,
  swatches,
  contrast = null,
  onPick,
}: {
  label: string;
  value: string;
  swatches: { value: string; label: string; from?: "own" | "base" }[];
  /** DG-608 (C5): the shown colour's ratio and level on the role's ground, as the field says it. */
  contrast?: React.ReactNode;
  onPick: (value: string) => void;
}) {
  const ownFirst = swatches.some((swatch) => swatch.from !== undefined);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={label}
          data-swatch-trigger=""
          className="shrink-0"
        >
          <Swatch value={value} className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-3">
        {contrast ? (
          <div className="mb-3" data-picker-contrast="">
            {contrast}
          </div>
        ) : null}
        <p className="mb-2 text-caption text-muted-foreground">
          {ownFirst
            ? "This system’s colours, then the base’s"
            : "This theme’s colours"}
        </p>
        <ToggleGroup
          type="single"
          value={value}
          onValueChange={(next) => {
            if (!next) return;
            onPick(next);
            setOpen(false);
          }}
          aria-label="This theme’s colours"
          className="flex flex-wrap justify-start gap-1.5"
        >
          {swatches.map((swatch) => (
            <ToggleGroupItem
              key={swatch.value}
              value={swatch.value}
              aria-label={`${swatch.label}, ${swatch.value}`}
              title={`${swatch.label}, ${swatch.value}`}
              className="size-8 min-w-0 p-1"
              data-suggestion={swatch.from}
            >
              <Swatch value={swatch.value} className="size-full" />
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </PopoverContent>
    </Popover>
  );
}

export function SchemeField({
  role,
  scheme,
  value,
  apart = null,
  provenance,
  overridden,
  surfaces,
  swatches,
  editable,
  onEdit,
  onFieldDone,
  onFieldCancel,
  quiet = false,
}: {
  role: RoleDefinition;
  /** DG-327: `both` is one field for light and dark (a draft's page). */
  scheme: Scheme | "both";
  value: string;
  /** A `both` field whose schemes still differ: it shows no colour until one is typed. */
  apart?: { light: string; dark: string } | null;
  /** This scheme's own status, shown only when the two schemes differ. */
  provenance: string | null;
  overridden: boolean;
  /** The surface the role is read on, per scheme the field shows. */
  surfaces: Partial<Record<Scheme, string | null>>;
  swatches: { value: string; label: string; from?: "own" | "base" }[];
  editable: boolean;
  onEdit: RoleEdit;
  onFieldDone: () => void;
  onFieldCancel?: (group: string) => void;
  /** One scheme only: the scheme name stays for screen readers and is not drawn. */
  quiet?: boolean;
}) {
  // A field that shows no stored colour starts from empty text, not from one scheme's colour.
  const stored = apart ? "" : value;
  const [text, setText] = useState(stored);
  const [focused, setFocused] = useState(false);
  const shown = focused ? text : stored;
  const id = `hex-${role.id.replace(".", "-")}-${scheme}`;
  const invalid = focused && !isColour(text) && !(apart && text === "");
  const name =
    scheme === "both"
      ? "Light and dark"
      : scheme === "light"
        ? "Light"
        : "Dark";
  const reasonId = `${id}-reason`;
  const nowId = `${id}-now`;
  // Chips measure the colour the field shows: none while it shows none.
  const readOn = apart ? undefined : role.readOn;
  const measured = readOn
    ? (Object.entries(surfaces) as [Scheme, string | null][]).flatMap(
        ([which, surface]) => (surface ? [{ which, surface }] : []),
      )
    : [];
  // DG-327 (critic round 6): one colour on one surface is one ratio, said once, with no scheme.
  const pairs =
    measured.length === 2 &&
    sameColour(measured[0]!.surface, measured[1]!.surface)
      ? measured.slice(0, 1)
      : measured;
  // A chip's title reaches neither touch nor the keyboard, so an open row says why it has no ratio.
  const reason =
    readOn &&
    pairs
      .map(({ surface }) => contrastVerdict(value, surface, readOn.kind))
      .flatMap((verdict) => (verdict.measurable ? [] : [verdict.reason]))[0];
  const contrast =
    readOn && pairs.length ? (
      <span
        className="flex flex-wrap items-center gap-1.5 text-caption text-muted-foreground"
        data-field-contrast=""
      >
        {pairs.map(({ which, surface }, index) => {
          const chip = (
            <ContrastChip
              key={which}
              ink={value}
              surface={surface}
              kind={readOn.kind}
              scheme={
                pairs.length > 1
                  ? which === "light"
                    ? "Light"
                    : "Dark"
                  : undefined
              }
              schemeShown={pairs.length > 1}
            />
          );
          // The last chip and "on Surface" travel together, so a phone never leaves the
          // phrase alone on a line.
          return index < pairs.length - 1 ? (
            chip
          ) : (
            <span
              key={which}
              className="inline-flex items-center gap-1.5 whitespace-nowrap"
              data-contrast-tail=""
            >
              {chip}
              on {roleLabel(readOn.role)}
            </span>
          );
        })}
      </span>
    ) : null;
  return (
    <div className="flex min-w-0 flex-col gap-2" data-scheme-field={scheme}>
      <div className="flex items-center justify-between gap-2">
        <Label
          htmlFor={editable ? id : undefined}
          className={quiet ? "sr-only" : "text-caption"}
        >
          {name}
        </Label>
        {provenance ? (
          <span
            className="text-caption text-muted-foreground"
            data-field-provenance=""
          >
            {provenance}
          </span>
        ) : null}
      </div>
      {apart ? (
        <p
          id={nowId}
          className="text-caption tabular-nums text-muted-foreground"
          data-both-apart=""
        >
          Now: Light {apart.light} · Dark {apart.dark}. The colour you type sets
          both.
        </p>
      ) : null}
      {editable ? (
        <div className="flex flex-wrap items-center gap-2">
          <SwatchTrigger
            label={`${role.label}, ${name.toLowerCase()}: pick one of this theme’s colours`}
            value={stored}
            swatches={swatches}
            contrast={contrast}
            onPick={(next) => onEdit(role.id, scheme, normalizeColour(next))}
          />
          <Input
            id={id}
            value={shown}
            placeholder={apart ? "Type one colour for both" : undefined}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={invalid || undefined}
            aria-describedby={
              [
                apart ? nowId : null,
                invalid ? `${id}-error` : reason ? reasonId : null,
              ]
                .filter(Boolean)
                .join(" ") || undefined
            }
            // The field fits what it shows (a stored oklch() is longer than a hex), never wider
            // than its column.
            style={{
              // The longer of the stored and the typed text, so it never shrinks under the cursor.
              width: `min(calc(${Math.min(Math.max(stored.length, shown.length, 9), 40)}ch + 2.25rem), 100%)`,
            }}
            className="min-w-28 font-mono tabular-nums"
            data-hex-input={`${role.id}:${scheme}`}
            onFocus={() => {
              setText(stored);
              setFocused(true);
            }}
            onBlur={() => {
              setFocused(false);
              onFieldDone();
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                onFieldCancel?.(`hex:${role.id}:${scheme}`);
                setText(stored);
                event.currentTarget.blur();
              }
            }}
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              const next = event.target.value;
              // DG-327: a refused change leaves the text as stored; the field shows that value
              // again (the note above says why), so the field never shows what was not written.
              setText(
                isColour(next) &&
                  !onEdit(role.id, scheme, normalizeColour(next), true)
                  ? stored
                  : next,
              );
            }}
          />
          {/* DG-327 (critic rounds 4 and 5): the message is the line right under its field,
              however wide the chips; while the text is not a colour the chips, which measure the
              stored colour, step aside so the row never praises a colour it does not show. */}
          {invalid ? (
            <p
              id={`${id}-error`}
              className="basis-full text-caption text-destructive-text"
              data-hex-error=""
            >
              Write a colour as # and six hex digits, like {HEX_EXAMPLE}, or as
              an oklch, rgb or hsl value.
            </p>
          ) : (
            contrast
          )}
          {overridden ? (
            <Button
              size="sm"
              variant="ghost"
              className="ms-auto"
              onClick={() => onEdit(role.id, scheme, null)}
            >
              Use inherited
            </Button>
          ) : null}
        </div>
      ) : (
        <p
          className="flex flex-wrap items-center gap-2 text-body tabular-nums"
          aria-describedby={reason ? reasonId : undefined}
        >
          <Swatch value={value} />
          <span className="font-mono">{value}</span>
          {contrast}
        </p>
      )}
      {reason && !invalid ? (
        <p
          id={reasonId}
          className="text-caption text-muted-foreground"
          data-contrast-reason=""
        >
          {UNMEASURED_REASONS[reason]}
        </p>
      ) : null}
      <span className="sr-only">CSS variable {roleVariable(role)}</span>
    </div>
  );
}

function ChangeLine({
  id,
  before,
  after,
  themeName,
}: {
  id: string;
  before: readonly ThemeLayer[];
  after: readonly ThemeLayer[];
  themeName: string;
}) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2">
      <span className="min-w-28 flex-1 text-body">{roleLabel(id)}</span>
      {(["light", "dark"] as const).map((scheme) => {
        const was = resolveRole(ROLES, before, themeName, id, scheme).value;
        const now = resolveRole(ROLES, after, themeName, id, scheme).value;
        if (was === now) return null;
        return (
          <span
            key={scheme}
            className="flex items-center gap-1.5 text-caption tabular-nums text-muted-foreground"
          >
            {scheme === "light" ? "Light" : "Dark"}
            {/* The values beside the squares: two near shades read the same as colour alone. */}
            <Swatch value={was} />
            <span className="text-foreground" data-change-value="was">
              {was.toUpperCase()}
            </span>
            <span>to</span>
            <Swatch value={now} />
            <span className="text-foreground" data-change-value="now">
              {now.toUpperCase()}
            </span>
          </span>
        );
      })}
    </li>
  );
}

function CompareDialog({
  open,
  onOpenChange,
  draft,
  themes,
  themeName,
  theirsVersion,
  onCloseAutoFocus,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: Draft;
  themes: readonly ThemeLayer[];
  themeName: string;
  theirsVersion: string;
  onCloseAutoFocus: (event: Event) => void;
  onApply: (draft: Draft) => void;
}) {
  const { themes: THEMES, conflictBy } = useDesignData();
  const ids = [...new Set([...Object.keys(draft), ...Object.keys(THEIRS)])];
  const [choice, setChoice] = useState<Record<string, "mine" | "theirs">>({});
  const theirsThemes = withDraft(THEMES, themeName, THEIRS, false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-2xl"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>
            Compare your draft with version {theirsVersion}
          </DialogTitle>
          <DialogDescription>
            {conflictBy?.themes ? (
              <>
                <PersonName
                  person={conflictBy.themes}
                  line={`Published version ${theirsVersion}`}
                />{" "}
                published {theirsVersion} while you edited.
              </>
            ) : (
              <>Version {theirsVersion} was published while you edited.</>
            )}{" "}
            Choose what to keep for each role; nothing is overwritten until you
            apply.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="flex flex-col divide-y divide-border rounded-sm border border-border">
            {ids.map((id) => {
              const mine = resolveRole(
                ROLES,
                themes,
                themeName,
                id,
                "light",
              ).value;
              const theirs = resolveRole(
                ROLES,
                theirsThemes,
                themeName,
                id,
                "light",
              ).value;
              const picked = choice[id] ?? "mine";
              return (
                <li
                  key={id}
                  className="flex flex-wrap items-center gap-4 px-3 py-3"
                  data-compare-role={id}
                >
                  <span className="min-w-28 flex-1 text-body font-medium">
                    {roleLabel(id)}
                  </span>
                  <RadioGroup
                    value={picked}
                    onValueChange={(value) =>
                      setChoice((current) => ({
                        ...current,
                        [id]: value as "mine" | "theirs",
                      }))
                    }
                    className="flex flex-wrap gap-4"
                    aria-label={`${roleLabel(id)}: which value to keep`}
                  >
                    {(
                      [
                        ["mine", "Yours", mine],
                        ["theirs", `Version ${theirsVersion}`, theirs],
                      ] as const
                    ).map(([value, label, hex]) => (
                      <div key={value} className="flex items-center gap-2">
                        <RadioGroupItem value={value} id={`${id}-${value}`} />
                        <Label
                          htmlFor={`${id}-${value}`}
                          className="flex items-center gap-2 font-normal"
                        >
                          <Swatch value={hex} />
                          <span>{label}</span>
                          <span className="font-mono text-caption tabular-nums text-muted-foreground">
                            {hex}
                          </span>
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                </li>
              );
            })}
          </ul>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Decide later
          </Button>
          <Button
            onClick={() => {
              const next: Draft = {};
              for (const id of ids) {
                const source =
                  (choice[id] ?? "mine") === "mine" ? draft : THEIRS;
                if (source[id]) next[id] = source[id];
              }
              onApply(next);
            }}
          >
            Apply choices
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// DG-327 step 2: a draft's page.

/** Why a change was not written, and to which text: the note stays until the text moves on. */
interface Refusal {
  reason: SpliceReason;
  /** The splice's own reason (`an alias on the way`, `a block scalar`), worded below. */
  detail: string | null;
  /** What the change was to (a role's or a slot's name). */
  what: string;
  /** The role id or the font or logo slot whose row says it. */
  target: string;
  text: string;
}

/**
 * DG-327 (critic round 2): a refusal in plain words, the name it is about apart (`what`, shown in
 * medium weight), and whether Source is the way on. Exported for its unit test.
 */
export function refusalWords(refusal: Pick<Refusal, "reason" | "detail">): {
  before: string;
  after: string;
  source: boolean;
} {
  if (refusal.reason === "changed")
    return {
      before: "",
      after:
        " was edited in the text after the Form drew it, so your change was not written. Nothing was changed. The Form now shows the text as it is.",
      source: false,
    };
  if (refusal.reason === "invalid")
    return {
      before: "The draft’s text has a mistake, so the Form leaves ",
      after: " alone. Nothing was changed. Fix the text in Source.",
      source: true,
    };
  const detail = refusal.detail ?? "";
  const how = /alias/.test(detail)
    ? " is written as an alias in the text"
    : /anchor/.test(detail)
      ? " is shared with another entry through an alias in the text"
      : " is written in a way the Form cannot change without rewriting other lines";
  return {
    before: "",
    after: `${how}, so the Form leaves it alone. Nothing was changed. Change it in Source.`,
    source: true,
  };
}

/**
 * A refused splice as a designed state, in the row the person edited (the story editor's
 * inspector note's look). `changed`: the text moved where the change was going, so nothing was
 * written and the Form draws the text as it is now. `source-only` and `invalid`: the Form cannot
 * write it; Source can.
 */
export function RefusalNote({
  refusal,
  onOpenSource,
}: {
  refusal: Pick<Refusal, "reason" | "detail" | "what">;
  /** Opens Source on the refused line (the story editor's "Open in Source"); absent: no button. */
  onOpenSource?: () => void;
}) {
  const words = refusalWords(refusal);
  return (
    <div
      role="status"
      className="flex flex-col items-start gap-2 rounded-md border border-border bg-(--surface-muted) p-3 text-caption text-foreground"
      data-refusal={refusal.reason}
    >
      <p className="flex gap-2">
        {refusal.reason === "changed" ? (
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <TriangleAlert
            className="mt-0.5 size-3.5 shrink-0"
            aria-hidden="true"
          />
        )}
        <span>
          {words.before}
          <span className="font-medium">{refusal.what}</span>
          {words.after}
        </span>
      </p>
      {words.source && onOpenSource ? (
        <Button
          size="sm"
          variant="outline"
          onClick={onOpenSource}
          data-open-source=""
        >
          <FileCode2 aria-hidden="true" />
          Open in Source
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The Form opened on a draft text it cannot draw: why, and the way to Source. Nothing is changed;
 * the Form draws the theme again once the text reads.
 */
function UnreadableDraft({ text }: { text: string }) {
  const parses = (() => {
    try {
      parse(text);
      return true;
    } catch {
      return false;
    }
  })();
  return (
    <div
      className="flex w-full justify-center p-4 md:p-6"
      data-design-unreadable=""
    >
      <StatePanel
        kind="error"
        className="w-full max-w-xl"
        title="The Form cannot draw this text"
        description={
          parses
            ? "The draft’s text names no theme (a line theme: with the theme’s name). Add it in Source, then come back."
            : "The draft’s text has a mistake, so the Form cannot read it. Nothing was changed; fix it in Source, then come back."
        }
        actions={
          <Button onClick={() => editorModeActions.setEditor("source")}>
            Open Source
          </Button>
        }
      />
    </div>
  );
}

type FontSlot = "display" | "body";
type LogoSlot = "primary" | "inverse";

const TYPE_LABELS: Record<FontSlot | LogoSlot, string> = {
  display: "Headings",
  body: "Running text",
  primary: "Logo",
  inverse: "Logo on dark",
};

const TYPE_HINTS: Record<FontSlot | LogoSlot, string> = {
  display: "Titles and headings",
  body: "Body text, captions and tables",
  primary: "On light surfaces",
  inverse: "On dark surfaces",
};

/** The Brand tab's closing section: its heading, rows in order, samples and rights line. */
const TYPE_SECTION = "Fonts and logos";
const TYPE_SLOTS: readonly (FontSlot | LogoSlot)[] = [
  "display",
  "body",
  "primary",
  "inverse",
];
const FONT_SAMPLES: Record<FontSlot, string> = {
  display: "What changed this quarter",
  body: "Every release goes through review.",
};
const FONT_RIGHTS =
  "Fonts are the open-licence families Atlas ships (SIL Open Font Licence), so slides, documents and exports may embed them. Logos are the catalog’s logo artwork.";

/** The preview's font variables (theme-preview.tsx reads them on its slide and page samples). */
const FONT_VARIABLE: Record<FontSlot, string> = {
  display: "--atlas-theme-font-display",
  body: "--atlas-theme-font-body",
};

/** The slide and page tiles' text in the theme's fonts; the variables sit on the preview's root. */
const PREVIEW_FONTS =
  "[&>figure:nth-child(-n+2)_svg_text]:[font-family:var(--atlas-theme-font-body,inherit)] [&>figure:nth-child(-n+2)_svg_text[style*='font-weight:_600']]:[font-family:var(--atlas-theme-font-display,inherit)]";

/** A family first, then the app's own stack: a family the browser lacks falls back calmly. */
const fontStack = (family: string) => `"${family}", var(--font-sans)`;

/** The nearest layer writing a slot (this theme first), and its value. */
function slotSource(
  themes: readonly ThemeLayer[],
  name: string,
  group: "fonts" | "logos",
  slot: string,
  from = 0,
): { value: string; layer: ThemeLayer } | null {
  for (const layer of themeChain(themes, name).slice(from)) {
    const value = (layer[group] as Record<string, string> | undefined)?.[slot];
    if (value) return { value, layer };
  }
  return null;
}

/** What a font slot shows when this theme writes none: its parents', else the shipped family. */
function inheritedFont(
  themes: readonly ThemeLayer[],
  name: string,
  slot: FontSlot,
): string {
  return slotSource(themes, name, "fonts", slot, 1)?.value ?? SHIPPED_FONTS[0]!;
}

function fontVariables(themes: readonly ThemeLayer[], name: string) {
  const family = (slot: FontSlot) =>
    slotSource(themes, name, "fonts", slot)?.value ?? SHIPPED_FONTS[0]!;
  return {
    [FONT_VARIABLE.display]: fontStack(family("display")),
    [FONT_VARIABLE.body]: fontStack(family("body")),
  };
}

/** A logo slot's source: written, else (the inverse) the primary's, else Atlas's own lockup. */
function logoSource(
  themes: readonly ThemeLayer[],
  name: string,
  slot: LogoSlot,
  from = 0,
) {
  return (
    slotSource(themes, name, "logos", slot, from) ??
    (slot === "inverse"
      ? slotSource(themes, name, "logos", "primary", from)
      : null)
  );
}

/** An artwork name a theme may store as a logo (schema/theme.v1.json `$defs/name`). */
const LOGO_NAME = /^[a-z][a-z0-9-]{0,63}$/;

/** DG-327: the theme's fonts and logos, each set here, inherited, or changed in this draft. */
function TypeList({
  themes,
  themeName,
  baseline,
  artwork,
  editable,
  note,
  refusal,
  onOpenSource,
  onEdit,
  query = "",
}: {
  themes: readonly ThemeLayer[];
  themeName: string;
  baseline: ThemeLayer | undefined | null;
  artwork: readonly ArtworkPiece[];
  editable: boolean;
  note: string | null;
  /** The last refused change; the slot it was for says it. */
  refusal: Refusal | null;
  /** DG-327 (critic round 3): opens Source on the refused target's line; absent without one. */
  onOpenSource?: (target: string) => void;
  onEdit: (
    what: "font" | "logo",
    slot: FontSlot | LogoSlot,
    value: string | null,
  ) => void;
  /** DG-608 (C3): the editor's search; only the rows it finds are drawn. */
  query?: string;
}) {
  const own = themes.find((theme) => theme.name === themeName);
  const found = (group: "fonts" | "logos", slot: FontSlot | LogoSlot) =>
    matchesQuery(query, [
      TYPE_LABELS[slot],
      TYPE_HINTS[slot],
      slotSource(themes, themeName, group, slot)?.value,
    ]);
  const logos = artwork.filter(
    (piece) => piece.kind === "Logo" && LOGO_NAME.test(piece.id),
  );
  const status = (
    group: "fonts" | "logos",
    slot: string,
    inherited: { layer: ThemeLayer } | null,
  ) => {
    const mine = (own?.[group] as Record<string, string> | undefined)?.[slot];
    const before = (baseline?.[group] as Record<string, string> | undefined)?.[
      slot
    ];
    // The roles' rule: what the text does not set is inherited; what it sets is changed only
    // against a published version that holds something else.
    if (mine)
      return {
        text: baseline && mine !== before ? CHANGED : "Overridden",
        set: true,
        marked: true,
      };
    return {
      text: inherited
        ? `Inherited from ${themeLabelIn(themes, inherited.layer.name)}`
        : // A logo on dark no theme names is drawn with the Logo row's artwork (the base's
          // `logos.inverse` default), so it says so.
          group === "logos" &&
            slot === "inverse" &&
            slotSource(themes, themeName, "logos", "primary")
          ? `Follows ${TYPE_LABELS.primary}`
          : "Inherited from Atlas",
      set: false,
      marked: false,
    };
  };
  return (
    <>
      <ul className="flex flex-col" aria-label={TYPE_SECTION} data-type-list="">
        {(["display", "body"] as const)
          .filter((slot) => found("fonts", slot))
          .map((slot) => {
            const inherited = slotSource(themes, themeName, "fonts", slot, 1);
            const value =
              slotSource(themes, themeName, "fonts", slot)?.value ??
              SHIPPED_FONTS[0]!;
            const shown = status("fonts", slot, inherited);
            const families = SHIPPED_FONTS.includes(value)
              ? SHIPPED_FONTS
              : [...SHIPPED_FONTS, value];
            return (
              <TypeRow
                key={slot}
                slot={slot}
                status={shown}
                note={note}
                refusal={refusal?.target === slot ? refusal : null}
                onOpenSource={onOpenSource}
                sample={
                  <p
                    className={cn(
                      "truncate text-foreground",
                      slot === "display"
                        ? "text-subtitle font-semibold"
                        : "text-body",
                    )}
                    style={{ fontFamily: fontStack(value) }}
                    data-font-sample={slot}
                  >
                    {FONT_SAMPLES[slot]}
                  </p>
                }
                control={
                  editable ? (
                    <Select
                      value={value}
                      onValueChange={(next) => onEdit("font", slot, next)}
                    >
                      <SelectTrigger
                        size="sm"
                        className="w-48"
                        aria-label={`${TYPE_LABELS[slot]}: font`}
                        data-font-select={slot}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {families.map((family) => (
                          <SelectItem key={family} value={family}>
                            <span style={{ fontFamily: fontStack(family) }}>
                              {family}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="text-body text-foreground">{value}</span>
                  )
                }
                onReset={
                  editable && shown.set
                    ? () => onEdit("font", slot, null)
                    : null
                }
              />
            );
          })}
        {(["primary", "inverse"] as const)
          .filter((slot) => found("logos", slot))
          .map((slot) => {
            // The inverse slot's own parent value; following the Logo row is said apart.
            const inherited = slotSource(themes, themeName, "logos", slot, 1);
            const source = logoSource(themes, themeName, slot);
            const shown = status("logos", slot, inherited);
            const piece = source
              ? logos.find((entry) => entry.id === source.value)
              : undefined;
            const ground = resolveRole(
              ROLES,
              themes,
              themeName,
              slot === "primary" ? "brand.surface" : "brand.surface-dark",
              "light",
            ).value;
            const label = source
              ? (piece?.label ?? source.value)
              : "Atlas’s own logo";
            // Exports draw what the theme names, so a light-surface logo on dark stays as it is
            // here; the row says why it reads poorly instead of drawing another piece.
            const caption =
              slot === "inverse" && piece && piece.ground !== "dark"
                ? `${piece.label} is made for light surfaces. Choose one made for dark surfaces.`
                : null;
            return (
              <TypeRow
                key={slot}
                slot={slot}
                status={shown}
                note={note}
                refusal={refusal?.target === slot ? refusal : null}
                onOpenSource={onOpenSource}
                caption={caption}
                sample={
                  <div
                    className="flex h-12 w-40 items-center justify-center rounded-sm border border-border px-3"
                    style={{ background: ground }}
                    data-logo-sample={slot}
                  >
                    {piece ? (
                      <img
                        src={piece.src}
                        alt={label}
                        className="max-h-8 max-w-full object-contain"
                      />
                    ) : (
                      <span
                        className="truncate text-caption"
                        style={{
                          color: resolveRole(
                            ROLES,
                            themes,
                            themeName,
                            slot === "primary"
                              ? "brand.ink"
                              : "brand.ink-inverse",
                            "light",
                          ).value,
                        }}
                      >
                        {label}
                      </span>
                    )}
                  </div>
                }
                control={
                  editable && logos.length ? (
                    <Select
                      value={source?.value ?? ""}
                      onValueChange={(next) => onEdit("logo", slot, next)}
                    >
                      <SelectTrigger
                        size="sm"
                        className="w-48"
                        aria-label={`${TYPE_LABELS[slot]}: artwork`}
                        data-logo-select={slot}
                      >
                        <SelectValue placeholder="Atlas’s own logo" />
                      </SelectTrigger>
                      <SelectContent>
                        {logos.map((entry) => (
                          <SelectItem key={entry.id} value={entry.id}>
                            {entry.label}
                          </SelectItem>
                        ))}
                        {source && !piece ? (
                          <SelectItem value={source.value}>
                            {source.value}
                          </SelectItem>
                        ) : null}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="text-body text-foreground">{label}</span>
                  )
                }
                onReset={
                  editable && shown.set
                    ? () => onEdit("logo", slot, null)
                    : null
                }
              />
            );
          })}
      </ul>
      {/* The families offered are the ones Atlas ships, so every export may embed them. */}
      <p
        className="mt-2 px-2 text-caption text-muted-foreground"
        data-font-rights=""
      >
        {FONT_RIGHTS}
      </p>
    </>
  );
}

function TypeRow({
  slot,
  status,
  note,
  refusal,
  onOpenSource,
  caption = null,
  sample,
  control,
  onReset,
}: {
  slot: FontSlot | LogoSlot;
  status: { text: string; marked: boolean };
  note: string | null;
  refusal: Refusal | null;
  /** DG-327 (critic round 3): opens Source on the refused target's line; absent without one. */
  onOpenSource?: (target: string) => void;
  /** What the sample shows that the reader should know (a light logo drawn on dark). */
  caption?: string | null;
  sample: React.ReactNode;
  control: React.ReactNode;
  onReset: (() => void) | null;
}) {
  const checks = useRowChecks()?.marks ?? [];
  return (
    <li
      className="grid gap-2 border-b border-border px-2 py-3 last:border-b-0"
      data-type-slot={slot}
    >
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-body font-medium text-foreground">
            {TYPE_LABELS[slot]}
          </span>
          <span className="truncate text-caption text-muted-foreground">
            {TYPE_HINTS[slot]}
          </span>
        </span>
        <span
          className="min-w-0 max-w-[45%] truncate text-caption"
          title={status.text}
          data-row-status=""
        >
          {status.marked ? (
            <Badge variant="secondary">{status.text}</Badge>
          ) : (
            <span className="text-muted-foreground">{status.text}</span>
          )}
        </span>
      </div>
      <RowCheck
        mark={
          slot === "display" || slot === "body"
            ? fontMark(checks, slot)
            : logoMark(checks, slot)
        }
        name={TYPE_LABELS[slot]}
      />
      {sample}
      {caption ? (
        // DG-327 (critic round 5): the caption asks for a change, so it reads as the page's other
        // readability warnings do, not as help text.
        <p
          className="flex items-start gap-1.5 text-caption text-warning-text"
          data-logo-caption=""
        >
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-3 shrink-0"
          />
          <span>{caption}</span>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {control}
        {onReset ? (
          <Button
            size="sm"
            variant="ghost"
            className="ms-auto"
            onClick={onReset}
          >
            Use inherited
          </Button>
        ) : null}
      </div>
      {refusal ? (
        <RefusalNote
          refusal={refusal}
          onOpenSource={
            onOpenSource ? () => onOpenSource(refusal.target) : undefined
          }
        />
      ) : note ? (
        <p className="text-caption text-muted-foreground" data-view-note="">
          {note}
        </p>
      ) : null}
    </li>
  );
}

interface TextStep {
  text: string;
  group: RoleGroupId;
  selected: string | null;
}

/**
 * DG-327: the Form's undo on a draft's page, one stack of the page's text. Each step is the text
 * before one change (a hex field's keystrokes one step until it loses focus), and Undo puts that
 * text back through the page, so autosave applies. A text this editor did not write (Source, a
 * reload after a conflict) empties the stack: its steps would undo someone else's change. Keys
 * inside a field, Source or a dialog stay theirs; the listener runs first (capture), so the
 * diagram's own Undo never sees the key.
 */
function useTextHistory({
  text,
  enabled,
  snapshot,
  restore,
}: {
  text: string;
  enabled: boolean;
  snapshot: () => TextStep;
  restore: (step: TextStep) => void;
}): UndoControls & {
  wrote: (text: string) => void;
  cancel: (group: string) => void;
} {
  const history = useRef(emptyHistory<TextStep>());
  // The field being typed in, and how deep the stack was when it took its first step.
  const session = useRef<{ group: string; depth: number } | null>(null);
  const own = useRef(text);
  const latest = useRef({ snapshot, restore });
  const [, rendered] = useReducer((count: number) => count + 1, 0);
  useLayoutEffect(() => {
    latest.current = { snapshot, restore };
  });
  useLayoutEffect(() => {
    if (text === own.current) return;
    own.current = text;
    session.current = null;
    if (history.current.past.length || history.current.future.length) {
      history.current = emptyHistory();
      rendered();
    }
  }, [text]);
  const record = useCallback((group: string | null = null) => {
    if (group === null) session.current = null;
    else if (session.current?.group !== group)
      session.current = { group, depth: history.current.past.length };
    history.current = recordStep(history.current, latest.current.snapshot(), {
      group,
      now: performance.now(),
      pause: undoPause(),
    });
    rendered();
  }, []);
  const seal = useCallback(() => {
    session.current = null;
    if (history.current.open === null) return;
    history.current = { ...history.current, open: null };
    rendered();
  }, []);
  const wrote = useCallback((next: string) => {
    own.current = next;
  }, []);
  const move = useCallback((command: "undo" | "redo") => {
    session.current = null;
    const step = (command === "undo" ? undoStep : redoStep)(
      history.current,
      latest.current.snapshot(),
      (current, target) => ({
        ...current,
        group: target.group,
        selected: target.selected,
      }),
    );
    if (!step) return;
    history.current = step.history;
    own.current = step.state.text;
    rendered();
    latest.current.restore(step.state);
  }, []);
  /** Escape: the text from before the field's first step comes back, and the field's steps go. */
  const cancel = useCallback((group: string) => {
    const typed = session.current;
    session.current = null;
    if (typed?.group !== group) return;
    const before = history.current.past[typed.depth];
    if (!before) return;
    history.current = {
      past: history.current.past.slice(0, typed.depth),
      future: [],
      open: null,
      at: 0,
    };
    own.current = before.text;
    rendered();
    latest.current.restore(before);
  }, []);
  const undo = useCallback(() => move("undo"), [move]);
  const redo = useCallback(() => move("redo"), [move]);
  /** Forgets every step, as text arriving from elsewhere does (`UndoControls.clear`). */
  const clear = useCallback(() => {
    session.current = null;
    if (!history.current.past.length && !history.current.future.length) return;
    history.current = emptyHistory();
    rendered();
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || ownsUndo(event.target)) return;
      const command = undoKey(event);
      if (!command) return;
      event.preventDefault();
      move(command);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled, move]);
  return {
    canUndo: history.current.past.length > 0,
    canRedo: history.current.future.length > 0,
    undo,
    redo,
    record,
    seal,
    clear,
    wrote,
    cancel,
  };
}
