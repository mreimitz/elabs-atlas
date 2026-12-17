/**
 * DG-327: "New theme" in the Design area's Themes page. It asks for the theme's name, shows the
 * id stories and documents will name it by, and starts a draft in the person's Personal
 * area (`theme: <id>`, `extends: base`, the name as its label). Sending that draft for review
 * proposes it into Themes; its approval publishes a new theme and leaves Base as it is. The
 * server decides again who may start a theme and refuses an id another theme already uses.
 *
 * DG-548: the same dialog starts a whole theme package: a theme, a story design and a document
 * design under one name, reviewed and published as one.
 */
import { useState } from "react";
import { managedClient } from "../managed/store";
import { StartChoice } from "./design-start-fields";
import {
  NewDesignBody,
  NewDesignDialog,
  type NewDesignDialogProps,
} from "./new-design-dialog";

const SHARED = {
  title: "New theme",
  description:
    "A new theme starts from Base and changes only what you set. It stays a draft in your Personal area until you send it for review.",
  name: "Name",
  placeholder: "For example, Spring campaign",
  id: "Theme id",
  idHelp:
    "Stories and documents name the theme by this id. It cannot change later.",
  start: "Start theme",
  starting: "Starting theme…",
  cancel: "Cancel",
  close: "Close",
  refused: "You can no longer start a theme here. Nothing was created.",
} as const;

export const NEW_THEME_LABELS = {
  ...SHARED,
  started: "Theme draft started. Send it for review to publish it.",
} as const;

export const NEW_PACKAGE_LABELS = {
  ...SHARED,
  id: "Package id",
  idHelp:
    "The theme and both designs take this id too. It cannot change later.",
  started: "Theme package draft started. Send it for review to publish it.",
} as const;

export const THEME_SCOPE_LABELS = {
  label: "What to start",
  theme: "A theme on its own",
  themeHint: "Colours, type and artwork.",
  package: "A theme package",
  packageHint:
    "A theme with a story design and a document design, reviewed and published as one.",
} as const;

type Scope = "theme" | "package";

export function NewThemeDialog({
  open,
  onClose,
  ...rest
}: NewDesignDialogProps) {
  return (
    <NewDesignDialog open={open} onClose={onClose}>
      <NewThemeBody onClose={onClose} {...rest} />
    </NewDesignDialog>
  );
}

function NewThemeBody(props: Omit<NewDesignDialogProps, "open">) {
  const [scope, setScope] = useState<Scope>("theme");
  const whole = scope === "package";
  return (
    <NewDesignBody
      {...props}
      slot="new-theme"
      labels={whole ? NEW_PACKAGE_LABELS : NEW_THEME_LABELS}
      noun={whole ? "theme package" : "theme"}
      create={(design) =>
        managedClient().createDesignDraft(
          whole ? { newPackage: design } : { newTheme: design },
        )
      }
      before={
        <StartChoice<Scope>
          slot="new-theme-scope"
          label={THEME_SCOPE_LABELS.label}
          value={scope}
          onValue={setScope}
          options={[
            {
              value: "theme",
              label: THEME_SCOPE_LABELS.theme,
              hint: THEME_SCOPE_LABELS.themeHint,
            },
            {
              value: "package",
              label: THEME_SCOPE_LABELS.package,
              hint: THEME_SCOPE_LABELS.packageHint,
            },
          ]}
        />
      }
    />
  );
}
