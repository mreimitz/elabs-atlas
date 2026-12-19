---
type: "Roadmap"
title: "External Atlas authoring: one server, focused skills and shared tooling"
description: "Dependency-ordered authoring package, capabilities, specialist skills, illustration build parity and cross-client evidence."
tags: ["roadmap", "plan"]
timestamp: "2026-12-19T14:46:00Z"
status: "active"
---

# External Atlas authoring

Owner requested roadmap allocation after discussing one governed MCP server, a small family of focused skills, one distributable package and a shared implementation for local-toolkit and MCP-only authoring. Atlas continues to call no model and store no model key. The owner authorized implementation of the outstanding track on 2026-11-01. This is not a production release commitment or a change to the current release holds.

## Delivery order

| Item | Demonstrable outcome | Hard dependencies |
| --- | --- | --- |
| [DG-302](../completed/DG-302-atlas-authoring-package/item.md) | Install and roll back a reproducible authoring package from canonical sources | None in this track |
| [DG-303](../completed/DG-303-atlas-authoring-capabilities/item.md) | Discover the actual connected server's capabilities and compatible versions | None in this track |
| [DG-304](../completed/DG-304-atlas-focused-authoring-skills/item.md) | Entry skill routes to focused diagram, illustration and document workflows | DG-302, DG-303 |
| [DG-305](../completed/DG-305-atlas-illustration-toolkit/item.md) | External coding client builds audited standalone illustrations without the Atlas checkout | DG-302, DG-303 |
| [DG-306](../completed/DG-306-atlas-hosted-illustration-builder/item.md) | MCP-only client builds/previews the same declarative illustration and saves through existing governed operations | DG-303, DG-305 |
| [DG-307](../completed/DG-307-atlas-authoring-evaluation/item.md) | Cross-client trials establish supported behavior and quality, with recorded failures | DG-304, DG-306 |

```text
DG-302 ─┬─> DG-304 ──────────────────────┐
        └─> DG-305 ─> DG-306 ────────────┼─> DG-307
DG-303 ─┬─> DG-304                       │
        ├─> DG-305                       │
        └─> DG-306 ──────────────────────┘
```

DG-302 is first actionable; DG-303 can proceed independently. Freeze the evaluation tasks and baseline early, during these first items, even though DG-307's final comparison requires both delivery paths. DG-304 and DG-305 can then run in parallel. A package preview is not proof of MCP-only support: the complete two-client release claim ends with DG-307.

## Reconciliation and explicit exclusions

- Keep the managed MCP server, existing schema discovery, guides, prompts, authentication and asset services. No server-per-skill topology and no replacement of working document/diagram tools.
- Keep the existing pure native illustration renderer and validator. The three newly authored recipes and analytical-engine HTML study are inputs to DG-305, not evidence that its package, theme integration or hosted build path already exists.
- [DG-227](../completed/DG-227-mcp-tools-spec-guide/item.md) retains story tool contracts, operations, guide and authoring-skill behavior. DG-304 supplies the package convention; DG-227 plugs in its story skill when supported. This is a coordination boundary, not a new circular hard dependency or duplicate story implementation.
- [DG-239](../completed/DG-239-illustration-motion-playback/item.md) retains native reveal/step playback and its skill dry-run proof. This track reports implemented motion honestly; it does not smuggle the HTML study controller into native SVG. Its broader confirmation behavior must be reconciled with existing owner authorization during briefing, not silently overridden by a copied skill.
- [DG-290](../completed/DG-290-native-scene-adapters/item.md) retains illustration/story adapter integration. Illustrations remain standalone; a story dependency is not added to the toolkit or hosted builder.
- Preserve completed presentation/illustration/compiler delivery records and existing story release boundaries. No lifecycle state changes to those items.
- No new model orchestration service, client credential collection, arbitrary code execution, general CAD, external library installation mandate or new public-sharing entitlement.

## Decision gates and evidence

1. DG-302 identifies canonical artifact ownership and supported packaging adapters from an inventory; compare generated adapters with independent copies and reject unexplained drift.
2. DG-303 establishes capability schema/version compatibility and a tool fallback for clients lacking resource support. Do not equate advertised permission with execution authorization.
3. DG-305 proves declarative schema, recipes, geometry and versioned theme compatibility; benchmark complexity and resource limits before DG-306 commits numerical budgets. Review craft on real rendered output, not only validator success.
4. DG-306 selects bounded execution isolation based on measured costs and attack surface. Authorization, timeout cleanup and local/hosted parity are mandatory. Preview does not publish.
5. DG-307 evaluates frozen tasks on named/versioned coding and MCP-only clients. Final supported-client scope and regression thresholds require evidence; this plan promises no token or latency savings.

No new owner business decision blocks the initial inventory and contract work. Technical choices above are explicit checkpoints for their owners. If a proposed solution changes hosting cost, public access or the external-AI boundary, stop that dependent scope for an owner decision. No such change is approved here.

## Review checklist

Checked planning coverage: installation/upgrade/rollback, discovery/mismatch, skill routing, read/reuse/edit/revision conflict, detailed standalone illustration, shell-less build/preview/save, permission refusal, static export and client evaluation. Hard-dependency graph is acyclic. Story/playback scopes stay with existing items. Numerical performance commitments are deferred until benchmarks. The current research mockups and native recipe unit audits are not hosted delivery evidence.

## Sources

- [Illustration system concept](../../Research/RS-15-illustration-assets/outputs/2026-11-01-technical-illustration-system-concept.md)
- [Skill redesign research](../../Research/RS-15-illustration-assets/outputs/2026-11-01-technical-illustration-skill-redesign.md)
- [Analytical-engine study and evidence limits](../../Research/RS-15-illustration-assets/outputs/2026-11-01-analytical-engine-study.md)
- [Maintained MCP authoring skill](../../../mcp/skills/atlas/SKILL.md)
- [Hosted MCP contract](../../../docs/managed-mcp.md)
- [Agent Skills specification](https://agentskills.io/specification)
- [MCP server concepts](https://modelcontextprotocol.io/docs/learn/server-concepts)

## Implementation checkpoint — 2026-11-01

DG-302–DG-306 now have implementation in the working tree; DG-307 has the frozen benchmark and evaluation infrastructure. All six items remain active while the integrated gate and applicable acceptance are unresolved. In particular, actual assistant routing and coding/MCP-only authoring trials are not replaced by static tests or automated MCP calls. See the integration record (in the source repository) for evidence and limits.

Final checkpoint: the integrated gate remains held by eight confirmed committed-baseline menu failures; the owned startup-test failure is fixed with 51 final targeted tests passing. Production build and static UI audit pass. Live comparison, installed-skill activation, provider configuration and verifiable Codex model identity remain acceptance limitations. No item is retired on infrastructure proof alone.
