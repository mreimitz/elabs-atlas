---
type: "Roadmap Item"
title: "Examples: lakehouse on AWS, on-prem Analytics Server with DMZ, ClickHouse Cloud stack, Analytics Cloud with Data Gateway; sidebar switcher"
description: "Examples: lakehouse on AWS, on-prem Analytics Server with DMZ, ClickHouse Cloud stack, Analytics Cloud with Data Gateway; sidebar switcher"
tags: ["roadmap","DG-13","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2 days)"
depends_on: ["DG-08","DG-11","DG-12"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D13, D9, §11"
---


# DG-13 Examples

Read `docs/verified-apis.md` → **ui** (wave-2 names: `SidebarMenuButton`, `ConfirmDialog`), **Vite `?raw`**, **Browser checks**, then `docs/dialect-v0.md` (or plan §4), then DG-12's item file (`diagramActions.loadText`, `loadedText`). DG-08, DG-11 and DG-12 must be merged first.

The YAML files and code below were typechecked, linted (0 errors), Prettier-formatted with the repo config and audited (0 findings) on b6b6857a + DG-09…DG-12 on 2026-09-26; the step 4 checks ran in Node with the outputs quoted; example switching, the confirm dialog and `aria-current` were run in Chromium (Vite 6.4.3). The domain facts were **not** checked against vendor documentation during hardening — step 6 does that. **Type the files in exactly as given, then review them.** This item is the maintainer's acceptance gate for P2: it ends `in-progress`, not `done` (step 9).

## Finding

- D13 fixes the fidelity targets, D9 the bar: **a picture good enough for a customer slide**. These YAML files are also the future Storybook stories and the registry block's data (P4) — realistic, not toy.
- Plan §11 makes the fourth example (Analytics Cloud as SaaS + a customer-hosted Data Gateway in the customer's Azure subscription + on-premises sources) part of the set, with the SaaS framing: the organization runs the tenant; the customer runs only the gateway VM, which dials out. It is the plan §4 sample, completed (question 14).
- **Where the files live:** `src/examples/` (not `apps/diagram/examples/`): Vite's `?raw` import (`apps/diagram/node_modules/vite/client.d.ts:243`) makes each file a string module inside the app's source tree, and DG-10 already placed `lakehouse-aws.yaml` there (question 9).
- **No diagram-level `description:`** in dialect v0 (plan §4): each file carries its paragraph as a YAML comment block, `index.ts` carries one sentence per example (question 15). `TitleBlock` shows the `title`.
- **Loading** (DG-12): `diagramActions.loadText(text)` replaces the text, compiles at once, clears the selection and remounts the canvas (fresh viewport and fit); `loadedText` is the last text loaded whole, so `text !== loadedText` means "edited".
- **ui** (`packages/ui/src/index.ts`): `SidebarMenuButton` (sidebar L249 → `sidebar/sidebar.tsx:763`; `isActive` L767; `tooltip` L768, shown only while the sidebar is collapsed, L806 — question 37); `ConfirmDialog` L182 (`confirm-dialog.tsx`: props L19, component L91; confirming calls `event.preventDefault()` L111, so the dialog stays open until the app closes it). **Gap:** `ConfirmDialog` has no trigger, so Radix returns focus nowhere when it closes; the sidebar returns it to the clicked button by hand (question 40).
- **Feature coverage** of the four files (computed on the files below): owners `customer`, `saas`, `hosted`, `partner` (all four); zone kinds — all nine; flow kinds `data`, `request`, `network`, `access`, `control` (all five); `secure` `tls`, `private-link`, `sso`, `none`, `vpn` (all five); `protocol` on 16 flows; `schedule` on 4; `step` on 6 (the ClickHouse walkthrough 1–5, and one in the Analytics Cloud file); `styles` in 2 files; 2 notes (both the organization files); 3 zone-targeted flows; `nodeStyle: card` (Analytics Server on premises) and `icon` (the other three).

## Design (binding)

- **Four files, one list:** `EXAMPLES` in `src/examples/index.ts`, in this order: Analytics Cloud + Data Gateway, Lakehouse on AWS, Analytics Server on premises, ClickHouse Cloud stack (question 39). Each entry `{ id, label, description, text }`; `id` = the file's basename.
- **Sidebar "Examples" group:** one `SidebarMenuItem > SidebarMenuButton` per example — a button (it replaces the editor text: an action, not navigation), a Lucide `Network` glyph, the label. The entry whose text equals `loadedText` is `isActive` with `aria-current="true"` (question 46). From a dev route (`#icons`, …) opening an example also clears the hash, back to the editor.
- **Edited text confirms first** (destructive-action rule): ui `ConfirmDialog`, tone `destructive`, title `Open “<label>”?`, confirm **Replace my edits**, cancel **Keep editing**. Unedited text loads at once.
- **Slide quality is tuned in one place** — spacing in DG-11's `run-elk.ts`, defects in the DG-05/06/07 component that owns them — never per example.

## Steps

### 1. `src/examples/analytics-cloud-data-gateway.yaml`

```yaml
# yaml-language-server: $schema=../../schema/arch-diagram.v0.schema.json
#
# Analytics Cloud as SaaS in the EU region. The only the organization component the customer runs is the
# Data Gateway VM in the customer's own Azure subscription; it reaches the on-premises
# sources and dials out to Analytics Cloud, so no inbound port is opened. (Plan §4.)
diagram: "0"
title: Analytics Cloud (SaaS) with a customer-hosted Data Gateway and on-premises sources
direction: LR # LR | TB — the ELK direction
nodeStyle: icon # icon | card — default node variant (D5)
theme: org # optional brand theme family for the canvas
legend: auto # auto | none | [owners, providers, edges]

zones:
  - id: customer
    owner: customer # customer | saas | hosted | partner  → boundary style + legend
    title: Customer managed
    children:
      - id: dc
        kind: on-prem
        title: On-premises data center (Vienna)
        children:
          - id: erp
            icon: sap/s4hana
            title: SAP S/4HANA
            subtitle: ERP
          - id: mssql
            type: datastore
            icon: microsoft/sql-server
            title: SQL Server 2022
            class: [pii]
      - id: azure
        kind: cloud-account
        provider: azure
        title: Azure subscription (customer)
        children:
          - id: gateway
            icon: org/data-gateway
            title: Data Gateway – Direct Access
            subtitle: VM, outbound only
      - id: users
        type: actor
        icon: lucide/users
        title: Business users
  - id: org
    owner: saas
    provider: org
    title: Analytics Cloud (EU region)
    children:
      - id: qca
        icon: org/cloud
        title: Analytics Cloud
      - id: qtdi
        icon: org/data-integration-cloud
        title: Data Integration
  - id: snowflake
    owner: saas
    provider: snowflake
    title: Snowflake
    children:
      - id: wh
        type: datastore
        icon: snowflake/warehouse
        title: ANALYTICS_WH

flows: # string shorthand or object form
  - erp -> gateway: CDC
  - mssql -> gateway
  - gateway -> qtdi:
      { label: Outbound only, protocol: HTTPS 443, secure: tls, kind: data, animated: true }
  - qtdi -> wh: { label: Load & transform, kind: data, schedule: hourly }
  - wh -> qca: { label: Direct Query / reload, kind: data, style: dashed, protocol: JDBC }
  - users -> qca: { label: SSO via Entra ID, kind: access, secure: sso }
  - qca <-> qtdi: { label: Catalog sync, kind: control, step: 3 }

styles: # reusable classes, applied via `class:` on nodes / zones / flows
  pii: { tone: warning, badge: PII }

notes:
  - at: gateway
    text: No inbound ports; the gateway dials out to Analytics Cloud.
```

### 2. `src/examples/analytics-server-enterprise-onprem.yaml`

```yaml
# yaml-language-server: $schema=../../schema/arch-diagram.v0.schema.json
#
# Analytics Server on Windows, fully on premises. Users and Analytics Server Mobile reach
# the site through a WAF and reverse proxy in the DMZ; a central node and two rim nodes
# share one repository database and one file share; Active Directory provides the users;
# the signed license key is checked against the organization's license backend; the organization partner
# supports the site over a site-to-site VPN.
diagram: "0"
title: Analytics Server on Windows, on premises with a DMZ
direction: TB
nodeStyle: card
legend: auto

styles:
  tier1: { tone: warning, badge: Tier 1 }

zones:
  - id: corp
    kind: datacenter
    owner: customer
    title: Customer data center (Frankfurt)
    children:
      - id: dmz
        kind: trust-boundary
        title: DMZ
        children:
          - id: waf
            icon: lucide/shield
            title: WAF and reverse proxy
            subtitle: TLS termination
      - id: site
        kind: cluster
        title: Analytics Server site
        children:
          - id: central
            icon: org/sense-enterprise
            title: Central node
            subtitle: Repository, proxy, scheduler master
            class: [tier1]
          - id: rim-engine
            icon: org/sense-enterprise
            title: Rim node (engine)
            subtitle: Consumer apps
          - id: rim-scheduler
            icon: org/sense-enterprise
            title: Rim node (scheduler)
            subtitle: Reloads
      - id: shared
        kind: generic
        title: Shared persistence
        children:
          - id: repo-db
            type: datastore
            icon: lucide/database
            title: Repository database
            subtitle: PostgreSQL
          - id: share
            type: datastore
            icon: lucide/hard-drive
            title: File share (NAS)
            subtitle: Apps, QVDs, logs
      - id: sources
        kind: generic
        title: Data sources
        children:
          - id: mssql
            type: datastore
            icon: microsoft/sql-server
            title: SQL Server
            subtitle: Finance DWH
          - id: s4
            icon: sap/s4hana
            title: SAP S/4HANA
            subtitle: ERP
          - id: files
            type: datastore
            icon: lucide/folder
            title: Flat files
            subtitle: FTP drop
      - id: ad
        icon: lucide/key
        title: Active Directory
        subtitle: Users and groups
  - id: support
    kind: generic
    owner: partner
    title: the organization partner (support)
    children:
      - id: jump
        icon: lucide/monitor
        title: Support workstation

nodes:
  - id: users
    type: actor
    icon: lucide/users
    title: Business users
    subtitle: Browser, hub
  - id: mobile
    type: actor
    icon: lucide/smartphone
    title: Mobile users
    subtitle: Analytics Server Mobile
  - id: licensing
    type: external
    icon: org/org
    title: the organization license backend
    subtitle: license.analyticscloud.com

flows:
  - users -> waf: { label: Hub and apps, kind: request, protocol: HTTPS 443, secure: tls }
  - mobile -> waf: { label: Analytics Server Mobile, kind: request, protocol: HTTPS 443, secure: tls }
  - waf -> central: { label: Virtual proxy, kind: request, protocol: HTTPS 443, secure: tls }
  - central -> rim-engine: { label: Sync, kind: control }
  - central -> rim-scheduler: { label: Sync, kind: control }
  - central -> ad: { label: User sync, kind: access, protocol: LDAPS 636, secure: tls }
  - central -> repo-db: { label: Repository, kind: data, protocol: PostgreSQL 4432 }
  - site -> share: { label: Apps and QVDs, kind: data, protocol: SMB 3 }
  - mssql -> rim-scheduler: { label: Reload, kind: data, protocol: ODBC, schedule: nightly 02:00 }
  - s4 -> rim-scheduler:
      { label: Reload, kind: data, protocol: SAP connector, schedule: nightly 02:00 }
  - files -> rim-scheduler: { label: Flat files, kind: data, protocol: FTP, secure: none }
  - central -> licensing:
      { label: Signed license key, kind: control, protocol: HTTPS 443, secure: tls }
  - jump -> central: { label: Remote support, kind: network, secure: vpn, style: dashed }

notes:
  - at: share
    text: Every node reads the same share; its availability is the site's availability.
```

### 3. `src/examples/clickhouse-cloud-stack.yaml`

```yaml
# yaml-language-server: $schema=../../schema/arch-diagram.v0.schema.json
#
# Real-time analytics on ClickHouse Cloud. Change events leave the customer's Postgres
# through a Confluent Cloud CDC connector, ClickPipes ingests the topic into ClickHouse
# Cloud in the customer's region, and dashboards query it over PrivateLink. Steps 1–5
# walk one order from the database to a dashboard.
diagram: "0"
title: Real-time analytics on ClickHouse Cloud
direction: LR
nodeStyle: icon
legend: auto

zones:
  - id: aws
    kind: cloud-account
    owner: customer
    provider: aws
    title: AWS account (customer)
    children:
      - id: region
        kind: region
        title: eu-central-1
        children:
          - id: orders-db
            type: datastore
            icon: aws/rds
            title: Orders DB
            subtitle: RDS for PostgreSQL
          - id: grafana
            icon: lucide/activity
            title: Grafana
            subtitle: Ops dashboards
          - id: superset
            icon: lucide/bar-chart
            title: Apache Superset
            subtitle: Self-service BI
          - id: endpoint
            icon: aws/privatelink
            title: VPC endpoint
            subtitle: PrivateLink
          - id: archive
            type: datastore
            icon: aws/simple-storage-service
            title: S3 archive
            subtitle: Cold exports
  - id: confluent
    kind: cloud-account
    owner: hosted
    title: Confluent Cloud (dedicated cluster)
    children:
      - id: cdc
        icon: lucide/plug
        title: Postgres CDC connector
        subtitle: Debezium
      - id: topics
        type: queue
        icon: lucide/radio
        title: Kafka topics
        subtitle: orders.*
  - id: clickhouse
    kind: region
    owner: saas
    provider: clickhouse
    title: ClickHouse Cloud (eu-central-1)
    children:
      - id: clickpipes
        icon: clickhouse/clickpipes
        title: ClickPipes
        subtitle: Kafka ingest
      - id: ch
        type: datastore
        icon: clickhouse/clickhouse
        title: ClickHouse service
        subtitle: Production

nodes:
  - id: org
    type: external
    icon: org/cloud
    title: Analytics Cloud
    subtitle: SaaS
  - id: okta
    type: external
    icon: lucide/key
    title: Okta
    subtitle: SSO

flows:
  - orders-db -> cdc: { label: Logical replication, kind: data, step: 1 }
  - cdc -> topics: { label: Change events, kind: data, step: 2 }
  - topics -> clickpipes:
      { label: Consume, kind: data, protocol: Kafka SASL_SSL, secure: tls, step: 3 }
  - clickpipes -> ch: { label: Insert, kind: data, step: 4 }
  - grafana -> ch: { label: Dashboards, kind: request, protocol: HTTPS 8443, secure: tls, step: 5 }
  - superset -> ch: { label: SQL, kind: request, protocol: HTTPS 8443, secure: tls }
  - org -> ch: { label: Direct Query, kind: request, protocol: ODBC, secure: tls }
  - ch -> archive: { label: Export, kind: data, schedule: daily }
  - endpoint -> clickhouse: { label: PrivateLink, kind: network, secure: private-link }
  - okta -> ch: { label: SAML, kind: access, secure: sso }
```

### 4. Validate every example

`lakehouse-aws.yaml` is DG-10's file, unchanged. From the repo root: `pnpm exec prettier --check apps/diagram/src/examples` (Prettier formats YAML; `--write` then re-check if it reports a file). Then from `apps/diagram`:

Zero errors and warnings (info is allowed):

```sh
node --input-type=module -e '
import fs from "node:fs";
import { runnerImport } from "vite";
const load = async (id) => (await runnerImport(id, { configFile: false, logLevel: "error" })).module;
const { checkArchYaml } = await load("./src/spec/dialect/index.ts");
const { LUCIDE_ICONS } = await load("./src/icons/lucide-map.ts");
const icons = new Set([
  ...Object.keys(JSON.parse(fs.readFileSync("public/icons/index.json", "utf8"))),
  ...Object.keys(LUCIDE_ICONS).map((n) => `lucide/${n}`),
]);
let failing = 0;
for (const name of fs.readdirSync("src/examples").filter((f) => f.endsWith(".yaml")).sort()) {
  const { ast, issues } = checkArchYaml(fs.readFileSync(`src/examples/${name}`, "utf8"), icons);
  const bad = issues.filter((i) => i.severity !== "info");
  if (!ast || bad.length > 0) failing += 1;
  const counts = ast ? `${ast.zones.length} zones, ${ast.nodes.length} nodes, ${ast.flows.length} flows` : "not a diagram";
  const info = issues.length - bad.length;
  console.log(!ast || bad.length ? "FAIL" : "PASS", name, `${counts}, ${info} info`,
    ...bad.map((i) => `${i.code}@${i.range?.start.line}:${i.range?.start.col}`));
}
console.log(`${failing} failing`);
process.exit(failing === 0 ? 0 : 1);
'
```

**Check:** exit 0 and exactly:

```text
PASS clickhouse-cloud-stack.yaml 4 zones, 11 nodes, 10 flows, 1 info
PASS lakehouse-aws.yaml 5 zones, 14 nodes, 14 flows, 2 info
PASS analytics-cloud-data-gateway.yaml 5 zones, 7 nodes, 7 flows, 0 info
PASS analytics-server-enterprise-onprem.yaml 6 zones, 14 nodes, 13 flows, 1 info
0 failing
```

Every `icon:` and `provider:` exists (the vendored index plus `lucide/*`):

```sh
node --input-type=module -e '
import fs from "node:fs";
import { runnerImport } from "vite";
const { module } = await runnerImport("./src/icons/lucide-map.ts", { configFile: false, logLevel: "error" });
const names = new Set([
  ...Object.keys(JSON.parse(fs.readFileSync("public/icons/index.json", "utf8"))),
  ...Object.keys(module.LUCIDE_ICONS).map((n) => `lucide/${n}`),
]);
const packs = new Set([...names].map((n) => n.split("/")[0]));
let missing = 0;
for (const name of fs.readdirSync("src/examples").filter((f) => f.endsWith(".yaml")).sort()) {
  const text = fs.readFileSync(`src/examples/${name}`, "utf8");
  const icons = [...text.matchAll(/^\s+icon: (\S+)$/gm)].map((m) => m[1]);
  const providers = [...text.matchAll(/^\s+provider: (\S+)$/gm)].map((m) => m[1]);
  const gone = [...icons.filter((i) => !names.has(i)), ...providers.filter((p) => !packs.has(p))];
  missing += gone.length;
  console.log(name, `${icons.length} icons, ${providers.length} providers`, gone.length ? `MISSING ${gone.join(" ")}` : "all present");
}
console.log(`${names.size} names; ${missing} missing`);
process.exit(missing === 0 ? 0 : 1);
'
```

**Check:** exit 0 and exactly:

```text
clickhouse-cloud-stack.yaml 11 icons, 2 providers, all present
lakehouse-aws.yaml 14 icons, 3 providers, all present
analytics-cloud-data-gateway.yaml 7 icons, 3 providers, all present
analytics-server-enterprise-onprem.yaml 14 icons, 0 providers, all present
707 names; 0 missing
```

Then DG-10's step 13 script (compile, flow-spec validation, round trip). **Check:** its last five lines are:

```text
PASS clickhouse-cloud-stack.yaml 15 nodes, 10 edges
PASS lakehouse-aws.yaml 19 nodes, 14 edges
PASS analytics-cloud-data-gateway.yaml 13 nodes, 7 edges
PASS analytics-server-enterprise-onprem.yaml 21 nodes, 13 edges
0 failing
```

### 5. `src/examples/index.ts` and the sidebar

```ts
/**
 * DG-13 — the example gallery (plan D13 + §11 "Fourth example"). Each YAML file is the
 * source of truth; `?raw` imports it as text (typed by `src/vite-env.d.ts`, DG-09). The
 * `description` is what the sidebar shows as the entry's tooltip; the dialect has no
 * diagram-level `description` key yet (DG-13 findings: dialect v0.1 input).
 */
import clickhouseCloudStack from "./clickhouse-cloud-stack.yaml?raw";
import lakehouseAws from "./lakehouse-aws.yaml?raw";
import orgCloudDataGateway from "./analytics-cloud-data-gateway.yaml?raw";
import orgSenseEnterpriseOnprem from "./analytics-server-enterprise-onprem.yaml?raw";

export interface DiagramExample {
  /** Stable id, the file's basename. */
  id: string;
  /** The sidebar label (short; the YAML `title` is the long form). */
  label: string;
  /** One sentence: what the picture shows. */
  description: string;
  /** The YAML text. */
  text: string;
}

export const EXAMPLES: readonly DiagramExample[] = [
  {
    id: "analytics-cloud-data-gateway",
    label: "Analytics Cloud + Data Gateway",
    description:
      "Analytics Cloud as SaaS; only the Data Gateway VM runs in the customer's Azure subscription, dialling out to the organization.",
    text: orgCloudDataGateway,
  },
  {
    id: "lakehouse-aws",
    label: "Lakehouse on AWS",
    description:
      "Sources land in S3 in the customer's VPC, Databricks transforms, Snowflake serves Analytics Cloud over PrivateLink.",
    text: lakehouseAws,
  },
  {
    id: "analytics-server-enterprise-onprem",
    label: "Analytics Server on premises",
    description:
      "A multi-node Analytics Server on Windows site behind a DMZ, with shared persistence and partner support over VPN.",
    text: orgSenseEnterpriseOnprem,
  },
  {
    id: "clickhouse-cloud-stack",
    label: "ClickHouse Cloud stack",
    description:
      "Postgres change events through Confluent Cloud and ClickPipes into ClickHouse Cloud, queried over PrivateLink.",
    text: clickhouseCloudStack,
  },
];
```

`sidebar-nav.tsx` against DG-04's version (the Icon packs group is untouched):

```diff
--- a/apps/diagram/src/shell/sidebar-nav.tsx
+++ b/apps/diagram/src/shell/sidebar-nav.tsx
@@ -1,5 +1,7 @@
-import { Package } from "lucide-react";
+import { useRef, useState } from "react";
+import { Network, Package } from "lucide-react";
 import {
+  ConfirmDialog,
   SidebarGroup,
   SidebarGroupContent,
   SidebarGroupLabel,
@@ -8,14 +10,31 @@
   SidebarMenuButton,
   SidebarMenuItem,
 } from "@elabs-ai/components-ui";
+// DG-13: the example gallery (src/examples/*.yaml).
+import { EXAMPLES, type DiagramExample } from "../examples";
+import { diagramActions, useDiagram } from "../state/diagram-store";
 // DG-04: the vendored icon packs (public/icons/index.json), per-pack counts.
 import { ICON_PACKS } from "../icons/register-packs";
 import { iconSheetHash, iconSheetVendor } from "../icons/icon-sheet";
 import { useHash } from "../routes/use-hash";
 
+/** DG-13's strings, in one place (`conventions/i18n-strings`). */
+const SIDEBAR_LABELS = {
+  replaceTitle: (label: string) => `Open “${label}”?`,
+  replaceDescription: "Your edits to the current diagram will be replaced. This cannot be undone.",
+  replaceConfirm: "Replace my edits",
+  keepEditing: "Keep editing",
+} as const;
+
+/** Load an example and, from a dev route (`#icons`, `#nodes`, …), return to the editor. */
+function openExample(example: DiagramExample) {
+  diagramActions.loadText(example.text);
+  if (window.location.hash !== "") window.location.hash = "";
+}
+
 /**
- * Left-nav sections for the diagram app shell. "Examples" stays label-only
- * for now (DG-13 fills it with the YAML example gallery). "Icon packs"
+ * Left-nav sections for the diagram app shell. "Examples" (DG-13) loads a YAML example
+ * into the editor, asking first when the text has unsaved edits. "Icon packs"
  * (DG-04) lists every vendored pack with its icon count; clicking one
  * navigates to the "#icons" dev route (app.tsx's hash router) filtered to
  * that vendor. The pack the hash names is marked active (`isActive` paints the row,
@@ -23,12 +42,43 @@
  */
 export function SidebarNav() {
   const activePack = iconSheetVendor(useHash());
+  const loadedText = useDiagram((s) => s.loadedText);
+  const edited = useDiagram((s) => s.text !== s.loadedText);
+  const [pending, setPending] = useState<DiagramExample | null>(null);
+  // P4: library gap — ConfirmDialog has no trigger, and Radix returns focus to the
+  // trigger it knows (none), so a cancelled dialog drops focus on <body>. Return it to the
+  // example button by hand, after the dialog has released its focus trap.
+  // docs/findings/DG-13-examples-review.md.
+  const returnFocusTo = useRef<HTMLButtonElement | null>(null);
+
   return (
     <>
       <SidebarGroup>
         <SidebarGroupLabel>Examples</SidebarGroupLabel>
         <SidebarGroupContent>
-          <SidebarMenu />
+          <SidebarMenu>
+            {EXAMPLES.map((example) => {
+              const active = example.text === loadedText;
+              return (
+                <SidebarMenuItem key={example.id}>
+                  {/* A button, not a link: it replaces the editor text (an action). */}
+                  <SidebarMenuButton
+                    isActive={active}
+                    aria-current={active ? "true" : undefined}
+                    tooltip={example.description}
+                    onClick={(event) => {
+                      if (!edited) return openExample(example);
+                      returnFocusTo.current = event.currentTarget;
+                      setPending(example);
+                    }}
+                  >
+                    <Network aria-hidden="true" />
+                    <span>{example.label}</span>
+                  </SidebarMenuButton>
+                </SidebarMenuItem>
+              );
+            })}
+          </SidebarMenu>
         </SidebarGroupContent>
       </SidebarGroup>
       <SidebarGroup>
@@ -57,6 +107,26 @@
           </SidebarMenu>
         </SidebarGroupContent>
       </SidebarGroup>
+      {/* Destructive-action rule: replacing edited text confirms first. */}
+      <ConfirmDialog
+        open={pending !== null}
+        onOpenChange={(open) => {
+          if (open) return;
+          setPending(null);
+          setTimeout(() => returnFocusTo.current?.focus());
+        }}
+        tone="destructive"
+        title={pending ? SIDEBAR_LABELS.replaceTitle(pending.label) : ""}
+        description={SIDEBAR_LABELS.replaceDescription}
+        confirmLabel={SIDEBAR_LABELS.replaceConfirm}
+        cancelLabel={SIDEBAR_LABELS.keepEditing}
+        onConfirm={() => {
+          // ConfirmDialog keeps itself open on confirm; the app closes it.
+          if (pending) openExample(pending);
+          setPending(null);
+          setTimeout(() => returnFocusTo.current?.focus());
+        }}
+      />
     </>
   );
 }
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local` exit 0; `lint:local` 0 errors.

Browser (`pnpm --filter @elabs-ai/diagram dev` → http://localhost:5180, a visible tab):

- **a.** *(run)* The Examples group lists the four labels in `EXAMPLES` order; **Lakehouse on AWS** has `aria-current="true"`.
- **b.** *(run: the load and `aria-current`; the two scripts were not run on this example)* Click **ClickHouse Cloud stack**: it loads at once (no dialog); the editor's line 8 is `title: Real-time analytics on ClickHouse Cloud`; the top bar heading matches; `aria-current` moved; DG-11's bounds script returns `outside: []` and DG-12's panel script `[]`.
- **c.** *(run: Escape and focus return)* Type one character in the editor, then click **Analytics Cloud + Data Gateway**. **Check:** the dialog **Open “Analytics Cloud + Data Gateway”?** opens; `Escape` closes it, the text is unchanged and `document.activeElement` is that sidebar button. Click again, **Replace my edits**: the example loads, the dialog closes, focus is on the button.
- **d.** Keyboard only: Tab to an Examples button, `Enter` opens it (with the dialog when edited; `Tab` reaches both dialog buttons; the focus ring is visible).

### 6. Domain review against vendor documentation

For each example, check every claim the picture makes — which party runs each zone (`owner`), what sits in the DMZ or the customer account, which link is private, what dials out — against the vendor's own documentation (the organization help for the Data Gateway and Analytics Server on Windows site topology; Databricks and Snowflake for account and PrivateLink placement; Confluent and ClickHouse for ClickPipes and PrivateLink). Cite each page in the findings doc. Where a doc disagrees, fix the YAML and re-run step 4.

**Check:** the findings doc has one "Domain facts" table per example, every row with a URL; step 4 still passes.

### 7. Slide review and tuning

Open each example at **1920×1080**, LR and TB (the top-bar toggle), editor open. Look for: overlap, a zone header covered, an edge through a header or a node, a label collision, a note away from its anchor (the two the organization files have one each), unreadable text at fit zoom. Fix in one place: spacing in `src/layout/run-elk.ts` (DG-11), a component defect in its DG-05/06/07 file. Never add per-example hacks or positions.

**Check:** after any change, DG-11's step 6a/6d and DG-12's step 8a pass again on all four examples (bounds `outside: []`, panel script `[]`), and step 4 still passes. List every change and why in the findings doc. The ClickHouse example's layout was judged poor during hardening (question 44) — start there.

### 8. `docs/findings/DG-13-examples-review.md`

- A screenshot table (step 9's set).
- Domain facts per example with sources (step 6).
- The feature-coverage checklist from **Finding**, each feature with the example (and line) that covers it.
- What still looks wrong, per example.
- Dialect v0.1 input: no diagram-level `description:`; `theme:` is accepted but not applied to the canvas (question 43); zone `description` is dropped by the compiler (question 12); node `provider` is not derived from the icon (question 13); `class: [pii]` versus a `badges:` key (question 38).
- Library gaps hit, with their code comments (`ConfirmDialog` focus return).

**Check:** the file exists; every screenshot link resolves; `pnpm exec prettier --check` on it is clean.

### 9. Screenshot set for the maintainer

At 1920×1080 after fit, editor open, into `apps/diagram/.evidence/DG-13/` (git-ignored): every example in `light` and `dark`; the two the organization examples also in `org-light`; every example once in `light` with `document.documentElement.style.filter = "grayscale(1)"`. Name them `<id>-<theme>.png` / `<id>-greyscale.png` (14 files: eight light and dark, two org-light, four greyscale).

**Check:** 14 files; each shows the whole diagram with the title block and legend clear of nodes. Report the item as `in-progress`, not done: the orchestrator keeps it `in-progress` until the maintainer has reviewed the set and accepted each example explicitly.

### 10. Gates

From the repo root:

```sh
pnpm --filter @elabs-ai/diagram typecheck:local
pnpm --filter @elabs-ai/diagram lint:local
pnpm brand-ui audit --strict apps/diagram/src
pnpm exec prettier --check apps/diagram/src apps/diagram/docs/findings/DG-13-examples-review.md
pnpm check
git status --short
```

**Check:** exit 0 each; lint warnings only `conventions/i18n-strings` (measured: 18, unchanged from DG-12 — the new strings sit in `SIDEBAR_LABELS` and `EXAMPLES`); audit 0 findings; Prettier clean; `git status` lists only paths from `touches`.

## Acceptance

- Four examples load from the sidebar, validate with zero errors and warnings (step 4), and render at 1920×1080 after fit with nothing under the chrome (step 7).
- Switching with edited text asks first; cancelling keeps the text and returns focus to the clicked entry (step 5c).
- The feature-coverage checklist is in the findings doc with the example that covers each feature.
- The maintainer has reviewed step 9's screenshot set and accepted each example explicitly. Until then the item stays `in-progress`.

## Test / gate

Steps 4, 5 (browser), 7, 9 and 10.

## Stop conditions

- An icon or provider from step 4 is missing in the merged index → pick another name that exists (`node -e` against `public/icons/index.json` and `lucide-map.ts`), never add an icon file in this item.
- Step 4 reports a warning or error → fix the YAML; never add a `# expect:` line or relax the check.
- A slide defect needs a per-example position or a special case in code → stop and report; fix it generally or leave it in the findings doc.
- A vendor doc contradicts an example's architecture in a way that changes its story (not a label) → stop and report to the maintainer with the source; do not invent a topology.
- `sidebar-nav.tsx` differs from the version the diff assumes → keep the other change, re-apply only this item's edits.
- "Maximum update depth exceeded" after switching examples → reload; if it reproduces on a fresh load, stop and report the exact sequence (question 59).
- A needed change outside `touches` → stop and report.
- `pnpm check` fails on a DG-13 file → quote the rule and stop; no exemption.

## Notes for later items

- **DG-17:** export these four at the step 9 size; the files are the export test set.
- **DG-18:** the ClickHouse `step:` walkthrough (1–5) is the interactive layer's first story.
- **P4:** the four files become the Storybook stories and the registry block's data unchanged.

## Orchestrator additions (folded in)

- Four `.yaml` files under `src/examples/`, loaded with `?raw` (question 9).
- Sidebar entries are `SidebarMenuButton`s; icons verified with `node -e` (step 4).
- Last step before the gates: a screenshot set for the maintainer; the item stays `in-progress` until he accepts (step 9).
- Scope `apps/diagram/**`; UI only from `@elabs-ai/components-*` plus named `lucide-react` imports; library gaps as `// P4: library gap — …` plus the findings doc.
- Opus. Hardened; the original "Hardening pending" note is resolved by this file. Schedule the maintainer's review before wave 3 starts.

## Orchestrator rulings (2026-09-26, after hardening)

- Every open question in the hardening report is ruled **as recommended**; example order as listed (question 39).
- Every top-level zone in every example carries an explicit `owner:` — the examples must show no `missing-owner` warning (DG-09 addition 20). Re-run `dg13-examples.sh` and quote its real counts.
- Maintainer acceptance is required. At acceptance the orchestrator also asks three product calls held open until then: a visible example description in the sidebar (question 37), whether `theme: org` in a file should restyle the canvas (question 43), and the example order (question 39).

## Wave-2 review fix round (2026-09-26)

The wave-2 review (score 14/24, no blocker, 7 majors, 9 minors) found the examples hard to read at the default split. Five fix lanes run in parallel from `diagram/integrate` at `e00e4910`, each on its own files: layout/edges (M2 routes through ELK bend points with placed labels, M4, M5 zone header minimum width), shell (M1 canvas-only toggle, sidebar collapsed, editor 30 %, m4 heading, m7 phone top bar, m9), canvas chrome (M1 re-fit on resize, legend default, node-aware fit, M3, M7 gap, m1, m4 badge), copy (m2, m3, m5, m6 Analytics Cloud steps 1–5 and "Customer estate", m8), logos (M6 dark marks). Acceptance screenshots are re-taken after they merge; the maintainer's acceptance is asked then.

## Acceptance (2026-09-26)

Maintainer accepted the four examples after the wave-2 review fixes (screenshots `apps/diagram/.evidence/DG-13/acceptance-after-fixes/`), with these rulings:

- **Logos:** Databricks and Snowflake show their symbol only (wordmarks were unreadable in the small slots) — done in `90aaa41f`, crops recorded in `THIRD_PARTY_ICONS.md`.
- **Stories:** keep the corrected vendor stories (Analytics Cloud's gateway lands data in Snowflake; the ClickHouse example has no the organization node).
- **`theme:` in a file (question 43):** accepted by the parser, not applied — the theme menu decides.
- **Sidebar (questions 37, 39):** keep as is — name with a hover-tip description, order Analytics Cloud, Lakehouse, Analytics Server, ClickHouse.

Status: done.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-13-examples.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-13
title: "Examples: lakehouse on AWS, on-prem Analytics Server with DMZ, ClickHouse Cloud stack, Analytics Cloud with Data Gateway; sidebar switcher"
status: done
priority: P0
effort: M (2 days)
wave: 2
depends_on: [DG-08, DG-11, DG-12]
blocks: [DG-17, DG-18]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/examples/analytics-cloud-data-gateway.yaml (new — plan §11's fourth example)
  - apps/diagram/src/examples/analytics-server-enterprise-onprem.yaml (new)
  - apps/diagram/src/examples/clickhouse-cloud-stack.yaml (new)
  - apps/diagram/src/examples/lakehouse-aws.yaml (existing, DG-10 — review; edit only for slide quality or domain accuracy)
  - apps/diagram/src/examples/index.ts (new — the gallery list, `?raw` imports)
  - apps/diagram/src/shell/sidebar-nav.tsx (existing, DG-02/DG-04 — the Examples group)
  - apps/diagram/src/layout/run-elk.ts (existing, DG-11 — only if step 7 needs a spacing change; one place for every example)
  - apps/diagram/src/nodes/*.tsx, apps/diagram/src/edges/*.tsx (existing, DG-05/06/07 — only if step 7 finds a defect that belongs in a component)
  - apps/diagram/docs/findings/DG-13-examples-review.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §2 D13, D9, §11
hardened: 2026-09-26 against diagram/integrate b6b6857a (code typechecked, linted, audited and run on b6b6857a + DG-09's item code; library lines re-read at ee5c91dc, where apps/diagram, packages/flow and the editor's code-editor are unchanged; DG-08 names checked at 74fb0552, re-checked at 13688d8a and b6b6857a)
```
