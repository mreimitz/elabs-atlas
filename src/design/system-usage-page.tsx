/**
 * DG-607: the design system's Usage and export page (`#m/design/<system>/usage`). Four cards from
 * the system read: who uses it (a stacked bar by version and a row per kind), Health (the checks
 * with their one action), Export (the DESIGN.md file, to download or copy) and For assistants
 * (the MCP lines that read this system). Read only; the bar's Edit is the page's one accent.
 */
import { Badge, Card, IconButton, cn, toast } from "@elabs-ai/components-ui";
import {
  Copy,
  Download,
  FileText,
  Image,
  Network,
  Presentation,
} from "lucide-react";
import type { ComponentType } from "react";
import { managedErrorMessage } from "../managed/client";
import type { DesignSystem } from "../managed/guards";
import { managedClient } from "../managed/store";
import { HEALTH_EMPTY, HealthList } from "./design-health-list";
import { downloadFile } from "./design-system-download";
import {
  DESIGN_MD_NAME,
  healthBadge,
  kindRows,
  mcpLines,
  usageHealthRows,
  usageSegments,
  type UsageSegment,
} from "./system-usage-model";

const KIND_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  story: Presentation,
  document: FileText,
  doc: FileText,
  diagram: Network,
  illustration: Image,
};

/** A segment's fill: the current version in the accent, older ones in stepped muted tones. */
const TONES = [
  "bg-primary",
  "bg-muted-foreground",
  "bg-muted-foreground/60",
  "bg-muted-foreground/30",
];
const toneClass = (tone: number) => TONES[Math.min(tone, TONES.length - 1)];

export const USAGE_LABELS = {
  who: "Who uses it",
  health: "Health",
  nothingToCheck: HEALTH_EMPTY,
  exportTitle: "Export",
  designMd: DESIGN_MD_NAME,
  designMdLine:
    "Brand, colours, type, logos and rules in one file other AI tools read",
  download: "Download",
  copy: "Copy DESIGN.md",
  copyMcp: "Copy MCP lines",
  notUsed: "Not used yet",
  copied: "DESIGN.md copied",
  copyFailed: "Could not copy",
  mcp: "For assistants (MCP)",
  mcpCopied: "Lines copied",
  mcpNote:
    "Any assistant connected to Atlas reads this design system with the same rights as you. Proposals still go through review.",
} as const;

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error(USAGE_LABELS.copyFailed);
  }
}

