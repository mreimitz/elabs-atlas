---
kind: internal-update
template: deck-rebuild
title: Hybrid Platform Architecture
team: "Architecture"
---

--- {#s-01 layout=cover}
# Hybrid Data, Analytics and AI Platform Architecture
## A detailed technical blueprint designed for resilience
::slot{name=presenter}
**Architecture working draft**
Bring your own infrastructure
::slot{name=date}
November 2026

--- {#s-02 layout=title-content surface=light}
# Design Principles
## Six rules that every layer of the platform follows
:::box{x=0 y=0 w=31.9 h=43}
:::card{title="Bring Your Own Infrastructure" icon="lucide/server" look=inline}
Runs on your servers, hypervisors and orchestrators. No cloud dependency, and fully usable offline.
:::
:::
:::box{x=34.05 y=0 w=31.9 h=43}
:::card{title="Modular by Design" icon="lucide/package" look=inline}
Untick what you already own, such as a database or a replication tool. Platform components fill the gaps.
:::
:::
:::box{x=68.1 y=0 w=31.9 h=43}
:::card{title="Open Data Formats" icon="lucide/database" look=inline}
Open table and file formats sit alongside the native format, so your data is never locked in.
:::
:::
:::box{x=0 y=47.5 w=31.9 h=43}
:::card{title="Resilient by Default" icon="lucide/shield-check" look=inline}
No single point of failure in the data path. Every tier has a failover and a restore path.
:::
:::
:::box{x=34.05 y=47.5 w=31.9 h=43}
:::card{title="Offline AI" icon="lucide/brain" look=inline}
Local models behind tool servers, with a supported-model list and a test routine for each model.
:::
:::
:::box{x=68.1 y=47.5 w=31.9 h=43}
:::card{title="One Front Door" icon="lucide/monitor" look=inline}
One landing page, one identity provider, and one monitoring stream across all consoles.
:::
:::

--- {#s-03 layout=section}
# On-Premise Reference Architecture
Everything runs inside your perimeter

--- {#s-04 layout=title-content footnote="Dashed blocks are customer-owned or optional. Untick them when you already have an equivalent."}
# Platform Block Diagram
## Five tiers and shared services, with replaceable blocks
:::box{x=0 y=0 w=100 h=93}
<div class="u-grid-5 u-gap-2 u-fill t-caption u-bold">
<div class="u-span-4 u-col u-gap-1">
<div class="pr-group u-row u-gap-2 u-stretch u-fill">
<div class="pr-tile pr-fill-steel u-fill u-col u-middle u-center">Consumers and channels</div>
<div class="pr-tile pr-fill-leaf u-fill u-col u-middle u-center" data-legend="Analytics">Web portal in the browser</div>
<div class="pr-tile pr-fill-leaf u-fill u-col u-middle u-center">Embedded apps and APIs</div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center">Mobile alerts (new)</div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center" data-legend="AI and agent tools">AI agents through tool servers</div>
</div>
<div class="pr-group u-row u-gap-2 u-stretch u-fill">
<div class="pr-tile pr-fill-steel u-fill u-col u-middle u-center">Insight and AI</div>
<div class="pr-tile pr-fill-leaf u-fill u-col u-middle u-center">Analytics apps</div>
<div class="pr-tile pr-fill-leaf u-fill u-col u-middle u-center">Reporting and printing</div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center">Answers with a local model</div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center">Tool servers</div>
</div>
<div class="pr-group u-row u-gap-2 u-stretch u-fill">
<div class="pr-tile pr-fill-steel u-fill u-col u-middle u-center">Integration and automation</div>
<div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center" data-legend="Integration">Data pipelines</div>
<div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center">Change data capture</div>
<div class="pr-tile pr-fill-leaf u-fill u-col u-middle u-center">Scheduler and webhooks</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center" data-legend="Customer-owned or optional">Workflow automation</div>
</div>
<div class="pr-group u-row u-gap-2 u-stretch u-fill">
<div class="pr-tile pr-fill-steel u-fill u-col u-middle u-center">Data platform</div>
<div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center" data-legend="Data and open formats">Open table lakehouse</div>
<div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center">Columnar file stores</div>
<div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center">Data catalog</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center">Existing databases</div>
</div>
<div class="pr-group u-row u-gap-2 u-stretch u-fill">
<div class="pr-tile pr-fill-steel u-fill u-col u-middle u-center">Sources</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center">ERP and CRM</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center">Operational databases</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center">Files and APIs</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center">Streams and IoT</div>
</div>
</div>
<div class="pr-group u-gap-2">
<div class="pr-group-label">Shared services</div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center" data-legend="Infrastructure"><strong>Identity</strong><span class="u-regular">Single sign-on with your provider</span></div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center"><strong>Observability</strong><span class="u-regular">Telemetry streams</span></div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center"><strong>Backup and versioning</strong><span class="u-regular">Scheduled exports to version control</span></div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center"><strong>Security</strong><span class="u-regular">TLS, encryption, secrets</span></div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center"><strong>Containers</strong><span class="u-regular">Container runtime and orchestrator</span></div>
</div>
</div>
:::
:::box{x=0 y=95 w=100 h=5}
<div class="u-legend"></div>
:::

--- {#s-05 layout=title-content footnote="Based on the vendor's multi-node reference diagrams. Ports shown are defaults and can be changed."}
# Analytics Tier: Multi-Node High Availability
## Load-balanced consumers, failover central nodes, replicated storage
<div class="u-col u-gap-2 t-caption">
<div class="u-row u-gap-1 u-stretch">
<div class="u-col u-gap-1">
<div class="pr-tile pr-fill-frame u-col u-middle u-center u-bold">Users in a web browser</div>
<div class="u-row u-middle"><span class="u-arrow-down"></span></div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center"><strong>Load balancer pair</strong><span>Virtual IP and health checks</span><span>Ports 80 and 443</span></div>
</div>
<div class="u-col u-middle"><span class="u-arrow-right"></span></div>
<div class="pr-group u-fill">
<div class="pr-group-label">Consumer nodes (proxy and engine)</div>
<div class="u-row u-gap-2">
<div class="pr-tile pr-fill-night u-fill u-gap-2"><strong>Consumer node 1</strong><div class="u-grid-2 u-gap-1 u-bold u-center"><div class="pr-tile pr-fill-leaf">PRX</div><div class="pr-tile pr-fill-leaf">ENG</div><div class="pr-tile pr-fill-leaf">PRN</div><div class="pr-tile pr-fill-leaf">REP</div><div class="pr-tile pr-fill-leaf">DSP</div></div></div>
<div class="pr-tile pr-fill-night u-fill u-gap-2"><strong>Consumer node 2</strong><div class="u-grid-2 u-gap-1 u-bold u-center"><div class="pr-tile pr-fill-leaf">PRX</div><div class="pr-tile pr-fill-leaf">ENG</div><div class="pr-tile pr-fill-leaf">PRN</div><div class="pr-tile pr-fill-leaf">REP</div><div class="pr-tile pr-fill-leaf">DSP</div></div></div>
</div>
<span class="u-regular">Add nodes to scale users. Run N+1 so one node can fail.</span>
</div>
<div class="u-col u-middle"><span class="u-arrow-right"></span></div>
<div class="pr-group">
<div class="pr-group-label">Scheduler nodes</div>
<div class="pr-tile pr-fill-night u-gap-2"><strong>Scheduler node 1</strong><div class="u-grid-2 u-gap-1 u-bold u-center"><div class="pr-tile pr-fill-leaf">SCH</div><div class="pr-tile pr-fill-leaf">REP</div></div></div>
<div class="pr-tile pr-fill-night u-gap-2"><strong>Scheduler node 2</strong><div class="u-grid-2 u-gap-1 u-bold u-center"><div class="pr-tile pr-fill-leaf">SCH</div><div class="pr-tile pr-fill-leaf">REP</div></div></div>
</div>
<div class="u-col u-middle"><span class="u-arrow-right"></span></div>
<div class="pr-group u-fill">
<div class="pr-group-label">Storage layer</div>
<div class="u-row u-stretch"><div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center"><strong>Database</strong><span>primary</span></div><div class="u-col u-middle"><span class="u-arrow-right">sync</span></div><div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center"><strong>Database</strong><span>replica</span></div></div>
<div class="u-row u-stretch"><div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center"><strong>File share</strong><span>primary</span></div><div class="u-col u-middle"><span class="u-arrow-right"></span></div><div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center"><strong>File share</strong><span>replica</span></div></div>
<span class="u-regular">Automatic failover with a cluster manager, and an external repository database</span>
</div>
</div>
<div class="u-row u-gap-2 u-stretch">
<div class="pr-group">
<div class="pr-group-label">Key</div>
<div class="u-col"><span>PRX proxy</span><span>ENG engine</span><span>SCH scheduler</span><span>REP repository</span><span>DSP dispatcher</span><span>PRN printing</span></div>
</div>
<div class="pr-group u-fill">
<div class="pr-group-label">Active central node (manager scheduler)</div>
<div class="u-row u-gap-2"><div class="u-grid-2 u-gap-1 u-bold u-center u-fill"><div class="pr-tile pr-fill-leaf">PRX</div><div class="pr-tile pr-fill-leaf">ENG</div><div class="pr-tile pr-fill-leaf">REP</div><div class="pr-tile pr-fill-leaf">DSP</div><div class="pr-tile pr-fill-leaf">SCH</div><div class="pr-tile pr-fill-leaf">PRN</div></div><div class="u-col u-fill"><strong>Owns the repository write role and the task master</strong><span>Fails over to the passive node</span></div></div>
</div>
<div class="u-col u-middle"><span class="u-arrow-both"></span></div>
<div class="pr-group u-fill">
<div class="pr-group-label">Passive central node (worker scheduler)</div>
<div class="u-row u-gap-2"><div class="u-grid-2 u-gap-1 u-bold u-center u-fill"><div class="pr-tile pr-fill-leaf">PRX</div><div class="pr-tile pr-fill-leaf">ENG</div><div class="pr-tile pr-fill-leaf">REP</div><div class="pr-tile pr-fill-leaf">DSP</div><div class="pr-tile pr-fill-leaf">SCH</div><div class="pr-tile pr-fill-leaf">PRN</div></div><div class="u-col u-fill"><strong>Runs reloads while waiting</strong><span>Takes over the central role on failure</span></div></div>
</div>
<div class="pr-group">
<div class="pr-group-label">Key ports</div>
<div class="u-col"><span>80, 443 clients</span><span>4242, 4444 REP</span><span>4239 REP socket</span><span>4747 ENG</span><span>4899 PRN</span><span>5050 SCH</span><span>5432 DB</span><span>445 SMB share</span></div>
</div>
</div>
</div>

--- {#s-06 layout=title-content footnote="Design patterns to validate with engineering: the capture and pipeline servers are not natively clustered."}
# Integration Tier: Capture and Pipelines
## Change data capture and visual pipelines feed the lakehouse and file stores
:::box{x=0 y=0 w=100 h=74}
<div class="u-row u-gap-2 u-stretch u-fill t-caption">
<div class="pr-group u-gap-2">
<div class="pr-group-label">Sources</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center u-bold">ERP and CRM</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center u-bold">Databases</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center u-bold">Files and APIs</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center u-bold">Streams and IoT</div>
</div>
<div class="u-col u-middle"><span class="u-arrow-right"></span></div>
<div class="pr-group u-fill u-gap-1">
<div class="pr-group-label">Ingest and transform</div>
<span class="u-bold u-ink-lagoon">CHANGE DATA CAPTURE</span>
<div class="u-row u-stretch"><div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center"><strong>Capture server</strong><span>active</span></div><div class="u-col u-middle"><span class="u-arrow-right"></span></div><div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center"><strong>Capture server</strong><span>standby</span></div></div>
<div class="pr-tile pr-fill-lagoon u-center">Control console: monitor and control all tasks</div>
<span class="u-bold u-ink-lagoon">PIPELINES</span>
<div class="u-row u-gap-1 u-stretch u-bold"><div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center">Administration console</div><div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center">Job server 1</div><div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center">Job server 2</div></div>
<div class="pr-tile pr-fill-lagoon u-center">Data catalog: active and passive pair</div>
<div class="pr-tile pr-outline-dashed-paper u-center">Projects stored in version control</div>
</div>
<div class="u-col u-middle"><span class="u-arrow-right"></span></div>
<div class="u-row u-gap-2 u-stretch u-fill">
<div class="pr-group u-gap-2 u-fill">
<div class="pr-group-label">Targets</div>
<div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center"><strong>Landing zone</strong><span>open table and file formats</span></div>
<div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center"><strong>Columnar file stores</strong><span>replicated file share</span></div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center"><strong>Warehouse or database</strong><span>optional, customer-owned</span></div>
</div>
<div class="u-col u-middle"><span class="u-arrow-right"></span></div>
<div class="pr-group u-gap-2 u-fill">
<div class="pr-group-label">Consume</div>
<div class="pr-tile pr-fill-leaf u-col u-middle u-center u-bold"><strong>Reload tasks</strong><span>central scheduler</span></div>
<div class="pr-tile pr-fill-leaf u-col u-middle u-center u-bold"><strong>Analytics apps</strong><span>in-memory engine</span></div>
<span class="u-regular">Pipelines trigger reloads by calling the analytics reload endpoint through a webhook.</span>
</div>
</div>
</div>
:::
:::box{x=0 y=77.5 w=32.6 h=20.5}
:::callout{kicker="Capture" look=kicker}
Active and standby servers share task state. After failover, tasks resume from the source log position.
:::
:::
:::box{x=33.7 y=77.5 w=32.6 h=20.5}
:::callout{kicker="Pipelines" look=kicker}
Two or more job servers. Jobs are idempotent and restartable, and projects live in version control.
:::
:::
:::box{x=67.4 y=77.5 w=32.6 h=20.5}
:::callout{kicker="Catalog" look=kicker}
Active and passive pair. The metadata database is replicated like the analytics repository.
:::
:::

--- {#s-07 layout=title-content footnote="Object store can be customer-owned or any compatible product. One columnar file holds one table."}
# Data Platform Tier: Open Lakehouse
## Object storage across racks, with open tables readable by any engine
:::box{x=0 y=0 w=100 h=74}
<div class="u-row u-gap-2 u-stretch u-fill t-caption">
<div class="pr-group u-gap-3">
<div class="pr-group-label">Writers</div>
<div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center u-bold">Change data capture</div>
<div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center u-bold">Data pipelines</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center u-bold">Batch and file loads</div>
</div>
<div class="u-col u-middle"><span class="u-arrow-right"></span></div>
<div class="pr-group u-fill">
<div class="pr-group-label">Open lakehouse</div>
<div class="u-row u-gap-2 u-stretch"><div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center"><strong>Table catalog</strong><span>two replicas behind a load balancer</span></div><div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center"><strong>Catalog database</strong><span>primary and replica</span></div></div>
<div class="pr-group u-fill">
<div class="pr-group-label">Object store: erasure coded, versioned, object lock</div>
<div class="u-row u-gap-2"><div class="pr-tile pr-fill-night u-fill u-gap-1"><span class="u-bold">RACK A</span><div class="u-row u-gap-2 u-bold"><div class="pr-tile pr-fill-frame u-fill u-center">Storage node 1</div><div class="pr-tile pr-fill-frame u-fill u-center">Storage node 2</div></div></div><div class="pr-tile pr-fill-night u-fill u-gap-1"><span class="u-bold">RACK B</span><div class="u-row u-gap-2 u-bold"><div class="pr-tile pr-fill-frame u-fill u-center">Storage node 3</div><div class="pr-tile pr-fill-frame u-fill u-center">Storage node 4</div></div></div></div>
</div>
<div class="u-row u-gap-2 u-stretch"><div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center"><strong>Columnar file share</strong><span>replicated and snapshotted</span></div><div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center"><strong>Immutable backup copy</strong><span>object lock, second site</span></div></div>
</div>
<div class="u-col u-middle"><span class="u-arrow-right"></span></div>
<div class="pr-group u-gap-3">
<div class="pr-group-label">Readers</div>
<div class="pr-tile pr-fill-leaf u-fill u-col u-middle u-center u-bold">Analytics engine</div>
<div class="pr-tile pr-outline-dashed-paper u-fill u-col u-middle u-center"><strong>SQL and federation engine</strong><span>optional</span></div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center u-bold">Tool servers and AI services</div>
</div>
</div>
:::
:::box{x=0 y=77.5 w=32.6 h=20.5}
:::callout{kicker="Placement" look=kicker}
Data spreads across two racks. Losing a rack or any single node keeps every object readable.
:::
:::
:::box{x=33.7 y=77.5 w=32.6 h=20.5}
:::callout{kicker="Time travel" look=kicker}
Table snapshots roll back a bad load. Catalog metadata is backed up daily.
:::
:::
:::box{x=67.4 y=77.5 w=32.6 h=20.5}
:::callout{kicker="Ransomware" look=kicker}
Object lock keeps an immutable copy, and a second copy ships to the secondary site.
:::
:::

--- {#s-08 layout=title-content footnote="Containers for the analytics servers are being explored. Virtual machines remain the baseline."}
# Containerised Deployment View
## Linux containers for services, virtual machines for the analytics servers
:::box{x=0 y=0 w=100 h=100}
<div class="u-grid-4 u-gap-2 u-fill t-caption u-bold">
<div class="pr-group u-gap-2">
<div class="pr-group-label">Platform stack</div>
<div class="pr-tile pr-fill-leaf u-fill u-col u-middle u-center">Applications and containers</div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center">Orchestration</div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center">Container engine</div>
<div class="pr-tile pr-fill-deep u-fill u-col u-middle u-center">Host OS: Linux and Windows</div>
<div class="pr-tile pr-fill-deep u-fill u-col u-middle u-center">Hardware: servers, 2+ racks</div>
</div>
<div class="u-span-3 u-col u-gap-2">
<div class="u-grid-2 u-gap-2 u-fill">
<div class="pr-group">
<div class="pr-group-label">Linux worker pool</div>
<div class="u-grid-2 u-gap-1 u-fill"><div class="pr-tile pr-fill-lagoon u-center">Job servers</div><div class="pr-tile pr-fill-lagoon u-center">Capture servers</div><div class="pr-tile pr-fill-paper u-center">Table catalog</div><div class="pr-tile pr-fill-violet u-center">Tool servers</div><div class="pr-tile pr-outline-dashed-paper u-center">Automation (optional)</div><div class="pr-tile pr-fill-frame u-center">Observability stack</div></div>
</div>
<div class="pr-group">
<div class="pr-group-label">Windows pool</div>
<div class="pr-tile pr-fill-leaf u-col u-center"><strong>Analytics servers on virtual machines</strong><span>supported baseline</span></div>
<div class="pr-tile pr-outline-dashed-paper u-col u-center"><strong>Analytics servers in containers</strong><span class="u-regular">exploration: slow to build, fast to deploy</span></div>
<span class="u-regular">Containers would speed scaling and rebuilds.</span>
</div>
</div>
<div class="u-grid-3 u-gap-2 u-fill">
<div class="pr-group">
<div class="pr-group-label">GPU pool</div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center">Inference replicas (2+)</div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center"><strong>Model registry</strong><span class="u-regular">supported-model list</span></div>
</div>
<div class="pr-group">
<div class="pr-group-label">Control plane</div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center"><strong>Orchestrator control plane</strong><span class="u-regular">3 nodes</span></div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center"><strong>Ingress</strong><span class="u-regular">load balancer pair</span></div>
</div>
<div class="pr-group">
<div class="pr-group-label">Persistent storage</div>
<div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center">External database cluster</div>
<div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center">Compatible object store</div>
<div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center">Replicated file share</div>
</div>
</div>
</div>
</div>
:::

--- {#s-09 layout=title-content footnote="Models behave differently with tools, so only tested models are supported."}
# Offline AI and Agentic Access
## Local models call platform tools through governed tool servers
:::box{x=0 y=0 w=100 h=74}
<div class="u-row u-gap-2 u-stretch u-fill t-caption">
<div class="pr-group u-gap-3">
<div class="pr-group-label">Clients</div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center u-bold">Answers chat</div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center u-bold">Agents (tool clients)</div>
<div class="pr-tile pr-fill-leaf u-fill u-col u-middle u-center u-bold">Analytics portal</div>
</div>
<div class="u-col u-middle"><span class="u-arrow-both"></span></div>
<div class="pr-group u-fill">
<div class="pr-group-label">Local model inference</div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center"><strong>Inference replica 1</strong><span>GPU node</span></div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center"><strong>Inference replica 2</strong><span>GPU node</span></div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center"><strong>Load balancer</strong><span>health checks and failover</span></div>
<div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center"><strong>Supported-model list</strong><span>test routine and named owner</span></div>
</div>
<div class="u-col u-middle"><span class="u-arrow-both"></span></div>
<div class="pr-group u-fill">
<div class="pr-group-label">Tool gateway and servers</div>
<div class="pr-tile pr-fill-frame u-fill u-col u-middle u-center"><strong>Gateway</strong><span>OAuth, audit log, tool allow-list</span></div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center u-bold">Analytics tools (read and author)</div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center u-bold">Pipeline and capture tools</div>
<div class="pr-tile pr-fill-violet u-fill u-col u-middle u-center u-bold">Lakehouse and SQL tools</div>
</div>
<div class="u-col u-middle"><span class="u-arrow-right"></span></div>
<div class="pr-group">
<div class="pr-group-label">Platform</div>
<div class="pr-tile pr-fill-leaf u-fill u-col u-middle u-center u-bold">Analytics</div>
<div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center u-bold">Pipelines</div>
<div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center u-bold">Change data capture</div>
<div class="pr-tile pr-fill-paper u-fill u-col u-middle u-center u-bold">Lakehouse</div>
</div>
</div>
:::
:::box{x=0 y=77.5 w=32.6 h=20.5}
:::callout{kicker="Resilience" look=kicker}
Two or more inference replicas. If the model is down, dashboards and read-only analytics keep working.
:::
:::
:::box{x=33.7 y=77.5 w=32.6 h=20.5}
:::callout{kicker="Quality" look=kicker}
Every supported model gets a tool-use regression test, and the answers team owns support.
:::
:::
:::box{x=67.4 y=77.5 w=32.6 h=20.5}
:::callout{kicker="Offline" look=kicker}
Models, images, and updates ship through an internal registry. No internet access is needed.
:::
:::

--- {#s-10 layout=title-content-light}
# Resilience Matrix: On-Premise
## Every tier survives a node loss, and the stack survives a site loss
| Tier and component | Resilience pattern | Failure tolerated | Design target |
| --- | --- | --- | --- |
| Edge: load balancers | Active pair with virtual IP | One balancer | Seconds |
| Analytics: consumers | N+1 nodes, sessions rebalanced by proxy | One node | Seconds, users reconnect |
| Analytics: central | Active and passive central nodes | Active node | Minutes |
| Repository database | External database, sync replica, auto failover | Primary database | RPO 0, RTO minutes |
| Apps and data files | Replicated file share with snapshots | File server | RPO near 0 |
| Integration: capture | Active and standby, resume from log position | Server or task | No data loss at source |
| Integration: pipelines | Two job servers, idempotent restartable jobs | Job server | Rerun from checkpoint |
| Lakehouse object store | Erasure coding across racks, versioning | Node or rack | No downtime |
| Backup | Three copies, two media, one immutable offsite | Ransomware, deletion | Restore drills each quarter |

Design targets are starting points to validate in a proof of concept, not product guarantees.

--- {#s-11 layout=title-content surface=light}
# Shared Services
## Identity, monitoring, backup, and security are common to every tier
:::box{x=0 y=0 w=49 h=48.5}
:::card{title="Identity" icon="lucide/key-round" look=inline}
- OIDC and OAuth with your existing identity provider or directory
- A bundled provider only when no provider exists
- OAuth on the analytics servers is already used for agent tools
:::
:::
:::box{x=51 y=0 w=49 h=48.5}
:::card{title="Observability" icon="lucide/activity" look=inline}
- Telemetry collectors push to your monitoring and dashboard tools
- One event stream for job failures and KPIs
- Alerts by email, webhook, and mobile push
:::
:::
:::box{x=0 y=52.5 w=49 h=47.5}
:::card{title="Backup and Promotion" icon="lucide/refresh-cw" look=inline}
- A worker exports apps and configuration as JSON and XML to version control on a schedule
- Pipeline projects in version control, database with write-ahead log archiving
- Object lock for immutable copies
:::
:::
:::box{x=51 y=52.5 w=49 h=47.5}
:::card{title="Security" icon="lucide/shield" look=inline}
- TLS between every tier and encryption at rest
- Secrets in a vault, never in job definitions
- Network segments per tier, with only the ports shown on the tier slides open
:::
:::

--- {#s-12 layout=section-mirrored}
# Hybrid Architecture
Store anywhere, move anywhere, and duplicate for resilience

--- {#s-13 layout=title-content footnote="The secondary site can be a second data centre or a sovereign cloud. Cloud services are optional."}
# Hybrid Reference Architecture
## Two on-premise sites and the cloud, joined by one data fabric
:::box{x=0 y=0 w=100 h=100}
<div class="u-col u-gap-1 t-caption u-bold u-fill">
<div class="pr-group">
<div class="pr-group-label">Global control plane</div>
<div class="u-grid-4 u-gap-2"><div class="pr-tile pr-fill-frame u-center">One identity provider</div><div class="pr-tile pr-fill-frame u-center">Global catalog and lineage</div><div class="pr-tile pr-fill-frame u-center">Unified observability</div><div class="pr-tile pr-fill-frame u-center">Versioned policy as code</div></div>
</div>
<div class="u-grid-3 u-gap-2"><div class="u-row u-middle"><span class="u-arrow-both-v"></span></div><div class="u-row u-middle"><span class="u-arrow-both-v"></span></div><div class="u-row u-middle"><span class="u-arrow-both-v"></span></div></div>
<div class="u-row u-stretch u-fill">
<div class="pr-group u-fill">
<div class="pr-group-label">Primary site (on-premise)</div>
<div class="pr-tile pr-fill-leaf u-col u-middle u-center u-fill">Analytics multi-node HA</div>
<div class="pr-tile pr-fill-lagoon u-col u-middle u-center u-fill">Pipelines and capture</div>
<div class="pr-tile pr-fill-paper u-col u-middle u-center u-fill">Lakehouse and file stores</div>
</div>
<div class="u-col u-middle"><span class="u-arrow-both"></span></div>
<div class="pr-group u-fill">
<div class="pr-group-label">Secondary site (on-premise or sovereign)</div>
<div class="pr-tile pr-fill-leaf u-col u-middle u-center u-fill">Analytics warm standby</div>
<div class="pr-tile pr-fill-lagoon u-col u-middle u-center u-fill">Pipelines and capture standby</div>
<div class="pr-tile pr-fill-paper u-col u-middle u-center u-fill">Lakehouse replica</div>
</div>
<div class="u-col u-middle"><span class="u-arrow-both"></span></div>
<div class="pr-group u-fill">
<div class="pr-group-label">Cloud (managed and public cloud)</div>
<div class="pr-tile pr-fill-petrol u-col u-middle u-center u-fill">Cloud analytics</div>
<div class="pr-tile pr-fill-lagoon u-col u-middle u-center u-fill">Cloud pipelines</div>
<div class="pr-tile pr-fill-paper u-col u-middle u-center u-fill">Cloud object storage replica</div>
</div>
</div>
<div class="u-grid-3 u-gap-2"><div class="u-row u-middle"><span class="u-arrow-both-v"></span></div><div class="u-row u-middle"><span class="u-arrow-both-v"></span></div><div class="u-row u-middle"><span class="u-arrow-both-v"></span></div></div>
<div class="pr-group">
<div class="pr-group-label">Hybrid data fabric</div>
<div class="u-grid-4 u-gap-2"><div class="pr-tile pr-fill-paper u-center">Table replication, sync and async</div><div class="pr-tile pr-fill-lagoon u-center">Change streams with capture</div><div class="pr-tile pr-outline-dashed-paper u-center">Federated SQL: query in place</div><div class="pr-tile pr-fill-frame u-center">Placement by policy and residency</div></div>
</div>
</div>
:::

--- {#s-14 layout=title-content surface=light}
# Store, Move, and Duplicate Your Data
## Policy decides where data lives, how it travels, and how many copies exist
:::box{x=0 y=0 w=31.9 h=76}
:::card{title="Store Anywhere" icon="lucide/hard-drive" look=inline-large}
- Open formats: tables readable by any engine
- On-premise object store, sovereign cloud, or public cloud
- Placement by classification, residency, and cost
- Catalog records where every dataset lives
:::
:::
:::box{x=34.05 y=0 w=31.9 h=76}
:::card{title="Move Anywhere" icon="lucide/network" look=inline-large}
- Capture: continuous, log-based change data capture
- Pipelines: batch and ELT pipelines
- Table replication and snapshot shipping
- Federated query when data must not move
:::
:::
:::box{x=68.1 y=0 w=31.9 h=76}
:::card{title="Duplicate for Resilience" icon="lucide/cloud" look=inline-large}
- Sync replica inside a metro area, with no data loss
- Async replica across regions, with minutes of lag
- Immutable backup copy kept offline or under object lock
- Three copies, two media, one offsite, restore tested
:::
:::
:::box{x=0 y=80.5 w=100 h=16.5}
:::callout{kicker="Example policy" look=kicker}
Restricted data in one region is stored on both on-premise sites, copied between them in sync, and never replicated to a public cloud.
:::
:::

--- {#s-15 layout=title-content-light}
# Hybrid Replication Patterns
## Pick the pattern per dataset, not per platform
| Pattern | How it works | RPO | RTO | Best for |
| --- | --- | --- | --- | --- |
| Sync metro replica | Two sites within metro latency, synchronous writes | 0 | Minutes | Repository, core files, critical tables |
| Active and passive DR | Async replication to a warm standby site | Minutes | Under 1 hour | Whole-site disaster recovery |
| Active and active reads | Both sites serve local reads, change capture keeps tables in step | Seconds | Seconds | Regional users, low latency |
| Cloud offload | Tables replicated to cloud storage | Minutes | Hours | Burst analytics, AI training |
| Federation | Query in place, nothing is copied | Not applicable | Not applicable | Data that cannot leave its site |

Targets assume a dedicated link of 10 Gbps or more between sites and a tested failover runbook. Validate in a proof of concept before committing to a customer.

--- {#s-16 layout=title-content surface=light}
# Hybrid Failure Scenarios
## What happens, and how the platform recovers
:::box{x=0 y=0 w=31.9 h=47}
:::card{title="Primary Site Loss" look=marked}
A global load balancer redirects users to the secondary site and replicas are promoted. Data loss is limited to the async lag.
:::
:::
:::box{x=34.05 y=0 w=31.9 h=47}
:::card{title="WAN Link Loss" look=marked}
Each site keeps serving local data and analytics. Change data capture resumes from the log position when the link returns.
:::
:::
:::box{x=68.1 y=0 w=31.9 h=47}
:::card{title="Cloud Region Outage" look=marked}
On-premise sites are unaffected. Users fall back to on-premise analytics, and nothing on-premise depends on the cloud.
:::
:::
:::box{x=0 y=51.5 w=31.9 h=47}
:::card{title="Ransomware or Corruption" look=marked}
Object lock keeps an immutable copy. Table snapshots roll tables back, and apps restore from version control.
:::
:::
:::box{x=34.05 y=51.5 w=31.9 h=47}
:::card{title="Storage Node or Rack Failure" look=marked}
Erasure coding keeps data readable and rebuilds in the background. Users see no impact.
:::
:::
:::box{x=68.1 y=51.5 w=31.9 h=47}
:::card{title="Identity Provider Outage" look=marked}
Cached sessions continue, a secondary provider takes over, and break-glass admin accounts follow a documented procedure.
:::
:::

--- {#s-17 layout=title-content-light}
# Deployment Tiers
## Start small and grow toward hybrid without redesigning
|  | Starter | Standard HA | Enterprise DR | Hybrid |
| --- | --- | --- | --- | --- |
| Sites | One | One, two racks | Two on-premise | Two on-premise plus cloud |
| Analytics | Single or two nodes | Load balancer, 2+ consumers, active and passive central | Standard HA at both sites, warm standby | Enterprise DR plus cloud analytics |
| Integration | Pipelines and capture, one server each | Standby capture, 2 job servers | Standby at second site | Cloud pipelines added |
| Data | File share and database | Object store, replicated database | Async replication between sites | Table replicas and federation |
| AI | One local model | Two inference replicas | Replicas at both sites | Cloud models optional |
| Typical use | Proof of concept, laptop demo | Departmental production | Regulated production | Sovereign plus cloud agility |

--- {#s-18 layout=title-content surface=light}
# Known Gaps and Open Decisions
## Items to close before the first customer conversation
:::box{x=0 y=0 w=49 h=97}
:::card{title="Technical Gaps" look=inline}
- **High availability:** job servers and capture servers are not natively clustered, and the analytics servers use OS clustering
- **Backup:** the analytics servers cannot sync to version control, so a scheduled export worker is needed
- **Authentication:** the analytics servers rely on a directory, and the other tiers need a common review
- **Monitoring:** no push to telemetry tools
- **Alerting:** weak on-premise, with no SSO and no mobile alerts
- **Four consoles:** pipeline administration, server management, portal, and capture control
:::
:::
:::box{x=51 y=0 w=49 h=97}
:::card{title="Open Decisions" look=inline}
- **Tool servers:** use the custom servers or wait for the official one, and align with product management and engineering
- **Local models:** publish a supported-model list only, with a test routine and an owner
- **Naming:** bring your own infrastructure versus sovereign
- **Formats:** default to open table formats, with the native format for analytics
- **Containers:** commit to containers for the analytics servers, or stay on virtual machines
- **Identity:** bundle a provider or rely on the customer provider
:::
:::

--- {#s-19 layout=title-content}
# Path to Market
## From block diagram to a launch-ready offer in early 2027
:::box{x=0 y=0 w=100 h=84}
:::step-list{look=chevron}
:::step{title="Define" date="Nov to Dec 2026"}
- Block diagram and product mapping
- Gap and weak-point list
- Core messaging and decks
:::
:::step{title="Prove" date="Dec 2026 to Jan 2027"}
- Offline demo on a laptop
- Containerise the pipelines, test the analytics servers
- Shortlist local models
:::
:::step{title="Launch" date="Jan to Feb 2027"}
- Pre-sales education
- Partner and consultant enablement
- Customer proof points
:::
:::step{title="Extend" date="2027"}
- Hybrid offering
- HA, monitoring, and version-controlled delivery
- Align with the sovereign context engine
:::
:::
:::

--- {#s-20 layout=end}
::slot{name=cta}
Thank You
::slot{name=contact}
Questions and discussion
