# Organization pack

Atlas is one neutral core plus one organization pack. The pack supplies everything that belongs to one organization: its name and product wording, theme, fonts and brand images, its starter content and document decorations, and (in later contract additions) catalog, icons, deployment parameters and naming aliases. The core reads all of it through one loader and names no organization itself.

Design test: an organization that forks Atlas changes its pack and nothing else. If a fork has to edit a file outside `pack/`, the seam is unfinished; that is a core change, made upstream.

## Status

Contract 1. Implemented: the folder layout, pack selection, the manifest schema, the loader and its refusals, the layering helper and the build-time modules for the browser. Read through the pack so far: the organization's name, the product wording, the theme, the fonts, the logo, the mark, the favicon and the email images (sections Wording, Theme and Brand), the deploy settings, the catalog (section Catalog), the icon sets (section Icons), the starter content (section Starters) and the document decorations (section Decorations). The alias section is filled by a later change; until it lands, the app takes that part from its current place and the matching manifest field is optional or reserved.

## Layout

```
pack/
  README.md          short pointer to this document (upstream)
  neutral/           the complete neutral pack (upstream)
    pack.json
  <id>/              one organization pack, added by a fork
    pack.json        the manifest
    ...              the files the manifest names (CSS, fonts, images, YAML, JSON)
    split/           optional working material; never referenced, never shipped
```

Upstream ships `pack/README.md` and `pack/neutral/`. A fork adds `pack/<id>/` and never edits an upstream file.

## Which pack is active

1. `ATLAS_PACK=<id>` chooses `pack/<id>/`. An id that names no pack stops the start or build.
2. Unset or empty: if exactly one directory other than `neutral` has a `pack.json`, that pack is active.
3. Unset or empty and no such directory: `neutral` is active.
4. Unset or empty and several such directories: the start or build stops with `several packs found (a, b): set ATLAS_PACK`. There is never a silent fallback.

So a fork with one pack runs it without configuration, and the upstream repository runs `neutral`. A pack directory must be a real directory (a symbolic link is not a pack), and its `pack.json` a regular file. The same rule applies to `pnpm dev`, `pnpm build`, `pnpm build:managed`, the image build (`docker build --build-arg ATLAS_PACK=<id>`) and the unit tests.

## Manifest (`pack.json`)

Schema: `schema/organization-pack.v1.json` (JSON Schema 2020-12). Unknown fields are refused. A manifest may carry `"$schema": "../../schema/organization-pack.v1.json"` for editor help; the loader ignores it.

