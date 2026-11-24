# Stories rework fixtures (RS-32)

The fixtures of the three RS-32 contracts
(`planning/Research/RS-32-stories-rework/outputs/`). No test runs them yet: the roadmap item that
implements a contract adds the test that reads its fixtures. Until then they are the definition
of done, in the shape `tests/fixtures/story-ops/` already uses.

- `base.md`: the story every fixture starts from. It compiles without a diagnostic on the
  corporate design today.
- `identity/`: the save-time id pass on primitives (`ids-primitives.*`) and the pairing cases
  (`matching.cases.json`).
- `motion/`: which transition plays (`transition-resolution.cases.json`), what an element shows
  per beat (`build-beats.cases.json`), the new build keys (`build-attributes*`,
  `motion.design.yaml`) and the retired `hidden` flag (`hidden-retired.*`).
- `autoplay/` (DG-371): a story with every place a duration is written and two invalid ones
  (`durations.md`, `durations.expected.json`), and the share of a scene's time over its presses
  (`timing.cases.json`).
- `operations/`: one `<name>.json` and `<name>.after.md` per case, and `refusals/`.

Every `after` that an existing operation can already produce was written by running that
operation (`dispatchStoryOperations`) on the `before`, so its bytes are the shipped ones. The rest
were spliced by hand under the contract's rules. `todayDiagnostics` records what the compiler at
commit 8ad5c9d reports for an `after`: an entry there is syntax the contract adds and the
implementing item must accept.
