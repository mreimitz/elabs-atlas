/**
 * DG-580: the sheet: the live picture of what Create will make, and its title block. The picture
 * draws the exact text Create sends, with "Your title" until a name is typed. Its place keeps its
 * size in every state, so nothing below it moves.
 */
import {
  Component,
  lazy,
  memo,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  asksFor,
  describeDraft,
  designOptions,
  draftCharts,
  draftText,
  makesTables,
  missingThing,
  previewNote,
  tableChoices,
  type Draft,
  type Loaded,
} from "./draft-model";
import { CREATE_LABELS } from "./labels";
import { OwnStart } from "./own-start";
import { PREVIEWS } from "./preview";
import { NO_PICTURE, PreviewNote } from "./preview/picture";
import { TableLooks } from "./table-looks";
import { TitleBlock, type TitleBlockProps } from "./title-block";
import type { AssetType } from "./types";

const DesignOwners = lazy(() =>
  import("../../design/design-thumbnails").then((module) => ({
    default: module.DesignOwners,
  })),
);

/** How long typing rests before the picture follows it. */
const TYPING_PAUSE = 300;

/** A typed text once it has rested. */
function useRested(text: string): string {
  const [rested, setRested] = useState(text);
  useEffect(() => {
    if (rested === text) return;
    const timer = setTimeout(() => setRested(text), TYPING_PAUSE);
    return () => clearTimeout(timer);
  }, [text, rested]);
  return rested;
}

/** What fails inside takes only its own place with it; another text is tried again. */
class Boundary extends Component<
  { text: string; failed: (error: Error) => ReactNode; children: ReactNode },
  { error: Error | null; text: string }
> {
  override state: { error: Error | null; text: string } = {
    error: null,
    text: this.props.text,
  };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  static getDerivedStateFromProps(
    props: { text: string },
    state: { text: string },
  ) {
    return props.text === state.text ? null : { error: null, text: props.text };
  }
  override render() {
    const { error } = this.state;
    return error ? this.props.failed(error) : this.props.children;
  }
}

const noPicture = (error: Error) => (
  <PreviewNote>
    <span>
      {NO_PICTURE}
      <br />
      {error.message}
    </span>
  </PreviewNote>
);

/** Drawn again only for another text, not for every letter typed. */
const Picture = memo(function Picture({
  type,
  text,
  name,
  charts,
  look,
}: {
  type: AssetType;
  text: string;
  name: string;
  charts: ReturnType<typeof draftCharts>;
  look: string | null;
}) {
  const Preview = PREVIEWS[type];
  return (
    <Boundary key={type} text={text} failed={noPicture}>
      <Suspense fallback={<PreviewNote>{CREATE_LABELS.loading}</PreviewNote>}>
        <Preview text={text} name={name} charts={charts} look={look} />
      </Suspense>
    </Boundary>
  );
});

/** What stands in the picture's place when there is none; null when the text can be drawn. */
function insteadOfPicture(draft: Draft, loaded: Loaded): ReactNode {
  const missing = missingThing(draft, loaded);
  if (!missing || missing.what === "name") return null;
  if (missing.what !== "design") return missing.reason;
  const { designs } = loaded;
  if (
    designs === null ||
    typeof designs === "string" ||
    designOptions("story", loaded).length > 0 ||
    designs.data.owners.length === 0
  )
    return missing.reason;
  return (
    <span className="flex flex-col items-center gap-2">
      {missing.reason}
      <Boundary text="" failed={() => null}>
        <Suspense fallback={null}>
          <span>{CREATE_LABELS.designOwners}</span>
          <DesignOwners data={designs.data} />
        </Suspense>
      </Boundary>
    </span>
  );
}