| Field                                                    | Required | Meaning                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contract`                                               | yes      | The contract version the manifest was written for. Contract 1: the value `1`.                                                                                                                                                                                                           |
| `id`                                                     | yes      | Lowercase letters, digits and `-`; equals the directory name.                                                                                                                                                                                                                           |
| `organization.name`, `organization.shortName`            | yes      | The organization's name and short name as shown to people.                                                                                                                                                                                                                              |
| `product.name`                                           | yes      | The product name as shown to people.                                                                                                                                                                                                                                                    |
| `product.wording`                                        | yes      | A flat map of keyed strings. The core holds the default text of every key; the pack overrides keys (layering rule). A key is defined by the change that reads it; an unread key is harmless. May be `{}`.                                                                               |
| `product.releaseNotes`                                   | no       | A JSON file of the pack's release history: whole release entries it adds (`entries`) and texts it words (`texts`: release version to `{ <field>: text }`), or the texts alone. See "Wording".                                                                                           |
| `theme.schemes.light`, `theme.schemes.dark`              | yes      | The stored colour scheme names. They are written into saved preferences and content, so a pack keeps the names its production data already uses.                                                                                                                                        |
| `theme.storagePrefix`                                    | yes      | Prefix of the browser storage keys that belong to the organization (the theme choice among them). Keeping it unchanged keeps saved choices.                                                                                                                                             |
| `theme.reservedNames`                                    | no       | Theme names no stored theme may take, besides the core's `base` (for example the theme family the base theme is drawn from). The managed server refuses them when a theme is checked or a new theme is started; none when absent.                                                       |
| `theme.fonts`, `theme.css`                               | no       | Font stylesheets, then theme stylesheets, loaded in this order.                                                                                                                                                                                                                         |
| `theme.tokens`                                           | no       | The design token table (JSON) the server, PDF and published viewer read: `pnpm theme:tokens` writes it from the theme stylesheets.                                                                                                                                                      |
| `theme.extensionDefaults`                                | no       | The theme extension defaults (JSON): `roles` (each extension role's default, a base property `"--name"` or another role `"group.role"`) and `follows`.                                                                                                                                  |
| `theme.content`                                          | no       | The content theme (JSON): the label, description and colour groups (`brand`, `fonts`, `slide`, `document`, `diagram`, `illustration`) of the seeded theme `corporate`, plus `confirmWithBrand` and `documentDesigns.<name>.description`; keys starting with `$` are notes. See "Theme". |
| `theme.version`                                          | no       | The base theme's version (`major.minor.patch`), recorded in the token table.                                                                                                                                                                                                            |
| `brand.logo`, `brand.mark`, `brand.favicon`              | no       | Brand images (section Brand).                                                                                                                                                                                                                                                           |
| `brand.email.<key>`                                      | no       | Images used in sent email (section Brand).                                                                                                                                                                                                                                              |
| `starters.folder`                                        | no       | A folder of starter content with the layout of `workspace/` (see Starters). `starters` may be `{}`.                                                                                                                                                                                     |
| `starters.productGroups`, `starters.products`            | no       | The starter products the hosted seed creates from release catalog entries: group id to name, and a list of `{ path, entry, name? }` (see Starters). `products` requires `productGroups`.                                                                                                |
| `starters.firstRelease`                                  | no       | The starter items the first hosted release seeded (release paths). Fixed history. See "Starters".                                                                                                                                                                                       |
| `decorations.catalog`                                    | no       | Design pieces by slug in the format of `catalog/design.yaml`, layered over it (see Decorations). Requires `decorations.artwork`.                                                                                                                                                        |
| `decorations.artwork`                                    | no       | The folder of each piece's file, `<slug>.svg`, `.png` or `.jpg`. Requires `decorations.catalog`.                                                                                                                                                                                        |
| `decorations.logo.light`, `.dark`                        | no       | The pack piece used as the logo on light and dark pages and as the starter project's logo. `decorations` may be `{}`.                                                                                                                                                                   |
| `catalog.vendors`, `catalog.parts`                       | no       | Catalog vendor files and parts files (YAML); the file name without `.yaml` is the vendor id. See "Catalog".                                                                                                                                                                             |
| `catalog.layout`                                         | no       | The catalog folder layout (YAML) layered over `catalog/.folders.yaml`. See "Catalog".                                                                                                                                                                                                   |
| `catalog.curation`                                       | no       | The curated collection hosted catalogs seeded earlier receive once: `baseline` (JSON file), `vendor`, `version`, `idPrefix`, `iconSet`, `retiredFolder`. See "Catalog".                                                                                                                 |
| `catalog.entryUpgrade`                                   | no       | `{ vendor, entry }`: the release vendor entry that hosted catalogs seeded before it shipped receive once. See "Catalog".                                                                                                                                                                |
| `icons.sets`                                             | no       | The pack's icon sets, each a folder `icons/<name>/` inside the pack, with `name`, `label`, `darkVariants`, `darkFallback`, `preserveColors`, `picker`, `illustration`. See "Icons".                                                                                                     |
| `deploy.settings`, `deploy.expectations`                 | no       | The organization's deploy values (JSON file) and, optionally, the values it is expected to resolve to. See Deploy settings.                                                                                                                                                             |
| `local.<key>`                                            | no       | This checkout's local ports and Docker names (development server, local Docker stacks, test images, browser-test servers). See Local ports and Docker names.                                                                                                                            |
| `guard.words`, `guard.allow`, `guard.pinned`             | no       | The organization-words guard: the words no file outside `pack/` may carry, the history it leaves alone, and single pinned files. See Guard.                                                                                                                                             |
| `dialect.aliases.<table>`, `dialect.schemas.<file name>` | no       | The file-format spellings the organization's stored documents use, and the diagram schema in that spelling. See Dialect aliases.                                                                                                                                                        |
| `dialect.profiles.<id>`, `dialect.themeFamily`           | no       | The organization's built-in style profiles (YAML files) by canonical id, and its theme family. See Dialect aliases.                                                                                                                                                                     |
| `guidance.text`, `guidance.files`                        | no       | The organization's wording in text served to AI clients, by slot: the text itself, or a text file whose whole content is it. See Guidance.                                                                                                                                              |

A file field (marked `x-pack-path` in the schema) is a path relative to the pack directory, `/`-separated, with no segment that starts with a dot. A folder field (marked `x-pack-folder`, `starters.folder`) follows the same rules and must name a folder. The theme and brand file fields are optional in contract 1 so the files can move into the pack step by step.

## The loader

`server/organization-pack.mjs` is the only reader of `pack/`. It never imports or runs anything from a pack.

- `resolvePackId({ root?, env? })` returns `{ id, source }`, source `"env"`, `"single"` or `"neutral"`.
- `loadOrganizationPack({ root?, env?, id?, log? })` returns a frozen `{ id, source, contract, directory, manifest, files }`. `files` maps each file and folder field (`"theme.css.0"`, `"brand.logo"`, `"brand.email.header"`, `"starters.folder"`) to its absolute path. It reports one line with the pack id and how it was chosen, for example `Organization pack "neutral" active (env: chosen by ATLAS_PACK)` (`packChoiceLine`); by default once per process on stderr, so every build that loads the pack (`pnpm build`, `pnpm build:managed` with its viewer and engine builds, the dev servers) prints it. It is silent inside `node --test`; `log: null` silences it.
- `validatePackManifest(manifest, { id? })` checks a parsed manifest without reading files.
- `PACK_CONTRACT` (`{ current, oldest }`), `NEUTRAL_PACK`, `OrganizationPackError` (`code: "organization-pack-invalid"`, `pack`, `field`).

The loader refuses a pack, with one line that names the pack and the field, when:

- `ATLAS_PACK` names no pack, several packs exist and `ATLAS_PACK` is unset, or the default pack is missing;
- `pack.json` is a symbolic link, is not valid JSON or is not an object;
- `contract` is missing, older than `PACK_CONTRACT.oldest` ("too old: update the pack") or newer than `PACK_CONTRACT.current` ("update Atlas");
- a field is missing, unknown or malformed (the first problem is named; the count of further problems follows);
- `id` differs from the directory name;
- a file field escapes the pack directory (also through a symbolic link), points into `split/` (also when its real path lies there), or names no regular file; a folder field the same, or names no folder.

Example: `Organization pack "acme": theme.schemes.dark is required`.

## In the browser build

`server/organization-pack-plugin.mjs` exports `atlasPack()`, a Vite plugin in every Vite build and dev server that bundles the app (`vite.config.ts`, `scripts/dev-managed.mjs`, `scripts/build-managed.mjs`, `scripts/build-viewer.mjs`, `scripts/build-managed-engine.mjs`). It loads the pack when the build or dev server starts, so a malformed pack stops it before any page is served. It serves three modules:

- `virtual:atlas-pack`: `pack` (also the default export), the frozen manifest without file fields (`contract`, `id`, `organization`, `product`, `theme.schemes`, `theme.storagePrefix`, `theme.version`, `starters` without its folder and starter products, `decorations` with its logo choice only, reserved sections), and `brand`, `{ logo?, mark?, favicon?, email: { <key>: url } }`, where each value is the built asset URL of that file.
- `virtual:atlas-pack/styles`: a side-effect import of the font and theme stylesheets in manifest order.
- `virtual:atlas-pack/server`: `pack` (as above) and `emailImages`, `{ <key>: { name, contentId, contentType, contentBytes } }` with the bytes in base64. Only the private content engine bundles it (`server/managed/content-engine-entry.ts` re-exports it as `organizationPack` and `organizationEmailImages`); the production runtime reads the pack through the engine, never through `pack/` or the Node loader. A repository checkout without a built engine (unit tests that start the server in plain Node) falls back to the Node loader.

`virtual:atlas-pack` also exports `brandArt`, `{ logo?, mark? }`, each `{ attributes, body }`: the SVG root element's attributes and inner markup, so the app draws the artwork inline. The plugin links the favicon from the page (`<link rel="icon">`), serves it in the dev server and writes it beside the page in a build that has one, always at `/favicon.<extension>`.

A stylesheet reaches the pack's styles with `@import "virtual:atlas-pack/styles";` (`src/index.css` does): the plugin replaces that line with one `@import` per font and theme stylesheet, so they take its place in the cascade.

Types: `src/types/organization-pack.d.ts`. The unit-test loader (`scripts/register-css-test-loader.mjs`) serves the same modules in plain Node, brand values as `file:` URLs and the styles module empty, and adds the plugin to a test's own Vite runs (`runnerImport`, and `createServer` with `configFile: false`) when their configuration lacks it. Only test code gets that: modules under `scripts/tests/`, `scripts/integration/` and `tests/`, and inline `--eval` scripts; a build script or `vite.config.ts` that lost `atlasPack()` fails in tests as in a real build. Other Vite runs (schema build, layout sketches, workspace upgrade) do not include the plugin, so modules under `src/spec/` do not import the pack modules.

The production runtime never reads `pack/` from disk: the resolved manifest and assets are baked into the managed build through the virtual modules.

The managed image build copies `pack/` without any pack's `split/` folder. The managed build treats pack files like the release catalog (`scripts/managed-release-sources.mjs`): a bundle may contain any file under `pack/<id>/` except one in a `split/` folder. That rule does not check which pack is active; only the active pack's files reach a bundle because the plugin names no other pack's files.

## Theme

The pack's stylesheets style `[data-theme="<theme.schemes.light>"]` and `[data-theme="<theme.schemes.dark>"]`: each scheme is one block that declares every token of the `@elabs-ai/components-tokens` contract (`THEME_TOKEN_NAMES`) and every Atlas property the app reads (fonts, type steps, hairlines, chrome surfaces, vendor tints). `pnpm theme:tokens` (`scripts/build-theme-tokens.mjs`, `ATLAS_PACK` selects the pack) parses the two blocks into `theme.tokens`; `scripts/tests/theme-tokens.test.mjs` and `scripts/tests/organization-pack-theme.test.mjs` fail when a committed table and its stylesheets disagree.

The last stylesheet in `theme.css` is `theme/themes.css`, the content fallback of the corporate theme: one `:root` block of the Atlas brand roles, resolved over this pack's theme. `pnpm theme:corporate` (`scripts/build-corporate-theme-css.mjs`, `ATLAS_PACK` selects the pack) writes it; `scripts/tests/corporate-theme.test.mjs` fails when the committed file and the generator disagree.

Core code names no scheme. It reads them from `src/themes/app-theme.ts`:

- `LIGHT_THEME`, `DARK_THEME`, `SCHEME_NAMES`, `themeName(scheme)`, `schemeOf(name)`: the stored names and the scheme (`"light"`/`"dark"`) of a name.
- `appThemes`: the theme list for `<ThemeProvider themes={…}>` (family = pack id).
- `THEME_STORAGE_KEY`, `THEME_PREFERENCE_STORAGE_KEY`: `<theme.storagePrefix>-theme` and `<theme.storagePrefix>-theme-preference`.
- `schemeAttributes(scheme)`: `{ "data-theme", "data-color-scheme" }` for an element drawn in a fixed scheme.
- `installSchemeMarker()`: keeps `data-color-scheme` on every element whose `data-theme` is one of the pack's names (the app and the published viewer install it; exported HTML writes it on `<html>`).

Core CSS and the Tailwind `dark:` variant key on `data-color-scheme="light" | "dark"`, never on a theme name. An element whose `data-theme` is not one of the pack's names gets no marker.

Theme resolution (`src/spec/theme-resolution.mjs`, `src/spec/theme-css.mjs`), the theme schema (`server/managed/theme-schema.mjs`), the content root and the PDF read the base theme from one core module, `src/themes/base-theme-data.mjs`: the active pack's token table (default export), its extension defaults (`extensionDefaultsData`) and the table's scheme keys (`baseSchemes`, the pack's `theme.schemes`; lookups into the table use them, never a literal name). A pack without `theme.tokens`, `theme.extensionDefaults` or `theme.content` takes the neutral pack's file. The seeded theme `corporate` (`src/themes/corporate/corporate-theme.mjs`) and the document designs' descriptions (`document-designs.mjs`) read the pack's content theme (`contentThemeData`), so core holds no organization's colours: the neutral pack's values are the default component theme's tokens (each named in the file's `$tokens`), and its check `pack/neutral/checks/content-theme.test.mjs` refuses any colour another pack present in `pack/` renders. The module names no pack; its content comes from one generator, `baseThemeDataSource(pack)` in `server/organization-pack-plugin.mjs`, a module that holds the data and imports nothing:

- Every Vite build and dev server with `atlasPack()` (the app, the published viewer, the content engine) loads the generated module in its place.
- The managed runtime and ops staging (`scripts/build-managed.mjs --stage-runtime` and `--stage-ops`, `stagedModuleText`) write the generated module for the pack `ATLAS_PACK` selects, which is the pack of the same image build. The production runtime therefore holds the data and never reads `pack/`.
- Only a repository checkout runs the module's own source (unit tests, `pnpm dev`'s API server, scripts in plain Node): it reads the active pack through the Node loader.

`scripts/tests/organization-pack-base-theme.test.mjs` checks the three against each other, under `ATLAS_PACK=neutral` and in a checkout without any other pack.

The neutral pack's theme (`pack/neutral/theme/`) is the reference light and dark theme of `@elabs-ai/components-tokens` with the system font stack and Atlas's own properties; it ships no font.

## Deploy settings

`deploy.settings` names a JSON file in the pack (by convention `deploy/settings.json`) with the values that release and deploy scripts need. It never holds a secret: secrets stay in Key Vault and the environment. Required sections and keys (no others are accepted):

- `azure`: `subscription`, `resourceGroup`, `registry`, `registryTask`, `containerApp`, `postgresServer`, `host`, `decommissionedHosts` (a list, may be empty).
- `repository`: `slug` (`owner/repository`) and `branch`.
- `signIn`: `directoryLabel`, `accountLabel`, and optionally `tenantId` (a directory id is not a secret).

Two derived values are also available: `repository.cloneUrl` and `repository.taskContext` (the registry release task's build context, `<cloneUrl>#<branch>`).

