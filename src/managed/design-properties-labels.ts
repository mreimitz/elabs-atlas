/**
 * DG-329: the words of Properties › Design and Theme. In a small file of their own, for the shape
 * the window draws while the panels' code loads stays in the eager graph.
 */
import { shortVersion } from "../design/short-version.mjs";

export type DesignSection = "story" | "document";

const NOUN: Readonly<Record<DesignSection, string>> = {
  story: "story",
  document: "document",
};

export const DESIGN_PROPERTIES_LABELS = {
  /** DG-610: the brand switch under the design cards, and the header chip. */
  brand: {
    allow: (system: string | null) =>
      `Allow colours outside ${system ?? "the design system"}`,
    darkMode:
      "Give a box a custom colour in its edit window, under Appearance, or in the source. It does not change in dark mode.",
    storyColours:
      'Give words on a slide a custom colour in the source: <span style="color: #b4232a">words</span>. It does not change in dark mode.',
    stateOff: (noun: string, system: string | null) =>
      `This ${noun} is off brand: colours outside ${system ?? "the design system"} are allowed.`,
    stateOn: (noun: string, system: string | null) =>
      `This ${noun} is on brand: it keeps to the colours of ${system ?? "the design system"}.`,
    backOnly: (noun: string, system: string | null) =>
      `This ${noun} is off brand. Switch this off to keep it to the colours of ${system ?? "the design system"} again.`,
    wrongLine: (noun: string, system: string | null) =>
      `The brand line is wrong. Switch this off to take it out and keep this ${noun} to the colours of ${system ?? "the design system"}.`,
    stateInvalid: (noun: string) => `This ${noun}'s brand line is wrong.`,
    unreadable: (noun: string) =>
      `Atlas cannot read whether this ${noun} is off brand. Fix the errors in the source first.`,
    widerScreen: "Change this on a wider screen.",
    readOnly: (noun: string) => `Only the ${noun}’s editors can change this.`,
    notEditing: "Switch to Edit to change this.",
    coloursLeft: (system: string | null) =>
      `These colours are not from ${system ?? "the design system"} and are still in the text:`,
    andMore: "and more",
    whatToDo: (noun: string) =>
      `Change or remove each of them in the ${noun}'s source, then switch again.`,
    unchanged: "Nothing was changed.",
    refused: "Not saved. The saved version is still off brand.",
    /** The saved version's brand line says neither on nor off. */
    refusedWrongLine: "Not saved. The saved version’s brand line is wrong.",
    refusedAdvice:
      "Change or remove each colour in the source; it then saves on brand by itself. To keep them, turn the switch on.",
    cannotChange:
      "Atlas cannot change the brand line here without changing other text. Edit it in the source.",
    saving: "Saving…",
    saved: "Saved.",
    conflict:
      "Not saved: someone else saved this while you were editing. Your choice is kept here. Close this window to compare the two versions.",
    notSaved: (why: string) => `Not saved. ${why}`,
    chip: (system: string | null) =>
      system ? `${system} · off brand` : "Off brand",
  },
  heading: "Design",
  design: "Design",
  /** The status line when the design cards name the design: only its version. */
  versionLine: (version: string) => `Version ${version}`,
  theme: "Theme",
  following: "following latest",
  pinnedTo: (version: string) => `pinned to ${version}`,
  versions: "Versions",
  follow: "Follow latest",
  pin: (version: string) => `Pin ${version}`,
  package: (version: string) => `package ${shortVersion(version)}`,
  followHint: (section: DesignSection) =>
    `New published versions apply the next time the ${NOUN[section]} opens.`,
  pinHint: (section: DesignSection, version: string) =>
    `The ${NOUN[section]} keeps ${version} until you choose another version.`,
  switchVersion: "Switch version",
  switchDesign: "Switch design",
  chooseDesign: "Choose a design",
  noDesignChosen: "No design chosen",
  chooseAnotherDesign: "Choose another design",
  switchHint: (section: DesignSection, pinned: boolean) =>
    `Switching redraws every ${section === "story" ? "slide" : "page"} now${pinned ? " and clears the pin" : ""}. Undo brings it back.`,
  defaultSuffix: " (default)",
  compare: "Compare with latest",
  versionMissing: (version: string) => `version ${version} not found`,
  open: "Open design",
  openOf: (label: string) => `Open design ${label}`,
  usesDefaultTitle: "Uses the default design",
  usesDefault: (section: DesignSection) =>
    `This ${NOUN[section]} names no design, so it uses the default your administrators set, and changes when they change it. Choose a design to keep this one.`,
  chosenByKind: "Its kind chooses this design.",
  noneTitle: "No design yet",
  none: (section: DesignSection) =>
    `This ${NOUN[section]} names no design and no default is set.`,
  noneAsk: "Ask someone who manages designs.",
  unavailableTitle: (name: string) =>
    `The design ${name} is not available to you`,
  unavailable: (section: DesignSection) =>
    `The ${NOUN[section]} still names it. Ask someone who manages designs.`,
  conflictTitle: (version: string) => `Version ${version} could not be found`,
  conflict: (section: DesignSection, version: string, latest: string) =>
    `The ${NOUN[section]} asks for ${shortVersion(version)}; the latest is ${shortVersion(latest)}. Nothing has been changed.`,
  conflictSettle: "Follow latest or choose another version to settle it.",
  failed: "The design could not be loaded",
  listFailed: "The other designs did not load.",
  retry: "Try again",
  readOnly: (section: DesignSection) =>
    `Only the ${NOUN[section]}’s editors can change its design.`,
  notEditing: "Switch to Edit to change the design.",
  loading: "Loading the design…",
  latestWord: "latest",
  pages:
    "Opening and ending pages always follow the latest version, even when the story is pinned.",
  latestIs: (version: string) => `Latest is ${shortVersion(version)}.`,
  newerVersions: "Newer versions",
  compareTitle: "Compare design versions",
  compareDescription: (version: string, latest: string) =>
    `This document keeps ${shortVersion(version)}. The latest version is ${shortVersion(latest)}.`,
  thisDocument: (version: string) => `This document (${shortVersion(version)})`,
  latest: (version: string) => `Latest (${shortVersion(version)})`,
  close: "Close",
  themeHeading: "Theme",
  themeLine: (label: string, version: string | null) =>
    version ? `Theme ${label} ${shortVersion(version)}` : `Theme ${label}`,
  switchTheme: "Switch theme",
  chooseTheme: "Choose a theme",
  noThemeChosen: "No theme chosen",
  chooseAnotherTheme: "Choose another theme",
  usesDefaultTheme: "Uses the default theme",
  usesDefaultThemeNote:
    "This diagram names no theme, so it uses the default your administrators set, and changes when they change it. Choose a theme to keep this one.",
  themeHost: "In a story or document, a diagram takes its host’s theme.",
  themeUnknownTitle: (name: string) =>
    `The theme ${name} is not available to you`,
  themeUnknown: "The diagram still names it. Ask someone who manages designs.",
  themeFailed: "The themes could not be loaded",
  themeReadOnly: "Only the diagram’s editors can change its theme.",
  themeNotEditing: "Switch to Edit to change the theme.",
  noThemes: "No theme is published yet, so the diagram uses Atlas’s base look.",
} as const;
