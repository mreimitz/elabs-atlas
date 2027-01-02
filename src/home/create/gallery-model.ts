/**
 * DG-580: what the Create window's gallery shows for each type, and the one search over all of
 * them. Pure: the window hands in what it has read, and a tile says what choosing it means.
 */
import {
  FORM_NAMES,
  formFit,
  type TableProfile,
} from "../../chart/chart-create-model.mjs";
import { FORM_CAPTIONS } from "../../chart/form-captions";
import { KIND_BEST_FOR, KIND_LABELS } from "../../chrome/kind-chrome";
import {
  BLANK_CHOICE,
  DOCUMENT_KIND_CHOICES,
  type DocumentTemplate,
} from "../../managed/document-kinds";
import {
  STORY_STARTERS,
  type StoryStarterId,
} from "../../managed/story-starters";
import { CHART_QUESTIONS } from "../../spec/chart-schema.mjs";
import { IMPLEMENTED_KINDS, type DiagramKind } from "../../spec/dialect/types";
import {
  templateStartId,
  whiteboardStarts,
} from "../../whiteboard/create-start";
import { BLANK_STARTER, type StarterEntry } from "../starters";
import { OFFERED_CHART_FORMS } from "./chart-forms";
import {
  CREATE_LABELS,
  DOCUMENT_LINES,
  STORY_LINES,
  TYPE_LABELS,
  WHITEBOARD_LINES,
  TABLE_START_LABELS,
} from "./labels";
import { SHEET_START } from "./table-draft";
import { BLANK_TABLE, TABLE_TEMPLATES } from "../../spec/table-templates.mjs";
import type { AssetType } from "./types";

export interface Tile {
  /** One choice, wherever its tile stands: `<type>:<id>`, or `diagram:<kind>/<startId>`. */
  key: string;
  type: AssetType;
  id: string;
  label: string;
  line: string | null;
  /** Why it cannot be chosen now; the tile stays, dimmed. */
  refusal: string | null;
  /** A search hit on a diagram's start chooses the kind and this start together. */
  startId?: string;
  template?: DocumentTemplate;
}

export interface TileGroup {
  id: string;
  label: string | null;
  /** Two tiles a row, also where the others stand three across (DG-587). */
  wide?: boolean;
  tiles: Tile[];
}

export interface GalleryData {
  types: readonly AssetType[];
  /** DG-592: a spreadsheet may be an Excel file too. */
  excel?: boolean;
  /** The starts of each diagram kind, as `listStarters` gives them. */
  starts: Readonly<Partial<Record<DiagramKind, readonly StarterEntry[]>>>;
  whiteboardTemplates: readonly DocumentTemplate[];
  chartTemplates: readonly DocumentTemplate[];
  tableTemplates: readonly DocumentTemplate[];
  /** The person's own chart data, once added. */
  profile: TableProfile | null;
  storyRefusal(id: StoryStarterId): string | null;
}

const tile = (
  type: AssetType,
  id: string,
  label: string,
  line: string | null,
  more: Partial<Tile> = {},
): Tile => ({
  key: `${type}:${id}`,
  type,
  id,
  label,
  line,
  refusal: null,
  ...more,
});

const templateGroup = (
  type: AssetType,
  templates: readonly DocumentTemplate[],
): TileGroup => ({
  id: "templates",
  label: CREATE_LABELS.templates,
  tiles: templates.map((template) =>
    tile(type, templateStartId(template.id), template.title, null, {
      template,
    }),
  ),
});

type ChartForm = (typeof OFFERED_CHART_FORMS)[number];
const formTile = (form: ChartForm) => tile("chart", form.id, form.label, null);

