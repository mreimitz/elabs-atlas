# Atlas

**One home for the diagrams, charts, illustrations, whiteboards, documents and stories that people and AI assistants make together: in your company's design, under your access control, and outside any single AI tool.**

Atlas is a growing, non-commercial Apache 2.0 open-source community project that you host yourself. It is offered as a contribution, with no intention to monetize it or turn it into a commercial SaaS or freemium product. People create architecture, data and process diagrams, charts, illustrations, whiteboards, written documents and presentable stories, share them folder by folder with colleagues on the same server, review changes and publish them with their full history. AI assistants work on the same assets through Atlas's MCP endpoint, each one acting as the person whose API key it uses.

What is unique is the combination: live reuse across diagrams, charts, illustrations, whiteboards, documents and stories, with split ownership and no copy-paste; 100% self-hosted Apache 2.0 open source, with no vendor lock-in and no commercial strings; company design enforced through code-free organization packs; and a model-neutral MCP workspace where multiple owners and multiple models share one library. A diagram can be a scene in a story, and a chart a figure in a document. One person can own the chart and another the document. Self-hosted models can oversee the library in the background for consistency, freshness and governance, while people use frontier models on individual assets. The full product definition, the current 0.1.0-rc.5 scope and maturity, and the planned bets are in [PRODUCT.md](PRODUCT.md).

### Why Atlas

- **Maintain once, reuse everywhere.** A diagram, chart, document or story is referenced by id wherever it is needed. One person can own the source and another the asset that uses it. One update reaches every place that references it, with no copy and paste.
- **Spend tokens on content, not layout.** Diagrams and illustrations are short declarative YAML and documents are Markdown: you, or your assistant, say what exists and how it connects, and Atlas does the layout and the styling. An assistant writes a few dozen lines instead of coordinates, colors and fonts, so the same budget buys more substance.
- **One design across every asset.** The organization's theme, fonts, logo and document designs apply to every diagram, document and story automatically, through a code-free organization pack. Whoever wrote it, person or model, it looks like it came from the same company.
- **You own the asset, not the model or the harness.** Diagrams and documents made inside a frontier AI platform's chat or canvas stay in that platform. In Atlas they sit on your own server, with permissions, history and review, and any MCP client can open them. Switch models or assistants tomorrow and your work stays where it is.
- **The right model for each job.** Because the asset lives in Atlas rather than in the assistant, several clients and models can work on the same diagram or document: one drafts, another reviews, a person finishes. An organization can also run self-hosted models that oversee the library in the background while people use frontier models on individual assets. Atlas itself calls no model and stores no model key.
- **No lock-in, to an AI vendor or to Atlas.** The source is plain text you can read, compare and download. Published views export as self-contained HTML, SVG or PNG that open without Atlas, and the code is Apache 2.0.

Atlas is a growing, non-commercial community project, licensed under the [Apache License 2.0](LICENSE), with no intention to monetize it or turn it into a commercial SaaS or freemium product. See [NOTICE](NOTICE) and the [icon notice](THIRD_PARTY_ICONS.md) for third-party material.

![Atlas home: your personal area, shared folders and the public library beside a welcome page](docs/images/readme-home.png)

## How it works

You, or your assistant, write what exists and how it connects. Atlas does the layout, the icons and the styling. This is the whole file behind the drawing in the screenshot below (its comments left out):

```yaml
diagram: "1"
title: Imported through the browser
description: One catalog-referenced node for the documentation and catalog checks.
direction: LR

zones:
  - id: cloud
    owner: saas
    title: AWS account
    children:
      - id: etl
        ref: catalog/aws/glue
        subtitle: Nightly jobs
      - id: lake
        type: datastore
        title: Data lake
flows:
  - etl -> lake: { label: Writes }
```

![The same YAML in the editor on the left and the drawn diagram on the right](docs/images/readme-yaml-and-canvas.png)