Scripts and the `/release` command read a value with `node scripts/pack-value.mjs <section.key>` (a list prints one item per line; `ATLAS_PACK` chooses the pack). The core module is `server/pack-deploy.mjs`. The neutral pack ships clearly marked placeholders such as `<your-subscription>`; the helper refuses a pack that still holds one (exit 2 and a message naming the pack and the keys), except with `--allow-placeholder` (used only for display text such as the sign-in label). The local operations service reads `repository.slug` as its default update repository (`infra/local/operations/pack-default.mjs`); a placeholder gives an empty default.

`deploy.expectations` is an optional JSON object mapping a dotted path to the value it must resolve to. `scripts/tests/pack-deploy.test.mjs` checks that every pack that records expectations resolves exactly those values, so a change of a deploy value is a visible, reviewed edit. The browser build never receives the `deploy` section.

## Local ports and Docker names

The optional `local` section of `pack.json` holds every port and Docker name a checkout uses on a developer machine, so a fork running on the same machine as Atlas sets its own here and edits no Compose file, script, doc or test. Every key is optional; a missing one takes Atlas's default. Production never reads it: the image sets `PORT=8080` and names nothing local.

| Key                           | Default                                  | Used by                                                                                                                 |
| ----------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `devPort`                     | 6181                                     | `pnpm dev`: the app on `http://localhost:<devPort>`                                                                     |
| `devDatabasePort`             | 55329                                    | `pnpm dev`: the development PostgreSQL on 127.0.0.1                                                                     |
| `devContainer`, `devVolume`   | `elabs-dev-postgres`, `elabs-dev-pgdata` | `pnpm dev`: its Docker container and volume                                                                             |
| `devStateDir`                 | `.elabs-dev`                             | `pnpm dev`: its secrets folder under the home folder                                                                    |
| `localModePort`               | 6180                                     | a plain Vite dev server of the retiring local mode (no script starts it since DG-113)                                   |
| `previewPort`                 | 6181                                     | `pnpm preview`                                                                                                          |
| `serverPort`                  | 6181                                     | `pnpm start:managed` when `PORT` is unset                                                                               |
| `dockerProject`, `dockerPort` | `elabs-local`, 9080                      | the local Docker stack (`pnpm local`): Compose project, image name prefix, app port                                     |
| `entraProject`, `entraPort`   | `elabs-local-entra`, 9443                | the local Entra stack (`pnpm local:entra`); the Entra redirect URI is `https://localhost:<entraPort>/api/auth/callback` |
| `imagePrefix`                 | `elabs`                                  | the test image tags `<imagePrefix>-internal-v1-test`, `-ops-test`, `-render-test`                                       |
| `testPortOffset`              | 1000                                     | added to each throwaway browser-test server's base port (`scripts/tests/*-browser.mjs`)                                 |

The values come from `server/local-settings.mjs` (`node server/local-settings.mjs --get <key>`, `--json`, `--env`). `compose.yaml` and `compose.entra.yaml` name no project, image or port of their own: start them with `pnpm local`, `pnpm local:stop`, `pnpm local:entra` and `pnpm local:entra:stop`, or any other Compose command with `node scripts/local-stack.mjs local|entra <command>`; plain `docker compose` refuses with a message. The `.mcp.json` entry reads `ATLAS_MCP_URL` and falls back to the default `devPort`. Docs write these values as `<devPort>`, `<dockerProject>` and so on.

