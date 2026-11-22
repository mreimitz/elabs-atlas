---
type: "Research Output"
title: "Fixtures: three deck slides as marketecture, one as a story slide"
description: "Acceptance fixtures for the deck fidelity contract: deck slides 4 (platform block diagram), 9 (offline AI with two-way arrows) and 13 (hybrid reference) written with the new diagram keys, slide 4 as story HTML with the new design classes, and a sample theme and design patch carrying the deck's colours."
tags: ["research", "output", "RS-36"]
timestamp: "2026-11-22T13:45:00Z"
status: "review"
---

# Fixtures

Labels are generic (no organization or product names); the browser check on the dev app may use the deck's own words in user content. Copy a fixture into `src/spec/dialect/__fixtures__/` (as `valid-marketecture-deck-*.yaml`) when an item's tests need it. Each must validate with no issue once items A1 to A7 have landed.

## Sample theme (dev data only, never in code or the neutral pack)

A stored theme that extends `base`, created on the dev app through the Design area, so the fixtures draw in the deck's colours:

```yaml
theme: deck-sample
version: 1.0.0
extends: base
label: Deck sample
brand:
  accent: "#009845"      # green family
  highlight: "#10CFC9"   # teal family
  contrast: "#93579C"    # purple family
  surface: "#FFFFFF"     # paper
  ink-inverse: "#FFFFFF"
  ink-strong: "#19416C"
diagram:
  ground: "#19416C"      # slide navy
  zone: "#123A63"        # panel
  muted: "#3B6A9E"       # frame line
  typography: "#FFFFFF"
  infra: "#2C5C91"       # blue-grey infrastructure
```

## F1. Slide 4: platform block diagram

```yaml
diagram: "2"
kind: marketecture
title: Platform block diagram
description: Five tiers and shared services, with replaceable blocks
style: { canvas: dark }
density: presentation
legend:
  accent: Analytics
  highlight: Integration
  contrast: AI and MCP
  paper: Data and open formats
  infra: Infrastructure
  dashed: Customer-owned or optional
regions:
  - id: platform
    type: row
    gap: 16
    children:
      - id: tiers
        type: stack
        weight: 4
        gap: 8
        children:
          - id: consumers
            type: row
            role: layer
            title: Consumers and channels
            titlePlacement: cell
            children:
              - { label: Analytics hub in the browser, fill: accent }
              - { label: Embedded apps and APIs, fill: accent }
              - { label: Mobile alerts (new), fill: infra }
              - { label: AI agents through MCP, fill: contrast }
          - id: insight
            type: row
            role: layer
            title: Insight and AI
            titlePlacement: cell
            children:
              - { label: Analytics apps, fill: accent }
              - { label: Reporting and printing, fill: accent }
              - { label: Answers with local LLM, fill: contrast }
              - { label: MCP servers, fill: contrast }
          - id: integration
            type: row
            role: layer
            title: Integration and automation
            titlePlacement: cell
            children:
              - { label: Data pipelines, fill: highlight }
              - { label: Replicate change data capture, fill: highlight }
              - { label: Scheduler and webhooks, fill: accent }
              - { label: Workflow automation, outline: dashed }
          - id: data
            type: row
            role: layer
            title: Data platform
            titlePlacement: cell
            children:
              - { label: Iceberg and Parquet lakehouse, fill: paper }
              - { label: Columnar stores, fill: paper }
              - { label: Data catalog, fill: highlight }
              - { label: Relational databases, outline: dashed }
          - id: sources
            type: row
            role: layer
            title: Sources
            titlePlacement: cell
            children:
              - { label: ERP and CRM, outline: dashed }
              - { label: Operational databases, outline: dashed }
              - { label: Files and APIs, outline: dashed }
              - { label: Streams and IoT, outline: dashed }
      - id: shared
        type: column
        weight: 1
        title: Shared services
        children:
          - { label: Identity, caption: OIDC with your provider, size: card, fill: infra }
          - { label: Observability, caption: OpenTelemetry streams, size: card, fill: infra }
          - { label: Backup and GitOps, caption: Scheduled exports to Git, size: card, fill: infra }
          - { label: Security, caption: "TLS, encryption, secrets", size: card, fill: infra }
          - { label: Containers, caption: Docker and Kubernetes, size: card, fill: infra }
```

## F2. Slide 9: offline AI and agentic access

