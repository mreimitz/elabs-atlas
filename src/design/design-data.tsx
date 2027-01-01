/**
 * DG-325: the data every Design read screen draws, behind one context so the approved DG-322
 * screens stay the screens and only their source changes. The prototype harness keeps the
 * fixtures (the default value); hosted Atlas provides what `design-source.ts` reads from the
 * Design area, its documents and the catalog's artwork.
 */
import { createContext, useContext } from "react";
import {
  ARTWORK,
  DESIGN_OWNERS,
  DOCUMENT_DESIGNS,
  PEOPLE,
  PROPOSALS,
  STORY_DESIGNS,
  THEMES,
  THEME_SUMMARIES,
  type ArtworkPiece,
  type DesignProposal,
  type DocumentDesignSummary,
  type Person,
  type StoryDesignSummary,
  type ThemeSummary,
} from "./design-fixtures";
import type {
  DesignHealthItem,
  DesignSystem,
  DesignSystemSummary,
  DesignSystemWithoutUsage,
  ShownDesignSystem,
} from "../managed/guards";
import type { DesignPackage, ThemeLayer } from "./design-model";
import {
  FIXTURE_DESIGN_SYSTEMS,
  fixtureDesignSystem,
} from "./design-system-fixtures";

/** The surfaces whose entries a design owner changes (Artwork lives inside each theme). */
export type DesignSectionKey = "themes" | "stories" | "documents";

