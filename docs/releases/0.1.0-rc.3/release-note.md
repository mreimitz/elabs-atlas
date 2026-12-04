# Atlas 0.1.0-rc.3

## Version and build

- Version: 0.1.0-rc.3 (rc)
- Build: 1.261204.85322
- Commit: a3be1ed8317753d276496284f4ef7d5a5426492e

## Migration

None.

## Contract changes

- Pack contract: none (contract 2 accepted).
- Hosted API: added: independent document-design drafts; existing requests stay compatible.
- MCP contract: added: 4.33.0 adds independent document-design drafts and bounded print design controls.
- Environment keys: none.

## Changes

# Neutral document and Story designs

- Create a separate document design without replacing an existing design. Choose a coverless Basic A4 layout that starts directly with the content.
- Set document page margins, typography, lists, sidebars, headers, footers, closing sections and page artwork in the saved design. The selected theme supplies its colours, fonts and artwork.
- Stories and their PDF exports draw artwork from their selected theme, including uploaded pictures.
- Set Story PDF sheet dimensions and choose whether exports include scene bookmarks.
- Choose the self-hosted Inter v3 (3.19) font when a design needs it. Existing designs keep their current font.
- Featured Home entries are removed when their deleted documents are permanently purged; other featured publications stay.

## Verification limitations

This release candidate includes the neutral capabilities and integration repairs at commit a3be1ed8317753d276496284f4ef7d5a5426492e. The exact-tree full gate passed 14,676 tests with 18 skips and no failures. Hosted export checks passed 172/172; native exports and PDF inspections passed 23/23 and 14/14 on byte-identical production code.

The complete database verification is not green: 1,744 passed, one failed and 16 skipped. A library navigation median measured 153 ms against the existing less-than-150 ms budget; an unchanged focused reproduction measured 157 ms. The final complete hosted browser walk remains outstanding. These limitations are retained; this candidate does not establish complete production readiness. The consuming edition must run its own compatibility and export checks.

## Image digests

- atlas: sha256:9c6f82207310a4b5670f3d32f865f7cc6505c033b02425ba4b08d20c7b7022bb
- atlas-ops: sha256:e19be095d732b9301f2084c1e3d22975c7812f661723227d99b3c75d970ed4a7
- atlas-render: sha256:eda66dca1d7fb0d3370ea3c9893e9986abd033b8c1a9f7a9bca0b18b9576219d
- atlas-builder: sha256:423bd30adf5427827c4d4b9b6587a40385781d3415de48703c69e6aa678a1837
- atlas-local: sha256:53165264a960b8ed8849bec97d50d3f72cc904a4297b66b26fa5e3a792e5210e