A fork that keeps the ports and names Atlas used before 2026-11-15 writes:

```json
"local": {
  "devPort": 5181, "devDatabasePort": 54329, "devContainer": "atlas-dev-postgres",
  "devVolume": "atlas-dev-pgdata", "devStateDir": ".atlas-dev", "localModePort": 5180,
  "previewPort": 5181, "serverPort": 5181, "dockerProject": "atlas-local", "dockerPort": 8080,
  "entraProject": "atlas-local-entra", "entraPort": 8443, "imagePrefix": "atlas", "testPortOffset": 0
}
```

## Starters

The base starter content is the repository's `workspace/` folder; a pack's `starters.folder` is a folder with the same layout. `server/organization-pack-starters.mjs` lists both and layers them by key, the path inside that layout:

- `components/`, `examples/`, `templates/`: YAML files (and Markdown files in `templates/`) the hosted starter seed stores; the key is the stored item key (`examples/lakehouse-aws.yaml`). `pnpm build:managed` and `pnpm dev` stage the layered set as `starter-content/`.
- `starters/<kind>/<id>.yaml`: the New diagram starters, bundled into the hosted app and the content engine. `src/managed/release-starters.ts` lists the base starters; the `atlasPack()` plugin replaces that module with the layered list, so builds without the plugin (unit-test runners) see the base only.
- `projects/<slug>/project.yaml` and `projects/<slug>/about.md`: the project file (links, tags) and the about text of a seeded starter project (today only `atlas`), each in place of the base file in `src/settings/atlas-project/`. Nothing else under `projects/` is read.

A pack file adds a key or replaces the base file of the same key; it never removes one. Other files in the folder (thumbnails, notes) are never staged or bundled; the managed build refuses any other pack starters file in a bundle. Links inside the folder are not followed. The neutral pack's folder (`pack/neutral/workspace/`) adds `templates/corporate.story-template.yaml`, its story design on the default light and dark component theme, which every pack seeds as the default story design under that key; `templates/whitepaper.md`, a whitepaper document template in neutral words; and the three story starters the Create dialog lists (`templates/linear-deck.story.md`, `walkthrough-with-detours.story.md`, `demo-story.story.md`), on that design and the base example `examples/lakehouse-aws.yaml`. A pack that ships a story design ships these starters with it: the dialog marks a starter the seeded content lacks as unavailable (`scripts/tests/story-starters-seeded.test.mjs` proves each one opens with the active pack). The retiring file-based local mode (no script starts it since DG-113) reads the same pack files layered under its `workspace/` folder: a `workspace/` file of the same key wins, because it is the user's data; a pack file without one is listed and readable (with the thumbnail beside it). Saving such a file writes its copy into `workspace/`; moving or trashing it is refused as not found; nothing is ever written under `pack/` (`server/workspace-fs.mjs`).

`starters.productGroups` and `starters.products` name the starter products (DG-259) the hosted seed creates in Public/Products, staged as `starter-content/products/` by `scripts/build-managed.mjs`. `productGroups` maps a group id (the first segment of a product path) to its shown name. Each product names its folder `path` (`<group>/<slug>`, or a sub-product inside its parent product's path), its release catalog `entry` (`<vendor>/<entry id>`, after the pack's catalog is layered) and optionally a shown `name` (default: the entry's). The staging refuses a product outside a declared group or inside an undeclared product, and an entry the release catalog lacks. A pack without products (the neutral pack) stages none. `starters.firstRelease` (optional) lists the starter items (release paths such as `examples/acme-landscape.yaml`) the first hosted release seeded. A server seeded before starter deliveries were recorded received exactly these, so the seed records one its owner has since deleted or renamed as `baseline` instead of creating it again (`FIRST_RELEASE_STARTERS`, `server/managed/starter-seed.mjs`). It is fixed history: never add a starter a later release ships. The server reads it through `server/managed/organization.mjs`; the browser never receives it. A product also stages `entry.yaml` (the entry text the seed may add to a tenant's catalog) when its entry is the pack's `catalog.entryUpgrade` (see "Catalog").

## Decorations

The base Design family is `catalog/design.yaml` with its files in `public/icons/design/`, drawn in the default component theme's colours (`@elabs-ai/components-tokens`: the dark lime `--primary-text` and the lime `--primary` on light pages, the dark theme's `--primary-text` lime and the lime `--primary` on dark ones). An organization that draws these pieces in its own colours overrides their slugs with its own entries and files. A pack's `decorations.catalog` adds pieces (or overrides a base piece's fields by slug) and `decorations.artwork` holds each pack piece's file; `server/organization-pack-decorations.mjs` layers them. Every piece, base or pack, is served at `/icons/design/<slug>.<ext>`, so a stored `design/<slug>` reference never changes with the pack:

- The release text (`catalog/design.yaml?raw`) and the slug list (`server/managed/release-design-files.mjs`, merged into `DESIGN_FILES` by `server/managed/design-files.mjs`) are replaced by the `atlasPack()` plugin in every bundle, the private content engine included. Plain Node (the managed runtime and its operations tools, `pnpm dev`, unit tests) reads the slug list from the content engine (`PACK_DESIGN_FILES`, `PACK_DESIGN_LOGO`, `PACK_DESIGN_PACK_ID`). Outside production, a checkout without a built engine, or a run whose `ATLAS_PACK` names another pack than the engine's, reads the repository's `pack/` instead; with `NODE_ENV=production` and no engine the server refuses to start, and an engine built before this export is refused with a request to rebuild it (`node scripts/build-managed-engine.mjs`). The unit-test loader (`scripts/css-test-loader.mjs`) serves the active pack's list as `virtual:atlas-pack/design-files`, which the module reads first, so tests never load the engine. The runtime stages `release-design-files.mjs` unchanged.
- In development the plugin serves the declared pack files at `/icons/design/`; `pnpm build:managed` copies them into `dist/icons/design/` beside the base files (`writeReleaseIcons` in `scripts/build-managed.mjs`), and a Vite build that copies its public folder writes them as assets. A pack piece that overrides a base slug replaces the base file of the same name in all three, and the runtime image ships the built file. Only files the pack's catalog declares are served; a declared piece without a regular file (or one that is a link) stops the build.
- The release text is the base file with the pack file's pieces after them. Comment lines above the pack file's first piece replace the base file's leading comment (the lines before its first piece); without them the base file keeps its own. A pack that overrides a base slug keeps the base text's layout: each field it names replaces that field of the base piece in place, as the pack file writes it, a field the base piece lacks follows its last field, and its new pieces follow the base pieces in pack order (the release catalog's text layering, `layerEntriesText`). An override that repeats a base piece's text therefore yields that text byte for byte.
- `decorations.logo` names the pieces drawn as the logo (`designLogoSrc`): the cover logo of documents, the logo fallback of the story design editor and the theme preview's page. Without one nothing is drawn there, and the starter project has no logo.

The neutral pack's `decorations` adds the seven `deck-*` pieces its story design draws (`pack/neutral/decorations/`), drawn in the component theme's colours, and names no logo.

## Dialect aliases

The file format is written in neutral canonical names: an ERD entity's model hints are `hints:`, a wrong hint is the issue code `bad-hint`, the shipped base theme is `theme: base`, and the built-in visual style profile is `marketecture`. An organization whose stored documents use other spellings names them in `dialect.aliases`, so those documents read, check, draw and report exactly as before. The source text is never rewritten. All five tables are optional and may be `{}`; the neutral pack's are empty.

- `keys`: the pack's spelling of a key and the canonical key it means (`{ "acme": "hints" }`). The spelling is accepted wherever the canonical key is defined and reads as that key. Issues name and locate the key as written. Editor completions and the pack's schema offer the spelling in place of the canonical key, in sorted position, and a schema definition named after the canonical key (`erdHints`) takes the spelling's name (`erd` and the capitalized spelling). When a mapping writes both, the spelling is an unknown key.
- `issueCodes`: a canonical issue code and the code reported with the pack active (`{ "bad-hint": "bad-acme" }`), so clients that know the stored code keep working.
- `labels`: words of validation messages, editor choices and diagram schema help, by key, layered over the core's neutral words (`hints`: "Model hints", `hint`: "model hint", `marketecture`: "Marketecture"). The schema help keys are whole sentences: `erd-entities` (an ERD's `entities`), `hints-role`, `hints-source` and `hints-synthetic-key` (the hints of those names), `vendor-key` (a zone's or node's `provider`), `illustration-icon` (an illustration element's `icon`) and `illustration-face-icon` (an isometric face detail's `icon`). Two more are illustration message words: `illustration-icon-name` (the example icon name, `vendor/<name>`) and `illustration-detail-icon` (the message for an icon detail without its icon). The pack's schema, the editor's hover help and the hosted `spec_schema` tool show the pack's text; the checked-in schema keeps the core's.
- `themes`: a theme name and the canonical theme it means (`{ "acme": "base" }`). The only canonical theme is `base`. Theme resolution treats every name that maps to `base` as the base theme, and the document keeps the name as written.
- `styles`: the pack's spelling of a built-in style profile id and the canonical id it means (`{ "acme-marketecture": "marketecture" }`). The canonical ids are `atlas-clean` (technical lens) and `marketecture` (visual lens). With the pack active the spelling is the profile's id everywhere Atlas writes or reports one: the diagram schema's `style` choices, validation messages, the editor's style menu, style provenance, the workspace `styles:` configuration as read, and published snapshots. A diagram's `style:` or the workspace `styles:` written with the canonical id reads as the spelling. Without the table the spelling is an ordinary wrong value (`not-in-enum`, `invalid-style`).

