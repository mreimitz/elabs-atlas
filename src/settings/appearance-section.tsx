/** Settings → Personal → Appearance: the theme choice for this device (DG-88). */
import { Check, Monitor, Moon, Sun } from "lucide-react";
import {
  DialogSection,
  Text,
  cn,
  useThemeTransition,
} from "@elabs-ai/components-ui";
import {
  resolveTheme,
  setThemeChoice,
  useThemeChoice,
  type ThemeChoice,
} from "../shell/theme-preference";
import { THEME_COPY } from "../shell/copy";
import {
  DARK_THEME,
  LIGHT_THEME,
  schemeAttributes,
  schemeOf,
  type ColourScheme,
} from "../themes/app-theme";

export const APPEARANCE_LABELS = {
  appearance: "Appearance",
  appearanceHint: "Choose how Atlas looks on this device.",
  theme: "Theme",
  themes: {
    light: [THEME_COPY.light, "The daylight drafting table."],
    dark: [THEME_COPY.dark, "The studio at night."],
    system: [THEME_COPY.system, "Follows your device’s setting."],
  },
  current: "current",
} as const;

const THEME_ORDER: ThemeChoice[] = [LIGHT_THEME, DARK_THEME, "system"];
const THEME_ICONS = { light: Sun, dark: Moon, system: Monitor } as const;

/** The labels' and icons' key of a choice: its scheme, or `system`. */
const choiceKey = (choice: ThemeChoice): ColourScheme | "system" =>
  choice === "system" ? "system" : (schemeOf(choice) ?? "light");

/**
 * A theme tile: a miniature of the shell drawn from that theme's own tokens (the tile scopes
 * `data-theme`, so the variables resolve locally), under the choice's name. System shows both
 * halves. The group is a radio set; the check and the ring, not colour alone, mark the choice.
 */
function ThemeTile({
  choice,
  selected,
  onSelect,
}: {
  choice: ThemeChoice;
  selected: boolean;
  onSelect: () => void;
}) {
  const [label, hint] = APPEARANCE_LABELS.themes[choiceKey(choice)];
  const Icon = THEME_ICONS[choiceKey(choice)];
  const miniature = (scheme: ColourScheme) => (
    <div
      {...schemeAttributes(scheme)}
      aria-hidden="true"
      className="flex h-full min-w-0 flex-1 bg-dot-grid bg-background text-foreground"
    >
      <div className="flex w-1/4 flex-col gap-1 border-e border-sidebar-border bg-sidebar p-1.5">
        <span className="h-1 w-3/4 rounded-full bg-primary" />
        <span className="h-1 w-full rounded-full bg-sidebar-border" />
        <span className="h-1 w-2/3 rounded-full bg-sidebar-border" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-2">
        <span className="h-1.5 w-1/2 rounded-full bg-muted-foreground/50" />
        <div className="flex flex-1 gap-1.5">
          <span className="flex-1 rounded-sm border border-border bg-card shadow-sm" />
          <span className="flex-1 rounded-sm border border-border bg-card shadow-sm" />
        </div>
      </div>
    </div>
  );
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-theme-choice={choice}
      onClick={onSelect}
      className={cn(
        "group/tile flex flex-col overflow-hidden rounded-md border text-start transition-shadow focus-ring",
        selected
          ? "border-primary shadow-ring-sm"
          : "border-border hover:border-border-strong",
      )}
    >
      <div className="flex h-20 w-full overflow-hidden border-b border-border">
        {choice === "system" ? (
          <>
            {miniature("light")}
            {miniature("dark")}
          </>
        ) : (
          miniature(schemeOf(choice) ?? "light")
        )}
      </div>
      <div className="flex items-center gap-2 px-3 py-2">
        <Icon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <div className="min-w-0 flex-1">
          <Text as="div" className="font-medium">
            {label}
          </Text>
          <Text as="div" variant="meta" tone="muted">
            {hint}
          </Text>
        </div>
        {selected ? (
          <>
            <Check
              aria-hidden="true"
              className="size-4 shrink-0 text-primary"
            />
            <span className="sr-only">{` (${APPEARANCE_LABELS.current})`}</span>
          </>
        ) : null}
      </div>
    </button>
  );
}

export function AppearanceSection() {
  const themeChoice = useThemeChoice();
  // The same diagonal wipe the top-bar switcher plays (brand-ui `useThemeTransition`).
  const switchTheme = useThemeTransition("polygon");
  return (
    <DialogSection
      data-settings-section="appearance"
      title={APPEARANCE_LABELS.appearance}
      description={APPEARANCE_LABELS.appearanceHint}
    >
      <div
        role="radiogroup"
        aria-label={APPEARANCE_LABELS.theme}
        className="grid gap-3 sm:grid-cols-3"
      >
        {THEME_ORDER.map((choice) => (
          <ThemeTile
            key={choice}
            choice={choice}
            selected={themeChoice === choice}
            onSelect={() => {
              setThemeChoice(choice);
              switchTheme(resolveTheme(choice));
            }}
          />
        ))}
      </div>
    </DialogSection>
  );
}
