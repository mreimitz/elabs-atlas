/**
 * DG-542: one whiteboard export, the page the render service photographs or prints
 * (server/managed/whiteboard-exports.mjs writes its address). It reads exactly the revision or
 * the publication its address names, which is all the job's render grant opens, and draws:
 *
 * - PNG: one sheet `[data-render-page="0"]` of the address's pixel size, the box filling it;
 * - PDF: one A4 landscape sheet per frame or step, in the address's order, with a 10 mm margin,
 *   the page's title above the picture and a step's caption below it.
 *
 * Placed content and the board's pictures stand as neutral placeholders (`BoardExportPicture`).
 * The service waits for the render signal (`render-signal.ts`).
 */
import { useEffect, useState } from "react";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import type { ManagedClient } from "../../managed/client";
import { managedClient } from "../../managed/store";
import type { BoardExportAddress } from "../../routes/use-hash";
import {
  exportPageBox,
  exportPageOfToken,
} from "../../spec/whiteboard-export.mjs";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import {
  clearRenderState,
  renderErrorCode,
  setRenderState,
} from "../../story-player/print/render-signal";
import { appThemes, themeName } from "../../themes/app-theme";
import { pickLabel } from "../pick-label";
import { sceneOfText, type Scene } from "../scene";
import { stepName } from "../walkthrough";
import { BoardExportPicture } from "./board-export-picture";

type ExportClient = Pick<
  ManagedClient,
  "getRevision" | "getPublicationSnapshot"
>;

/** One PDF page: what it shows and the words around it. */
export interface BoardExportSheet {
  readonly key: string;
  readonly box: Rect;
  readonly title: string;
  readonly caption: string;
}

/** Why a page cannot be drawn, as `renderError` reports it (a code, never content). */
class ExportPageError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** The board text of the version the address names. */
async function boardText(
  client: ExportClient,
  { id, revision, publication }: BoardExportAddress,
  signal: AbortSignal,
): Promise<string> {
  if (revision !== undefined)
    return (await client.getRevision(id, revision, signal)).yaml;
  return (await client.getPublicationSnapshot(publication!, signal)).snapshot
    .root.yaml;
}

/** The PDF pages `tokens` name on the board `scene` draws; a token that names nothing throws. */
export function boardExportSheets(
  scene: Scene,
  tokens: readonly string[],
): BoardExportSheet[] {
  const board = scene.board;
  if (!board) throw new ExportPageError("not-a-board");
  return tokens.map((token) => {
    const page = exportPageOfToken(board, token);
    const box = page && exportPageBox(board, page);
    if (!page || !box) throw new ExportPageError("target-missing");
    if (page.type === "frame")
      return {
        key: token,
        box,
        title: pickLabel(board, [page.id]),
        caption: "",
      };
    const step = board.steps.find((entry) => entry.id === page.id)!;
    return {
      key: token,
      box,
      title: stepName(board, step),
      caption: step.caption,
    };
  });
}

/** A4 landscape with no printer margin: each sheet carries its own 10 mm. */
const PDF_CSS =
  "@page { size: 297mm 210mm; margin: 0 } html, body { margin: 0; background: transparent }";

function PdfSheets({
  scene,
  sheets,
}: {
  readonly scene: Scene;
  readonly sheets: readonly BoardExportSheet[];
}) {
  return (
    <>
      <style>{PDF_CSS}</style>
      {sheets.map((sheet, at) => (
        <section
          key={`${sheet.key}-${at}`}
          data-slot="board-export-sheet"
          className="flex flex-col gap-[4mm] overflow-hidden bg-background text-foreground"
          style={{
            width: "297mm",
            height: "210mm",
            padding: "10mm",
            boxSizing: "border-box",
            breakAfter: at < sheets.length - 1 ? "page" : "auto",
          }}
        >
          <h1 className="text-xl font-semibold">{sheet.title}</h1>
          <BoardExportPicture
            scene={scene}
            box={sheet.box}
            className="block min-h-0 w-full flex-1 bg-canvas"
          />
          {sheet.caption ? (
            <p className="text-sm text-muted-foreground">{sheet.caption}</p>
          ) : null}
        </section>
      ))}
    </>
  );
}

type Load =
  | { kind: "loading" }
  | { kind: "ready"; scene: Scene; sheets: readonly BoardExportSheet[] }
  | { kind: "failed"; code: string };

export function BoardExportRoute({
  address,
  client = managedClient(),
}: {
  readonly address: BoardExportAddress;
  readonly client?: ExportClient;
}) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  // The theme is set on this box alone: nothing outside it is drawn.
  const [box, setBox] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    setRenderState("loading");
    void (async () => {
      try {
        const read = sceneOfText(
          await boardText(client, address, abort.signal),
        );
        if (abort.signal.aborted) return;
        if (!read.ok) throw new ExportPageError("not-a-board");
        const sheets =
          address.format === "pdf"
            ? boardExportSheets(read.scene, address.pages)
            : [];
        document.title = read.scene.title;
        setLoad({ kind: "ready", scene: read.scene, sheets });
      } catch (error) {
        if (abort.signal.aborted) return;
        const code =
          error instanceof ExportPageError
            ? error.code
            : renderErrorCode(error);
        setRenderState("failed", code);
        setLoad({ kind: "failed", code });
      }
    })();
    return () => {
      abort.abort();
      clearRenderState();
    };
    // The route is keyed by its address, and the client is one for the page's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ready once the sheets are drawn in their theme and the fonts have arrived.
  useEffect(() => {
    if (load.kind !== "ready" || !box) return;
    let gone = false;
    void (async () => {
      await document.fonts?.ready;
      await new Promise((done) => requestAnimationFrame(() => done(null)));
      await new Promise((done) => requestAnimationFrame(() => done(null)));
      if (!gone) setRenderState("ready");
    })();
    return () => {
      gone = true;
    };
  }, [load, box]);

  return (
    <main data-slot="board-export" data-state={load.kind}>
      <div ref={setBox} className="text-foreground">
        {box && load.kind === "ready" ? (
          <ThemeProvider
            themes={appThemes}
            defaultTheme={themeName(address.theme)}
            storageKey={null}
            attributeTarget={box}
          >
            {address.format === "png" ? (
              <div
                data-render-page="0"
                data-scene="board"
                data-render-kind="slide"
                className="bg-canvas"
                style={{ width: address.width, height: address.height }}
              >
                <BoardExportPicture
                  scene={load.scene}
                  box={address.box}
                  className="block size-full"
                />
              </div>
            ) : (
              <PdfSheets scene={load.scene} sheets={load.sheets} />
            )}
          </ThemeProvider>
        ) : null}
      </div>
    </main>
  );
}
