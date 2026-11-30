# Presentation fixtures (RS-18)

Golden inputs for the Presentation asset. They are written against the template contract
(`planning/Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-template-contract.md`)
and the MCP contract (`…/2026-10-24-mcp-contract.md`); the implementing agent's job is to make them pass.

- `pilot-ai-analysis.md` — the pilot presentation (owner decision P32): the organization's own
  deck of 15 slides, 9 shown and 6 hidden, with the original speaker notes. It is organization
  content, so it lives in the organization pack, at
  `pack/<id>/checks/fixtures/presentations/pilot-ai-analysis.md` (read it through
  `testFixturePath` in `scripts/tests/helpers/dialect-fixtures.mjs`). Must validate with zero
  errors and render; the owner reviews fidelity against the original deck in
  `.local/review/presentations/`.
- `lint/<rule>-<case>.md` — one minimal presentation per linter rule and case; `valid-minimal.md`
  must pass clean.
- `expected.json` — for every file the diagnostics that must be reported, by `code`, `severity`
  and, where given, `slide`, `region`, `element`, `stage`. Order does not matter; extra
  diagnostics of other codes fail the test; a listed code reported with another severity fails.

The test harness seeds the referenced assets before validating:

| Reference | Seeded as |
| --- | --- |
| `ws/fixture-til-layers` | a published marketecture diagram with a story "How it works" of 3 steps |
| `ws/fixture-two-paths` | a published marketecture diagram |
| `ws/fixture-draft-only` | a diagram with a draft and no publication (L-301) |
| `ws/fixture-withdrawn` | a diagram whose publication was withdrawn (L-303) |
| `ws/fixture-presentation-that-embeds-this` | a presentation that embeds slide `s-a` of the fixture under test (L-302) |

Template `corporate` is the deployment's default brand template (the brand values in the
contract §2); icon ids are from the contract's `generic` set (the organization pack's checks use
its own icon set name). `L-2xx` cases need the
rendered DOM (`presentation_render`); all others are static.
