# Findings register

Every deliberate defect in this file is test data. Do not "fix" it.

| ID | Title | Status |
| --- | --- | --- |
| [W11](#w11) | First thing | open |
| [W12](#w12) | Second thing | resolved |
| [W13](#w13) | Third thing | open |
| [W15](#w15) | Never written up | open |
| [W16](#w16) | Fourth thing | pending |
| [W17](#w17) | Fifth thing | open |
| [W18](#w18) | Sixth thing | open |

## W11

Status: open

Nothing interesting here.

## W12

Status: done

Index says `resolved`, body says `done` — both closed-class, so this is NOT drift.

## W13

Status: RESOLVED

The index row says `open`. Cross-class disagreement: this IS drift.

## W13

Status: open

A second section with the same id. An anchor link reaches only the first one, so
everything written here is unreachable from the index.

## W14

Status: open

No index row points here.

## W16

Status: open

Index says `pending`, body says `open` — same class, never drift.

## W17

Status: stub-complete

Index says `open`. `stub-complete` is a hyphenated compound, not the status word
`complete`, so this is NOT drift.

## W18

The index row for this one says `open`, and the word resolved appears somewhere in
this long opening paragraph, but a state word buried in prose is not a status. This
paragraph is deliberately longer than two hundred characters so that the fallback
status region does not apply to it at all, which is the entire point of the case.