`dialect.schemas` maps a diagram schema file name (`arch-diagram.v1.schema.json`, `arch-diagram.v2.schema.json`) to a file in the pack. `pnpm schema:build` writes `schema/` in the neutral spelling and each listed file in the active pack's spelling (keys and style profile ids), as data inside the pack. A pack that spells nothing otherwise lists none.

`dialect.profiles` maps a canonical profile id (`atlas-clean`, `marketecture`) to a style profile YAML file in the pack. It replaces the base profile of that id (`src/style/profiles/<id>.yaml`); its `profile:` field is the pack's spelling of the id. The base profiles always load; a pack that ships none keeps them, under its spelling of the id. The base `marketecture` profile draws with the theme's semantic tokens and names no organization.

`dialect.themeFamily` (`{ name, hero? }`) names the organization's theme family: a theme called `name`, or `name-` followed by anything (any case), belongs to it and draws its hero role with `hero`. Without it every theme is in the `neutral` family with no hero.

The tables reach the core through the same build-provided module as the base theme: `src/themes/base-theme-data.mjs` exports `dialectAliases` (`{ keys, themes, issueCodes, labels, styles }`) and `dialectStyle` (`{ profiles: { <canonical id>: <YAML text> }, themeFamily }`), generated by `baseThemeDataSource(pack)` from `dialectAliases(pack)` and `dialectStyle(pack)` in `server/organization-pack-plugin.mjs`. `src/style/builtins.ts` and `src/style/resolve-style.ts` read `dialectStyle`. Core code reads them through `src/spec/dialect/aliases.ts`. Every reader there also takes a table as a parameter (`NO_DIALECT_ALIASES` is the neutral pack's). `scripts/tests/dialect-aliases.test.mjs` checks the alias mechanism with a table of its own and the module against the plugin; the organization pack's own spellings, both schemas, its style profile id, profile file and theme family are its pack checks (`pack/<id>/checks/dialect-aliases.test.mjs` and `dialect-style-aliases.test.mjs`, with the neutral pack in a child process).

## Layering rule

Base content always loads. A pack adds entries and overrides entries by id. It never removes one, so content written against base names works with every pack.

`src/spec/pack-layering.mjs` holds the rule for every part that layers:

- `layerById(base, pack, { key = "id", overridable? })`: every base entry stays in base order; a pack entry with a base id is merged over it (shallow); a new id is appended in pack order. With `overridable`, a pack may change only those fields of a base entry; any other field throws `PackLayerError`. A duplicate or missing id on either side throws.
- `layerMap(base, pack)`: the same rule for flat maps (wording, alias tables).

## Catalog

The base catalog is `catalog/` (vendor files, `parts/`, `.folders.yaml`). The pack's `catalog` section layers over it (`src/catalog/pack-catalog.mjs`); the result is the release catalog the browser bundle and the content engine ship, and the local file catalog reads (read only for pack files).

- A vendor or parts file whose vendor id names no base file is added as it is, byte for byte.
- One that names a base file layers over it by entry id: every base entry stays, in base order; a pack entry with a base id replaces only the fields it names; a new id is appended in pack order, as the pack file writes it (its text up to the next pack entry). A pack that only adds entries yields the base text followed by the pack text from its first entry on (comment lines before the first entry describe the pack file and are dropped).
- An override is copied into the base entry as the pack file writes it, and every other byte of the base file stays: a one-line value over a one-line value in the base replaces only the value's text; a field the base entry has is replaced line for line (its key line through the last line of its value, moved to the base entry's indentation); a field the base entry lacks is inserted after its last field. So a pack restores an entry's original text exactly when its override fields hold the original lines and any field it adds was the entry's last. Only an entry written as a flow map (`{ … }`) on either side is re-rendered.
- The base file's leading comment (the lines before its first entry) stays, unless the pack file has a `---` line before its first entry: the lines between `---` and the first entry then replace it. Comment lines above `---` describe the pack file and are dropped.
- `layout` layers over `.folders.yaml`: `labels`, `folders` and `entries` as maps; `roots` in the pack's order for the roots it names, the other base roots after them in base order; other keys take the pack's value. A pack layout that holds every base key is used as it is.
- Vendors are ordered by file name.
- `placement` (optional) puts a new parts entry right after a base entry instead of at the end: `{ "<parts vendor id>": { "<new id>": { "after": "<base id>" } } }`. Its text goes after the anchor's last line (after any field the pack adds to the anchor); several new ids after one anchor keep pack order. The id must be one the pack's parts file of that vendor adds (not a base id), the anchor a base entry of the base parts file of that vendor, and the vendor a pack parts file that layers over a base parts file; anything else stops the layering, and with it the build (`PackLayerError`). Vendor files have no placement.

Overriding a base entry's icon (example): in `pack.json`

```json
"catalog": { "parts": ["catalog/parts/generic.yaml"] }
```

and in `pack/<id>/catalog/parts/generic.yaml`