export function Sheet({
  shown,
  onFile,
  onPaste,
  ...block
}: TitleBlockProps & {
  /** The draft the picture draws: the option a menu shows now, else the draft itself. */
  shown: Draft;
  onFile: (file: File) => void;
  onPaste: (text: string) => void;
}) {
  const { draft, loaded, locked, nameRef } = block;
  const typed = useRested(shown.name.trim());
  const described = useRested(shown.description);
  const name = typed || CREATE_LABELS.untitled;
  const drawn: Draft = { ...shown, name: typed, description: described };
  const asks = asksFor(shown, loaded);
  const instead = asks ? null : insteadOfPicture(drawn, loaded);
  const note = asks || instead ? null : previewNote(shown, loaded);
  const words = describeDraft(shown, loaded);
  // Of several tables: how they connect, until a person looks at one of them.
  const several = !asks && !instead && makesTables(shown, loaded);
  const [looked, setLooked] = useState({ start: "", key: "" });
  const tables = several
    ? tableChoices(shown, loaded)
    : { all: [], kept: [] as string[] };
  const made = tables.all.filter(({ key }) => tables.kept.includes(key));
  const look =
    several && looked.start === shown.table.startId
      ? (made.find(({ key }) => key === looked.key)?.key ?? null)
      : null;

  // A new picture fades in; the old one is never taken away first.
  const picture = useRef<HTMLDivElement>(null);
  const lastWords = useRef(words);
  useLayoutEffect(() => {
    if (lastWords.current === words) return;
    lastWords.current = words;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    picture.current?.animate?.([{ opacity: 0.35 }, { opacity: 1 }], {
      duration: 160,
      easing: "ease-out",
    });
  }, [words]);

  const [rows, setRows] = useState("");
  const readRows = useRef("");
  const place = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const change: TitleBlockProps["onChange"] = (next, say) => {
    // Choosing to add a file or rows starts over, and the focus goes to where they are added.
    if (
      asksFor(next, loaded) &&
      (next.chart.data !== draft.chart.data ||
        next.table.data !== draft.table.data ||
        next.document.startId !== draft.document.startId)
    ) {
      started.current = true;
      readRows.current = "";
      setRows("");
    }
    block.onChange(next, say);
  };
  const asked = useRef(asks);
  useLayoutEffect(() => {
    const before = asked.current;
    asked.current = asks;
    if (asks && started.current) {
      started.current = false;
      place.current
        ?.querySelector<HTMLElement>("[data-own-start-action]")
        ?.focus({ preventScroll: true });
      return;
    }
    // Once they are added their place is gone, and the focus with it: the name is next.
    const { activeElement } = document;
    if (before && !asks && (!activeElement || activeElement === document.body))
      nameRef.current?.focus({ preventScroll: true });
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-sm border border-border bg-card">
      <div
        ref={place}
        data-slot="create-preview"
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {asks ? (
          <OwnStart
            asks={asks}
            draft={draft}
            loaded={loaded}
            locked={locked}
            onFile={onFile}
            rows={rows}
            onRows={setRows}
            onPaste={(text) => {
              if (!text.trim() || text === readRows.current) return;
              readRows.current = text;
              onPaste(text);
            }}
          />
        ) : instead ? (
          <PreviewNote>{instead}</PreviewNote>
        ) : (
          <div
            ref={picture}
            role="img"
            aria-label={words}
            className="relative min-h-0 flex-1"
          >
            <Picture
              type={shown.type}
              text={draftText(drawn, loaded, name).text}
              name={name}
              charts={draftCharts(drawn, loaded)}
              look={look}
            />
          </div>
        )}
        {note && (!several || look) ? (
          <p
            data-slot="create-note"
            className="shrink-0 px-3 pt-1 pb-2 text-xs leading-4 text-muted-foreground"
          >
            {note}
          </p>
        ) : null}
        {several ? (
          <TableLooks
            tables={made}
            look={look}
            onLook={(key) =>
              setLooked({ start: shown.table.startId, key: key ?? "" })
            }
          />
        ) : null}
      </div>
      <TitleBlock {...block} onChange={change} />
    </div>
  );
}
