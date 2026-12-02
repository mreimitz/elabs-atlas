# Atlas

**One home for the diagrams, illustrations, documents and stories that people and AI assistants make together: in your company's design, under your access control, and outside any single AI tool.**

Atlas is an open-source workspace you host yourself. People create architecture, data and process diagrams, illustrations, written documents and presentable stories, share them folder by folder with colleagues on the same server, review changes and publish them with their full history. AI assistants work on the same assets through Atlas's MCP endpoint, each one acting as the person whose API key it uses.

### Why Atlas

- **Spend tokens on content, not layout.** Diagrams and illustrations are short declarative YAML and documents are Markdown: you, or your assistant, say what exists and how it connects, and Atlas does the layout and the styling. An assistant writes a few dozen lines instead of coordinates, colors and fonts, so the same budget buys more substance.
- **One design across every asset.** The organization's theme, fonts, logo and document designs apply to every diagram, document and story automatically. Whoever wrote it, person or model, it looks like it came from the same company.
- **You own the asset, not the model or the harness.** Diagrams and documents made inside a frontier AI platform's chat or canvas stay in that platform. In Atlas they sit on your own server, with permissions, history and review, and any MCP client can open them. Switch models or assistants tomorrow and your work stays where it is.
- **The right model for each job.** Because the asset lives in Atlas rather than in the assistant, several clients and models can work on the same diagram or document: one drafts, another reviews, a person finishes. Atlas itself calls no model and stores no model key.
- **No lock-in, to an AI vendor or to Atlas.** The source is plain text you can read, compare and download. Published views export as self-contained HTML, SVG or PNG that open without Atlas, and the code is Apache 2.0.

Atlas is licensed under the [Apache License 2.0](LICENSE); see [NOTICE](NOTICE) and the [icon notice](THIRD_PARTY_ICONS.md) for third-party material.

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

- **Reuse parts instead of redrawing them.** Pull a cloud service or a product from the catalog (`ref: catalog/aws/glue` above), or embed another diagram as a component; when the source changes, every diagram that uses it can follow.
- **Show the same system two ways.** A technical view for engineers and a visual view for everyone else, both drawn from one file, so they never drift apart.
- **Tell a story.** Arrange diagrams, slides and figures into scenes and routes, present them live with a presenter and an audience screen, or print them as a PDF.
- **Work together.** Keep drafts private, share folders, propose a change, review it and publish it with its history. Comments sit on the diagram or document they are about.
- **Publish anywhere.** Export a self-contained interactive HTML page, SVG or PNG that opens without Atlas.

![A story with two routes, each a row of scenes, ready to present](docs/images/readme-story.png)

## Connect your AI assistant

Any client that speaks MCP (Claude Code, Claude Desktop, VS Code and others) can read and write your diagrams, documents and stories. It acts as you, with exactly your permissions, and every change it makes is recorded under your name, with the key that made it.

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

Every picture is a real Atlas diagram or document, drawn in the hosted app. Atlas also draws trees and tells stories from any of these; **New asset** lists every kind with a starter.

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
<td width="50%" valign="top"><img src="docs/images/readme-illustration.png" alt="Isometric illustration of a data platform as five stacked layers"><br><b>Illustration.</b> Isometric figures with numbered steps a reader walks through one at a time.</td>
<td width="50%" valign="top"><img src="docs/images/readme-document.png" alt="A solution design document being edited, with its formatted preview beside it"><br><b>Document.</b> A solution design in Markdown from a template, with guidance per section and the formatted page beside the editor.</td>
</tr>
</table>

## Try it in five minutes

You need Node.js 20 or newer, Docker, and Chrome or Edge.

```sh
corepack enable
pnpm install --frozen-lockfile
node scripts/build-managed-engine.mjs
pnpm dev
```

Open http://localhost:6181, choose **Sign in**, pick the test user **Bea Author**, and open a diagram under **Personal**. The example content and the test users exist only on your machine.

## Run it for real

Sign-in in this version is Microsoft Entra ID only, for your own tenant, on Azure or on your own servers with Docker. [Run and deploy Atlas](docs/run-and-deploy.md) covers the developer machine, a Docker stack without sign-in, a local stack with Microsoft sign-in, and deployment to [Azure](docs/deploy-to-azure.md) or your own servers.

## Make it yours

An organization changes its **theme** and **seed content** and nothing else. Both live in one folder, `pack/<id>/`: name and product wording, theme, fonts, logo, catalog, icon sets, starters, document decorations and deploy settings. A pack holds data and styling only, never code. The contract, the layering rule and what a fork does are in [organization pack](docs/organization-pack.md).

## Documentation

- [Run and deploy Atlas](docs/run-and-deploy.md): developer machine, Docker, Microsoft sign-in, Azure and your own servers
- [Product description](PRODUCT.md) and [design system](DESIGN.md)
- File format: [YAML dialect v1](docs/dialect-v1.md) (and [v0](docs/dialect-v0.md), [v2](docs/dialect-v2.md))
- Hosted server: [managed server](docs/managed-server.md), [platform contract](docs/managed-platform-contract.md), [storage](docs/managed-storage.md), [policy](docs/managed-policy.md)
- AI clients: [hosted MCP](docs/managed-mcp.md) and [personal API keys](docs/managed-api-keys.md)
- Releases: [release artifacts](docs/release-artifacts.md) (versions, image labels, release manifest and note)
- Catalog: [managed catalog](docs/managed-catalog.md)

## Contributing

Work is planned in the [planning bundle](planning/index.md), an Open Knowledge Format folder managed by the tool in `.claude/okf/`. Agent instructions for Claude Code, Codex and other assistants are in [`.claude/CLAUDE.md`](.claude/CLAUDE.md) and [AGENTS.md](AGENTS.md).

On GitHub, the CI workflow checks every push and pull request; the release workflows are switched off.
