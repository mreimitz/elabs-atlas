/**
 * DG-196: the Type step. One search over the charts and the recipes; category chips that narrow
 * the charts (none chosen: every chart); the charts as cards with their one-line "when to use";
 * the recipes as a second row of cards.
 */
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Label,
  Text,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { Search } from "lucide-react";
import {
  CHART_CATEGORIES,
  CHART_CHOICES,
  CHART_RECIPES,
  type ChartCategoryId,
  type ChartChoice,
  type ChartRecipe,
} from "../../blocks/chart-catalog";
import { CHART_EDITOR_LABELS as L } from "./labels";
import type { Draft } from "./model";

const CARD_CLASS =
  "h-auto min-h-control-sm w-full flex-col items-start justify-start gap-0.5 whitespace-normal py-2 text-left";

const matches = (q: string, ...texts: string[]) =>
  texts.some((text) => text.toLowerCase().includes(q));

export function TypeStep({
  id,
  draft,
  search,
  onSearch,
  category,
  onCategory,
  onPick,
  onRecipe,
}: {
  id: string;
  draft: Draft;
  search: string;
  onSearch: (search: string) => void;
  category: ChartCategoryId | null;
  onCategory: (category: ChartCategoryId | null) => void;
  onPick: (choice: ChartChoice) => void;
  onRecipe: (recipe: ChartRecipe) => void;
}) {
  const q = search.trim().toLowerCase();
  const charts = CHART_CHOICES.filter((c) =>
    q
      ? matches(q, c.label, c.hint, c.when)
      : category
        ? c.categories.includes(category)
        : true,
  );
  const recipes = CHART_RECIPES.filter((r) =>
    q ? matches(q, r.label, r.hint) : true,
  );
  return (
    <div className="flex flex-col gap-4" data-slot="atlas-chart-editor-type">
      <InputGroup>
        <InputGroupAddon>
          <Search aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          id={`${id}-search`}
          aria-label={L.search}
          placeholder={L.search}
          value={search}
          onChange={(e) => onSearch(e.currentTarget.value)}
        />
      </InputGroup>
      <div className="flex flex-col gap-2">
        <Label asChild>
          <span>{L.stepCategory}</span>
        </Label>
        {/* A click on the chosen chip shows every chart again; any click clears the search. */}
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={category ?? ""}
          aria-label={L.stepCategory}
          className="flex-wrap justify-start"
          onValueChange={(next) =>
            onCategory(next ? (next as ChartCategoryId) : null)
          }
        >
          {CHART_CATEGORIES.map((c) => (
            <ToggleGroupItem
              key={c.id}
              value={c.id}
              data-category={c.id}
              title={c.hint}
              onClick={() => onSearch("")}
            >
              {c.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-col gap-2">
        <Label asChild>
          <span>{L.stepChart}</span>
        </Label>
        {/* Each click picks its chart, the selected one again included (it drops a recipe). */}
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={draft.choice ?? ""}
          aria-label={L.stepChart}
          className="grid grid-cols-1 gap-2 lg:grid-cols-2"
        >
          {charts.map((c) => (
            <ToggleGroupItem
              key={c.id}
              value={c.id}
              data-chart={c.id}
              onClick={() => onPick(c)}
              className={CARD_CLASS}
            >
              <span className="font-medium">{c.label}</span>
              <Text as="span" variant="caption" tone="muted">
                {c.when}
              </Text>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-col gap-2">
        <Label asChild>
          <span>{L.recipes}</span>
        </Label>
        {/* Each click applies its recipe, the selected one again included. */}
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={draft.head.recipe ?? ""}
          aria-label={L.recipes}
          className="grid grid-cols-1 gap-2 lg:grid-cols-2"
        >
          {recipes.map((r) => (
            <ToggleGroupItem
              key={r.id}
              value={r.id}
              data-recipe={r.id}
              onClick={() => onRecipe(r)}
              className={CARD_CLASS}
            >
              <span className="font-medium">{r.label}</span>
              <Text as="span" variant="caption" tone="muted">
                {r.hint}
              </Text>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </div>
  );
}
