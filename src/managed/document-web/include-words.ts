/**
 * DG-373 (RS-33 contract 3 §3): the words a document's includes add to its reading time. The
 * contract counts the Web body's words "including included documents"; an included document's
 * words are not in its includer's text, so each resolved include's text is read as the Web view
 * reads it (the part reader, `readPart`, from memory first: the section menu reads the same
 * parts), cut to the section or part the include names (`cutIncluded`), and counted as the
 * body's own words are (`bodyWords`). An include not read yet counts nothing until it is.
 * Includes inside an included document are not followed.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  documentEmbeds,
  type DocumentReferences,
  type EmbedEntry,
} from "../document-embeds";
import { cutIncluded } from "../figures/document-include";
import { partKey, type FigurePart } from "../figures/figure-renderer";
import { peekPart, readPart } from "../figures/part-content";
import { bodyWords } from "./reading-time";

/** The includes whose text the reading time counts: resolved, with a part to read. */
export function countedIncludes(entries: readonly EmbedEntry[]): EmbedEntry[] {
  return entries.filter(
    (entry) =>
      entry.directive === "include" &&
      !entry.container &&
      entry.part !== undefined &&
      entry.written === undefined,
  );
}

/** The words `includes` add, given each part's read text (absent or null: nothing yet). */
export function includedWords(
  includes: readonly EmbedEntry[],
  textOf: (part: FigurePart) => string | null | undefined,
): number {
  let words = 0;
  for (const entry of includes) {
    const text = textOf(entry.part!);
    if (!text) continue;
    const cut =
      entry.attributes?.section || entry.attributes?.part
        ? cutIncluded(text, entry, 0)?.markdown
        : text;
    if (cut) words += bodyWords(cut);
  }
  return words;
}

/** The words the includes of `text` add, rising as their parts are read. */
export function useIncludedWords(
  text: string | null | undefined,
  references: DocumentReferences | null,
): number {
  const includes = useMemo(
    () => (text ? countedIncludes(documentEmbeds(text, references)) : []),
    [text, references],
  );
  const keys = includes.map((entry) => partKey(entry.part!)).join(" ");
  const latest = useRef(includes);
  latest.current = includes;
  const [texts, setTexts] = useState<ReadonlyMap<string, string | null>>(
    () => new Map(),
  );
  useEffect(() => {
    const controller = new AbortController();
    const found = (key: string, read: string | null) =>
      setTexts((last) => {
        if (last.get(key) === read) return last;
        const next = new Map(last);
        next.set(key, read);
        return next;
      });
    for (const entry of latest.current) {
      const part = entry.part!;
      const known = peekPart(part);
      if (known) {
        found(partKey(part), known.text);
        continue;
      }
      readPart(part, controller.signal).then(
        (content) => found(partKey(part), content.text),
        () => {},
      );
    }
    return () => controller.abort();
  }, [keys]);
  return useMemo(
    () => includedWords(includes, (part) => texts.get(partKey(part))),
    [includes, texts],
  );
}
