import { createElement, type ReactElement } from "react";
import type { LucideIcon } from "lucide-react";
import { Server } from "lucide-react";
import { Database } from "lucide-react";
import { HardDrive } from "lucide-react";
import { Cloud } from "lucide-react";
import { Users } from "lucide-react";
import { User } from "lucide-react";
import { Globe } from "lucide-react";
import { Lock } from "lucide-react";
import { Shield } from "lucide-react";
import { Key } from "lucide-react";
import { Network } from "lucide-react";
import { Router } from "lucide-react";
import { Mail } from "lucide-react";
import { MessageSquare } from "lucide-react";
import { File } from "lucide-react";
import { Folder } from "lucide-react";
import { Cpu } from "lucide-react";
import { Layers } from "lucide-react";
import { Box } from "lucide-react";
import { Workflow } from "lucide-react";
import { GitBranch } from "lucide-react";
import { Terminal } from "lucide-react";
import { Monitor } from "lucide-react";
import { Smartphone } from "lucide-react";
import { Building } from "lucide-react";
import { Factory } from "lucide-react";
import { Warehouse } from "lucide-react";
import { Plug } from "lucide-react";
import { Cable } from "lucide-react";
import { Radio } from "lucide-react";
import { Activity } from "lucide-react";
import { BarChart3 } from "lucide-react";
import { Table } from "lucide-react";
import { Brain } from "lucide-react";
import { Bot } from "lucide-react";
import { Webhook } from "lucide-react";
import { Timer } from "lucide-react";
import { Calendar } from "lucide-react";
import { AlertTriangle } from "lucide-react";
import { Check } from "lucide-react";
import { BrickWall } from "lucide-react";
import { Container } from "lucide-react";
import { Waves } from "lucide-react";
import { Archive } from "lucide-react";
import { FileSpreadsheet } from "lucide-react";
import { FileText } from "lucide-react";
import { FileCode } from "lucide-react";
import { FileLock } from "lucide-react";
import { Braces } from "lucide-react";
import { Code } from "lucide-react";
import { Search } from "lucide-react";
import { Bell } from "lucide-react";
import { ShieldCheck } from "lucide-react";
import { KeyRound } from "lucide-react";
import { Fingerprint } from "lucide-react";
import { Scale } from "lucide-react";
import { ArrowLeftRight } from "lucide-react";
import { Cylinder } from "lucide-react";
import { DatabaseZap } from "lucide-react";
import { FolderTree } from "lucide-react";
import { FolderOpen } from "lucide-react";
import { ServerCog } from "lucide-react";
import { Gauge } from "lucide-react";
import { Landmark } from "lucide-react";
import { Contact } from "lucide-react";
import { LayoutDashboard } from "lucide-react";
import { Sparkles } from "lucide-react";
import { Laptop } from "lucide-react";
import { Send } from "lucide-react";
import { Link } from "lucide-react";
import { Repeat } from "lucide-react";
import { Filter } from "lucide-react";
import { FlaskConical } from "lucide-react";
import { NotebookPen } from "lucide-react";
import { BookOpen } from "lucide-react";
import { ListChecks } from "lucide-react";
import { Vault } from "lucide-react";
import { IdCard } from "lucide-react";
import { LockKeyhole } from "lucide-react";
import { Earth } from "lucide-react";
import { Waypoints } from "lucide-react";
import { Route } from "lucide-react";
import { Boxes } from "lucide-react";
import { Package } from "lucide-react";
import { Library } from "lucide-react";
import { ScrollText } from "lucide-react";
import { History } from "lucide-react";
import { RefreshCw } from "lucide-react";
import { Building2 } from "lucide-react";
import { Store } from "lucide-react";
import { CloudCog } from "lucide-react";
import { Zap } from "lucide-react";
import { ShoppingCart } from "lucide-react";
import { Wifi } from "lucide-react";
import { Share2 } from "lucide-react";
import { Radar } from "lucide-react";
import { Inbox } from "lucide-react";
import { AppWindow } from "lucide-react";
import { EthernetPort } from "lucide-react";
import type { LucideIconName } from "./lucide-names";