```yaml
users:
  icon: acme-icons/people
```

The base generic parts (`catalog/parts/generic.yaml`) draw with Lucide icons (`lucide/<name>`) and name no organization; a pack that ships its own artwork for them overrides `icon` (and adds its own `aliases`) by id this way.

`catalog.curation` names a curated collection inside one vendor's parts (ids starting with `idPrefix`, icons from `iconSet`, previously filed under `retiredFolder`). The content engine exports it as `RELEASE_CURATION` (module `virtual:atlas-pack/curation`, engine only); the hosted startup upgrades (`server/managed/curated-generic-catalog.mjs`, `official-catalog-*.mjs`) take every convention from it and do nothing without it. No database migration reads pack content.

`catalog.entryUpgrade` (`{ vendor, entry }`, optional) names one entry of a pack vendor file that hosted catalogs seeded before it shipped receive once at startup (`upgradeReleaseEntry`, `server/managed/hosted-catalog-seed.mjs`): its text is appended to the tenant's vendor file when that file is not a published catalog document and has no entry of that key, under the receipt column named in the pack's docs (`catalog-upgrades.md`; a historical name, kept). The content engine exports it as `RELEASE_ENTRY_UPGRADE` (same module); absent, the upgrade does nothing. It is also the one entry the starter products may add to a tenant's catalog (`starterCatalogEntries`, `scripts/build-managed.mjs`, which stages its exact text as the product's `entry.yaml`).

In builds the pack plugin replaces `src/catalog/pack-catalog-source.ts` with the active pack's catalog texts; a Vite run without the plugin (unit tests) takes the pack the loader picks when `ATLAS_PACK` is unset.

## Icons

The base icon sets are `public/icons/<set>/` (other vendors' sets, `design`, `illustration-primitives`), indexed by `pnpm icons:index` into `public/icons/index.json` and `src/icons/index.json`. The pack's `icons.sets` adds sets of its own; it never replaces a base set.

The ready-made drawings in `illustration-primitives` are stored in the drawing toolkit's neutral backup colours (`var(--role, #RRGGBB)`). Wherever they are served (the development server, a build that copies `public/`, and `pnpm build:managed`) the backups become the active pack's drawing palette (`src/themes/drawing-palette.mjs`, DG-358), so a drawing shown as an image or downloaded wears the pack's colours; only those backup colours change. The neutral pack's palette is the stored colours, so its output equals the source.

- A set `{ "name": "acme" }` lives in `pack/<id>/icons/acme/`. Its icons are every `*.svg` directly in that folder, named `acme/<stem>`, served at `/icons/acme/<file>`; labels come from the file name unless the folder's `labels.json` names them. Subfolders (`dark/`, `source/`) and other files are shipped at their paths but are not icons.
- Optional fields: `label` (the image picker's filter name), `darkVariants` (`"all"` or a list of stems with a variant at `dark/<file>`), `darkFallback` (`mono` or `keep`, the dark themes' treatment of the other icons), `preserveColors` (the icons keep their colours in the mono variant), `picker` (the image picker lists the set without a catalog shelf, and the catalog gives its icons no vendor entries), `illustration` (the set the illustration icon slot, the illustration kit and the document callout and feature blocks draw; at most one). A pack without one still lets a callout be written: its icon stays required and is a base line icon, `lucide/<name>` (owner decision 2026-11-14, DG-356); the illustration icon slot then offers no icon.
- Refused, with the loader's one-line message naming `icons.sets.<n>`: a set named twice, a set named like a base set, a missing folder, a set folder that is a symbolic link or outside the pack, and (when shipped) a link inside a set.
- The shipped index (`/icons/index.json`, `src/icons/icon-index.ts`, the content engine's `ICON_INDEX`) is the base index with the pack's entries, keys sorted. The pack plugin replaces `src/icons/pack-icons.ts` with the pack's sets and entries; a Vite run without the plugin reads the default pack's folders.
- Serving: the development server's pack middleware answers `/icons/index.json` and `/icons/<pack set>/<file>` from the pack folder (declared sets only; dot segments, links and paths leaving the set are passed on, never served). A build that copies `public/` and `pnpm build:managed` copy the declared set folders into `icons/` byte for byte and write the layered `icons/index.json`; nothing else of the pack folder (never `split/`) is copied.
- Stored references (`acme/<stem>`, `/icons/acme/<file>`) keep resolving when a set moves into a pack, because the names and URLs do not change.

## Contract rules

1. **Layering.** The neutral base always loads; a pack adds entries and may override a base entry by id; it never removes a base id.
2. **Stable ids.** A pack keeps every id and theme name its production content stores, so a fork never needs a data migration.
3. **Core names nothing.** The core accepts any pack that passes the schema check and holds no organization name, id prefix or icon path.
4. **No logic in the pack.** A pack holds YAML, JSON, CSS, fonts, images and settings. Behaviour a fork needs is a core feature request, guarded by a setting.
5. **Versioned.** The manifest states its contract version; the core refuses a pack that is too old or too new with a clear message.

## Wording

Core reads the organization's name and the product wording through one accessor: `src/pack/wording.ts` in the browser, `server/managed/organization.mjs` on the managed server. Both export `organizationName`, `organizationShortName`, `productName`, `fillWording(template, values?)` and `wording(key, fallback, values?)`; the browser's `organizationWebsite()` returns `{ href, site }` or null, the server's the address as written or `""`.

Core sentences insert the names (`Sign in with your {organization} account`). A wording key is used only where a whole text belongs to the organization; core holds a neutral default for each. Placeholders in a value: `{organization}`, `{organizationShort}`, `{product}`.

| Key                                                       | Read by                                                                                                                     | Core default                                                                                                                                                                                                                                      |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `product.description`                                     | The invitation (dialog text and email): "Atlas, <description>"                                                              | `a workspace for architecture diagrams`                                                                                                                                                                                                           |
| `organization.website`                                    | Whitepaper cover foot (host name), a new call-to-action link, the server's image and link-preview user agents               | none: no foot line, `https://example.com/` as the link, no address in the user agents                                                                                                                                                             |
| `signIn.sheetLabel`                                       | The sign-in drawing's title block                                                                                           | `{product} · Architecture diagrams`                                                                                                                                                                                                               |
| `signIn.zone`                                             | The sign-in drawing's cloud zone: label (upper case) and id (lower case, `-` between words)                                 | `Cloud`                                                                                                                                                                                                                                           |
| `shell.name`                                              | The product name at the top of the sidebar                                                                                  | `{product}`                                                                                                                                                                                                                                       |
| `shell.subtitle`                                          | The line under the product name in the sidebar                                                                              | `architecture-diagrams`                                                                                                                                                                                                                           |
| `erd.createNote`                                          | The data model kind's note in the Create dialog                                                                             | `Relations attach to the right row …` (no import source)                                                                                                                                                                                          |
| `erd.exportPrivacy`                                       | The data model's export and publish privacy line                                                                            | `Notes, metrics and table source paths are excluded.`                                                                                                                                                                                             |
| `release.repository`                                      | The Settings release repository field's example                                                                             | `your-team/atlas`                                                                                                                                                                                                                                 |
| `editor.componentExample`                                 | The path the editor's component reference snippet suggests                                                                  | `components/my-component`                                                                                                                                                                                                                         |
| `links.earlierOrigins`                                    | Origins the deployment was served from before, separated by spaces; a link to one is treated as a link into this deployment | none                                                                                                                                                                                                                                              |
| `erd.bestFor`                                             | The data model kind's "best for" line (Create dialog, MCP kind list)                                                        | `Tables, keys and relations, or imported from an app`                                                                                                                                                                                             |
| `documents.iconRule` (`{set}`: the illustration icon set) | A document block's refusal of an `icon` outside the illustration icon set (`server/managed/document-references.mjs`)        | `icon is an icon of the {set} set such as {set}/cloud: …`; without an illustration set the image slot accepts no icon, and a callout's or feature's icon must be a base line icon (`icon is a base line icon such as lucide/sparkles: …`, DG-356) |

### Release notes

`product.releaseNotes` names a JSON file with the pack's part of Settings → About Atlas, the release history (`src/settings/release-notes.ts`, whose core text is neutral). A fork records its own releases here, never in the core file. The file is an object of two optional parts:

```json
{
  "entries": [
    {
      "date": "2026-11-19",
      "version": "1.261119.223246",
      "title": "Stories and a faster Atlas",
      "changes": [
        { "type": "new", "text": "Stories have a page of their own." }
      ],
      "fixedFeedback": [
        {
          "feedbackId": "80e554f0-7cc5-4194-b030-30b28cfb6944",
          "issue": 25,
          "kind": "bug",
          "title": "Project icon"
        }
      ]
    }
  ],
  "texts": { "1.0.0": { "changes.0": "Sign in with your Acme account." } }
}
```

- `entries`: whole release entries, each with the fields of a core entry: `date` (`YYYY-MM-DD`, UTC), `version` (the release name; left out only on the one entry drafted for the next release), `title`, optional `summary` and `important` (`{ title, detail }`), `changes` (at least one `{ type: new | improved | fixed, text }`) and optional `fixedFeedback` (at most 1000 `{ feedbackId, issue?, kind: bug | feature, title }`). They merge into the core's history newest first: the unnamed draft (the next, unreleased release) before every named entry whatever its `date`, then named entries by `date` and on one day the later release name first. An entry replaces the core entry of the same `version` (the unnamed one the core's draft). The first start of a release marks the `fixedFeedback` of its entry fixed and tells each sender, whether the entry is the core's or the pack's.
- `texts`: release version to `{ <field>: text }`, `field` one of `title`, `summary`, `important.title`, `important.detail`, `changes.<n>`; each replaces that text of the entry with that version, core or pack. A version or field the history lacks is ignored.
- The older form, the `texts` object alone (`{ "1.0.0": { "changes.0": "…" } }`), is still read.

The loader refuses a file that is not such an object, an entry that lacks a field or has one it does not know, a version twice, a second unnamed entry and a submission named fixed twice, naming the entry and what is wrong. The wording rules of the core's entries (newest first, the unnamed draft on top whatever its date, the release name's day as `date`, no work-item codes, file names or commands) are the Settings test's (`scripts/tests/settings-ui.test.mjs`), which checks the merged history under the active pack. The entries and texts reach the app, the content engine and the staged runtime through `packText` (`src/themes/base-theme-data.mjs`), never through the browser's pack data. The field is optional, so the pack contract number is unchanged.

