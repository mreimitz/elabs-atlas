/**
 * DG-580: the Create window's state: the draft, what the target has returned so far, and the one
 * create that may run. What is saved is made from the draft as it stands when Create is pressed,
 * never from the picture, which follows typing a moment later.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  readChartFile,
  readPasted,
  readTable,
} from "../../chart/chart-create-model.mjs";
import { rememberDesignCounts } from "../../managed/design-count";
import type {
  CreateDialogProps,
  CreateResult,
  CreateTarget,
} from "../create-dialog";
import {
  chooseTile,
  describeDraft,
  draftTemplate,
  draftText,
  excelAs,
  excelFile,
  failureText,
  folderFor,
  fromFile,
  initialDraft,
  missingThing,
  PASTED_SOURCE,
  placeOf,
  takesExcel,
  writeInput,
  type ChartData,
  type Draft,
  type Loaded,
  type Missing,
} from "./draft-model";
import type { Tile } from "./gallery-model";
import { CREATE_LABELS } from "./labels";
import {
  fileSheet,
  isExcelName,
  noSheet,
  pastedSheet,
  type SheetData,
} from "./table-draft";
import type { AssetType } from "./types";

type Parts = Omit<Loaded, "target" | "initial">;

const unread = (target: CreateTarget): Parts => ({
  sources: "loading",
  documentTemplates: "loading",
  files: null,
  stories: "loading",
  designs: target.designs ? "loading" : null,
  whiteboardTemplates: "loading",
  chartTemplates: "loading",
  tableTemplates: "loading",
});

/** One create, as the target of its type takes it. Whatever goes wrong is a rejection. */
async function send(
  draft: Draft,
  loaded: Loaded,
  returnFocus: CreateDialogProps["returnFocus"],
): Promise<CreateResult> {
  const { target } = loaded;
  const folder = folderFor(draft, loaded);
  const name = draft.name.trim();
  const { file } = draft.document;
  const imports = target.documents?.files;
  const excel = excelFile(draft, loaded);
  // missingThing and the target agree: a workbook is only asked of a target that makes one.
  if (excel && excelAs(draft, loaded) === "workbook")
    return target.workbooks!.create({ folder, file: excel, returnFocus });
  // An Excel file of Table > From a spreadsheet that is to be a document.
  if (excel && imports)
    return imports.create({ folder, file: excel, convert: true });
  if (fromFile(draft, loaded) && file && imports)
    return imports.create({
      folder,
      file,
      convert: loaded.files === "available",
    });
  const place = placeOf(draft.type, target);
  if (!place) return target.create(writeInput(draft, loaded, name));
  const { text, error } = draftText(draft, loaded, name);
  if (text === null) throw new Error(error ?? "");
  const { into } = loaded.initial ?? {};
  if (into) {
    if (!target.tables?.addTo) throw new Error(CREATE_LABELS.cannotAdd);
    return target.tables.addTo({
      into,
      name,
      workbook: draft.workbook.trim(),
      text,
    });
  }
  const template = draftTemplate(draft, loaded);
  return place.create({
    name,
    folder,
    text,
    ...(template ? { template } : {}),
  });
}

/** What the window knows from the target: each part is read once, when it is first needed. */
function useLoaded(
  target: CreateTarget,
  initial: CreateDialogProps["initial"],
  type: AssetType,
  searching: boolean,
  excelChosen: boolean,
): { loaded: Loaded; readDesigns: () => void } {
  const [parts, setParts] = useState(() => unread(target));
  const put = useCallback(
    (part: Partial<Parts>) => setParts((now) => ({ ...now, ...part })),
    [],
  );
  // The latest read of the designs answers: Try again starts another.
  const designReads = useRef(0);
  const readDesigns = useCallback(() => {
    if (!target.designs) return;
    designReads.current += 1;
    const read = designReads.current;
    const answer = (designs: Parts["designs"]) => {
      if (designReads.current === read) put({ designs });
    };
    put({ designs: "loading" });
    target.designs().then(
      (hosted) => {
        rememberDesignCounts(hosted.data);
        answer(hosted);
      },
      () => answer("failed"),
    );
  }, [target, put]);

  const started = useRef(new Set<string>());
  useEffect(() => {
    const once = (what: string, read: () => void) => {
      if (started.current.has(what)) return;
      started.current.add(what);
      read();
    };
    // What cannot be read leaves the built-in starts, without a message.
    once("sources", () => {
      target.load().then(
        (sources) => put({ sources }),
        () => put({ sources: { sources: [], files: [], folders: () => [] } }),
      );
    });
    if (type === "document")
      once("documents", () => {
        const templates = target.documents?.templates;
        (templates?.() ?? Promise.resolve([])).then(
          (documentTemplates) => put({ documentTemplates }),
          () => put({ documentTemplates: [] }),
        );
      });
    // An Excel file chosen for a table may become a document too.
    if (type === "document" || (type === "table" && excelChosen))
      once("files", () => {
        const files = target.documents?.files;
        if (!files) return;
        put({ files: "checking" });
        files.available().then(
          (yes) => put({ files: yes ? "available" : "unavailable" }),
          () => put({ files: "unavailable" }),
        );
      });
    if (type === "story")
      once("stories", () => {
        target.stories?.load().then(
          (stories) => put({ stories }),
          () => put({ stories: { templates: {}, brands: {} } }),
        );
      });
    if (type === "story" || type === "document") once("designs", readDesigns);
    if (type === "whiteboard" || searching)
      once("whiteboards", () => {
        (target.whiteboards?.templates?.() ?? Promise.resolve([])).then(
          (whiteboardTemplates) => put({ whiteboardTemplates }),
          () => put({ whiteboardTemplates: [] }),
        );
      });
    if (type === "chart" || searching)
      once("charts", () => {
        (target.charts?.templates?.() ?? Promise.resolve([])).then(
          (chartTemplates) => put({ chartTemplates }),
          () => put({ chartTemplates: [] }),
        );
      });
    if (type === "table" || searching)
      once("tables", () => {
        (target.tables?.templates?.() ?? Promise.resolve([])).then(
          (tableTemplates) => put({ tableTemplates }),
          () => put({ tableTemplates: [] }),
        );
      });
  }, [target, type, searching, excelChosen, put, readDesigns]);

  const loaded = useMemo(
    () => ({ target, initial, ...parts }),
    [target, initial, parts],
  );
  return { loaded, readDesigns };
}

