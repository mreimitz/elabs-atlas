# Illustration assets and the illustration diagram kind Update Log

## 2026-11-29

* **Roadmap intake**: At the owner's request, allocated DG-470 to DG-476 through the bundle's tool and wrote the [delivery plan](../../Roadmap/plans/2026-11-29-line-figures-plan.md), shaped so one orchestrator can run the track. The spikes became first milestones of their items. Release `unscheduled`; no product file changed.

* **Thin weight and size budget decided**: Owner chose 0.5 px for the thin line and a 50 MB budget per captured frame with no loss of quality. Re-ran the spike at 0.5 px ([result](outputs/2026-11-29-line-look-spike-0.5.svg), [comparison](outputs/2026-11-29-thin-weight-compare.png)): the unchanged kit draws it and the audit reports only its `stroke-weight` rule, six times. No open owner decision remains from this day.

* **Engine, hero and print decided**: Owner chose to bundle the reference engine, the accent line as the default hero with the other two selectable ([picture](outputs/2026-11-29-hero-options.png)), and asked that shader styles print as themselves. Tested and recorded the solution: the engine redraws a frame at the target's resolution (3600 by 2880 px in 1 to 4 s per style with software rendering; [crops](outputs/2026-11-29-print-capture-crops.png)); a page printed as it stands leaves the figure blank. Open: thin weight, size budget for captured frames. Not tested in Atlas's render service.

* **Owner decisions**: The crease returns for line figures; the shader styles are wanted. Revised the [engine concept](outputs/2026-11-29-live-figure-engine-concept.md) (one GPU engine for every live style, the kit for stills, the model as the contract; the kit-as-live-renderer option parked untested) and the [delivery proposal](outputs/2026-11-29-line-figure-delivery-proposal.md); amended the topic's Out line for live figures. Open: bundle the reference engine or write an own one; the default hero drawing.

* **Line figures, both halves**: Recorded the owner's direction and the evidence in a [note](notes/2026-11-29-line-figure-direction-and-evidence.md); added the [gap analysis](outputs/2026-11-29-line-figure-gap-analysis.md), the [line look profile](outputs/2026-11-29-line-look-profile.md), the [live figure engine concept](outputs/2026-11-29-live-figure-engine-concept.md) with a draft figure model, the [skill proposal](outputs/2026-11-29-object-figure-skill-redesign.md) and the [delivery proposal](outputs/2026-11-29-line-figure-delivery-proposal.md). No roadmap numbers allocated; no product file, contract or active skill changed.

* **Line look spike**: Drew the reference's subject through the unchanged kit ([source](outputs/2026-11-29-line-look-spike.mjs), [result](outputs/2026-11-29-line-look-spike.svg), [capture](outputs/2026-11-29-line-look-spike.png)): zero audit findings, two stroke weights, five named parts. Found faceted curves in face details and the missing line tones. Owner review of the capture is open; hosted import, pointer behaviour and performance are untested.

## 2026-11-01

* **External authoring roadmap**: Allocated DG-302–DG-307 through OKF; added the [dependency and reconciliation plan](../../Roadmap/plans/2026-11-01-external-authoring-skills-plan.md). No product implementation or existing lifecycle status changed.

* **Skill and native recipes**: Updated the active illustration skill with the detailed construction and standalone ownership guidance. Added processor, column-cartridge and socket-bank authoring recipes composed from the existing native solids, with deterministic geometry/bounds checks and zero native audit findings for each. Browser craft proof and runtime theme/playback integration remain open; no palette or validator changes.

* **Enhanced engine mockup**: Added [detailed standalone query study](outputs/2026-11-01-analytical-engine-study.md) with deterministic playback. Browser preview blocked by URL policy; visual and runtime verification explicitly remain open.

* **Quality correction**: Recorded owner rejection of the current visual finish, inspected Anatomy craft/motion guidance and the Iso-glow stack, and defined a single analytical-engine benchmark before further gallery expansion. No new renderer or playback implementation claimed.

* **Technical examples**: Added [four standalone interactive studies](outputs/2026-11-01-technical-illustration-examples.md): AI retrieval, analytical engine, dashboard and database; themed desktop captures, keyboard/reset, phone zoom and independent downloads checked. Research-only prototype, no native import or production proof.

* **Technical illustration rethink**: Added the [system concept](outputs/2026-11-01-technical-illustration-system-concept.md), [skill redesign](outputs/2026-11-01-technical-illustration-skill-redesign.md) and owner reference record. Verified current geometry and screen/print theme mapping; no product implementation changed.

## 2026-10-18

* **Initialization**: Created research topic [topic.md](topic.md).
