/**
 * DG-329: what the design pickers draw and name, in their own chunk because a story cover draws
 * with the story design editor's stage: a design's thumbnail under its own theme, and the people
 * to ask about designs, each with their avatar.
 */
import { ROLES } from "./design-fixtures";
import type { DesignData } from "./design-data";
import { themeVariables } from "./design-model";
import { DocumentThumbnail } from "./document-look";
import type { DocumentLook } from "./design-fixtures";
import { designOwnerLine, PersonLine } from "./design-shared";
import { StoryCover } from "./story-design-editor";
import { PageThumbnail } from "./theme-preview";

/** The cover of the story design or document design `name`; nothing when it is not listed. */
export function DesignThumbnail({
  section,
  name,
  data,
  label,
}: {
  section: "story" | "document";
  name: string;
  data: DesignData;
  /** What the picture says it is. Empty when the design's name stands beside it. */
  label: string;
}) {
  if (section === "story") {
    const design = data.storyDesigns.find((entry) => entry.name === name);
    if (!design) return null;
    return (
      <StoryCover
        model={design.model}
        variables={themeVariables(ROLES, data.themes, design.theme, "light")}
        label={label}
      />
    );
  }
  const design = data.documentDesigns.find((entry) => entry.name === name);
  if (!design) return null;
  const variables = themeVariables(ROLES, data.themes, design.theme, "light");
  return design.look ? (
    <span
      className="block"
      role={label ? "img" : undefined}
      aria-label={label || undefined}
    >
      <DocumentThumbnail look={design.look} variables={variables} />
    </span>
  ) : (
    <span
      className="block"
      role={label ? "img" : undefined}
      aria-label={label || undefined}
    >
      <PageThumbnail variables={variables} />
    </span>
  );
}

/** One published version's pages under the design's theme, for Properties' compare. */
export function DocumentLookThumbnail({
  data,
  theme,
  look,
  label,
}: {
  data: DesignData;
  theme: string;
  look: DocumentLook;
  label: string;
}) {
  return (
    <span className="block" role="img" aria-label={label}>
      <DocumentThumbnail
        look={look}
        variables={themeVariables(ROLES, data.themes, theme, "light")}
      />
    </span>
  );
}

/** The people who manage designs, for a reader who cannot read one. */
export function DesignOwners({ data }: { data: DesignData }) {
  const owners = data.owners.slice(0, 3);
  if (owners.length === 0) return null;
  return (
    <ul className="mt-1 flex flex-col gap-1.5" data-slot="design-owners">
      {owners.map(({ person, scope }) => (
        <li key={person.id} className="flex min-w-0">
          <PersonLine
            person={person}
            detail={scope}
            place="owner"
            line={designOwnerLine(scope)}
          />
        </li>
      ))}
    </ul>
  );
}
