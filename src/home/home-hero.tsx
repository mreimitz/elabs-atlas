/**
 * DG-85 — Home's hero, owner round 4 (2026-10-05): one drawing sheet. The featured diagram is
 * drawn live by `CompiledPreview` (read-only, its own React Flow provider, no editor stores, no
 * writes) straight on the band's paper, larger than before and fading to air toward the welcome
 * copy; its title block sits in the sheet's corner, as on a real drawing, and is the one link
 * to the diagram (the whole drawing opens it). DG-30's particles idle on it. The first visit of
 * a session reveals the hero in a short stagger; later visits are calm.
 */
import { Button } from "@elabs-ai/components-ui";
import { ArrowRight } from "lucide-react";
import { CompiledPreview } from "../interaction/component-preview";
import type {
  BrowseHit,
  BrowseItem,
  WorkspaceBrowseItem,
} from "./browser-model";
import { BrowserCover } from "./browser-cover";
import { ItemTitle } from "./browser-results";
import type { BrowserCollection } from "./browser-state";
import { CreateButton } from "./create-dialog";
import {
  HeroCover,
  HeroLoading,
  HeroSheet,
  dateLabel,
  useHeroReveal,
  type HeroCell,
} from "./landing-parts";
import { useCompiledDocument } from "./use-compiled-document";

const LABELS = {
  eyebrow: "01 / Your workspace",
  title: "Welcome to Atlas",
  description:
    "Bring your architectures together. Pick up a story, explore a building block, or start something new.",
  exploreTemplates: "Explore templates",
  continueWork: "Continue where you left off",
  exploreArchitecture: "Explore an architecture",
  loading: "Drawing the featured diagram…",
  project: "Project",
  nodes: "Nodes",
  flows: "Flows",
  opened: "Opened",
  edited: "Edited",
  workspace: "Workspace",
} as const;

/** Local Home's hero: a workspace document on the shared drawing sheet (`HeroSheet`). */
export function HomeHero({
  featured,
  continued,
  onOpen,
  onBrowse,
}: {
  featured: BrowseHit & { item: WorkspaceBrowseItem };
  continued: boolean;
  onOpen: (item: BrowseItem) => void;
  onBrowse: (collection: BrowserCollection) => void;
}) {
  const { item } = featured;
  const doc = useCompiledDocument(item);
  const reveal = useHeroReveal();
  const shape = item.index?.shape;
  const nodeCount =
    doc.status === "ready" && doc.compiled.graph
      ? doc.compiled.graph.nodes.length
      : shape
        ? shape.nodes.length +
          shape.zones.reduce((sum, zone) => sum + zone.marks.length, 0)
        : 0;
  const flowCount =
    doc.status === "ready" && doc.compiled.graph
      ? doc.compiled.graph.edges.length
      : (shape?.flows ?? 0);
  const when = continued ? featured.openedAt : item.mtime;
  const cells: HeroCell[] = [
    {
      key: "project",
      label: LABELS.project,
      value: item.folder || LABELS.workspace,
    },
  ];
  if (nodeCount)
    cells.push({ key: "nodes", label: LABELS.nodes, value: nodeCount });
  if (flowCount)
    cells.push({ key: "flows", label: LABELS.flows, value: flowCount });
  if (when)
    cells.push({
      key: "when",
      label: continued ? LABELS.opened : LABELS.edited,
      value: dateLabel(when),
    });
  return (
    <HeroSheet
      ariaLabel={continued ? LABELS.continueWork : LABELS.exploreArchitecture}
      eyebrow={LABELS.eyebrow}
      title={LABELS.title}
      description={LABELS.description}
      actions={
        <>
          <CreateButton />
          <Button variant="outline" onClick={() => onBrowse("templates")}>
            {LABELS.exploreTemplates}
            <ArrowRight aria-hidden="true" />
          </Button>
        </>
      }
      resourceId={item.id}
      drawingHidden={doc.status !== "ready"}
      drawing={
        doc.status === "ready" && doc.compiled.ok ? (
          <CompiledPreview
            compiled={doc.compiled}
            title={item.title}
            identity={`${item.id}:${item.mtime}`}
            className="h-full rounded-none bg-transparent"
            particles
          />
        ) : doc.status === "loading" ? (
          <HeroLoading label={LABELS.loading} />
        ) : (
          <HeroCover>
            <BrowserCover item={item} />
          </HeroCover>
        )
      }
      // Owner round 5: a body-size title without a tooltip; the section's name still says
      // "Continue where you left off" to assistive technology.
      plateTitle={<ItemTitle item={item} onOpen={onOpen} card dense quiet />}
      cells={cells}
      reveal={reveal}
    />
  );
}