## Brand

- `brand.logo` (sign-in screen, document covers) and `brand.mark` (sidebar): an SVG file is drawn inline by `src/shell/brand-logo.tsx` and `src/shell/brand-mark.tsx`, so `currentColor` and theme variables (`var(--primary)`) follow the theme. Its root attributes are kept (`data-slot` too; the default is `brand-logo` or `brand-mark`); the app adds `role="img"` and the organization's name as the label. An empty file has no artwork. Another picture format is shown as an image. Without either, the logo is the organization's name and the mark its first letter.
- Pack files are trusted build input, like the core's own source: the pack is chosen by whoever builds the image (`ATLAS_PACK`), never by a signed-in person, and nothing in a pack arrives at run time. The checks below catch a mistake in a pack, such as artwork exported with a script; they do not make an untrusted pack safe.
- Pack artwork is inlined into the app's page, so the build refuses (naming the pack and the field) an SVG logo or mark that contains `<script>`, `<style>`, `<foreignObject>`, an event handler attribute (`on…=`), or an `href` or `xlink:href` that does not start with `#`. Refused artwork is never cleaned up silently; fix the file.
- `brand.favicon`: `.svg`, `.png` or `.ico`, served at `/favicon.<extension>` (never inlined).
- `brand.email.<key>`: the email layout reads `logo`, `logo-dark` (the logo in dark mail clients; `logo` when absent), `blueprint` and `blueprint-dark` (the picture under the message). A missing `logo` drops the logo and its divider from the header; a missing `blueprint` drops the picture. The file name is the attachment name and, without its extension, the content ID.

## Versioning

`contract` is an integer. Adding an optional field or defining a reserved section is not a breaking change and keeps the contract number. Removing or renaming a field, making a field required, or changing a field's meaning increases `PACK_CONTRACT.current` and adds `schema/organization-pack.v<N>.json`; `PACK_CONTRACT.oldest` rises only when the core stops reading the older shape. Release notes list every contract change.

## What a fork does

1. Create `pack/<id>/pack.json` with `contract`, `id`, `organization`, `product` and `theme` (copy `pack/neutral/pack.json` as a start).
2. Put the pack's stylesheets, fonts and images under `pack/<id>/` and name them in the manifest.
3. Keep the stored scheme names and storage prefix the organization's existing data uses (none yet: any names).
4. Start Atlas (`pnpm dev`). With one pack besides `neutral`, it is active; otherwise set `ATLAS_PACK=<id>`. A refusal names the field to fix.
5. Edit nothing outside `pack/<id>/`. Anything that needs such an edit is a change for the core.

## Forking

A fork declares itself in `pack/<id>/fork.json` (schema `schema/fork-declaration.v1.json`, data only): `upstream`, the full SHA of the last upstream commit it merged, and `own`, the paths it owns outright beyond `pack/` (a file, a folder ending in `/`, or a glob with `*` for one path segment and `**` for any depth; for example its own `planning/` bundle). The gate's `fork difference` step (`pnpm fork:check`, `scripts/fork-check.mjs`; always on, like the organization-words step) then fails for every file that differs between that commit and the working tree outside `pack/` and `own`, listed by path, and when the declared commit is missing or not an ancestor of `HEAD`; it reads git only. Without a `fork.json` the step passes as "not a fork", so upstream is unaffected. `node scripts/fork-merge-upstream.mjs <ref>` merges an upstream ref: in the fork's own paths (`pack/<id>/` and `own`) a conflict keeps the fork's side and an upstream addition is removed (the fork keeps its own planning bundle, never upstream's items); `pack/neutral/` and every other path merge as git merges them. With no conflict left it writes the ref's commit to `fork.json` as `upstream` and commits; otherwise it stops, lists the conflicts and leaves the merge for a person to finish. A fork numbers its planning items in its own range (`planning/tag-registry.json`, `range_rm` and the others; `planning/okf-profile.md`) and sets its local ports and Docker names in the pack's `local` section (Local ports and Docker names).

## Guard

Core files name no organization. `node scripts/check-organization-words.mjs` (a step of `pnpm gate`) fails when a file outside `pack/` carries one of the words a pack declares, in its file name or its text, whatever the letter case. It reads tracked files and untracked files git does not ignore.