/**
 * The `lucide/<name>` reserved vendor (icon-name.ts) — generic glyphs used
 * as node/actor icons in the YAML dialect (e.g. `icon: lucide/users`).
 * Conventions ban a barrel re-export of `lucide-react`, so this is an
 * explicit, closed map: one named import per icon, one entry per name.
 */
export const LUCIDE_ICONS = {
  server: Server,
  database: Database,
  "hard-drive": HardDrive,
  cloud: Cloud,
  users: Users,
  user: User,
  globe: Globe,
  lock: Lock,
  shield: Shield,
  key: Key,
  network: Network,
  router: Router,
  mail: Mail,
  "message-square": MessageSquare,
  file: File,
  folder: Folder,
  cpu: Cpu,
  layers: Layers,
  box: Box,
  workflow: Workflow,
  "git-branch": GitBranch,
  terminal: Terminal,
  monitor: Monitor,
  smartphone: Smartphone,
  building: Building,
  factory: Factory,
  warehouse: Warehouse,
  plug: Plug,
  cable: Cable,
  radio: Radio,
  activity: Activity,
  "bar-chart": BarChart3,
  table: Table,
  brain: Brain,
  bot: Bot,
  webhook: Webhook,
  timer: Timer,
  calendar: Calendar,
  "alert-triangle": AlertTriangle,
  check: Check,
  "brick-wall": BrickWall,
  container: Container,
  waves: Waves,
  archive: Archive,
  "file-spreadsheet": FileSpreadsheet,
  "file-text": FileText,
  "file-code": FileCode,
  "file-lock": FileLock,
  braces: Braces,
  code: Code,
  search: Search,
  bell: Bell,
  "shield-check": ShieldCheck,
  "key-round": KeyRound,
  fingerprint: Fingerprint,
  scale: Scale,
  "arrow-left-right": ArrowLeftRight,
  cylinder: Cylinder,
  "database-zap": DatabaseZap,
  "folder-tree": FolderTree,
  "folder-open": FolderOpen,
  "server-cog": ServerCog,
  gauge: Gauge,
  landmark: Landmark,
  contact: Contact,
  "layout-dashboard": LayoutDashboard,
  sparkles: Sparkles,
  laptop: Laptop,
  send: Send,
  link: Link,
  repeat: Repeat,
  filter: Filter,
  "flask-conical": FlaskConical,
  "notebook-pen": NotebookPen,
  "book-open": BookOpen,
  "list-checks": ListChecks,
  vault: Vault,
  "id-card": IdCard,
  "lock-keyhole": LockKeyhole,
  earth: Earth,
  waypoints: Waypoints,
  route: Route,
  boxes: Boxes,
  package: Package,
  library: Library,
  "scroll-text": ScrollText,
  history: History,
  "refresh-cw": RefreshCw,
  "building-2": Building2,
  store: Store,
  "cloud-cog": CloudCog,
  zap: Zap,
  "shopping-cart": ShoppingCart,
  wifi: Wifi,
  "share-2": Share2,
  radar: Radar,
  inbox: Inbox,
  "app-window": AppWindow,
  "ethernet-port": EthernetPort,
} as const satisfies Record<LucideIconName, LucideIcon>;

// DG-35: the names live in the React-free `lucide-names.ts`; `satisfies` keeps this map equal to it.
export type { LucideIconName };

export interface LucideByNameProps {
  /** A key of {@link LUCIDE_ICONS} (the part after `lucide/` in an icon name). */
  name: string;
  size?: number | string;
  className?: string;
}

/** Renders the mapped Lucide component for `name`, or `null` when `name` is
 *  not in {@link LUCIDE_ICONS} — the caller (`ServiceLogo`'s monogram
 *  fallback path doesn't cover `lucide/*`, so the icon sheet and any node
 *  renderer treat a `null` return as "nothing to draw"). Built with
 *  `createElement` (not JSX) so this file can stay a plain `.ts` module,
 *  matching the item's `touches` list. */
export function LucideByName({
  name,
  size,
  className,
}: LucideByNameProps): ReactElement | null {
  const Icon: LucideIcon | undefined = (
    LUCIDE_ICONS as Record<string, LucideIcon>
  )[name];
  if (!Icon) return null;
  return createElement(Icon, { size, className });
}