```yaml
diagram: "2"
kind: marketecture
title: Offline AI and agentic access
description: Local models call platform tools through governed MCP servers
style: { canvas: dark }
density: presentation
regions:
  - id: flow
    type: row
    gap: 40
    children:
      - id: clients
        type: column
        title: Clients
        children:
          - { label: Answers chat, fill: contrast }
          - { label: Agents (MCP clients), fill: contrast }
          - { label: Analytics hub, fill: accent }
      - id: inference
        type: column
        weight: 1.6
        title: Local LLM inference
        children:
          - { label: Inference replica 1, caption: GPU node, size: card, fill: contrast }
          - { label: Inference replica 2, caption: GPU node, size: card, fill: contrast }
          - { label: Load balancer, caption: health checks and failover, size: card, fill: infra }
          - { label: Supported-model list, caption: test routine and named owner, size: card, fill: paper }
      - id: gateway
        type: column
        weight: 1.6
        title: MCP gateway and servers
        children:
          - { label: Gateway, caption: "OAuth, audit log, tool allow-list", size: card, fill: infra }
          - { label: Analytics MCP (read and author), fill: contrast }
          - { label: Pipelines and replication MCP, fill: contrast }
          - { label: Lakehouse and SQL MCP, fill: contrast }
      - id: platform
        type: column
        weight: 1.3
        title: Platform
        children:
          - { label: Analytics, fill: accent }
          - { label: Pipelines, fill: highlight }
          - { label: Replication, fill: highlight }
          - { label: Lakehouse, fill: paper }
  - id: notes
    type: row
    children:
      - { id: resilience, type: panel, title: Resilience, children: [{ text: "Two or more inference replicas. If the LLM is down, dashboards and read-only analytics keep working." }] }
      - { id: quality, type: panel, title: Quality, children: [{ text: "Every supported model gets a tool-use regression test, and the answers team owns support." }] }
      - { id: offline, type: panel, title: Offline, children: [{ text: "Models, images, and updates ship through an internal registry. No internet access is needed." }] }
arrows:
  - clients <-> inference
  - inference <-> gateway
  - gateway -> platform
```

## F3. Slide 13: hybrid reference architecture

```yaml
diagram: "2"
kind: marketecture
title: Hybrid reference architecture
description: Two on-premise sites and the cloud, joined by one data fabric
style: { canvas: dark }
density: presentation
regions:
  - id: control
    type: band
    title: Global control plane
    children:
      - { label: One identity provider, fill: infra }
      - { label: Global catalog and lineage, fill: infra }
      - { label: Unified observability, fill: infra }
      - { label: GitOps and policy as code, fill: infra }
  - id: sites
    type: row
    gap: 32
    children:
      - id: primary
        type: column
        title: Primary site (on-premise)
        children:
          - { label: Analytics multi-node HA, fill: accent }
          - { label: Pipelines and replication, fill: highlight }
          - { label: "Lakehouse, Iceberg, and columnar stores", fill: paper }
      - id: secondary
        type: column
        title: Secondary site (on-premise or sovereign)
        children:
          - { label: Analytics warm standby, fill: accent }
          - { label: Pipelines and replication standby, fill: highlight }
          - { label: Lakehouse replica, fill: paper }
      - id: cloud
        type: column
        title: Cloud (vendor cloud and public cloud)
        children:
          - { label: Cloud analytics, fill: zone-vendor-cloud }
          - { label: Cloud pipelines, fill: highlight }
          - { label: Cloud object storage replica, fill: paper }
  - id: fabric
    type: band
    title: Hybrid data fabric
    children:
      - { label: "Iceberg replication, sync and async", fill: paper }
      - { label: CDC streams with replication, fill: highlight }
      - { label: "Federated SQL: query in place", outline: dashed }
      - { label: Placement by policy and residency, fill: infra }
arrows:
  - control <-> sites
  - primary <-> secondary
  - secondary <-> cloud
  - sites <-> fabric
```

## F4. Slide 4 as a story slide

Design patch (on a copy of the `corporate` story design on the dev app; adds tokens B1, outlines B2, a size-qualified contrast rule B5):

```yaml
tokens:
  surface-panel: "#123A63"
  infra: "#2C5C91"
  infra-deep: "#1D4D80"
  line: "#3B6A9E"
contrast:
  allowed:
    - { ink: [ink-inverse], on: [surface-panel, infra, infra-deep, line] }
    - { ink: [ink-inverse], on: [highlight, muted], minPx: 22, weight: bold }
vocabulary:
  fills: { surface-panel: ink-inverse, infra: ink-inverse, infra-deep: ink-inverse, line: ink-inverse }
  outlines: [line, ink-inverse]
  grid: [2, 3, 4, 5]
```

Slide body (layout `freeform` or `title-content`, dark surface; one row shown, the other four repeat it):

```html
<div class="u-row u-gap-3">
  <div class="pr-card pr-fill-surface-panel pr-outline-line u-grid-5 u-gap-2">
    <div class="pr-card pr-fill-infra t-small u-bold">Consumers and channels</div>
    <div class="pr-card pr-fill-accent t-small u-bold">Analytics hub in the browser</div>
    <div class="pr-card pr-fill-accent t-small u-bold">Embedded apps and APIs</div>
    <div class="pr-card pr-fill-infra t-small u-bold">Mobile alerts (new)</div>
    <div class="pr-card pr-fill-contrast t-small u-bold">AI agents through MCP</div>
  </div>
  <!-- integration row: teal tiles with dark ink (B6) and a dashed tile -->
  <div class="pr-card pr-fill-highlight u-ink-ink-strong t-small u-bold">Data pipelines</div>
  <div class="pr-card pr-outline-dashed-ink-inverse t-small u-bold">Workflow automation</div>
  <span class="u-arrow-both"></span>
  <span data-icon="<set>/<name>" class="ic-md"></span>
</div>
```

# Citations

- [Contract](contract.md)
- [Topic](../topic.md)
