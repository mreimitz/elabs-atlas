---
type: "Roadmap Item"
title: "Story engine v2: story: in YAML, camera choreography (fit + follow-the-edge), dimming, callouts, narration, story bar, autoplay"
description: "Story engine v2: story: in YAML, camera choreography (fit + follow-the-edge), dimming, callouts, narration, story bar, autoplay"
tags: ["roadmap","DG-31","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "L (4 days)"
depends_on: ["DG-26","DG-27"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §6, V11, §3.5"
---


# DG-31 Story engine v2

Read `docs/2026-09-27-atlas-v2-plan.md` (§6, V11, §3.5) and `docs/verified-apis.md` first.

## Delivery — 2026-09-29

R1 slice merged/pushed to origin/main at `8505d65b`. Independent review closed all findings. Final checks: 398 Node tests, 54 Monaco checks, story matrix16 groups plus normal-motion4, three settled chrome widths, six-step shipped example recording, actual MCP7, navigation22/composite4/view11 regressions, build/typecheck/audit, 98 repository rules and 17 generated-artifact gates. Lint has zero errors and 11 inherited warnings. Root main matches origin/main. Evidence: `../.evidence/roadmap-story/SUMMARY.md`. Scope is the hardened contract below; older broad checklists do not reopen deferred work.

## Current R1 implementation contract — 2026-09-28

CURRENT and the success-plan row supersede older broad acceptance below. This batch delivers authored stories, fit/follow camera, contrast-preserving dimming, captions, story bar and existing full-screen presentation. Existing template callouts are included as numbered pinned labels. Kiosk loops, presenter windows, recordings as a product feature, per-step export and particles are deferred (DG-30 follows this item). Evidence recordings are still required.

1. `story: { steps: [...] }` uses steps with nonblank `title`, nonempty string `targets`, optional markdown `text`, `duration` in seconds (finite 1–300, default 8), and optional `callouts: [{ at, text }]`. Bound stories to 100 steps, 100 targets and 20 callouts per step. Existing `autoplay` boolean remains readable; true gets an info diagnostic explaining that Play starts playback. Never start moving on file open. Explicit empty steps disables the story; absent story preserves implicit numbered-flow walkthroughs.
2. Targets name local or bounded qualified nodes/zones/composites, or exact existing flow expressions (`->`, `<-`, `<->`). Unknown and ambiguous parallel-flow expressions produce positioned errors through the same browser/MCP checker. Callout `at` is an endpoint, not a flow expression. No partial invalid story may silently become another story.
3. Runtime state is document/source scoped and never writes YAML, undo, thumbnails or temporary viewer settings. Play advances once and stops at the final step. Scrub seeks progress within the current step and pauses; Play resumes. The route's `step` is 1-based. Existing entry into presentation remains available.
4. Node/mixed targets frame the union; all-flow steps follow paths in written order, splitting duration equally and respecting arrow direction. Use measured, ready geometry and token motion. Reduced motion fits instantly. User pan/zoom pauses and releases camera ownership. Navigation, lens, drill, source and layout changes cancel obsolete camera work; hidden tabs pause. A target composite expands transiently without overwriting viewer choices; ending restores the preceding projection.
5. DG-31's camera operates in the technical lens. Visual lens has an explicit Play story in technical view action; opening a document never switches lenses on its own. Switching lens during playback ends the story. Visual story mapping belongs to later DG-38. Pure `#v` stays inert and read-only.
6. Compose semantic brand controls. Caption markdown cannot execute HTML or load arbitrary media; safe links only. Keep dimmed labels legible (existing muted ink, not opacity on text). Keyboard arrows/Home/End/Space/Escape do not steal input, node, slider or editor behavior. Phone controls/captions must not overlap minimap, legend, exit or drill breadcrumb.

### Ownership and checks

Shared isolated branch/worktree `diagram/roadmap-story`; core worker owns dialect/schema/normalization/validation and pure story resolution, UI worker owns story runtime/camera/presentation/canvas integration, root owns editor authoring, content/docs and integration. Independent reviewer edits no product code. Agents must preserve each other's files and coordinate commits.

- Core: positioned invalid grammar/target tests, implicit compatibility, bounded qualified targets, reverse/multi flows, existing templates, migrations and actual MCP acceptance/rejection.
- Authoring: story/step schema keys, snippets/tab stops, node/zone/qualified and quoted flow targets in inline/block lists; real Monaco proof.
- UI: six-step shipped template recording, fits/following, captions/callouts, play/pause/seek/end, manual interruption, nested temporary expansion, no writes/history loss, source/tab/lens/drill races, fullscreen/Escape, reduced motion, light/dark at desktop/phone.
- Integration: explicit app typecheck/lint/build/audit, relevant Node/browser suites, repository gates, independent functional/brand UI review. Close concrete findings before merging and pushing to origin/main. Keep user server/workspace untouched.

## Finding

- v1's walkthrough (`interaction/step-player.tsx`) derives steps from `step:` numbers and has no camera motion — the maintainer's point 3. V11: `story:` in YAML (steps: title, targets, text (markdown), callouts, duration), smooth camera (fit the targets in 600 ms; for a flow target pan along the edge while a particle travels), rest dims to 35 %, ←/→, play/pause/scrub, autoplay/kiosk loop; `step:` numbers on flows remain a shortcut that generates an implicit story.

## Change

1. Dialect: `story` schema + validation of targets (ids, `a -> b` flows, composites, zones).
2. `story-store.ts`: `{ steps, index, playing, autoplay, t }`, actions `go(n)`, `next`, `prev`, `play`, `pause`, `seek`; durations drive autoplay.
3. `camera.ts`: `frame(targets)` → bounds (+ padding, + callout room) → `fitBounds({ duration: MOTION.camera })`; `followEdge(edge, ms)` → viewport centre interpolated along the sampled path (DG-30's sampler) with zoom fixed; both cancel on user pan.
4. Highlight: targets `data-lit`, everything else `data-dimmed`; composites in a step auto-expand for the step if `expand: false` (transient, not written).
5. `story-bar.tsx`: bottom-centre `Panel`: step chips (title), ◀ ▶, play/pause, scrub `Slider`, autoplay toggle, Present; `caption.tsx` renders the step's markdown; `callouts.tsx` draws numbered leaders (SVG in the viewport) from `callouts[].at` to a label box.
6. Keyboard: ←/→/Space/Home/End; `Esc` exits the story.

## Acceptance

- Recording on a 6-step story: smooth camera per step, a follow-the-edge step, dimming, callouts, autoplay loop; scrub works; reduced-motion → instant camera jumps and no particles.

## Test / gate

Browser recording/screenshots as listed in Acceptance; `typecheck:local`, `lint:local`, `pnpm brand-ui audit --strict apps/diagram/src`; root `pnpm typecheck && pnpm lint` still exclude the app.

## Orchestrator notes

**Hardening pending:** before this wave starts, the orchestrator verifies every API named here in the source, updates `docs/verified-apis.md`, expands `## Change` into numbered Steps→Check with file skeletons, and adds Stop conditions — as DG-20…22 have. Do not hand this item to a sonnet/haiku agent before that.

Opus. Write the sample story into `workspace/examples/clickhouse-cloud-stack.yaml` first, so the item builds against real content.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-31-story-engine-v2.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-31
title: "Story engine v2: story: in YAML, camera choreography (fit + follow-the-edge), dimming, callouts, narration, story bar, autoplay"
status: done
priority: P0
effort: L (4 days)
wave: 3
depends_on: [DG-26, DG-27]
blocks: [DG-32]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/spec/dialect/* (`story:` block)
  - apps/diagram/src/story/story-store.ts (new — step, t, playing; pure state machine)
  - apps/diagram/src/story/camera.ts (new — fitBounds with easing, follow-the-edge)
  - apps/diagram/src/story/story-bar.tsx (new — replaces interaction/step-player.tsx)
  - apps/diagram/src/story/callouts.tsx (new — editorial leaders)
  - apps/diagram/src/story/caption.tsx (new)
  - apps/diagram/src/interaction/* (dimming reads the story store)
  - apps/diagram/src/shell/top-bar.tsx (view-mode story slot)
source: apps/diagram/docs/2026-09-27-atlas-v2-plan.md §6, V11, §3.5
```