The canvas updates as you type. When you drag things around, Atlas edits the text for you and keeps your comments, blank lines and key order.

- **Reuse parts instead of redrawing them.** Pull a cloud service or a product from the catalog (`ref: catalog/aws/glue` above). Whole diagrams are reused the same way; see the next section.
- **Show the same system two ways.** A technical view for engineers and a visual view for everyone else, both drawn from one file, so they never drift apart.
- **Tell a story.** Arrange diagrams, slides and figures into scenes and routes, present them live with a presenter and an audience screen, or print them as a PDF.
- **Work together.** Keep drafts private, share folders, propose a change, review it and publish it with its history. Comments sit on the diagram or document they are about.
- **Publish anywhere.** Export a self-contained interactive HTML page, SVG or PNG that opens without Atlas.

![A story with two routes, each a row of designed scenes: a cover, key figures, a section slide and a diagram, ready to present](docs/images/readme-story.png)

## Maintain once, reuse everywhere

Draw a diagram once and use it wherever it is needed: as a figure in a document, as a scene in a story, or as a link from another diagram. Every place names the same diagram by its id (the editor's chooser writes it for you), so there is one copy to keep right, not three that drift apart. A chart is reused the same way, in documents and on story slides, and a whiteboard shows diagrams, charts, documents, stories and images side by side.

In a **document**, one line draws it between your paragraphs:

```markdown
::diagram{ref=ws/<id> lens=visual}
```

In a **story**, it becomes a scene you present, with its own explanation and speaker notes:

```yaml
story:
  scenes:
    - type: diagram
      id: architecture
      title: How orders flow
      ref: ws/<id>
      lens: technical
```

In **another diagram**, a node links to it, and readers open it from there:

```yaml
- id: orders
  title: Order pipeline
  links: [{ to: ws/<id>, title: Order pipeline in detail }]
```

When you publish a new version, the owners of the documents and stories that use it get a note in their inbox, and the diagram's **Used in** list shows every place it appears.

Here the five-stage data platform diagram is figure 1 of a document. The presenter view in the next section shows the same diagram as scene 5 of a story.

![A document with the data platform diagram embedded between its paragraphs, captioned Figure 1, with a link to open it in Atlas](docs/images/readme-reuse-document.png)

## Present right from Atlas

No export to slides, no second tool. Open a story, choose **Present**, and your screen becomes the presenter view: the current scene, the next one, the detours you can take from here, your notes and a timer. The audience window, on a projector or a shared screen, shows only the scene and follows every step you take.

<table>
<tr>
<td width="58%" valign="top"><img src="docs/images/readme-presenter.png" alt="Presenter view on the data platform diagram, with the next scene (an illustration), a detour, speaker notes, a timer and the story map"><br><b>What you see.</b> The diagram scene, the illustration that comes next, a detour, your notes, the timer and the map of the story.</td>
<td width="42%" valign="top"><img src="docs/images/readme-audience.png" alt="Audience window showing only the data platform diagram"><br><b>What the room sees.</b> Only the scene, nothing else.</td>
</tr>
</table>

Step with a clicker or the keyboard, hold the right mouse button to point at something on the slide, or press `B` to show a waiting screen while you find the next scene in private. Diagrams stay diagrams on stage, not pictures of them.

### Scenes in many layouts

A story mixes designed slides with live diagrams and illustrations. Each slide picks a layout, such as a cover, key figures, steps beside a callout, a section break, a quote, a before-and-after comparison or a timeline, and the story's design draws it. You write the words; nobody nudges boxes.

![Nine scenes from one story: a cover, three key figures, steps beside a callout, a section break, a quote, a before-and-after comparison, a timeline, an isometric illustration and the data platform diagram](docs/images/readme-story-layouts.png)

The design offers dark, light and accent surfaces, each with its own artwork, in the theme's colours:

![The same story design four ways: a dark cover with arcs, a light cover with tiles, a light section slide with rings, and a quote on an olive accent surface](docs/images/readme-story-designs.png)

## One design system for every asset

A theme sets the colours every slide, page, diagram and illustration uses, and checks their contrast as you choose them. The editor redraws a slide, a document page, a diagram and an illustration from the theme while you change it, and a theme change goes through review like any other change.

![The theme editor: colours with contrast checks on the left, a slide, a document page, a diagram and an illustration drawn from the theme on the right](docs/images/readme-design-system.png)

## Connect your AI assistant

Any client that speaks MCP (Claude Code, Claude Desktop, VS Code and others) can read and write your diagrams, charts, whiteboards, documents and stories. It acts as you, with exactly your permissions, and every change it makes is recorded under your name, with the key that made it.

1. In Atlas, open **Settings → Personal** and create a personal API key. Copy it; it is shown once.
2. Open **Settings → MCP connection**. It shows your server's address and a ready-made setup for Claude Code, Claude Desktop and other clients. For Claude Code, with your key in `ATLAS_API_KEY`:

   ```sh
   claude mcp add --transport http atlas https://atlas.example.com/mcp \
     --header "Authorization: Bearer $ATLAS_API_KEY"
   ```

3. On the same page, download the **Atlas skills** and add them to your client (for Claude Code, `~/.claude/skills/`). They teach the assistant Atlas's file format and authoring rules.
4. Ask for something: _"Draw our order pipeline as an architecture diagram in my Personal folder."_

Connect a second client with its own key and both work on the same assets. Revoke a key in Settings and that client can no longer use it. Details: [hosted MCP](docs/managed-mcp.md) and [personal API keys](docs/managed-api-keys.md).

## What you can build

Every picture is a real Atlas asset, drawn in the hosted app. Atlas also draws trees and tells stories from any of these; **New asset** lists every kind with a starter.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/images/readme-data-platform.png" alt="Architecture diagram of a data platform in five stages"><br><b>Architecture.</b> A data platform in five stages, from sources to dashboards.</td>
<td width="50%" valign="top"><img src="docs/images/readme-realtime-analytics.png" alt="Architecture diagram of a real-time analytics pipeline built from catalog products"><br><b>Architecture with catalog products.</b> Real-time analytics from an operational database through change capture and Kafka into ClickHouse Cloud.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/images/readme-data-model.png" alt="Entity-relationship diagram of customers, orders, payments and products"><br><b>Data model.</b> An order-to-cash entity-relationship diagram, grouped into areas, with keys and relationships.</td>
<td width="50%" valign="top"><img src="docs/images/readme-process.png" alt="Swimlane process diagram for releasing a data model change"><br><b>Process.</b> A swimlane flow with a role per lane, decisions and loops.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/images/readme-sequence.png" alt="Sequence diagram of the OAuth 2.0 authorization code flow with PKCE"><br><b>Sequence.</b> The OAuth 2.0 authorization code flow with PKCE, message by message.</td>
<td width="50%" valign="top"><img src="docs/images/readme-capability-map.png" alt="Capability map in the visual view, with its YAML beside it"><br><b>Marketecture.</b> A capability map for a non-technical audience, with its YAML beside it.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/images/readme-chart.png" alt="A chart page: a headline, two key figures, a line chart of five teams against an 85 % target with one team highlighted, three small charts and a source line"><br><b>Chart.</b> A headline, key figures and several drawings from one table of data, with a target line and the one team that matters highlighted. Readers can switch to the data.</td>
<td width="50%" valign="top"><img src="docs/images/readme-chart-editor.png" alt="The same chart in the editor, with its form, columns and parts in a panel on the right"><br><b>Chart editor.</b> Paste data or upload a CSV or Excel file, choose the form and the columns, and edit the chart on its own page.</td>
</tr>
<tr>
<td colspan="2" valign="top"><img src="docs/images/readme-whiteboard.png" alt="A whiteboard in the editor: a data platform diagram and a line chart stand directly on the board, above one frame with a document and four sticky notes and one frame with a small decision flow"><br><b>Whiteboard.</b> Put diagrams, charts, documents, stories and images from Atlas beside sticky notes, shapes, connectors and frames. Changes save by themselves. You edit boards on a computer or tablet; on a phone they are read-only.</td>
</tr>
<tr>
<td colspan="2" valign="top"><img src="docs/images/readme-illustrations.png" alt="Nine isometric illustrations: an AI model fed by data sources, an analytics dashboard, a cloud platform, a data warehouse fed from a server, a stack of platform layers, a developer workstation calling an API, an edge device, a compute node beside a data store, and a gauge"><br><b>Illustrations.</b> Isometric figures for documents, stories and slides, drawn in the theme's colours, with labels, a highlighted part and steps a reader can walk through.</td>
</tr>
<tr>
<td colspan="2" valign="top"><img src="docs/images/readme-document.png" alt="A solution design document being edited, with its formatted preview beside it"><br><b>Document.</b> A solution design in Markdown from a template, with guidance per section and the formatted page beside the editor.</td>
</tr>
</table>

## Try it on Docker Desktop with one prompt

The current published candidate is **[0.1.0-rc.5](docs/releases/0.1.0-rc.5/release-note.md)**. Its [release manifest](docs/releases/0.1.0-rc.5/release-manifest.json) records the exact source and image digests.

You need Docker Desktop and Chrome or Edge; no checkout, no Node.js, no build, no account. Paste this into an AI assistant that can run commands on your computer (Claude Code, for example):

> Set up Atlas on my Docker Desktop from its published images. Make a folder named `atlas` in my home folder and download https://raw.githubusercontent.com/mreimitz/elabs-atlas/main/deploy/docker-desktop/compose.yaml into it. From that folder, start it with the environment variable `ATLAS_VERSION=0.1.0-rc.5` set: `docker compose up -d`. Do not clone the repository or build anything. Wait until http://localhost:6190 answers, then open it in my browser.

Or do the same by hand, in an empty folder holding that file:

```sh
ATLAS_VERSION=0.1.0-rc.5 docker compose up -d    # Windows PowerShell: $env:ATLAS_VERSION="0.1.0-rc.5"; docker compose up -d
docker compose down                              # stop; your diagrams stay
docker compose down -v                           # stop and delete everything
```

Open http://localhost:6190. There is no sign-in: you are the only person, signed in automatically as **Local owner**. Set your display name and picture under **Settings**. The app answers on this computer only (127.0.0.1). Details: [Try Atlas on Docker Desktop](docs/run-and-deploy.md#try-atlas-on-docker-desktop-published-images).

## Try it in five minutes

You need Node.js 22.15 or newer, Docker, and Chrome or Edge.

```sh
corepack enable
pnpm install --frozen-lockfile
node scripts/build-managed-engine.mjs
pnpm dev
```

Open http://localhost:6181, choose **Sign in**, pick the test user **Bea Author**, and open a diagram under **Personal**. The example content and the test users exist only on your machine.

## Run it for real

A shared installation signs people in with Microsoft Entra ID, or with Better Auth: email and password, optional Google, an owner passkey, or enterprise single sign-on over OIDC or SAML, with optional SCIM provisioning. The Docker Desktop trial stays a single local owner with no sign-in. [Run and deploy Atlas](docs/run-and-deploy.md) covers the developer machine, Docker, and deployment to [Azure](docs/deploy-to-azure.md) or your own servers. Identity details: [managed identity](docs/managed-identity.md).

## Make it yours

An organization changes its **theme** and **seed content** and nothing else. Both live in one folder, `pack/<id>/`: name and product wording, theme, fonts, logo, catalog, icon sets, starters, document decorations and deploy settings. A pack holds data and styling only, never code. The contract, the layering rule and what a fork does are in [organization pack](docs/organization-pack.md).

## Documentation

- [Run and deploy Atlas](docs/run-and-deploy.md): developer machine, Docker, sign-in, Azure and your own servers
- [Product description](PRODUCT.md): full product definition, current 0.1.0-rc.5 scope and maturity, and planned bets; and [design system](DESIGN.md)
- File format: [YAML dialect v1](docs/dialect-v1.md) (and [v0](docs/dialect-v0.md), [v2](docs/dialect-v2.md))
- Hosted server: [managed server](docs/managed-server.md), [platform contract](docs/managed-platform-contract.md), [storage](docs/managed-storage.md), [policy](docs/managed-policy.md)
- AI clients: [hosted MCP](docs/managed-mcp.md) and [personal API keys](docs/managed-api-keys.md)
- Releases: [release artifacts](docs/release-artifacts.md) (versions, image labels, release manifest and note). A release publishes images; deploying one is the operator's separate step.
- Catalog: [managed catalog](docs/managed-catalog.md)

## Contributing

Work is planned in the [planning bundle](planning/index.md), an Open Knowledge Format folder managed by the tool in `.claude/okf/`. Agent instructions for Claude Code, Codex and other assistants are in [`.claude/CLAUDE.md`](.claude/CLAUDE.md) and [AGENTS.md](AGENTS.md).

On GitHub, the CI workflow checks every push and pull request; the workflow that publishes release images is switched off.

## Attribution

Atlas is built on the work of many open-source communities. Its shared interface comes from [elabs-components](https://github.com/mreimitz/elabs-components) (brand-ui), whose UI foundation is **[shadcn/ui](https://github.com/shadcn-ui/ui)** and **[Radix UI](https://github.com/radix-ui/primitives)**. Their component implementations, source ownership model and accessible interaction primitives underpin the interface.

We are especially grateful to these projects and their contributors:

- **[React Flow](https://reactflow.dev/)** for the interactive diagram canvas, nodes and connections.
- **[Eclipse Layout Kernel / elkjs](https://github.com/kieler/elkjs)** for automatic diagram layout.
- **[Monaco Editor](https://github.com/microsoft/monaco-editor)** for source editing.
- **[Milkdown](https://github.com/Milkdown/milkdown)** and **[ProseMirror](https://prosemirror.net/)** for visual Markdown editing and the document editing model.
- **[Linejig](https://github.com/37degree-studio/linejig)** and **[Three.js](https://threejs.org/)** for interactive illustrations and their 3D rendering.
- **[Paged.js](https://pagedjs.org/)** for document pagination, and **[Docling](https://github.com/docling-project/docling)** for document import and conversion.
- **[D3](https://d3js.org/)** and **[visx](https://github.com/airbnb/visx)** for tree layout and the visualization foundations used by the shared chart components.
- **[TanStack](https://tanstack.com/)** for data fetching, tables and efficient rendering of large collections, directly and through the shared components.
- **[Better Auth](https://github.com/better-auth/better-auth)** for authentication, passkeys and enterprise identity integrations.
- **[Lucide](https://lucide.dev/)** for interface icons, **[Inter](https://rsms.me/inter/)** for typography, and **[Shiki](https://shiki.style/)** for syntax highlighting in the shared editor components.

Atlas also relies on [React](https://react.dev/), [Tailwind CSS](https://tailwindcss.com/), [Node.js](https://nodejs.org/), [PostgreSQL](https://www.postgresql.org/), and [Playwright](https://playwright.dev/)/[Chromium](https://www.chromium.org/) for its application, styling, server, storage and rendering foundations.

Further credits and licence notices are recorded in [NOTICE](NOTICE), [third-party icons](THIRD_PARTY_ICONS.md), and the [elabs-components attribution list](https://github.com/mreimitz/elabs-components/blob/main/ATTRIBUTION.md).