- `guard.words`: the words that belong to the organization (its names, its product names, the names of its cloud tenant and subscription). The list lives in the pack because the list itself names the organization.
- `guard.wordDigests`: words kept out without being written down, as the SHA-256 (lowercase hex) of each lowercased word. A digest matches a whole word only: a run of letters, or one part of a camelCase run (`fooBar` holds `foo` and `bar`), never a word inside a longer one. A pack with digests but no words is not an organization's pack, so its own folder stays in the check. The neutral pack uses this to keep a former organization's name out of the open repository, with the seven old database migrations that carry it pinned. With digests the check reads every text file itself instead of asking git, which takes a few seconds.
- `guard.allow`: history the check leaves alone, as repository paths: a folder (ending in `/`) or one file. History is a record of what happened and is not rewritten. Besides the planning bundle, `docs/findings/` and `docs/releases/`, it may name folders of saved session output and evaluation records (for example agent handoff notes), and single files that serve only such a folder (the authoring evaluation scripts and their guide, which run the evaluation records); such folders and files stay out of an exported neutral copy.
- `guard.pinned`: single files outside `pack/` that keep the words for a recorded reason, each with the SHA-256 of its exact content (database migrations that already ran in a deployment and must stay byte-identical). A pinned file whose content changes, or that is gone, is reported.
- `guard.ignore`: literal strings that only happen to contain a word, such as another vendor's symbol name. They are taken out of a line or a file name before it is checked, so a real word beside one is still reported.

The check reads text only: a word inside a binary file (picture or PDF metadata) is not seen.

Every pack's section is read, not only the active pack's. A repository whose packs declare no words and no digests has nothing to check, so the check passes there. `scripts/tests/organization-words-guard.test.mjs` plants words in a small repository and proves each rule.

## Checks

`pack/<id>/checks/` holds test files only (`*.test.mjs`, at any depth, with the fixtures they read). They prove what only that pack's content makes true, for example the exact wording its aliases restore. The application never loads them, and they are not part of the manifest. The unit tests run the active pack's checks beside `scripts/tests/`: `pnpm test` through `node scripts/pack-checks.mjs` (which prints them), and `pnpm gate` when a change reaches them. Another pack's checks never run; a pack without the folder simply has none.

A history folder's checks follow the same pattern. A test that only makes sense with a folder the neutral export leaves out (a `guard.allow` folder such as `planning/` or `mcp/evaluation/`) lives at `scripts/history-checks/<that folder>/`, for example `scripts/history-checks/planning/mcp-planned-items.test.mjs`. `node scripts/pack-checks.mjs` prints them after the pack checks and `pnpm gate` selects them when a change reaches them, in any checkout where they are present. `scripts/export-neutral-snapshot.mjs` leaves each such folder's checks out together with the folder, so a fork has neither.

## Curation tooling

`pack/<id>/curation/` holds the data the catalog curation scripts read; the application never loads it. `settings.json` names the curation files beside it (`metadata`, `review`, `icons`, `inventory`), the collection's subject `folders`, the generated-block `collectionMarker`, the importer's `source` layout and `hint`, the provenance `transformation` text and the artwork paint (`artwork.colorVariables`, `maskPrefix`, `maskAttribute`); the manifest's `catalog.curation` names the collection (vendor, id prefix, icon set, retired folder). `node scripts/curate-pack-catalog.mjs` regenerates the curated collection and `node scripts/import-pack-catalog-icons.mjs <source assets>` reimports its artwork; with no `settings.json` both exit with a message. `curation/ref-first-choices.json`, when present, adds the pack's shipped files to the reference-first upgrade's choices (`scripts/upgrade-workspace.mjs --ref-first`).

## Guidance

Text served to AI clients (MCP tool descriptions, guides, prompts, errors of the tables-and-keys importer) names the organization only through `guidance` slots. Each slot is a dotted name; the core holds a neutral default for every slot it reads, and a pack overrides a slot with `guidance.text.<slot>` (the text) or `guidance.files.<slot>` (a pack file whose whole content is the text). Naming a slot in both is refused. `{name}` placeholders are filled only where the table says so; other brace text stays as written. The browser build never receives this section. The server reads it through `server/managed/organization.mjs` (local mode and the importer through `loadPackGuidance` in `server/authoring-guidance.mjs`).

| Slot                                                                        | Where it appears                                                                                                 | Neutral default                                                                               |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `modelImport.starter`                                                       | The virtual `diagram_create` starter that imports an app data model                                              | `data-model`                                                                                  |
| `modelImport.model`, `.app`, `.appModel`, `.fromApp`, `.origin`             | The wording of that starter in tool descriptions, refusals and the kind guide                                    | `the app data model`, `app`, `an app's data model`, `an app`, `your own data-model tool`      |
| `modelImport.failure`                                                       | The prefix of every import refusal                                                                               | `The data model cannot be imported`                                                           |
| `modelImport.title`, `.description`, `.descriptionWithId` (`{id}`)          | The imported diagram's title and description                                                                     | `Data model`, `Imported from an app data model.`, `Imported from the data model of app {id}.` |
| `catalog.entryExample`                                                      | A second example path in the `catalog_get` description                                                           | none                                                                                          |
| `dialect.exampleIcon`                                                       | A third example icon in the dialect guide                                                                        | none                                                                                          |
| `illustration.iconRule` (`{set}`)                                           | The illustration guide's icon sentence                                                                           | `Icons are {set}/<name>, an icon of the organization's illustration icon set; …`              |
| `prompts.exampleTitle`, `prompts.exampleSaasZone`, `prompts.localTenantRef` | The architecture prompt's example: its title, its SaaS zone (YAML lines) and, in local mode, the `ws/` reference | an AWS zone, `ws/components/saas-tenant`                                                      |
| `productGuide.exampleHead`                                                  | The first lines of the product guide's example (comment, name, slug, summary, catalog)                           | an AWS Lambda product                                                                         |
| `authoringPackage.author`                                                   | The author named in the authoring package's plugin manifests                                                     | Atlas                                                                                         |
| `kinds.erdSubject`                                                          | What the kind reference skill says the data model kind draws                                                     | `a data model`                                                                                |
| `kinds.erdImport` (`{starter}`)                                             | The kind reference skill's import step for an app's data model                                                   | a call to your own data-model tool, then `diagram_create` with `starter: "{starter}"`         |

The pack's icon packs (catalog vendors with an icon set of the same name) join the served icon pack lists after `k8s`; its spelling of the `hints` key (`dialect.aliases.keys`) is the key the guides and the importer write; its illustration icon set (`icons.sets[].illustration`) is the set the document and illustration guides name.

A served skill file (`mcp/skills/**`) writes pack text as a `{{pack:<key>}}` marker. The authoring package build (`scripts/authoring-package.mjs`, which records each file's raw-source hash beside its rendered content) and the example evaluator replace it with the active pack's value (`packMarkerTable` in `server/authoring-guidance.mjs`): `iconPackList`, `hintsKey`, `illustrationIconSet`, `erdSubject`, `erdImport` and the other `promptPackText` keys. An unknown key stays as written; `pack/neutral/checks/served-text.test.mjs` refuses one. For a pack `acme` with an icon set `acme-generic` marked `illustration`, `icon: {{pack:illustrationIconSet}}/apps` reads `icon: acme-generic/apps`.
