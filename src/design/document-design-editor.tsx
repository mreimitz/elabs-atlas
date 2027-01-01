/**
 * DG-328: the document design editor (owner decision H8). A design owner changes a document
 * design's family (a fixed list), its colours and fonts as overrides of the design's theme, its
 * logo, and where its cover art and page art sit on the page, all into a draft that reaches
 * documents only after review. The page's art is moved and resized on a sample page with the
 * DG-327 rectangle layer (`story-editor/rect-layer.tsx`), in the page's shares (the frame is the
 * paper in millimetres, so the layer's one scale holds for both axes).
 *
 * Out of scope here: a new family, running header and footer editing, page layout editing.
 *
 * The editor reads its data from `useDesignData()` (the prototype's fixtures, or hosted Atlas's
 * published designs). In the Design area's prototype it keeps its draft itself: sending a version
 * is the Propose dialog's mock, as in the other prototype editors.
 *
 * On a draft's own page in Personal (`draft`, DG-327 step 1b) the editor draws the draft's text
 * (`documentDesignOfDraft`, `documentTextFacts`) and writes each change into it as one span
 * splice (`document-design-text.mjs` `writeSetting`) handed to the page (`draft.apply`, so
 * autosave saves it); the page's bar stands for the editor's own and its File menu's Suggest
 * changes proposes the draft. A splice that refuses changes nothing and says why in the section
 * it belongs to, with Open in Source where the text must change there. Undo steps are the text
 * before each change; a change from elsewhere (the page's Source, a reload) clears them.
 */
import { cn } from "@elabs-ai/components-ui";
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
  EmptyState,
  StatePanel,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import {
  CircleCheck,
  FileCode2,
  GitCompare,
  Images,
  TriangleAlert,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { RectLayer, type LayerRect } from "../story-editor/rect-layer";
import { themeLabelIn, useDesignData } from "./design-data";
import { documentDesignOfDraft, type DesignDraftSource } from "./design-draft";
import {
  DOCUMENT_CONFLICT_THEIRS,
  DOCUMENT_DRAFT_ACCENT,
  ROLES,
} from "./design-fixtures";
import {
  changeSummary,
  draftVersions,
  resolveRole,
  shortVersion,
  themeChain,
  themeVariables,
  type ThemeLayer,
} from "./design-model";
import {
  BlockedAction,
  DesignBar,
  DesignError,
  PartError,
  PersonName,
  PhoneReadOnlyNote,
  ProposeDialog,
  ReadOnlyNotice,
  RestrictedNotice,
  SuggestDialog,
  TextSkeleton,
  UndoRedoButtons,
  useDesignView,
  useLastGood,
  useReturnFocus,
  useUndoHistory,
} from "./design-shared";
import {
  DocumentPage,
  DocumentLookPreview,
  type CoverLogos,
  type DocumentPageKind,
} from "./document-look";
import { coverLogoArt } from "../managed/document-export/designs/cover-logo";
import {
  DOCUMENT_COLOURS,
  DOCUMENT_FAMILIES,
  DOCUMENT_FAMILY_HINT,
  DOCUMENT_FONTS,
  LOGO_KEY,
  anchoredRect,
  baselineValues,
  changedKeys,
  clampRect,
  colourKey,
  documentReadOnlyText,
  documentSettingsNote,
  fontKey,
  formatRect,
  lookOf,
  parseRect,
  placeableZones,
  rectPlacement,
  settingLabel,
  shownValue,
  zoneKey,
  zoneLabel,
  type DocumentValues,
  type ZoneRect,
} from "./document-design-model";
import { DocumentDesignEditorSkeleton } from "./design-overview";
import {
  documentTextFacts,
  settingPath,
  sourcePlace,
  writeSetting,
} from "./document-design-text.mjs";
import { RefusalNote, SchemeField, themeSwatches } from "./theme-editor";
import { SHIPPED_FONTS } from "./theme-edit.mjs";
import type { DocumentLook, DocumentZoneLook } from "./design-fixtures";

/** The sample page's frame: A4 in millimetres, so one scale serves both axes. */
const PAPER = { width: 210, height: 297 } as const;
/** A zone frame's label line (`text-caption leading-4`), in preview pixels. */
const ZONE_LABEL_HEIGHT = 16;
/** An arrow key moves the piece this share of the page; Shift ten times as much. */
const NUDGE_SHARE = 0.005;
const INHERITED = "__theme";
/** A draft's own logo of `role` (`overrides.logos.<role>`), as its text says it; else undefined. */
function draftLogo(plain: unknown, role: "primary" | "inverse"): unknown {
  const field = (value: unknown, key: string): unknown =>
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)[key]
      : undefined;
  return field(field(field(plain, "overrides"), "logos"), role);
}

/** The synthetic layer the draft's colours and fonts sit in, over the design's own theme. */
const DRAFT_THEME = "__document-draft";

const PAGE_NAMES: Readonly<Record<string, string>> = {
  cover: "Cover",
  chapter: "Chapter opener",
  closing: "Closing band",
};

/** DG-581: the pages the editor places pictures on; the closing band is the document's last band. */
type EditedPage = "cover" | "chapter" | "closing";
const EDITED_PAGES: readonly EditedPage[] = ["cover", "chapter", "closing"];
const isEditedPage = (value: string): value is EditedPage =>
  (EDITED_PAGES as readonly string[]).includes(value);

const onPageOf = (zone: DocumentZoneLook, page: DocumentPageKind) =>
  zone.on === page || (zone.on === "every" && page !== "cover");

const fontStack = (family: string) => `"${family}", var(--font-sans)`;

/** What a zone is on, in words. */
function zoneOn(zone: DocumentZoneLook): string {
  if (zone.on === "every") return "every page but the cover";
  return `the ${PAGE_NAMES[zone.on]?.toLowerCase() ?? zone.on}`;
}

/** A change the draft's text refused: which setting, and why (`writeSetting`'s answer). */
interface Refusal {
  key: string;
  reason: "changed" | "source-only" | "invalid";
  detail?: string;
}

/** Undo's step: the draft's text on a draft's page, the settings in the prototype. */
interface Snapshot {
  text?: string;
  values?: DocumentValues;
}

/** The section of the editor a setting belongs to, where its refusal is said. */
function sectionOfKey(key: string): string {
  if (key.startsWith("colour:")) return "colours";
  if (key.startsWith("font:")) return "fonts";
  if (key.startsWith("zone:")) return "pages";
  if (key === LOGO_KEY) return "logo";
  return "family";
}

