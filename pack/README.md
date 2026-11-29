# Organization packs

Each folder here is one organization pack: `pack.json` (the manifest) plus the theme, brand and seed files it names. A pack holds data and styling only, never code. `neutral/` ships with Atlas; a fork adds its own folder and edits nothing outside it.

`ATLAS_PACK=<id>` chooses the active pack. Unset: `neutral` when no other pack exists, the only other pack when exactly one exists; with several, the start or build stops and asks for `ATLAS_PACK`.

The contract (layout, manifest fields, layering rule, versioning, what a fork does): [docs/organization-pack.md](../docs/organization-pack.md). Manifest schema: [schema/organization-pack.v2.json](../schema/organization-pack.v2.json).
