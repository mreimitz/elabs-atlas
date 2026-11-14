/** A welcome and continuation surface, composed from real workspace and opened-item data. */
import { useState } from "react";
import { Button, SectionHeader } from "@elabs-ai/components-ui";
import { ArrowRight } from "lucide-react";
import type { BrowseHit, BrowseItem } from "./browser-model";
import type { BrowserCollection } from "./browser-state";
import type { WorkspaceBrowseItem } from "./browser-model";
import { BrowserResourceCard, BrowserResultsView } from "./browser-results";
import { HomeHero } from "./home-hero";
import { CreateButton } from "./create-dialog";
import {
  COLLECTION_LINKS,
  EXPLORE_TEMPLATES,
  LibraryLinks,
  RecentBand,
  RecentEmpty,
  type LibraryLink,
} from "./landing-parts";
import {
  RECENT_FILTERS,
  landingRecents,
  type RecentFilter,
} from "./landing-recents";

export function HomeLanding({
  items,
  recent,
  onOpen,
  onBrowse,
}: {
  items: BrowseItem[];
  recent: BrowseHit[];
  onOpen: (item: BrowseItem) => void;
  onBrowse: (collection: BrowserCollection) => void;
}) {
  const [kind, setKind] = useState<RecentFilter>("all");
  const [visible, setVisible] = useState(6);
  const workspace = items.filter((item) => item.source === "workspace");
  const examples = workspace.filter(
    (item) => item.source === "workspace" && item.path.startsWith("examples/"),
  );
  // Owner round 4: Recent lists the documents a person worked in — diagrams, components and
  // the examples — never a catalog entry or a template (`landing-recents.ts`).
  const opened = landingRecents(recent);
  const continued = opened[0];
  const featured =
    continued ?? (examples[0] ? { item: examples[0], match: null } : undefined);
  const remaining = opened.filter((hit) => hit.item.id !== featured?.item.id);
  const matching = landingRecents(remaining, kind);
  const shown = matching.slice(0, visible);
  // The same four collection links as hosted Home (`COLLECTION_LINKS`, DG-111 step 2).
  const browse: readonly (Omit<LibraryLink, "onClick"> & {
    id: BrowserCollection;
  })[] = COLLECTION_LINKS.map((link) => ({
    ...link,
    count:
      link.id === "catalog"
        ? items.filter((item) => item.source === "catalog").length
        : workspace.filter((item) => item.kind === link.id.slice(0, -1)).length,
  }));
  return (
    // DG-89: the landing is a drawing sheet — each band is a `hairline-rails` section, so the
    // dashed guides run down the page and a registration cross marks every seam.
    <div
      data-slot="home-landing"
      className="@container mx-auto flex w-full max-w-7xl flex-col"
    >
      <div
        data-slot="home-band"
        className="hairline-rails px-6 py-6 [--hairline-rails-top:none] sm:py-8"
      >
        {featured && featured.item.source === "workspace" ? (
          // DG-85: the welcome copy and the featured diagram, drawn live, share one hero.
          <HomeHero
            featured={featured as BrowseHit & { item: WorkspaceBrowseItem }}
            continued={Boolean(continued)}
            onOpen={onOpen}
            onBrowse={onBrowse}
          />
        ) : (
          <>
            <SectionHeader
              as="h1"
              size="lg"
              eyebrow="01 / Your workspace"
              title="Welcome to Atlas"
              description="Bring your architectures together. Pick up a story, explore a building block, or start something new."
              actions={
                <div className="flex flex-wrap gap-2">
                  <CreateButton />
                  <Button
                    variant="outline"
                    onClick={() => onBrowse("templates")}
                  >
                    {EXPLORE_TEMPLATES}
                    <ArrowRight aria-hidden="true" />
                  </Button>
                </div>
              }
            />
            {featured ? (
              <section aria-label="Explore an architecture">
                <BrowserResourceCard
                  result={featured}
                  recent={Boolean(continued)}
                  featured
                  onOpen={onOpen}
                />
              </section>
            ) : null}
          </>
        )}
      </div>
      <RecentBand
        eyebrow="02 / Recent"
        title="Recently opened"
        description="Your diagrams, components and examples, ready to return to."
        filterLabel="Filter recently opened"
        filters={RECENT_FILTERS}
        filter={kind}
        onFilter={(value) => {
          setKind(value);
          setVisible(6);
        }}
        shown={shown.length}
        total={matching.length}
        onMore={() => setVisible((value) => value + 6)}
      >
        {shown.length ? (
          <BrowserResultsView
            results={shown}
            layout="grid"
            recent
            onOpen={onOpen}
          />
        ) : (
          <RecentEmpty
            message={
              opened.length
                ? "No other items in this collection yet."
                : "Diagrams and components you open will appear here. Start with an example or a template."
            }
            action={
              <Button variant="ghost" onClick={() => onBrowse("diagrams")}>
                Explore diagrams
                <ArrowRight aria-hidden="true" />
              </Button>
            }
          />
        )}
      </RecentBand>
      <LibraryLinks
        eyebrow="03 / Library"
        title="Make room for your next idea"
        items={browse.map((collection) => ({
          ...collection,
          onClick: () => onBrowse(collection.id),
        }))}
      />
    </div>
  );
}
