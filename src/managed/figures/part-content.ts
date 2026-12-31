/**
 * DG-138 step 7: what a document's cards read of a part. The element card needs the part's
 * compiled elements, an included documentation the part's `documentation`, and an override's
 * "then and now" the part's authored diagram (the source text an override replaces,
 * `overrideSourceText`); DG-142's included document needs the part's own `text`. All of them come from one read of the part's snapshot through the figures'
 * loader (`offscreen-figure.tsx` `loadFigureSource`: the publication's snapshot when
 * `publicationId` is set, else the revision's, authorized as they are). The reading code is
 * loaded lazily (`part-content-load.ts`), so the preview's first load stays small; a part is read
 * once (concurrent reads share one request) and the last `PART_CONTENT_LIMIT` parts are kept.
 * A card reads its part when it nears the viewport, as a figure does.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Node } from "../../compat/flow";
import type { ArchDiagram } from "../../spec/dialect/types";
import type { ConvertedChart } from "../guards";
import { partKey, type FigurePart } from "./figure-renderer";
import { startNear, useFigureDisplay } from "./figure-display";

export interface PartContent {
  /**
   * DG-142: the part's own text as stored (the snapshot's root text; a Markdown document's
   * Markdown); null when the snapshot holds none.
   */
  readonly text: string | null;
  /** DG-557: the converted charts of `text`, when the part's snapshot lists them. */
  readonly convertedCharts?: ConvertedChart[];
  /** The part's diagram as authored; null when its text does not read as one. */
  readonly diagram: ArchDiagram | null;
  /** The part's documentation Markdown ("" when it has none); null when it cannot be read. */
  readonly documentation: string | null;
  /** The compiled element with this id (a dot-qualified id names one inside a component). */
  element(id: string): Node | undefined;
  /**
   * DG-141: the element as a customer may see it: compiled from the part with its internal
   * elements left out (`customerSource`), so an internal element is undefined.
   */
  customerElement?(id: string): Node | undefined;
}

export interface PartReader {
  /** The part's content: from memory, from a read in flight, or read now. */
  read(part: FigurePart, signal?: AbortSignal): Promise<PartContent>;
  /** The part's content from memory, without any work. */
  peek(part: FigurePart): PartContent | undefined;
}

export const PART_CONTENT_LIMIT = 16;

function abortError(): DOMException {
  return new DOMException("The read was cancelled.", "AbortError");
}

/** `promise`, or an AbortError as soon as `signal` aborts (the shared read goes on). */
function until<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(abortError());
    signal.addEventListener("abort", stop, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(error);
      },
    );
  });
}

export function createPartReader(
  load: (part: FigurePart, signal: AbortSignal) => Promise<PartContent>,
  limit = PART_CONTENT_LIMIT,
): PartReader {
  const memory = new Map<string, PartContent>();
  const flights = new Map<string, Promise<PartContent>>();
  const remember = (key: string, content: PartContent) => {
    memory.delete(key);
    memory.set(key, content);
    for (const oldest of memory.keys()) {
      if (memory.size <= limit) break;
      memory.delete(oldest);
    }
  };
  return {
    peek(part) {
      const key = partKey(part);
      const content = memory.get(key);
      if (content) remember(key, content);
      return content;
    },
    read(part, signal) {
      const key = partKey(part);
      const known = memory.get(key);
      if (known) {
        remember(key, known);
        return Promise.resolve(known);
      }
      let flight = flights.get(key);
      if (!flight) {
        // Shared by every card of this part, so no one card's signal cancels it.
        flight = load(part, new AbortController().signal).then(
          (content) => {
            flights.delete(key);
            remember(key, content);
            return content;
          },
          (error: unknown) => {
            flights.delete(key);
            throw error;
          },
        );
        flights.set(key, flight);
      }
      return signal ? until(flight, signal) : flight;
    },
  };
}

let reader: PartReader | null = null;

function currentReader(): PartReader {
  reader ??= createPartReader(async (part, signal) =>
    (await import("./part-content-load")).readPartContent(part, signal),
  );
  return reader;
}

/** Test seam: replaces the reader (null: the default one, made on first use); returns the old. */
export function replacePartReader(next: PartReader | null): PartReader | null {
  const previous = reader;
  reader = next;
  return previous;
}

/**
 * DG-248: the content of `part` from memory, or read now without waiting for the viewport (the
 * section menu needs an included document's chapters before the include is drawn).
 */
export function readPart(
  part: FigurePart,
  signal?: AbortSignal,
): Promise<PartContent> {
  return currentReader().read(part, signal);
}

/** DG-248: the content of `part` from memory, without any work. */
export function peekPart(part: FigurePart): PartContent | undefined {
  return currentReader().peek(part);
}

export type PartContentState =
  | { status: "waiting" }
  | { status: "loading" }
  | { status: "ready"; content: PartContent }
  | { status: "failed" };

function known(part: FigurePart | null): PartContentState {
  const content = part ? currentReader().peek(part) : undefined;
  return content ? { status: "ready", content } : { status: "waiting" };
}

/**
 * The content of `part` (null: none), read once `target` nears the viewport; from memory at
 * once when it was read before.
 */
export function usePartContent(
  part: FigurePart | null,
  target: RefObject<Element | null>,
): PartContentState {
  const key = part ? partKey(part) : null;
  const { eager, track } = useFigureDisplay();
  const [state, setState] = useState<{
    key: string | null;
    value: PartContentState;
  }>(() => ({ key, value: known(part) }));
  const latest = useRef(part);
  latest.current = part;
  useEffect(() => {
    const wanted = latest.current;
    const element = target.current;
    if (key === null || !wanted || !element) return;
    const cached = currentReader().peek(wanted);
    if (cached) {
      setState((previous) =>
        previous.key === key && previous.value.status === "ready"
          ? previous
          : { key, value: { status: "ready", content: cached } },
      );
      return;
    }
    const controller = new AbortController();
    const stop = startNear(
      element,
      () => {
        setState({ key, value: { status: "loading" } });
        const work = currentReader().read(wanted, controller.signal);
        track?.(work);
        work.then(
          (content) => setState({ key, value: { status: "ready", content } }),
          () => {
            if (!controller.signal.aborted)
              setState({ key, value: { status: "failed" } });
          },
        );
      },
      eager,
    );
    return () => {
      stop();
      controller.abort();
    };
  }, [key, target, eager, track]);
  return state.key === key ? state.value : known(part);
}
