/**
 * DG-607: the design system's Usage and export page (`#m/design/<system>/usage`). Four cards from
 * the system read: who uses it (a stacked bar by version and a row per kind), Health (the checks
 * with their one action), Export (the DESIGN.md file, to download or copy) and For assistants
 * (the MCP lines that read this system). Read only; the bar's Edit is the page's one accent.
 */
import {
  Badge,
  Button,
  Card,
  IconButton,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import {
  Code,
  Copy,
  Download,
  FileText,
  Image,
  Network,
  Presentation,
} from "lucide-react";
import { useEffect, useRef, useState, type ComponentType } from "react";
import {
  managedErrorMessage,
  type DesignExportTextFormat,
} from "../managed/client";
import type { ShownDesignSystem } from "../managed/guards";
import { managedClient } from "../managed/store";
import { HEALTH_EMPTY, HealthList } from "./design-health-list";
import { downloadBlob, downloadFile } from "./design-system-download";
import { countsText, useSystemCounts } from "./system-counts";
import {
  DESIGN_MD_NAME,
  healthBadge,
  kindRows,
  mcpLines,
  OFF_BRAND_SHOWN,
  offBrandView,
  usageHealthRows,
  usageSegments,
  type OffBrandView,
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
  showAll: "Show all",
  showAllName: "Show all off-brand assets",
  copied: "DESIGN.md copied",
  copyFailed: "Could not copy",
  mcp: "For assistants (MCP)",
  mcpCopied: "Lines copied",
  mcpNote:
    "Any assistant connected to Atlas reads this design system with the same rights as you. Proposals still go through review.",
} as const;

export type ExportFormat = DesignExportTextFormat | "brand-pack";

/**
 * One row per export format, in the order shown (RS-50 prototype after-usage): Copy only where the
 * prototype offers it, DESIGN.md and the CSS variables; the tokens file and the brand pack download.
 */
export const EXPORT_ROWS: {
  format: ExportFormat;
  copy: boolean;
  name: string;
  file: string;
  type: string;
  line: string;
  icon: ComponentType<{ className?: string }>;
}[] = [
  {
    format: "design-md",
    copy: true,
    name: DESIGN_MD_NAME,
    file: DESIGN_MD_NAME,
    type: "text/markdown",
    line: USAGE_LABELS.designMdLine,
    icon: FileText,
  },
  {
    format: "css",
    copy: true,
    name: "CSS variables",
    file: "design-system.css",
    type: "text/css",
    line: "Every colour role and the type as custom properties, light and dark",
    icon: Code,
  },
  {
    format: "tokens-json",
    copy: false,
    name: "Design tokens (JSON)",
    file: "design.tokens.json",
    type: "application/json",
    line: "W3C design-tokens format, both modes",
    icon: Code,
  },
  {
    format: "brand-pack",
    copy: false,
    name: "Brand pack",
    file: "brand-pack.zip",
    type: "application/zip",
    line: "Logos, artwork and fonts with DESIGN.md, tokens and CSS as one ZIP",
    icon: Image,
  },
];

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

/** DG-610: the assets that use the system and are off brand, each opening its page. */
function OffBrandList({ view }: { view: OffBrandView }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // The button goes away, so the focus moves to the first asset it brought.
  useEffect(() => {
    if (all) list.current?.querySelectorAll("a")[OFF_BRAND_SHOWN]?.focus();
  }, [all]);
  const shown = all ? view.assets : view.assets.slice(0, OFF_BRAND_SHOWN);
  return (
    <div className="flex flex-col gap-1" data-usage-off-brand="">
      <p className="border-t border-border pt-2 text-body">{view.line}</p>
      <ul className="flex flex-col" ref={list}>
        {shown.map((asset) => {
          const Icon = KIND_ICONS[asset.kind] ?? FileText;
          return (
            <li key={asset.id}>
              <a
                href={asset.href}
                className="focus-ring flex items-center gap-2 rounded-sm py-2 text-body hover:bg-muted"
                data-usage-asset={asset.id}
              >
                <Icon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 break-words">
                  {asset.title}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
      {shown.length < view.assets.length ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="self-start"
          aria-label={USAGE_LABELS.showAllName}
          data-usage-off-brand-all=""
          onClick={() => setAll(true)}
        >
          {USAGE_LABELS.showAll}
        </Button>
      ) : null}
    </div>
  );
}

export function SystemUsagePage({ system }: { system: ShownDesignSystem }) {
  const waiting = countsText(useSystemCounts());
  const { usage } = system;
  // A count that stopped early before it found a use does not know that there is none.
  const unknown =
    usage?.total === 0 &&
    system.health.some((item) => item.id === "usage-partial");
  const rows = usage ? kindRows(usage) : [];
  const offBrand = usage && !unknown ? offBrandView(usage) : null;
  const badge = healthBadge(system.health);
  const healthRows = usageHealthRows(system.id, system.health);
  const lines = mcpLines(system.id).join("\n");

  const exportText = (format: DesignExportTextFormat) =>
    managedClient().getDesignSystemExport(system.id, undefined, format);
  const download = async (row: (typeof EXPORT_ROWS)[number]) => {
    try {
      if (row.format === "brand-pack")
        downloadBlob(
          row.file,
          await managedClient().getDesignSystemBrandPack(system.id),
        );
      else downloadFile(row.file, await exportText(row.format), row.type);
    } catch (error) {
      toast.error(managedErrorMessage(error));
    }
  };
  // The clipboard write starts inside the click (WebKit refuses one made after an await): the
  // item's text is the pending fetch, or the plain write where ClipboardItem is missing.
  // A failed read says why (the server's message); a refused clipboard says
  // the same thing on both paths.
  const copy = (format: DesignExportTextFormat, name: string) => {
    let readFailed = false;
    const pending = exportText(format);
    pending.catch((error: unknown) => {
      readFailed = true;
      toast.error(managedErrorMessage(error));
    });
    const done = () => toast.success(`${name} copied`);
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
        {!usage || unknown ? (
          // DG-625: not counted is never drawn as "Not used yet".
          <p
            className="text-caption text-muted-foreground"
            data-usage-counts=""
          >
            {unknown ? countsText("failed") : waiting}
          </p>
        ) : usage.total === 0 ? (
          <p className="text-caption text-muted-foreground" data-usage-empty="">
            {USAGE_LABELS.notUsed}
          </p>
        ) : (
          <UsageBar segments={usageSegments(usage)} />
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
        {offBrand ? <OffBrandList key={system.id} view={offBrand} /> : null}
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
          {EXPORT_ROWS.map((row) => {
            const Icon = row.icon;
            return (
              <li
                key={row.format}
                data-export-row={row.format}
                className="flex items-center gap-3 border-t border-border py-2"
              >
                <Icon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-body">{row.name}</p>
                  <p className="text-caption text-muted-foreground">
                    {row.line}
                  </p>
                </div>
                <IconButton
                  label={`${USAGE_LABELS.download} ${row.file}`}
                  icon={<Download />}
                  variant="ghost"
                  size="icon-sm"
                  data-export-download={row.format}
                  onClick={() => void download(row)}
                />
                {!row.copy ? null : (
                  <IconButton
                    label={`Copy ${row.name}`}
                    icon={<Copy />}
                    variant="ghost"
                    size="icon-sm"
                    data-export-copy={row.format}
                    onClick={() =>
                      copy(row.format as DesignExportTextFormat, row.name)
                    }
                  />
                )}
              </li>
            );
          })}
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
