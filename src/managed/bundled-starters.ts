/**
 * DG-103 — the starters hosted mode offers in New diagram: the release's starter files
 * (`workspace/starters/` and the organization pack's, `release-starters.ts`), listed by the same code as the local Create dialog (`listStarters`) and turned into a
 * document by the same `buildText`. Templates are not here: hosted templates are documents in the
 * Templates folder, which Create reads separately (`create-target.ts`, DG-200).
 */
import { buildText, listStarters, type StarterEntry } from "../home/starters";
import { IMPLEMENTED_KINDS, type DiagramKind } from "../spec/dialect/types";
import { declaredVersion } from "./editing/managed-editing";

import { RELEASE_STARTER_SOURCES } from "./release-starters";

// DG-348: the base starters with the active organization pack's layered over them.
const SOURCES = RELEASE_STARTER_SOURCES.map(({ path, text }) => ({
  path,
  text,
}));

/** The release's starter files, as the Create dialog's "Start from" reads them. */
export function managedStarterSources(): { path: string; text: string }[] {
  return SOURCES;
}

export function managedStarters(): {
  kind: DiagramKind;
  entries: StarterEntry[];
}[] {
  return IMPLEMENTED_KINDS.map((kind) => ({
    kind,
    entries: listStarters(kind, SOURCES).filter(
      (entry) => entry.origin === "starter" && !entry.unreadable,
    ),
  }));
}

export function starterDocument(
  entry: StarterEntry,
  kind: DiagramKind,
  title: string,
): { yaml: string; schemaVersion: string } {
  const yaml = buildText({
    kind,
    role: "diagram",
    name: title,
    description: "",
    starterText: entry.text,
  });
  return { yaml, schemaVersion: declaredVersion(yaml) ?? "1" };
}
