/**
 * DG-283: every word the shared link layer shows (link card, Preview and Open, the Preview
 * modal). One object, so the surfaces that use the layer read the same words.
 */
export const LINK_LABELS = {
  /** The card's quiet buttons. */
  preview: "Preview",
  open: "Open",
  /** Accessible names of the buttons, naming the link they act on. */
  previewOf: (name: string) => `Preview ${name}`,
  openOf: (name: string) => `Open ${name}`,
  /** The card around the link's details, for assistive technology. */
  card: (name: string) => `Link details: ${name}`,
  /** One card for a missing and an unreadable Atlas target (neither existence nor type leaks). */
  atlas: "Atlas",
  unavailableTitle: "Not available",
  unavailableDescription:
    "This item does not exist or you do not have access to it.",
  /** An Atlas page that is no asset (Home, Settings, …). */
  page: "Atlas page",
  pages: {
    home: "Home",
    settings: "Settings",
    catalog: "Catalog",
    projects: "Projects",
    design: "Design",
    reviews: "Reviews",
    "reviews-and-trash": "Reviews & Trash",
    "how-to-build": "How to build",
    review: "Review",
    "folder-review": "Folder review",
    publication: "Published version",
    block: "Document block",
    trash: "Trash",
    workspace: "Workspace",
    present: "Presentation",
    dev: "Gallery",
  },
  /** The Preview modal. */
  previewTitle: "Preview",
  openInNewTab: "Open in new browser tab",
  framingRefused: "This site does not allow previews inside Atlas.",
  framingTimedOut: "This page did not load in the preview.",
  frameTitle: (domain: string) => `Preview of ${domain}`,
  noPreview: "This item has no preview. Open it to see it.",
  previewLoading: "Loading the preview…",
  previewFailed: "The preview could not be loaded.",
  /** The read-only preview's region name (`RevisionPreview`). */
  previewRegion: (title: string) => `Preview of ${title}`,
} as const;