export function DocumentDesignEditor({
  name,
  draft: draftSource,
}: {
  name: string;
  draft?: DesignDraftSource;
}) {
  const { themes, artwork, documentDesigns, conflictBy } = useDesignData();
  const { state, canEdit: viewCanEdit, phone } = useDesignView();
  const draftText = draftSource?.text;
  /** The design the draft's text names now; `null` while it names none. */
  const currentDrafted = useMemo(
    () =>
      draftText === undefined
        ? null
        : documentDesignOfDraft(documentDesigns, draftText, name),
    [documentDesigns, draftText, name],
  );
  const drafted = useLastGood(currentDrafted);
  /** The draft's text as the splices read it; `null` while it does not read. */
  const facts = useMemo(
    () => (draftText === undefined ? null : documentTextFacts(draftText)),
    [draftText],
  );
  const lastValues = useLastGood(facts?.values ?? null);
  /** The draft's text as a plain value, as the last text that read (the logo override below). */
  const draftPlain = useLastGood(facts?.plain ?? null);
  const design = draftSource
    ? (drafted ?? undefined)
    : documentDesigns.find((entry) => entry.name === name);
  /** What the draft started from: the published version of the same name, if any. */
  const published = draftSource
    ? documentDesigns.find((entry) => entry.name === design?.name)
    : design;
  /**
   * A draft whose text does not read, or reads but names no document design (`design: [x]`): the
   * editor draws what it read last and changes nothing.
   */
  const broken =
    Boolean(draftSource) && (facts === null || currentDrafted === null);
  const emptyState = state === "empty" && !draftSource;
  const look: DocumentLook = useMemo(
    () =>
      emptyState
        ? { family: design?.look?.family ?? "plain", contents: true, zones: [] }
        : (design?.look ?? {
            family: design?.name === "whitepaper" ? "whitepaper" : "plain",
            contents: true,
            zones: [],
          }),
    [design, emptyState],
  );
  const draftValues = facts?.values ?? lastValues;
  // The baseline of a draft never published is the text it opened with.
  const [openedValues] = useState<DocumentValues>(() => facts?.values ?? {});
  const baseline = useMemo(
    () =>
      draftSource
        ? published?.look
          ? baselineValues(published.look, published.overrides)
          : openedValues
        : baselineValues(look, emptyState ? undefined : design?.overrides),
    [draftSource, published, openedValues, look, design, emptyState],
  );
  const [localValues, setLocalValues] = useState<DocumentValues>(() => {
    // The part-failure and conflict states start from a draft already under way.
    if (!draftSource && (state === "part-error" || state === "conflict"))
      return {
        ...baseline,
        [colourKey("brand.accent")]: DOCUMENT_DRAFT_ACCENT,
        [zoneKey("cover-art")]: formatRect({
          x: 0.5,
          y: 0.02,
          w: 0.5,
          h: 0.38,
        }),
      };
    return baseline;
  });
  const values: DocumentValues = draftSource
    ? (draftValues ?? baseline)
    : localValues;
  const [proposeOpen, setProposeOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [rebased, setRebased] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendFailed, setSendFailed] = useState(
    !draftSource && state === "part-error",
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState<EditedPage>("cover");
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const focus = useReturnFocus();
  const readOnly = state === "readonly";
  const canEdit = draftSource ? draftSource.editable : viewCanEdit;
  // §6: a phone reads and reviews; it never shows editing controls.
  const editable =
    canEdit && !phone && state !== "restricted" && !readOnly && !broken;

  // The text the editor last wrote, and the text it last drew from: a text that differs from
  // both came from elsewhere (the story design editor's rule).
  const latestText = useRef(draftText);
  const expected = useRef(draftText);
  const seenText = useRef(draftText);
  if (seenText.current !== draftText) {
    seenText.current = draftText;
    latestText.current = draftText;
  }

  // Undo (§6): each setting change, a run of nudges and Discard draft are one step each.
  const history = useUndoHistory<Snapshot>({
    snapshot: () =>
      draftSource ? { text: latestText.current } : { values: localValues },
    restore: (next) => {
      if (draftSource && next.text !== undefined) {
        if (next.text !== latestText.current) {
          expected.current = next.text;
          latestText.current = next.text;
          draftSource.apply(next.text);
        }
      } else if (next.values) setLocalValues(next.values);
      setRefusal(null);
      setSent(false);
    },
    enabled: editable,
    // On a draft's page the app's diagram undo listens too; the Form's steps come first there.
    capture: Boolean(draftSource),
  });
  // A text from elsewhere: the editor draws it and forgets its steps, so an undo never puts back
  // what that change replaced.
  const { clear } = history;
  useEffect(() => {
    if (draftText === undefined || draftText === expected.current) return;
    expected.current = draftText;
    clear();
    setRefusal(null);
  }, [draftText, clear]);

  const change = (next: DocumentValues, group: string | null = null) => {
    history.record(group);
    setLocalValues(next);
    setSent(false);
  };
  /** One setting written into the draft's text; false when the text refused it. */
  const writeDraft = (
    key: string,
    value: string | null,
    group: string | null,
  ): boolean => {
    if (!draftSource) return false;
    const text = latestText.current;
    const read =
      text === undefined
        ? null
        : text === draftText
          ? facts
          : documentTextFacts(text);
    if (text === undefined || !read) {
      setRefusal({ key, reason: "invalid" });
      return false;
    }
    const result = writeSetting(text, { key, value, read: read.values[key] });
    if (!result.ok) {
      setRefusal({ key, reason: result.reason, detail: result.detail });
      return false;
    }
    setRefusal(null);
    if (result.text === text) return true;
    history.record(group);
    expected.current = result.text;
    latestText.current = result.text;
    draftSource.apply(result.text);
    return true;
  };
  const set = (
    key: string,
    value: string | null,
    group: string | null = null,
  ): boolean => {
    if (draftSource) return writeDraft(key, value, group);
    const next = { ...localValues };
    if (value === null) delete next[key];
    else next[key] = value;
    change(next, group);
    return true;
  };
  const openSource = (key: string | null) => {
    const text = latestText.current;
    if (!draftSource?.reveal || text === undefined) return;
    const path = key ? settingPath(key) : null;
    draftSource.reveal(path ? sourcePlace(text, path) : { line: 1, col: 1 });
  };
  /** The refusal of the last change, in the section of the setting it was for. */
  const refusalIn = (section: string) =>
    refusal && sectionOfKey(refusal.key) === section ? (
      <RefusalNote
        refusal={{
          reason: refusal.reason,
          detail: refusal.detail ?? null,
          what: settingLabel(refusal.key),
        }}
        onOpenSource={
          draftSource?.reveal ? () => openSource(refusal.key) : undefined
        }
      />
    ) : null;

  // The draft as a theme layer over the design's own theme, so a colour edit reaches every role
  // that follows it and the sample page repaints from one render.
  const layers = useMemo<ThemeLayer[]>(() => {
    const own: Record<string, { light: string; dark: string }> = {};
    for (const role of DOCUMENT_COLOURS) {
      const value = values[colourKey(role.id)];
      if (value) own[role.id] = { light: value, dark: value };
    }
    const fonts = {
      ...(values[fontKey("display")]
        ? { display: values[fontKey("display")] }
        : {}),
      ...(values[fontKey("body")] ? { body: values[fontKey("body")] } : {}),
    };
    return [
      ...themes,
      {
        name: DRAFT_THEME,
        label: "Document draft",
        version: "0.0.0",
        extends: design?.theme ?? "corporate",
        values: own,
        fonts,
        logos: values[LOGO_KEY] ? { primary: values[LOGO_KEY] } : undefined,
      },
    ];
  }, [themes, values, design?.theme]);
  const variables = useMemo(() => {
    const chain = themeChain(layers, DRAFT_THEME);
    const family = (slot: "display" | "body") =>
      chain.find((layer) => layer.fonts?.[slot])?.fonts?.[slot] ??
      SHIPPED_FONTS[0]!;
    return {
      ...themeVariables(ROLES, layers, DRAFT_THEME, "light"),
      "--atlas-theme-font-display": fontStack(family("display")),
      "--atlas-theme-font-body": fontStack(family("body")),
    } as Record<string, string>;
  }, [layers]);

  if (!design)
    // A draft whose text has never read here as a document design (it does not parse, or names
    // no design) is the source's to fix, not a store that failed: a draft's design comes from
    // its text alone.
    return draftSource ? (
      <div
        className="flex w-full justify-center p-4 md:p-6"
        data-source-broken="unread"
      >
        <StatePanel
          kind="error"
          className="w-full max-w-xl"
          title="The Form cannot show this draft"
          description="Its text has a mistake or does not say which document design it is. Fix it in Source; nothing was changed."
          actions={
            draftSource.reveal ? (
              <Button
                variant="outline"
                onClick={() => openSource(null)}
                data-open-source=""
              >
                <FileCode2 aria-hidden="true" />
                Fix it in Source
              </Button>
            ) : undefined
          }
        />
      </div>
    ) : (
      <DesignError what="This document design" />
    );
  const themeLabel = themeLabelIn(themes, design.theme);
  const changed = changedKeys(baseline, values);
  // Once a colleague has published the next number (the conflict state), the draft proposes the
  // one after.
  const versions = draftVersions(design.version, state === "conflict");
  const proposed = shortVersion(versions.proposed);
  const theirs = versions.theirs ? shortVersion(versions.theirs) : proposed;
  const blocked = state === "conflict" && !rebased;
  const trail = [
    { label: "Design", route: { surface: "overview" as const } },
    { label: "Document designs", route: { surface: "documents" as const } },
    { label: design.label },
  ];
  const openDialog = (open: (value: boolean) => void) => {
    focus.remember();
    open(true);
  };
  const propose = (
    <Button
      size="sm"
      disabled={blocked}
      onClick={() => openDialog(setProposeOpen)}
    >
      Propose version {proposed}
    </Button>
  );

  // A phone never enters Edit, so a draft's `editable` is false there: the note follows whether
  // this person may edit at all (the theme editor's rule).
  const phoneNote =
    phone && (draftSource ? draftSource.mayEdit : canEdit) && !readOnly;

  // The story and theme editors' rule: while nothing has loaded, only the trail is known.
  if (state === "loading")
    return (
      <DocumentDesignEditorSkeleton
        trail={trail}
        rows={design.settings.length}
        sample
        phoneNote={phoneNote}
      />
    );
  if (state === "error")
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DesignBar trail={trail} />
        <DesignError what={`The ${design.label} document design`} />
      </div>
    );

  const draftLook = lookOf(look, values);
  // DG-327 (critic round 1): on a draft's page, View says why its rows hold no field.
  const viewNote =
    draftSource && !editable && !phone && !readOnly && !broken
      ? draftSource.mayEdit
        ? draftSource.inSource
          ? "Choose Form to change settings here."
          : "Choose Edit to change settings."
        : "Only this draft’s editors change settings."
      : null;
  const zones = placeableZones(draftLook);
  const logos = artwork.filter((piece) => piece.kind === "Logo");
  // DG-328 G: the sample page draws the logo the document will (`coverLogoArt`, the print
  // path's rule): the draft's own logo, then the theme's logo of the zone's role. The inverse
  // logo of a draft's own (`overrides.logos.inverse`, which the Form does not set) is read from
  // its text, as the print path reads it (`coverLogoSetting`; review 2026-11-20, G3); a
  // published design's, from its summary's overrides (review 2026-11-20, F1).
  const themeLogo = (role: "primary" | "inverse") =>
    themeChain(themes, design.theme).find((layer) => layer.logos?.[role])
      ?.logos?.[role];
  const coverLogos: CoverLogos = {
    primary: coverLogoArt(values[LOGO_KEY], themeLogo("primary")),
    inverse: coverLogoArt(
      draftSource
        ? draftLogo(draftPlain, "inverse")
        : design?.overrides?.inverseLogo,
      themeLogo("inverse"),
    ),
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-surface="document-design-editor"
    >
      <DesignBar
        trail={trail}
        status={
          readOnly ? (
            <Badge variant="outline">
              Published {shortVersion(design.version)}
            </Badge>
          ) : sent ? (
            <Badge variant="info">In review · {proposed}</Badge>
          ) : editable ? (
            <Badge variant="outline" data-draft-badge="">
              Draft {proposed} · {changeSummary(changed.length)}
            </Badge>
          ) : (
            <Badge
              variant="outline"
              data-draft-badge={changed.length ? "" : undefined}
            >
              {changed.length
                ? `Draft ${proposed} · ${changeSummary(changed.length)}`
                : `Version ${shortVersion(design.version)}`}
            </Badge>
          )
        }
        actions={
          editable ? (
            <>
              <UndoRedoButtons controls={history} />
              {changed.length && !sent ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => change(baseline)}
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
          ) : null
        }
      />
      <div className="relative flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 md:flex-row md:p-6">
        <div className="flex w-full flex-col gap-5 md:max-w-lg md:shrink-0">
          {/* The prototype's phone page opens with where to change settings. */}
          {phoneNote ? (
            <PhoneReadOnlyNote>
              Change settings on a larger screen. Here you can look through
              them.
            </PhoneReadOnlyNote>
          ) : null}
          {draftSource && editable ? (
            <div className="-mb-2 flex justify-end" data-draft-undo="">
              <UndoRedoButtons controls={history} />
            </div>
          ) : null}
          {viewNote ? (
            <p
              className="text-caption text-muted-foreground"
              data-draft-view-note=""
            >
              {viewNote}
            </p>
          ) : null}
          {broken && design ? (
            <RefusalNote
              refusal={{
                reason: "invalid",
                detail: null,
                what: "every setting",
              }}
              // Source already open: no button to open it.
              onOpenSource={
                draftSource?.reveal && !draftSource.inSource
                  ? () => openSource(null)
                  : undefined
              }
            />
          ) : null}
          {state === "restricted" ? (
            <RestrictedNotice onPropose={() => openDialog(setSuggestOpen)} />
          ) : null}
          {readOnly ? (
            <ReadOnlyNotice version={shortVersion(design.version)}>
              {documentReadOnlyText(phone)}
            </ReadOnlyNotice>
          ) : null}
          {blocked ? (
            <Alert variant="warning" data-design-notice="conflict">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>
                {conflictBy?.documents ? (
                  <>
                    <PersonName
                      person={conflictBy.documents}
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
                  Your changes will be proposed as {proposed}. Your draft is
                  kept;{" "}
                  {phone
                    ? "on a larger screen you can compare both versions and choose, setting by setting, what to keep before you propose."
                    : "compare both versions and choose, setting by setting, what to keep before you propose."}
                </p>
                {phone ? null : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => openDialog(setCompareOpen)}
                  >
                    <GitCompare aria-hidden="true" />
                    Compare versions
                  </Button>
                )}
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
          {sendFailed && !sent ? (
            <PartError
              title={`Version ${proposed} was not sent for review`}
              description="Atlas could not reach the design store. Your settings are kept here; nothing was lost."
              onRetry={() => {
                setSendFailed(false);
                setSent(true);
              }}
            />
          ) : null}
          {sent ? (
            <Alert variant="success">
              <CircleCheck aria-hidden="true" />
              <AlertTitle>Version {proposed} is waiting for review</AlertTitle>
              <AlertDescription>
                Nothing changes for documents until it is published.
              </AlertDescription>
            </Alert>
          ) : null}
          <Section title="Family" id="family">
            <RadioGroup
              value={values.family ?? look.family}
              onValueChange={(next) => {
                if (next !== values.family) set("family", next);
              }}
              aria-labelledby="doc-family-title"
              className="grid gap-2"
              data-setting="family"
            >
              {DOCUMENT_FAMILIES.map((family) => {
                const on = (values.family ?? look.family) === family.id;
                if (!editable && !on) return null;
                return (
                  <div
                    key={family.id}
                    className="flex items-start gap-3 rounded-sm border border-border p-3"
                    data-family={family.id}
                    data-on={on ? "" : undefined}
                  >
                    {editable ? (
                      <RadioGroupItem
                        value={family.id}
                        id={`family-${family.id}`}
                        className="mt-0.5"
                      />
                    ) : null}
                    <Label
                      htmlFor={`family-${family.id}`}
                      className="flex flex-col gap-0.5 font-normal"
                    >
                      <span className="text-body font-medium">
                        {family.label}
                      </span>
                      <span className="text-caption text-muted-foreground">
                        {family.text}
                      </span>
                    </Label>
                  </div>
                );
              })}
            </RadioGroup>
            <p
              className="flex items-baseline justify-between gap-3 rounded-sm border border-border p-3 text-body"
              data-fact="contents"
            >
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">Contents page</span>
                <span className="text-caption text-muted-foreground">
                  Set in Source
                </span>
              </span>
              <span className="text-muted-foreground">
                {look.contents ? "On" : "Off"}
              </span>
            </p>
            <p className="text-caption text-muted-foreground">
              {DOCUMENT_FAMILY_HINT}
            </p>
            {refusalIn("family")}
          </Section>

          <Section title="Colours" id="colours">
            <ul className="flex flex-col divide-y divide-border rounded-sm border border-border">
              {DOCUMENT_COLOURS.map((entry) => {
                const role = ROLES.find((r) => r.id === entry.id)!;
                const key = colourKey(entry.id);
                const own = values[key];
                const inherited = resolveRole(
                  ROLES,
                  themes,
                  design.theme,
                  entry.id,
                  "light",
                ).value;
                const value = own ?? inherited;
                const edited = baseline[key] !== own;
                const surface = role.readOn
                  ? resolveRole(
                      ROLES,
                      layers,
                      DRAFT_THEME,
                      role.readOn.role,
                      "light",
                    ).value
                  : null;
                return (
                  <li
                    key={entry.id}
                    className="flex flex-col gap-2 p-3"
                    data-setting-row={key}
                    data-set={own ? "" : undefined}
                  >
                    <div className="flex min-w-0 items-baseline justify-between gap-3">
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-body font-medium">
                          {entry.label}
                        </span>
                        <span className="text-pretty text-caption text-muted-foreground">
                          {entry.hint}
                        </span>
                      </span>
                      <Status
                        own={Boolean(own)}
                        edited={edited}
                        from={themeLabel}
                      />
                    </div>
                    <SchemeField
                      role={role}
                      scheme="light"
                      quiet
                      value={value}
                      provenance={null}
                      overridden={false}
                      surfaces={{ light: surface }}
                      swatches={themeSwatches(layers, DRAFT_THEME, "light")}
                      editable={editable}
                      onEdit={(_id, _scheme, next, typing) =>
                        set(key, next, typing ? `hex:${entry.id}` : null)
                      }
                      onFieldDone={history.seal}
                    />
                    {editable && own ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="self-start"
                        onClick={() => set(key, null)}
                      >
                        Reset to theme
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {refusalIn("colours")}
          </Section>

          <Section title="Fonts" id="fonts">
            <ul className="flex flex-col divide-y divide-border rounded-sm border border-border">
              {DOCUMENT_FONTS.map((entry) => {
                const key = fontKey(entry.id);
                const own = values[key];
                const inherited =
                  themeChain(themes, design.theme).find(
                    (layer) => layer.fonts?.[entry.id],
                  )?.fonts?.[entry.id] ?? SHIPPED_FONTS[0]!;
                const value = own ?? inherited;
                return (
                  <li
                    key={entry.id}
                    className="flex flex-col gap-2 p-3"
                    data-setting-row={key}
                    data-set={own ? "" : undefined}
                  >
                    <div className="flex min-w-0 items-baseline justify-between gap-3">
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-body font-medium">
                          {entry.label}
                        </span>
                        <span className="text-pretty text-caption text-muted-foreground">
                          {entry.hint}
                        </span>
                      </span>
                      <Status
                        own={Boolean(own)}
                        edited={baseline[key] !== own}
                        from={themeLabel}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {editable ? (
                        <Select
                          value={value}
                          onValueChange={(next) => {
                            if (next !== value) set(key, next);
                          }}
                        >
                          <SelectTrigger
                            size="sm"
                            className="w-48"
                            aria-label={entry.label}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {SHIPPED_FONTS.map((family) => (
                              <SelectItem key={family} value={family}>
                                {family}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="text-body">{value}</span>
                      )}
                      <span
                        className="text-body text-muted-foreground"
                        style={{ fontFamily: fontStack(value) }}
                        aria-hidden="true"
                      >
                        Aa
                      </span>
                      {editable && own ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="ms-auto"
                          onClick={() => set(key, null)}
                        >
                          Reset to theme
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
            {refusalIn("fonts")}
          </Section>

          <Section title="Logo" id="logo">
            <LogoRow
              value={values[LOGO_KEY]}
              changed={baseline[LOGO_KEY] !== values[LOGO_KEY]}
              themeLabel={themeLabel}
              inheritedName={
                themeChain(themes, design.theme).find(
                  (layer) => layer.logos?.primary,
                )?.logos?.primary
              }
              logos={logos}
              editable={editable}
              onChange={(next) => set(LOGO_KEY, next)}
            />
            {refusalIn("logo")}
          </Section>
          <p className="text-pretty text-caption text-muted-foreground">
            {documentSettingsNote(themeLabel)}
          </p>
        </div>

        <PagesSection
          look={draftLook}
          logos={coverLogos}
          zones={zones}
          variables={variables}
          editable={editable}
          page={page}
          onPage={setPage}
          selected={selected}
          onSelect={(id) => {
            setSelected(id);
            const zone = zones.find((entry) => entry.id === id);
            if (zone && zone.on !== "every")
              setPage(isEditedPage(zone.on) ? zone.on : "chapter");
          }}
          values={values}
          baseline={baseline}
          onMove={(id, rect, group) =>
            set(zoneKey(id), formatRect(rect), group)
          }
          note={refusalIn("pages")}
          onReset={(id) => {
            const key = zoneKey(id);
            set(key, baseline[key] ?? null);
          }}
        />
      </div>
      <ProposeDialog
        open={proposeOpen}
        onOpenChange={setProposeOpen}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        version={proposed}
        placeholder="Move the cover art up so the title has room."
        changes={changed.map((key) => (
          <li
            key={key}
            className="flex flex-wrap items-center justify-between gap-3 px-3 py-2"
            data-change={key}
          >
            <span className="text-body">{settingLabel(key)}</span>
            <span className="text-caption text-muted-foreground">
              {shownValue(key, baseline[key])} to {shownValue(key, values[key])}
            </span>
          </li>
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
        subject={design.label}
        noun="document design"
        placeholder="The cover art covers the title on the printed handbook."
        onCloseAutoFocus={focus.onCloseAutoFocus}
      />
      <DocumentCompareDialog
        open={compareOpen}
        onOpenChange={setCompareOpen}
        values={values}
        theirsVersion={theirs}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        onApply={(next) => {
          change(next);
          setRebased(true);
          setCompareOpen(false);
        }}
      />
    </div>
  );
}

function Section({
  title,
  id,
  children,
}: {
  title: string;
  id: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2" data-section={id}>
      <h2 id={`doc-${id}-title`} className="text-subtitle text-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A block a loading screen draws where `children` will land: the same content, unseen. */
function HeldBlock({ children }: { children: React.ReactNode }) {
  return (
    <Skeleton>
      <div className="invisible" aria-hidden="true">
        {children}
      </div>
    </Skeleton>
  );
}

/** A setting's name, hint and where it comes from, as every row's first line lands. */
function HeldRowHead({ label, hint }: { label: string; hint?: string }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3">
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-body font-medium">{label}</span>
        {hint ? <span className="text-pretty text-caption">{hint}</span> : null}
      </span>
      <Status own={false} edited={false} from="Corporate" />
    </div>
  );
}

function HeldSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2" data-skeleton-section="">
      <TextSkeleton className="text-subtitle">{title}</TextSkeleton>
      {children}
    </div>
  );
}

/** The family most designs hold; a design of another family may land a line taller. */
const HELD_FAMILY = DOCUMENT_FAMILIES.find((family) => family.id === "plain")!;
const HELD_LIST =
  "flex flex-col divide-y divide-border rounded-sm border border-border";

/**
 * DG-619: the settings column a reader's published design lands on, before it is read. Every
 * design shows the same settings (family, colours, fonts, logo), so the column holds its landed
 * height: a phone stacks the pages under it, and they stay where they were drawn. A design's
 * family, theme and own values are not known yet and may still change how a line wraps.
 */
export function DocumentSettingsSkeleton() {
  const { phone } = useDesignView();
  return (
    <div
      className="flex w-full flex-col gap-5 md:max-w-lg md:shrink-0"
      data-skeleton-first=""
    >
      <ReadOnlyNotice version="1.0" placeholder first={false}>
        {documentReadOnlyText(phone)}
      </ReadOnlyNotice>
      <HeldSection title="Family">
        <div className="rounded-sm border border-border p-3">
          <HeldBlock>
            <Label className="flex flex-col gap-0.5 font-normal">
              <span className="text-body font-medium">{HELD_FAMILY.label}</span>
              <span className="text-caption">{HELD_FAMILY.text}</span>
            </Label>
          </HeldBlock>
        </div>
        <div className="rounded-sm border border-border p-3 text-body">
          <HeldBlock>
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">Contents page</span>
              <span className="text-caption">Set in Source</span>
            </span>
          </HeldBlock>
        </div>
        <TextSkeleton className="text-caption">
          {DOCUMENT_FAMILY_HINT}
        </TextSkeleton>
      </HeldSection>
      <HeldSection title="Colours">
        <div className={HELD_LIST}>
          {DOCUMENT_COLOURS.map((entry) => {
            const role = ROLES.find((r) => r.id === entry.id)!;
            // No theme is read yet: any colour holds the field and its contrast line.
            const held = resolveRole(ROLES, [], "", entry.id, "light").value;
            return (
              <div key={entry.id} className="p-3" data-skeleton-setting="">
                <HeldBlock>
                  <div className="flex flex-col gap-2">
                    <HeldRowHead label={entry.label} hint={entry.hint} />
                    <SchemeField
                      role={role}
                      scheme="light"
                      quiet
                      value={held}
                      provenance={null}
                      overridden={false}
                      surfaces={{ light: role.readOn ? held : null }}
                      swatches={[]}
                      editable={false}
                      onEdit={() => false}
                      onFieldDone={() => {}}
                    />
                  </div>
                </HeldBlock>
              </div>
            );
          })}
        </div>
      </HeldSection>
      <HeldSection title="Fonts">
        <div className={HELD_LIST}>
          {DOCUMENT_FONTS.map((entry) => (
            <div key={entry.id} className="p-3" data-skeleton-setting="">
              <HeldBlock>
                <div className="flex flex-col gap-2">
                  <HeldRowHead label={entry.label} hint={entry.hint} />
                  <span className="text-body">{SHIPPED_FONTS[0]}</span>
                </div>
              </HeldBlock>
            </div>
          ))}
        </div>
      </HeldSection>
      <HeldSection title="Logo">
        <div
          className="rounded-sm border border-border p-3"
          data-skeleton-setting=""
        >
          <HeldBlock>
            <div className="flex flex-col gap-2">
              <HeldRowHead label="Logo on the cover" />
              <span className="block h-12 w-40" />
            </div>
          </HeldBlock>
        </div>
      </HeldSection>
      <TextSkeleton className="text-pretty text-caption">
        {documentSettingsNote("Corporate")}
      </TextSkeleton>
    </div>
  );
}

/** Where a setting comes from, in words (never colour alone): set here, changed, or inherited. */
function Status({
  own,
  edited,
  from,
}: {
  own: boolean;
  edited: boolean;
  from: string;
}) {
  return (
    <span
      className="flex shrink-0 items-center gap-1.5 text-caption"
      data-row-status=""
    >
      {own ? (
        <Badge variant="secondary">Set here</Badge>
      ) : (
        <span className="text-muted-foreground">Inherited from {from}</span>
      )}
      {edited ? <Badge variant="outline">Changed</Badge> : null}
    </span>
  );
}

function LogoRow({
  value,
  changed,
  themeLabel,
  inheritedName,
  logos,
  editable,
  onChange,
}: {
  value: string | undefined;
  changed: boolean;
  themeLabel: string;
  inheritedName: string | undefined;
  logos: readonly { id: string; label: string; src: string }[];
  editable: boolean;
  onChange: (next: string | null) => void;
}) {
  const shown = logos.find((piece) => piece.id === (value ?? inheritedName));
  return (
    <div
      className="flex flex-col gap-2 rounded-sm border border-border p-3"
      data-setting-row={LOGO_KEY}
      data-set={value ? "" : undefined}
    >
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <span className="truncate text-body font-medium">
          Logo on the cover
        </span>
        <Status own={Boolean(value)} edited={changed} from={themeLabel} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-12 w-40 items-center justify-center rounded-sm border border-border bg-background px-3">
          {shown ? (
            <img
              src={shown.src}
              alt={shown.label}
              className="max-h-8 max-w-full object-contain"
            />
          ) : (
            <span className="text-caption">Atlas’s own logo</span>
          )}
        </span>
        {editable ? (
          <Select
            value={value ?? INHERITED}
            onValueChange={(next) => onChange(next === INHERITED ? null : next)}
          >
            <SelectTrigger size="sm" className="w-48" aria-label="Logo artwork">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={INHERITED}>The theme’s logo</SelectItem>
              {logos.map((piece) => (
                <SelectItem key={piece.id} value={piece.id}>
                  {piece.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-body">
            {shown?.label ?? "Atlas’s own logo"}
          </span>
        )}
        {editable && value ? (
          <Button
            size="sm"
            variant="ghost"
            className="ms-auto"
            onClick={() => onChange(null)}
          >
            Reset to theme
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** The page's art: a sample page to move and resize pieces on, and the pieces as a list. */
function PagesSection({
  look,
  logos,
  zones,
  variables,
  editable,
  page,
  onPage,
  selected,
  onSelect,
  values,
  baseline,
  onMove,
  onReset,
  note,
}: {
  look: DocumentLook;
  zones: DocumentZoneLook[];
  variables: Record<string, string>;
  editable: boolean;
  page: EditedPage;
  onPage: (page: EditedPage) => void;
  selected: string | null;
  onSelect: (id: string | null) => void;
  values: DocumentValues;
  baseline: DocumentValues;
  onMove: (id: string, rect: ZoneRect, group: string | null) => boolean;
  onReset: (id: string) => void;
  /** The refusal of the last move, where it was made. */
  note?: React.ReactNode;
  /** The cover logo the document draws (`coverLogoArt`). */
  logos: CoverLogos;
}) {
  const { artwork } = useDesignData();
  const empty = zones.length === 0;
  return (
    <section
      className="m-0 flex w-full min-w-0 flex-1 flex-col gap-3 md:self-start"
      data-document-preview=""
      aria-labelledby="doc-pages-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="doc-pages-title" className="text-subtitle text-foreground">
          Pages
        </h2>
        {editable && !empty ? (
          <ToggleGroup
            type="single"
            value={page}
            onValueChange={(next) => {
              if (isEditedPage(next)) onPage(next);
            }}
            aria-label="Page to edit"
            variant="outline"
            size="sm"
          >
            <ToggleGroupItem value="cover">Cover</ToggleGroupItem>
            <ToggleGroupItem value="chapter">Chapter opener</ToggleGroupItem>
            <ToggleGroupItem value="closing">Closing band</ToggleGroupItem>
          </ToggleGroup>
        ) : null}
      </div>
      {editable ? (
        <PageArtCanvas
          look={look}
          logos={logos}
          page={page}
          zones={zones}
          variables={variables}
          selected={selected}
          onSelect={onSelect}
          onMove={onMove}
        />
      ) : (
        <DocumentLookPreview look={look} variables={variables} logos={logos} />
      )}
      {note}
      {empty ? (
        <div className="grid place-items-center py-4" data-design-empty="">
          <EmptyState
            icon={<Images aria-hidden="true" />}
            title="This design places no pictures on these pages"
            description={
              <span className="block text-pretty">
                Cover art, page art and the logo have nowhere to go in this
                design. The family, colours and fonts set in this design still
                apply to its pages.
              </span>
            }
          />
        </div>
      ) : null}
      {!empty ? (
        <ul
          className="flex flex-col divide-y divide-border rounded-sm border border-border"
          aria-label="Art and logo on the pages"
          data-zone-list=""
        >
          {zones.map((zone) => {
            const key = zoneKey(zone.id);
            const rect = parseRect(values[key]);
            const piece = artwork.find((entry) => entry.id === zone.piece);
            const moved = baseline[key] !== values[key];
            return (
              <li
                key={zone.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
                data-zone-row={zone.id}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-body font-medium">
                    {zoneLabel(zone)}
                    {piece ? (
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        · {piece.label}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    On {zoneOn(zone)} ·{" "}
                    {rect
                      ? shownValue(key, values[key])
                      : `anchored ${zone.anchor ?? "top-left"}`}
                  </span>
                </span>
                {moved ? <Badge variant="outline">Moved</Badge> : null}
                {editable ? (
                  <>
                    <Button
                      size="sm"
                      variant={selected === zone.id ? "secondary" : "outline"}
                      aria-pressed={selected === zone.id}
                      onClick={() =>
                        onSelect(selected === zone.id ? null : zone.id)
                      }
                    >
                      {selected === zone.id ? "Selected" : "Select to move"}
                      <span className="sr-only"> {zoneLabel(zone)}</span>
                    </Button>
                    {moved ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onReset(zone.id)}
                      >
                        Reset position
                        <span className="sr-only"> of {zoneLabel(zone)}</span>
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

/** The sample page with the rectangle layer over the pieces that sit on it. */
function PageArtCanvas({
  look,
  logos,
  page,
  zones,
  variables,
  selected,
  onSelect,
  onMove,
}: {
  look: DocumentLook;
  page: EditedPage;
  zones: DocumentZoneLook[];
  variables: Record<string, string>;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onMove: (id: string, rect: ZoneRect, group: string | null) => boolean;
  logos: CoverLogos;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [measured, setMeasured] = useState<Record<string, ZoneRect>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const saved = useRef(new Map<string, string | null>());
  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    const read = () => setWidth(node.clientWidth);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const here = zones.filter((zone) => onPageOf(zone, page));
  // A zone the design anchors has no rectangle of its own: take the one the page drew it in.
  useLayoutEffect(() => {
    const node = host.current;
    if (!node || width === 0) return;
    const box = node.getBoundingClientRect();
    const next: Record<string, ZoneRect> = {};
    for (const zone of here) {
      if (zone.rect) continue;
      const element = node.querySelector<HTMLElement>(
        `[data-document-zone="${CSS.escape(zone.id)}"]`,
      );
      if (!element) continue;
      const r = element.getBoundingClientRect();
      if (r.width === 0) continue;
      next[zone.id] = clampRect({
        x: (r.left - box.left - node.clientLeft) / width,
        y:
          (r.top - box.top - node.clientTop) /
          (width * (PAPER.height / PAPER.width)),
        w: r.width / width,
        h: r.height / (width * (PAPER.height / PAPER.width)),
      });
    }
    setMeasured((current) =>
      JSON.stringify(current) === JSON.stringify({ ...current, ...next })
        ? current
        : { ...current, ...next },
    );
    // Only a change of the page, its size or the pictures re-measures; a drag does not.
  }, [width, page, look.family, zones.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const shareOf = useCallback(
    (zone: DocumentZoneLook): ZoneRect =>
      zone.rect ?? measured[zone.id] ?? anchoredRect(zone),
    [measured],
  );
  const toFrame = (r: ZoneRect) => ({
    x: r.x * PAPER.width,
    y: r.y * PAPER.height,
    w: r.w * PAPER.width,
    h: r.h * PAPER.height,
  });
  const rects: LayerRect[] = here.map((zone) => ({
    id: zone.id,
    rect: toFrame(shareOf(zone)),
    label: `${zoneLabel(zone)}: ${Math.round(shareOf(zone).x * 100)}% across, ${Math.round(shareOf(zone).y * 100)}% down, ${Math.round(shareOf(zone).w * 100)}% wide`,
    data: { "data-zone": zone.id },
  }));

  const preview = (
    id: string,
    rect: { x: number; y: number; w: number; h: number } | null,
  ) => {
    const element = host.current?.querySelector<HTMLElement>(
      `[data-document-zone="${CSS.escape(id)}"]`,
    );
    if (!element) return;
    if (rect === null) {
      const before = saved.current.get(id);
      saved.current.delete(id);
      if (before === null) element.removeAttribute("style");
      else if (before !== undefined) element.setAttribute("style", before);
      return;
    }
    if (!saved.current.has(id))
      saved.current.set(id, element.getAttribute("style"));
    // The piece sits at the frame's centre at the frame's width, as the page draws a rect.
    const place = rectPlacement({
      x: rect.x / PAPER.width,
      y: rect.y / PAPER.height,
      w: rect.w / PAPER.width,
      h: rect.h / PAPER.height,
    });
    Object.assign(element.style, {
      left: `${place.x * 100}%`,
      top: `${place.y * 100}%`,
      width: `${place.size * 100}%`,
      height: "auto",
      right: "auto",
      bottom: "auto",
      transform: "translate(-50%, -50%)",
    });
  };

  const flash = (text: string) => {
    setNotice(text);
    return text;
  };

  return (
    <div className="flex flex-col gap-2" data-page-preview="">
      <div
        ref={host}
        className="relative w-full max-w-xl self-center overflow-visible rounded-sm border border-border shadow-sm md:max-w-80 [&_[data-picture-fallback]]:!text-transparent"
        style={variables as CSSProperties}
        data-art-canvas={page}
        data-stand-in="page"
      >
        <DocumentPage
          look={look}
          page={page}
          sample
          logos={logos}
          className="w-full"
        />
        {here
          .filter((zone) => zone.id !== selected)
          .map((zone) => {
            const r = shareOf(zone);
            // The label sits outside the frame, above it; below it when the page has no room
            // above for its 16 px line.
            const roomAbove =
              r.y * width * (PAPER.height / PAPER.width) >= ZONE_LABEL_HEIGHT;
            return (
              <span
                key={zone.id}
                aria-hidden="true"
                data-zone-frame={zone.id}
                className="pointer-events-none absolute border border-dashed"
                style={{
                  borderColor: "var(--atlas-brand-ink)",
                  left: `${r.x * 100}%`,
                  top: `${r.y * 100}%`,
                  width: `${r.w * 100}%`,
                  height: `${r.h * 100}%`,
                }}
              >
                <span
                  className={cn(
                    "absolute whitespace-nowrap px-1 text-caption leading-4",
                    // The whole name on one line, wider than a narrow frame; a frame in the
                    // page's right half aligns it to the frame's right edge, so it stays on the page.
                    r.x + r.w / 2 > 0.5 ? "-right-px" : "-left-px",
                    // The frame's 1 px border sits between the label and the piece's edge.
                    roomAbove
                      ? "bottom-[calc(100%+1px)]"
                      : "top-[calc(100%+1px)]",
                  )}
                  data-zone-label={zone.id}
                  style={{
                    background: "var(--atlas-brand-document-page)",
                    color: "var(--atlas-brand-ink)",
                  }}
                >
                  {zoneLabel(zone)}
                </span>
              </span>
            );
          })}
        <RectLayer
          rects={rects}
          frame={PAPER}
          scale={width > 0 ? width / PAPER.width : 1}
          offset={{ left: 0, top: 0 }}
          selectedId={
            selected && here.some((z) => z.id === selected) ? selected : null
          }
          onSelect={(id) => {
            setNotice(null);
            onSelect(id);
          }}
          onCommit={(id, rect, change) => {
            const next = clampRect({
              x: rect.x / PAPER.width,
              y: rect.y / PAPER.height,
              w: rect.w / PAPER.width,
              h: rect.h / PAPER.height,
            });
            setNotice(null);
            if (
              !onMove(
                id,
                next,
                change.handle === "nudge" ? `nudge:${id}` : null,
              )
            )
              return flash("That change was not written. See the note below.");
          }}
          onNudge={(id, dx, dy, resize) => {
            const zone = here.find((entry) => entry.id === id);
            if (!zone) return;
            const now = shareOf(zone);
            const step = (n: number) => n * NUDGE_SHARE;
            const next = clampRect(
              resize
                ? { ...now, w: now.w + step(dx), h: now.h + step(dy) }
                : { ...now, x: now.x + step(dx), y: now.y + step(dy) },
            );
            if (formatRect(next) === formatRect(now))
              return flash(
                resize
                  ? "It is as large or as small as it can be."
                  : "It cannot go further off the page.",
              );
            setNotice(null);
            if (!onMove(id, next, `nudge:${id}`))
              return flash("That change was not written. See the note below.");
          }}
          onPreview={preview}
          onCancel={() => setNotice(null)}
          editable
          minSize={4}
          layerId="document-design-selection"
          help="Drag to move, or a handle to resize. Arrow keys move it by half a per cent of the page, with Shift by five; Alt and an arrow key resizes it. Escape cancels a drag."
        />
      </div>
      {notice || here.length > 0 ? (
        <p
          className="text-center text-caption text-muted-foreground"
          role="status"
          data-art-note=""
        >
          {notice ??
            (selected
              ? "Arrow keys move the selected piece; Alt and an arrow resizes it. Escape cancels."
              : "Choose a piece on the page or from the list, then drag it or use the arrow keys.")}
        </p>
      ) : null}
    </div>
  );
}

/** The conflict's compare, setting by setting: the theme editor's dialog for a document. */
function DocumentCompareDialog({
  open,
  onOpenChange,
  values,
  theirsVersion,
  onCloseAutoFocus,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  values: DocumentValues;
  theirsVersion: string;
  onCloseAutoFocus: (event: Event) => void;
  onApply: (next: DocumentValues) => void;
}) {
  const { conflictBy } = useDesignData();
  const [choice, setChoice] = useState<Record<string, "mine" | "theirs">>({});
  const differing = Object.keys(DOCUMENT_CONFLICT_THEIRS).filter(
    (key) => DOCUMENT_CONFLICT_THEIRS[key] !== values[key],
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-2xl"
        onCloseAutoFocus={onCloseAutoFocus}
        data-dialog="document-compare"
      >
        <DialogHeader>
          <DialogTitle>
            Compare your draft with version {theirsVersion}
          </DialogTitle>
          <DialogDescription>
            {conflictBy?.documents ? (
              <>
                <PersonName
                  person={conflictBy.documents}
                  line={`Published version ${theirsVersion}`}
                />{" "}
                published {theirsVersion} while you edited.
              </>
            ) : (
              <>Version {theirsVersion} was published while you edited.</>
            )}{" "}
            Choose what to keep for each setting; nothing is overwritten until
            you apply.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="flex flex-col divide-y divide-border rounded-sm border border-border">
            {differing.map((key) => {
              const picked = choice[key] ?? "mine";
              const id = key.replace(/[^a-z0-9]+/gi, "-");
              return (
                <li
                  key={key}
                  className="flex flex-wrap items-center gap-4 px-3 py-3"
                  data-compare-setting={settingLabel(key)}
                >
                  <span className="min-w-28 flex-1 text-body font-medium">
                    {settingLabel(key)}
                  </span>
                  <RadioGroup
                    value={picked}
                    onValueChange={(value) =>
                      setChoice((current) => ({
                        ...current,
                        [key]: value as "mine" | "theirs",
                      }))
                    }
                    className="flex flex-wrap gap-4"
                    aria-label={`${settingLabel(key)}: which value to keep`}
                  >
                    {(
                      [
                        ["mine", "Yours", values[key]],
                        [
                          "theirs",
                          `Version ${theirsVersion}`,
                          DOCUMENT_CONFLICT_THEIRS[key],
                        ],
                      ] as const
                    ).map(([value, label, setting]) => (
                      <div key={value} className="flex items-center gap-2">
                        <RadioGroupItem value={value} id={`${id}-${value}`} />
                        <Label
                          htmlFor={`${id}-${value}`}
                          className="flex items-center gap-2 font-normal"
                        >
                          <span>{label}</span>
                          <span className="text-caption tabular-nums text-muted-foreground">
                            {shownValue(key, setting)}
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
            onClick={() =>
              onApply({
                ...values,
                ...Object.fromEntries(
                  differing
                    .filter((key) => choice[key] === "theirs")
                    .map((key) => [key, DOCUMENT_CONFLICT_THEIRS[key]!]),
                ),
              })
            }
          >
            Apply choices
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