export function useCreateDraft({
  target,
  initial,
  returnFocus,
  searching,
  onCreated,
  onFailed,
}: {
  target: CreateTarget;
  initial: CreateDialogProps["initial"];
  returnFocus?: CreateDialogProps["returnFocus"];
  /** The search covers all types, so their templates are read too. */
  searching: boolean;
  onCreated: (result: CreateResult) => void;
  onFailed: () => void;
}) {
  const [draft, setDraft] = useState(() => initialDraft(target, initial));
  // The draft after the last key, also before React has drawn it: what Create saves.
  const latest = useRef(draft);
  const [peeked, setPeeked] = useState<Draft | null>(null);
  const [said, setSaid] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const lock = useRef(false);
  const { loaded, readDesigns } = useLoaded(
    target,
    initial,
    draft.type,
    searching,
    draft.table.data.excel !== undefined,
  );

  const change = (next: Draft, say?: string) => {
    if (lock.current) return;
    latest.current = next;
    setDraft(next);
    setPeeked(null);
    // The same words twice are only read out twice when the text differs.
    if (say) setSaid((now) => (now === say ? `${say}\u00a0` : say));
  };
  const setData = (data: ChartData, say?: string) =>
    change(
      { ...latest.current, chart: { ...latest.current.chart, data } },
      say,
    );
  const setSheet = (data: SheetData) =>
    change({ ...latest.current, table: { ...latest.current.table, data } });

  return {
    draft,
    loaded,
    /** The draft the picture draws: the option a menu shows now, else the draft itself. */
    shown: peeked ?? draft,
    missing: useMemo(() => missingThing(draft, loaded), [draft, loaded]),
    pending,
    failure,
    /** What to tell someone who cannot see the picture. */
    said,
    change,
    readDesigns,
    choose: (tile: Tile) => {
      const next = chooseTile(latest.current, tile, loaded);
      change(next.draft, next.say);
    },
    chooseType: (type: AssetType) => {
      if (type === latest.current.type) return;
      const next = { ...latest.current, type };
      change(next, describeDraft(next, loaded));
      if (!lock.current) setFailure(null);
    },
    peek: (next: Draft | null) => {
      if (!lock.current) setPeeked(next);
    },
    addRows: (text: string) =>
      latest.current.type === "table"
        ? setSheet(pastedSheet(text))
        : setData({
            from: "paste",
            ...readPasted(text),
            source: PASTED_SOURCE,
          }),
    addFile: (file: File) => {
      if (lock.current) return;
      if (latest.current.type === "document") {
        const { document } = latest.current;
        change({ ...latest.current, document: { ...document, file } });
        return;
      }
      if (latest.current.type === "table") {
        // An Excel file is not read here: the import reads it.
        if (takesExcel(loaded) && isExcelName(file.name)) {
          setSheet({ ...noSheet("file", file.name), excel: file });
          return;
        }
        const reading = noSheet("file", file.name);
        setSheet(reading);
        const put = (data: SheetData) => {
          // Another file or copied rows were chosen meanwhile.
          if (latest.current.table.data === reading) setSheet(data);
        };
        fileSheet(file).then(put, () =>
          put({ ...reading, error: "Atlas could not read this file." }),
        );
        return;
      }
      const waiting: ChartData = {
        from: "file",
        table: null,
        profile: null,
        error: "",
        source: file.name,
      };
      setData(waiting);
      void readChartFile(file).then(({ table, error }) => {
        // Another file, pasted rows or the sample were chosen meanwhile.
        if (latest.current.chart.data !== waiting) return;
        setData({
          ...waiting,
          ...(table ? readTable(table) : { table: null, profile: null, error }),
        });
      });
    },
    /** Creates the draft, once; or returns what is missing, with nothing created. */
    submit: (): Missing | null => {
      if (lock.current) return null;
      const now = latest.current;
      const missing = missingThing(now, loaded);
      if (missing) return missing;
      lock.current = true;
      setPending(true);
      setPeeked(null);
      setFailure(null);
      send(now, loaded, returnFocus).then(
        // The lock stays: the window still takes keys until React has removed it.
        onCreated,
        (reason: unknown) => {
          // Nothing was written: every field stays, and the window says why.
          lock.current = false;
          setPending(false);
          const why = reason instanceof Error ? reason.message : String(reason);
          setFailure(failureText(now, loaded, why));
          onFailed();
        },
      );
      return null;
    },
  };
}