const GROUPS: Record<AssetType, (data: GalleryData) => TileGroup[]> = {
  diagram: () => [
    {
      id: "kinds",
      label: null,
      tiles: IMPLEMENTED_KINDS.map((kind) =>
        tile("diagram", kind, KIND_LABELS[kind], KIND_BEST_FOR[kind]),
      ),
    },
  ],
  document: () => [
    {
      id: "kinds",
      label: null,
      tiles: [
        BLANK_CHOICE,
        ...DOCUMENT_KIND_CHOICES.filter((choice) => choice !== BLANK_CHOICE),
      ].map((choice) =>
        tile("document", choice.id, choice.label, DOCUMENT_LINES[choice.id]),
      ),
    },
  ],
  story: (data) => [
    {
      id: "starters",
      label: null,
      tiles: STORY_STARTERS.map(({ id, label }) => {
        const refusal = data.storyRefusal(id);
        return tile("story", id, label, refusal ?? STORY_LINES[id], {
          refusal,
        });
      }),
    },
  ],
  whiteboard: (data) => [
    {
      id: "starters",
      label: null,
      tiles: whiteboardStarts([]).map(({ id, label }) =>
        tile("whiteboard", id, label, WHITEBOARD_LINES[id] ?? null),
      ),
    },
    templateGroup("whiteboard", data.whiteboardTemplates),
  ],
  chart: ({ profile, chartTemplates }) => [
    {
      id: "fits",
      label: CREATE_LABELS.fits,
      tiles: profile
        ? OFFERED_CHART_FORMS.filter(
            (form) => formFit(form.id, profile).fits === true,
          ).map(formTile)
        : [],
    },
    ...CHART_QUESTIONS.map((question) => ({
      id: question.id,
      label: question.label,
      tiles: OFFERED_CHART_FORMS.filter((form) =>
        form.questions.includes(question.id),
      ).map(formTile),
    })),
    templateGroup("chart", chartTemplates),
  ],
  table: ({ tableTemplates, excel }) => {
    const starts = (several: boolean) =>
      TABLE_TEMPLATES.filter(({ tables }) => tables.length > 1 === several).map(
        ({ id, name, line }) => tile("table", id, name, line),
      );
    return [
      {
        id: "starters",
        label: null,
        wide: true,
        tiles: [
          tile("table", BLANK_TABLE.id, BLANK_TABLE.name, BLANK_TABLE.line),
          tile(
            "table",
            SHEET_START,
            TABLE_START_LABELS.sheet,
            excel
              ? TABLE_START_LABELS.sheetLineExcel
              : TABLE_START_LABELS.sheetLine,
          ),
        ],
      },
      { id: "one", label: TABLE_START_LABELS.one, tiles: starts(false) },
      { id: "several", label: TABLE_START_LABELS.several, tiles: starts(true) },
      {
        ...templateGroup("table", tableTemplates),
        label: TABLE_START_LABELS.yours,
      },
    ];
  },
};

/** The gallery of `type`, in reading order; a group without tiles is left out. */
export function galleryGroups(type: AssetType, data: GalleryData): TileGroup[] {
  if (!data.types.includes(type)) return [];
  return GROUPS[type](data).filter((group) => group.tiles.length > 0);
}

const plain = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

const questionLabels = new Map<string, string>(
  CHART_QUESTIONS.map((question) => [question.id, question.label]),
);
const chartForms = new Map<string, ChartForm>(
  OFFERED_CHART_FORMS.map((form) => [form.id, form]),
);

/** A chart form's other common names, and what else is said about it. */
function chartWords(id: string): { names: readonly string[]; texts: string[] } {
  const form = chartForms.get(id);
  if (!form) return { names: [], texts: [] };
  return {
    names: FORM_NAMES[id] ?? [],
    texts: [
      FORM_CAPTIONS[id] ?? "",
      form.asks ?? "",
      ...form.questions.map((question) => questionLabels.get(question) ?? ""),
    ],
  };
}

/** 0 the exact name, 1 starts with it, 2 contains it, 3 a line or question; null for no match. */
function rank(needle: string, hit: Tile): number | null {
  const label = plain(hit.label);
  const { names, texts } =
    hit.type === "chart" ? chartWords(hit.id) : { names: [], texts: [] };
  // Another common name, written in full, is as good as the name itself: "bridge", "sankey".
  if (label === needle || names.includes(needle)) return 0;
  if (label.startsWith(needle)) return 1;
  if (label.includes(needle)) return 2;
  const said = [hit.line ?? "", ...names, ...texts];
  return said.some((text) => plain(text).includes(needle)) ? 3 : null;
}

/** Every tile search can find for a type, each choice once. */
function searchable(type: AssetType, data: GalleryData): Tile[] {
  const once = new Map<string, Tile>();
  for (const group of galleryGroups(type, data))
    for (const entry of group.tiles)
      if (!once.has(entry.key)) once.set(entry.key, entry);
  if (type === "diagram")
    for (const kind of IMPLEMENTED_KINDS)
      for (const start of data.starts[kind] ?? []) {
        if (start.id === BLANK_STARTER || start.unreadable) continue;
        const key = `diagram:${kind}/${start.id}`;
        once.set(
          key,
          tile("diagram", kind, start.label, KIND_LABELS[kind], {
            key,
            startId: start.id,
          }),
        );
      }
  return [...once.values()];
}

/** The tiles that match, grouped by type: the best match first, and its type first. */
export function searchGallery(query: string, data: GalleryData): TileGroup[] {
  const needle = plain(query);
  if (needle === "") return [];
  return data.types
    .map((type) => ({
      type,
      hits: searchable(type, data)
        .flatMap((entry) => {
          const at = rank(needle, entry);
          return at === null ? [] : [{ at, entry }];
        })
        .sort((a, b) => a.at - b.at),
    }))
    .filter(({ hits }) => hits.length > 0)
    .sort((a, b) => a.hits[0]!.at - b.hits[0]!.at)
    .map(({ type, hits }) => ({
      id: type,
      label: TYPE_LABELS[type],
      tiles: hits.map(({ entry }) => entry),
    }));
}