function UsageBar({ segments }: { segments: UsageSegment[] }) {
  return (
    <>
      <div
        className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
        data-usage-bar=""
      >
        {segments
          .filter((s) => s.count > 0)
          .map((s) => (
            <div
              key={s.version}
              className={toneClass(s.tone)}
              style={{ width: `${s.share}%` }}
              data-usage-segment={s.version}
              data-current={s.current ? "" : undefined}
            />
          ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1" data-usage-legend="">
        {segments.map((s) => (
          <li
            key={s.version}
            className="flex items-center gap-1.5 text-caption text-muted-foreground"
          >
            <span
              aria-hidden="true"
              className={cn("size-2 rounded-sm", toneClass(s.tone))}
            />
            {s.version} · {s.count}
          </li>
        ))}
      </ul>
    </>
  );
}

export function SystemUsagePage({ system }: { system: DesignSystem }) {
  const segments = usageSegments(system.usage);
  const rows = kindRows(system.usage);
  const badge = healthBadge(system.health);
  const healthRows = usageHealthRows(system.id, system.health);
  const lines = mcpLines(system.id).join("\n");

  const exportText = () => managedClient().getDesignSystemExport(system.id);
  const download = async () => {
    try {
      downloadFile(DESIGN_MD_NAME, await exportText(), "text/markdown");
    } catch (error) {
      toast.error(managedErrorMessage(error));
    }
  };
  // The clipboard write starts inside the click (WebKit refuses one made after an await): the
  // item's text is the pending fetch, or the plain write where ClipboardItem is missing.
  // A failed read says why (the server's message); a refused clipboard says
  // the same thing on both paths.
  const copy = () => {
    let readFailed = false;
    const pending = exportText();
    pending.catch((error: unknown) => {
      readFailed = true;
      toast.error(managedErrorMessage(error));
    });
    const done = () => toast.success(USAGE_LABELS.copied);
    const refused = () => {
      if (!readFailed) toast.error(USAGE_LABELS.copyFailed);
    };
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
      pending.then(
        (text) => navigator.clipboard.writeText(text).then(done, refused),
        () => undefined,
      );
      return;
    }
    navigator.clipboard
      .write([
        new ClipboardItem({
          "text/plain": pending.then(
            (text) => new Blob([text], { type: "text/plain" }),
          ),
        }),
      ])
      .then(done, refused);
  };

  return (
    <div
      className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2 md:p-6"
      data-surface="system-usage"
    >
      <Card className="gap-3 p-4" data-usage-card="who">
        <h2 className="text-subtitle">{USAGE_LABELS.who}</h2>
        {system.usage.total === 0 ? (
          <p
            className="text-caption text-muted-foreground"
            data-usage-empty=""
          >
            {USAGE_LABELS.notUsed}
          </p>
        ) : (
          <UsageBar segments={segments} />
        )}
        <ul className="flex flex-col" data-usage-kinds="">
          {rows.map((row) => {
            const Icon = KIND_ICONS[row.kind] ?? FileText;
            return (
              <li
                key={row.kind}
                data-usage-kind={row.kind}
                className="flex items-center gap-2 border-t border-border py-2 text-body"
              >
                <Icon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate">{row.label}</span>
                <span className="tabular-nums">{row.count}</span>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card className="gap-3 p-4" data-usage-card="health">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-subtitle">{USAGE_LABELS.health}</h2>
          {badge ? (
            <Badge variant="warning" data-health-badge="">
              {badge}
            </Badge>
          ) : null}
        </div>
        <HealthList rows={healthRows} empty={USAGE_LABELS.nothingToCheck} />
      </Card>

      <Card className="gap-3 p-4" data-usage-card="export">
        <h2 className="text-subtitle">{USAGE_LABELS.exportTitle}</h2>
        <ul className="flex flex-col">
          <li
            data-export-row="design-md"
            className="flex items-center gap-3 border-t border-border py-2"
          >
            <FileText
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <div className="min-w-0 flex-1">
              <p className="text-body">{USAGE_LABELS.designMd}</p>
              <p className="text-caption text-muted-foreground">
                {USAGE_LABELS.designMdLine}
              </p>
            </div>
            <IconButton
              label={USAGE_LABELS.download}
              icon={<Download />}
              variant="ghost"
              size="icon-sm"
              data-export-download="design-md"
              onClick={() => void download()}
            />
            <IconButton
              label={USAGE_LABELS.copy}
              icon={<Copy />}
              variant="ghost"
              size="icon-sm"
              data-export-copy="design-md"
              onClick={copy}
            />
          </li>
        </ul>
      </Card>

      <Card className="gap-3 p-4" data-usage-card="mcp">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-subtitle">{USAGE_LABELS.mcp}</h2>
          <IconButton
            label={USAGE_LABELS.copyMcp}
            icon={<Copy />}
            variant="ghost"
            size="icon-sm"
            data-mcp-copy=""
            onClick={() => void copyText(lines, USAGE_LABELS.mcpCopied)}
          />
        </div>
        <pre
          className="overflow-x-auto rounded-md bg-foreground p-3 font-mono text-caption text-background"
          data-mcp-lines=""
        >
          {lines}
        </pre>
        <p className="text-caption text-muted-foreground">
          {USAGE_LABELS.mcpNote}
        </p>
      </Card>
    </div>
  );
}
