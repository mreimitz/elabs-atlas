/**
 * DG-491 step 3: Start here, the new user's first slot. Three cards in a row, each with a line
 * drawing, a title, one line of text and one gray plate: "Connect an assistant" (Settings on the MCP tab, the
 * one address `CONNECT_ASSISTANT_TARGET`), "Browse templates" (the Templates collection) and
 * "Import a file" (the folder menu's own picker, into Personal). "Ask your assistant" carries
 * the crop marks (`hairline-corners`). The drawings are in the page's ink with the accent for
 * one thread, like the Create dialog's kind illustrations (`document-kind-illustrations.tsx`).
 * The hero's own "Start from a template" stays as drawn (lead ruling 2026-12-01, RS-39).
 */
import type { ReactNode } from "react";
import { Button, Card, Heading, Text, cn } from "@elabs-ai/components-ui";
import { browseCollection } from "../../home/browser-navigation";
import { useManagedNav, useKnownFolders } from "../store";
import { personalRootActions } from "../menu-entries";
import { useFolderActions } from "../folder-actions";
import type { HomeSlotProps } from "./home-context";
import { SlotHeading } from "./slot-parts";
import { CONNECT_ASSISTANT_TARGET, START_HERE_LABELS } from "./setup-model";

const ink = "fill-none stroke-current";
const inkSoft = "fill-none stroke-current/45";
const surface = "fill-card stroke-current";
const thread = "fill-none stroke-primary";
const stroke = {
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** An assistant's message answered by a drawn diagram: the thread joins the two boxes. */
const ASSISTANT = (
  <>
    <rect
      {...stroke}
      className={surface}
      x="14"
      y="12"
      width="52"
      height="22"
      rx="3"
    />
    <path {...stroke} className={inkSoft} d="M22 20h30M22 27h20" />
    <rect
      {...stroke}
      className={surface}
      x="54"
      y="46"
      width="28"
      height="20"
      rx="3"
    />
    <rect
      {...stroke}
      className={surface}
      x="88"
      y="46"
      width="20"
      height="20"
      rx="3"
    />
    <path
      {...stroke}
      className={thread}
      strokeWidth={1.75}
      d="M82 56h6M40 34v12h14"
    />
  </>
);

/** A ready-made sheet with its blocks and a thread to the one you make. */
const TEMPLATE = (
  <>
    <rect
      {...stroke}
      className={surface}
      x="18"
      y="10"
      width="40"
      height="52"
      rx="3"
    />
    <path {...stroke} className={inkSoft} d="M26 22h24M26 30h24M26 38h16" />
    <rect
      {...stroke}
      className={surface}
      x="62"
      y="18"
      width="40"
      height="52"
      rx="3"
    />
    <path {...stroke} className={ink} d="M70 32h24M70 40h24M70 48h16" />
    <path
      {...stroke}
      className={thread}
      strokeWidth={1.75}
      d="M58 30h4M70 26h14"
    />
  </>
);

/** A file arriving in a folder: the thread is its way in. */
const IMPORT = (
  <>
    <path {...stroke} className={surface} d="M20 26h24l6 6h50v36H20z" />
    <rect
      {...stroke}
      className={surface}
      x="46"
      y="8"
      width="28"
      height="36"
      rx="2"
    />
    <path {...stroke} className={inkSoft} d="M52 18h16M52 25h16" />
    <path
      {...stroke}
      className={thread}
      strokeWidth={1.75}
      d="M60 32v16M54 42l6 6 6-6"
    />
  </>
);

function Drawing({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 120 80"
      aria-hidden="true"
      focusable="false"
      className="h-20 w-30 text-foreground"
    >
      {children}
    </svg>
  );
}

function StartCard({
  title,
  text,
  action,
  onAction,
  disabled,
  drawing,
  marked,
  slot,
}: {
  title: string;
  text: string;
  action: string;
  onAction: () => void;
  disabled?: boolean;
  drawing: ReactNode;
  marked?: boolean;
  slot: string;
}) {
  return (
    <Card
      data-slot={slot}
      className={cn(
        "flex min-w-0 flex-col items-start gap-3 p-4",
        marked && "hairline-corners",
      )}
    >
      <Drawing>{drawing}</Drawing>
      <Heading level={3} size="subtitle">
        {title}
      </Heading>
      <Text variant="caption" tone="muted" className="flex-1">
        {text}
      </Text>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={onAction}
      >
        {action}
      </Button>
    </Card>
  );
}

export function StartHereSlot(_props: HomeSlotProps) {
  const { personalActions } = useFolderActions();
  const root = useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area.root : null,
  );
  const known = useKnownFolders();
  const own = root ? personalRootActions(personalActions, root, known) : null;
  const importFile = own?.importFile;
  return (
    <section
      aria-label={START_HERE_LABELS.title}
      data-slot="home-start-here"
      className="flex min-w-0 flex-col gap-4"
    >
      <SlotHeading
        title={START_HERE_LABELS.title}
        description={START_HERE_LABELS.description}
      />
      <div className="grid grid-cols-1 gap-4 @xl:grid-cols-3">
        <StartCard
          slot="home-start-assistant"
          marked
          drawing={ASSISTANT}
          title={START_HERE_LABELS.assistantTitle}
          text={START_HERE_LABELS.assistantText}
          action={START_HERE_LABELS.assistantAction}
          onAction={() => {
            window.location.hash = CONNECT_ASSISTANT_TARGET;
          }}
        />
        <StartCard
          slot="home-start-template"
          drawing={TEMPLATE}
          title={START_HERE_LABELS.templateTitle}
          text={START_HERE_LABELS.templateText}
          action={START_HERE_LABELS.templateAction}
          onAction={() => browseCollection("templates")}
        />
        <StartCard
          slot="home-start-import"
          drawing={IMPORT}
          title={START_HERE_LABELS.importTitle}
          text={START_HERE_LABELS.importText}
          action={START_HERE_LABELS.importAction}
          disabled={!importFile || !root}
          onAction={() => {
            if (importFile && root) importFile(root);
          }}
        />
      </div>
    </section>
  );
}
