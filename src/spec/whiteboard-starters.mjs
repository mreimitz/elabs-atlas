/**
 * DG-533: the whiteboard starters a new board is created from (owner default: blank,
 * Architecture review and Decision board). Each is a valid whiteboard source
 * (whiteboard-source.mjs) in neutral words, coloured by role only. The create step of the
 * client (a later DG-533 deliverable) offers them; the server stores whichever it is sent
 * through the generic create, as it stores any board.
 */
export const WHITEBOARD_STARTERS = Object.freeze({
  blank: "title: Untitled board\nwhiteboard: 1\nobjects: []\n",
  "architecture-review": `title: Architecture review
whiteboard: 1
objects:
  - id: f-context
    type: frame
    title: Context
    box: { x: 0, y: 0, w: 400, h: 300 }
    members: [n-context]
  - id: n-context
    type: sticky
    box: { x: 40, y: 60, w: 160, h: 160 }
    text: What does the system do, and for whom?
    color: note-1
  - id: f-risks
    type: frame
    title: Risks
    box: { x: 440, y: 0, w: 400, h: 300 }
    members: [n-risk]
  - id: n-risk
    type: sticky
    box: { x: 480, y: 60, w: 160, h: 160 }
    text: What could fail, and how would we notice?
    color: note-2
  - id: f-decisions
    type: frame
    title: Decisions
    box: { x: 880, y: 0, w: 400, h: 300 }
    members: [n-decision]
  - id: n-decision
    type: sticky
    box: { x: 920, y: 60, w: 160, h: 160 }
    text: What do we decide, and why?
    color: note-3
`,
  "decision-board": `title: Decision board
whiteboard: 1
objects:
  - id: f-options
    type: frame
    title: Options
    box: { x: 0, y: 0, w: 400, h: 300 }
    members: [n-option]
  - id: n-option
    type: sticky
    box: { x: 40, y: 60, w: 160, h: 160 }
    text: Option A
    color: note-1
  - id: f-criteria
    type: frame
    title: Criteria
    box: { x: 440, y: 0, w: 400, h: 300 }
    members: [n-criterion]
  - id: n-criterion
    type: sticky
    box: { x: 480, y: 60, w: 160, h: 160 }
    text: What matters most?
    color: note-2
  - id: f-outcome
    type: frame
    title: Outcome
    box: { x: 880, y: 0, w: 400, h: 300 }
    members: [n-outcome]
  - id: n-outcome
    type: sticky
    box: { x: 920, y: 60, w: 160, h: 160 }
    text: The choice and its reason
    color: note-3
`,
});
