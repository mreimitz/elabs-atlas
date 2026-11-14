/**
 * DG-145 step 5: the side panel's image section, drawn from the pure model (`image-inspector.ts`).
 * It reuses the embed section's layout (heading and text classes). An attached image offers
 * "Promote to Image asset" (not in a read-only editor); an Image asset reference shows its title
 * and an "Open" link, or only "restricted". The title and alt text are drawn as text.
 */
import { Button } from "@elabs-ai/components-ui";
import type { ImageSection } from "./image-inspector";
import { PROMOTE_LABELS } from "./image-promote";

const L = PROMOTE_LABELS;

export function ImageInspectorView({
  section,
  onPromote,
}: {
  section: ImageSection;
  /** Opens the promote dialog; only called for an attached image in a writable editor. */
  onPromote: () => void;
}) {
  return (
    <section
      aria-label={L.heading}
      data-slot="document-image-inspector"
      className="flex flex-col gap-3"
    >
      <h2 className="text-body font-medium">{L.heading}</h2>
      {section.kind === "attached" ? (
        <>
          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-body">
            <dt className="text-muted-foreground">{L.alt}</dt>
            <dd className="m-0 min-w-0 break-words">{section.alt}</dd>
          </dl>
          {section.canPromote ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="self-start"
              onClick={onPromote}
            >
              {L.action}
            </Button>
          ) : null}
        </>
      ) : section.restricted ? (
        <p className="text-body text-muted-foreground">{L.restricted}</p>
      ) : (
        <>
          <p className="m-0 min-w-0 text-body break-words">
            {section.title ??
              (section.state === "over-budget" ? L.overBudget : L.unresolved)}
          </p>
          {section.route ? (
            <Button
              asChild
              variant="link"
              size="sm"
              className="self-start px-0"
            >
              <a href={section.route}>{L.open}</a>
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}