export interface DesignData {
  /** Every theme layer, the shipped base first; resolution walks `extends` through them. */
  themes: readonly ThemeLayer[];
  themeSummaries: readonly ThemeSummary[];
  artwork: readonly ArtworkPiece[];
  storyDesigns: readonly StoryDesignSummary[];
  documentDesigns: readonly DocumentDesignSummary[];
  /**
   * Hosted only (DG-547): the published theme packages, each with the designs its version holds.
   * Absent, as in the prototype: every design stands alone.
   */
  packages?: readonly DesignPackage[];
  /**
   * Hosted only (DG-603): the document ID of every design by `section:name`. A design system's
   * pages list the designs of its package, and `unfiled` those of no package; absent, as in the
   * prototype, no list is filtered.
   */
  entryIds?: ReadonlyMap<string, string>;
  /**
   * DG-603: set when a list is drawn as a page of a design system ("Design › Corporate ›
   * Colours"). `id` is null for the designs in no system, which have no page to link to.
   */
  systemCrumb?: { label: string; id: string | null; page: string };
  /**
   * DG-603: the design systems the Design home draws, one card each (`GET /api/v1/design-systems`).
   * `systemsState` is that read's own state: the rest of the area stays up when it fails.
   */
  systems?: readonly DesignSystemSummary[];
  systemsState?: "loading" | "error" | "ready";
  /** DG-611-d: the list's workspace health checks (`DesignSystemList.health`). */
  systemsHealth?: readonly DesignHealthItem[];
  retrySystems?: () => void;
  /** DG-603: one design system's read (`GET /api/v1/design-systems/{system}`). */
  loadSystem?: (id: string, signal?: AbortSignal) => Promise<DesignSystem>;
  /**
   * DG-625: the same read without its usage counts (`?view=without-usage`). The system's page
   * draws from it and asks `loadSystem` for the counts after. Absent: one read, `loadSystem`.
   */
  loadSystemWithoutUsage?: (
    id: string,
    signal?: AbortSignal,
  ) => Promise<DesignSystemWithoutUsage>;
  /**
   * DG-603, DG-611: "New design system" (its own dialog). Absent: no such control. DG-608 (C2):
   * given the system whose page it is on, the dialog starts at a copy of that system. A method, as
   * `editSystem`: the page may hold the system before its usage is counted, which neither reads.
   */
  startNewSystem?(from?: ShownDesignSystem): void;
  /**
   * DG-603: "Edit" on a system's pages. DG-608 (C1): opens the person's draft of the system's
   * theme, starting it first when there is none.
   */
  editSystem?(system: ShownDesignSystem): void;
  /** The named design owners and what each owns, for the restricted notice. */
  owners: readonly { person: Person; scope: string }[];
  proposals: readonly DesignProposal[];
  /**
   * Hosted only: the sections the caller may change (the server's viewer hint). Absent in the
   * prototype, whose "Looking as" switch decides instead.
   */
  changes?: Readonly<Record<DesignSectionKey, boolean>>;
  /** Hosted only: the caller is an administrator (sets the defaults). */
  administrator?: boolean;
  /**
   * Starts a new draft in a section ("New draft"). The create action shows only when this is
   * given; the prototype's is the approved DG-322 mock, whose buttons start nothing.
   */
  createDraft?: (section: DesignSectionKey) => void;
  /**
   * Hosted only (DG-327): starts a brand-new theme ("New theme" on the Themes page). Absent: no
   * such control, as in the prototype.
   */
  createTheme?: () => void;
  /** Starts an independent document design in Personal. */
  createDocumentDesign?: () => void;
  /** DG-548: starts an empty story design in Personal. */
  createStoryDesign?: () => void;
  /**
   * DG-328: the theme whose draft "New draft" on Design › Artwork opens (artwork is edited in a
   * theme draft). Absent: no such control, as in hosted Atlas until its draft page exists.
   */
  artworkDraftTheme?: string;
  /**
   * Hosted only (DG-326): whether a draft can start in a section. A draft starts from a published
   * version, so a section with nothing published has none, and artwork has no drafts at all: the
   * control is absent rather than a dead end. Absent: everywhere, as in the prototype.
   */
  draftable?: (where: DesignSectionKey | "artwork") => boolean;
  /** Hosted only (DG-326): opens a proposal in Reviews. Absent: the prototype's fixture routes. */
  reviewProposal?: (proposalId: string) => void;
  /** Hosted only (DG-326): the waiting proposals did not load; the rest of the area did. */
  proposalsFailed?: boolean;
  retryProposals?: () => void;
  /** Hosted only: makes an entry the default of its kind; resolves once the server agreed. */
  setDefault?: (section: DesignSectionKey, name: string) => Promise<void>;
  /**
   * The conflict state's publisher, per section: who published the version a draft ran into, as
   * the conflict answer names them. The prototype names its fixture colleagues. Hosted Atlas has
   * no conflict answer until proposing lands (DG-327, DG-328), and its editors never enter the
   * conflict state before then; a conflict without a publisher names no one.
   */
  conflictBy?: Readonly<Partial<Record<DesignSectionKey, Person>>>;
}

/** The DG-322 fixtures: the prototype harness and the dev route draw these. */
export const FIXTURE_DESIGN_DATA: DesignData = {
  themes: THEMES,
  systems: FIXTURE_DESIGN_SYSTEMS.systems,
  loadSystem: async (id) => {
    const found = fixtureDesignSystem(id);
    if (!found) throw new Error("not found");
    return found;
  },
  startNewSystem: () => {},
  editSystem: () => {},
  themeSummaries: THEME_SUMMARIES,
  artwork: ARTWORK,
  storyDesigns: STORY_DESIGNS,
  documentDesigns: DOCUMENT_DESIGNS,
  owners: DESIGN_OWNERS,
  proposals: PROPOSALS,
  conflictBy: {
    themes: PEOPLE.dana,
    stories: PEOPLE.sam,
    documents: PEOPLE.dana,
  },
  createDraft: () => {},
  artworkDraftTheme: "corporate",
};

const DataContext = createContext<DesignData>(FIXTURE_DESIGN_DATA);

export const DesignDataProvider = DataContext.Provider;

export function useDesignData(): DesignData {
  return useContext(DataContext);
}

/** The label of a theme by name, its name when no layer carries it. */
export function themeLabelIn(
  themes: readonly ThemeLayer[],
  name: string,
): string {
  return themes.find((theme) => theme.name === name)?.label ?? name;
}
