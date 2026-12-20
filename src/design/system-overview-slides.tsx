/**
 * DG-606: the overview's Slides block (after-overview.jpg): the first layouts as thumbnails and,
 * on the right of the title, the layout count as the link to the Slides page. The count and the
 * layouts come from the read part (`slides`); a thumbnail draws the stored design when it is
 * loaded, else the layout's sketch from the read part.
 */
import { Card, Text } from "@elabs-ai/components-ui";
import { useDesignData } from "./design-data";
import { ROLES } from "./design-fixtures";
import { themeVariables } from "./design-model";
import { StoryCover } from "./story-design-editor";
import { BlockHeader } from "./system-overview-documents-diagrams";
import { LayoutSketch } from "./system-slides-page";
import type { SystemSlides } from "./system-slides-model";

/** At most this many layouts are drawn; the page lists the rest. */
export const OVERVIEW_THUMBNAILS = 4;

export const layoutCountLabel = (count: number): string =>
  `${count} ${count === 1 ? "layout" : "layouts"}`;

export function SystemOverviewSlides({
  slides,
  href,
}: {
  slides: SystemSlides;
  /** The Slides page's address. */
  href: string;
}) {
  const { storyDesigns, themes } = useDesignData();
  const design = slides.designs[0];
  const stored = storyDesigns.find((entry) => entry.name === design?.name);
  const variables = stored
    ? themeVariables(ROLES, themes, stored.theme, "light")
    : null;
  const layouts = design?.layouts.slice(0, OVERVIEW_THUMBNAILS) ?? [];
  return (
    <Card className="gap-3 p-4" data-block="Slides">
      <BlockHeader
        title="Slides"
        link={
          slides.layoutCount > 0
            ? { label: layoutCountLabel(slides.layoutCount), href }
            : null
        }
      />
      {layouts.length === 0 ? (
        <Text className="text-caption text-muted-foreground">
          No story design in this system.
        </Text>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {layouts.map((layout) => {
            const drawn = stored?.model.layouts.some(
              (entry) => entry.name === layout.id,
            );
            return (
              <li
                key={layout.id}
                className="min-w-0"
                data-overview-layout={layout.id}
              >
                {stored && variables && drawn ? (
                  <StoryCover
                    model={{
                      ...stored.model,
                      layouts: stored.model.layouts.filter(
                        (entry) => entry.name === layout.id,
                      ),
                    }}
                    variables={variables}
                    label={layout.title}
                  />
                ) : (
                  <LayoutSketch layout={layout} />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
