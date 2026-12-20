/**
 * DG-607: the design system's Usage and export page (`#m/design/<system>/usage`). Four cards from
 * the system read: who uses it (a stacked bar by version and a row per kind), Health (the checks
 * with their one action), Export (the DESIGN.md file, to download or copy) and For assistants
 * (the MCP lines that read this system). Read only; the bar's Edit is the page's one accent.
 */
import { Badge, Card, IconButton, cn } from "@elabs-ai/components-ui";
import {
  CircleAlert,
  CircleCheck,
  Copy,
  Download,
  FileText,
  Image,
  Network,
  Presentation,
  TriangleAlert,
} from "lucide-react";
import type { ComponentType } from "react";
import { toast } from "sonner";
import { managedErrorMessage } from "../managed/client";
import type { DesignSystem } from "../managed/guards";
import { managedClient } from "../managed/store";
import { downloadText } from "./design-system-download";
import {
  DESIGN_MD_NAME,
  healthBadge,
  kindRows,
  mcpLines,
  usageHealthRows,
  usageSegments,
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
  nothingToCheck: "Nothing to check yet.",
  exportTitle: "Export",
  designMd: DESIGN_MD_NAME,
  designMdLine:
    "Brand, colours, type, logos and rules in one file other AI tools read",
  download: "Download",
  copy: "Copy",
  copied: "DESIGN.md copied",
  mcp: "For assistants (MCP)",
  mcpCopied: "Lines copied",
  mcpNote:
    "Any assistant connected to Atlas reads this design system with the same rights as you. Proposals still go through review.",
} as const;

function HealthIcon({ status }: { status: "ok" | "warning" | "error" }) {
  if (status === "ok")
    return (
      <CircleCheck
        aria-hidden="true"
        className="size-4 shrink-0 text-success-text"
      />
    );
  if (status === "warning")
    return (
      <TriangleAlert
        aria-hidden="true"
        className="size-4 shrink-0 text-warning-text"
      />
    );
  return (
    <CircleAlert
      aria-hidden="true"
      className="size-4 shrink-0 text-destructive"
    />
  );
}

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error("Could not copy");
  }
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
      downloadText(DESIGN_MD_NAME, await exportText());
    } catch (error) {
      toast.error(managedErrorMessage(error));
    }
  };
  const copy = async () => {
    let text: string;
    try {
      text = await exportText();
    } catch (error) {
      toast.error(managedErrorMessage(error));
      return;
    }
    await copyText(text, USAGE_LABELS.copied);
  };

  return (
    <div
      className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2 md:p-6"
      data-surface="system-usage"
    >
      <Card className="gap-3 p-4" data-usage-card="who">
        <h2 className="text-subtitle">{USAGE_LABELS.who}</h2>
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
        {healthRows.length === 0 ? (
          <p className="text-caption text-muted-foreground">
            {USAGE_LABELS.nothingToCheck}
          </p>
        ) : (
          <ul className="flex flex-col" data-health="">
            {healthRows.map((item) => {
              const action = item.action;
              return (
                <li
                  key={item.id}
                  data-health-item={item.id}
                  data-status={item.status}
                  className="flex items-start gap-2 border-t border-border py-2 text-body first:border-t-0"
                >
                  <HealthIcon status={item.status} />
                  <span className="min-w-0 flex-1">{item.text}</span>
                  {action ? (
                    <a
                      href={action.href}
                      className="focus-ring shrink-0 rounded-sm text-caption underline"
                    >
                      {action.label}
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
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
              onClick={() => void copy()}
            />
          </li>
        </ul>
      </Card>

      <Card className="gap-3 p-4" data-usage-card="mcp">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-subtitle">{USAGE_LABELS.mcp}</h2>
          <IconButton
            label={USAGE_LABELS.copy}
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
