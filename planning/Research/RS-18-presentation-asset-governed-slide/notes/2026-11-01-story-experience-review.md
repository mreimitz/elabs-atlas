---
type: "Research Note"
title: "Unified story experience — interaction proof and design critique"
description: "Records the connected creator, presenter and reader study, local browser evidence, review fixes and the remaining product and usability work."
tags: ["research", "RS-18", "evidence"]
timestamp: "2026-11-01T09:48:00Z"
status: "draft"
---

# Review of the unified experience

This iteration addresses the owner's request for substantially deeper experience planning and a
memorable first demonstration. Their audience answer, “can be all of it,” is represented by three
routes through one story: business, technical and leadership. The review combines authored design
critique, visual inspection and scripted browser journeys. No observed-user study or production
validation has occurred.

## What became concrete

The study now connects intention, narrative, asset selection, the branded flow map, focused scene
work, preparation, presenting, a separate audience window, independent reading and a selected
follow-up preview. Edits use one local model, so these are connected states rather than unrelated
screenshots. The sample presentation has an opening, a problem, an explorable architecture, an
optional trust explanation, a demonstration and an ending with a decision.

The most distinctive interaction is conversational continuity: inspect another topic without
changing the audience screen; deliberately show it; enter optional detail; return to the exact
originating diagram focus. The visual treatment uses the installed brand components, semantic
themes, embedded typography and a shared stage composition.

## Local checks

Eighteen end-to-end check groups passed:

1. Editing the brief updates the header and the external-assistant brief.
2. Three named routes share the same scene model.
3. Shared local scene edits reach other routes; route reordering can be undone.
4. A new narrative moment can be inserted and removed with Undo.
5. Asset search has empty-result recovery and binds to the selected moment.
6. Actual branded flow cards render; a shared section expands and opens inspect-only.
7. Focused content and motion preset edits survive returning to the map.
8. Fallback review opens an actual sample and records a local review action.
9. A separate audience window receives sample state without rendering presenter notes or controls.
10. Topic inspection leaves the audience unchanged; committed jumps and native focus synchronize.
11. Nested detours restore the origin and its diagram beat.
12. Audience pause and resume are explicit and reversible.
13. Native sample demo selection, fallback and selected follow-up preview operate.
14. Readers choose a route, advance beats and read separate explanations.
15. Creator, map and presenter render in the dark theme.
16. Phone creator and reader avoid horizontal page overflow and expose an explanation.
17. Keyboard opens the assistant dialog; Escape closes it and restores focus.
18. Exercised flows emit no browser runtime errors or external asset requests.

Three additional checks passed: all map cards fit inside the measured canvas initially and after section expansion; ordinary
motion uses the selected sample reveal animation while reduced motion removes it without losing
revealed content; changing the opening from a slide to a diagram displays the newly bound medium.
The motion check verifies the sample animation declaration and resulting visibility, not frame
pacing, interruption correctness across every renderer, or a complete animation engine.

Local source, scripts, results and 22 screenshot captures are retained in
`.evidence/story-experience/`. The standalone HTML and design documents are the durable research
artifacts. The scripted suite uses reduced motion for stable functional captures; the additional
motion check exercises both preferences. Light/dark desktop, focused editing, audience stage,
Home and phone reading were visually inspected. The static brand audit reports zero blocking, advisory or content findings. Both planning
conformance layers and all 36 planning-tool tests pass. These checks do not replace visual or
accessibility review.

## Findings and corrections

| Finding | Consequence | Correction in this study |
| --- | --- | --- |
| Undo removed the selected new scene without restoring selection | Empty inspector | Recover selection to a scene in the restored route. |
| Follow-up preview initially kept the previous route | Preview did not match the selected journey | Give the reviewed sequence its own traversal and label. |
| Escape did not restore the assistant dialog trigger | Keyboard user lost their place | Restore the opening control through the shared Dialog focus callback. |
| Map fitting left the last card clipped | The main route appeared incomplete | Refit after measured layout on route/expansion changes; assert card bounds. |
| Opening artwork took precedence over newly bound asset kind | Asset selection appeared ineffective | Render the scene according to its newly bound medium. |
| Audience topic shortcuts used editorial roles | “Explain” did not identify the content | Name the shortcuts Architecture, Trust and Demonstration. |

The map fitting correction is contained to the study. It does not change the published flow
package or Atlas runtime. Expanded-section state and selection persist locally; returning to the
map refits its camera. Exact camera restoration remains part of the product design, not this proof.

## Remaining design and proof limits

- Granular object selection, grouping, layout remapping and per-object motion still need their own
  interaction study. The current presets operate on sample reveal groups.
- The earlier Studio remains the detailed study for connected insertion, boundary-aware reorder
  and reuse gestures; the unified study does not reproduce all of those mechanics.
- Sample references do not resolve actual hosted assets. Permissions, session revision resolution,
  revocation, publication updates and source editing remain unverified here.
- The demonstration is local invented data. External iframe login/failure behavior, actual video,
  captions and media sourcing are not implemented. Video sourcing remains an owner question.
- Separate-window synchronization is a sample of native state only. Reconnect, window-loss,
  conferencing, full-screen and embedded-content shortcut ownership still require proof.
- Phone reading has a readable explanation but lacks a dedicated diagram inspection experience.
  Neither no-overflow checks nor shared components establish complete accessibility conformance.
- Readiness indicators are illustrative; they cannot certify actual source availability. Follow-up
  preview creates no saved publication, sharing link or external message.
- No participant has yet demonstrated uncoached creation, confident presentation or audience
  comprehension. A memorable first presentation remains a design target, not a verified result.

# Citations

- [Unified study and exact feature boundary](../outputs/2026-11-01-story-experience.md).
- [Experience and motion design](../outputs/2026-11-01-story-experience-design.md).
- [Earlier Studio interaction proof](2026-10-31-story-studio-review.md).
- [Current owner decisions](../outputs/2026-10-31-storytelling-decision-register.md).
