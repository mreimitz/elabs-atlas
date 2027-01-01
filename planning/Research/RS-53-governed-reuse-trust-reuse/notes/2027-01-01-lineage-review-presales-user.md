---
type: "Research Note"
title: "Lineage review: a presales user"
description: "Critical review of the lineage concept and its first prototype by a presales solution architect profile, after operating the prototype at four widths: a ten-second test per scene, what works, what stops use (no way to hold everything before a meeting, no real view of what changed, unexplained stamps), work situations the design does not answer, and eighteen bugs with steps. A subagent review; its judgments are its own."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T14:00:00Z"
status: "review"
---

# Lineage review: a presales user

Reviewer profile: senior presales solution architect. I build customer stories and demos, I use AI assistants daily, and I distrust governance features because they usually cost me time the night before a meeting.

## What I did

I drove `/home/claude/rs53/proto/asset-lineage.html` in Chrome with my own scripts (`review/drive1.py`, `drive2.py`, `drive3.py`). Screenshots are in `review/shots/`.

- All four scenes, drawing and list, at 1280, 800 and 390 px. Scenes 1 and 2 also at 1024 px.
- Scene 1: publish sheet, publish, travel, toast, Take back, replay by button and by Space, every kind of card selected, "+ 1 more" opened, hold on a part, walk to another asset.
- Scene 2: Follow again, Undo, the drawn-through part, Ask.
- Scene 3: Use the original. Scene 4: Use it in.
- Keyboard only (Tab, Enter, Esc, Space, L). Dark and "another brand" themes. Reduce motion.
- Interruptions: scene switch, L key and window resize while the tokens travel. Double click on Publish.

Limits. I judged the ten-second test from the first look at each screenshot, not with a stopwatch on a fresh person. Tooltips do not show in screenshots, so "needs a hover" means I read the `title` text from the page. I read ux.md sections 0, 1, 2f, 5 and 10 only.

Several things ux.md describes are not in the prototype: the change card with before and after (2f), Hold at an earlier version, the huge fan-out (scene 5), the publication ruler and "as of", search and pick, Confirm, loading and offline states, list-only under 640 px. I could not judge those hands-on. Where I comment on them I say so.

---

## 1. The ten-second test

### Scene 1 before publishing (1280 px)

| Question | Result | What I saw |
| --- | --- | --- |
| Which part should worry me | Yes, about 3 seconds | "1 NEEDS REVIEW" in the bar, then the amber line to Price list 2027 with "needs review · due 12 Nov" |
| Who owns it | No, not without a hover or a click | The card shows a face with "LF". The name Lena Fischer is only in the tooltip and in the card I get after clicking |
| How many assets my publication reaches | Yes, about 2 seconds | "USED IN 14 · 5 PEOPLE" above the right column |
| Which will not get it and why | Half | Keynote Zurich says "held" in blue under Mia Brandt. Good. Sales academy · module 3 shows nothing at all until I press "Publish v5" |

The publish sheet is where all three answers are in one place, in sentences. I read it in about eight seconds. It is the best screen in the prototype.

### Scene 1 after publishing

| Question | Result | What I saw |
| --- | --- | --- |
| How many did it reach | Yes while the toast is up, about 3 seconds. No afterwards | "v5 published. 12 of 14 show it. 1 is held by Mia Brandt. 1 cannot follow." The toast goes after 10 seconds. Then "12 of 14" is written nowhere. The bar is back to "3 ... 14". I would have to count v5 chips and open the two "+ 1 more" |
| Which did not get it | Yes, about 4 seconds | Two cards stand out: "held v4" in blue, "cannot follow v4" in amber, each with a small square parked on its line |
| Why | Held: yes. Cannot follow: no | "held" plus the group heading Mia Brandt is enough. "cannot follow" needs a click, and the text I get is "v5 no longer has the part it uses". I do not know which part or what anyone should do |

### Scene 2 (Mia, Keynote Zurich, 1280 px)

| Question | Result | What I saw |
| --- | --- | --- |
| Which part should worry me | Yes, about 5 seconds, with one wrong turn | The scene opens with a card on Automation pricing and a filled "Follow again" button. My eye went there first. The thing to worry about is Price list 2027 underneath, in amber |
| Who owns it | No, not without a hover or a click | Face "LF" only, again |
| Is it really wrong | Not answered | "needs review" tells me a deadline passed. It does not tell me whether the prices are wrong |

At 1024 px the name of the worrying part is gone completely. The card shows an icon and "needs review". At 800 px it shows "P". In the list view the part is not there at all. So at every size except full width, scene 2 fails the first question.

### What slowed me down, in order

1. **Owner names are faces with initials.** "Who owns it" is one of your three questions, and it is the one I always had to hover for.
2. **The version chip on the right side is ambiguous.** "Partner pitch v4" reads as version 4 of Partner pitch. It means "shows v4 of Automation pricing". The tooltip says so. Nothing on screen does. When I walked to Platform overview, the card "Automation pricing" carried "v12", which looks plainly wrong.
3. **The mark in the bar reads "1 NEEDS REVIEW 3 ├─■─┤ 14".** I read "1 needs review 3". The blue tick on the line is not explained anywhere.
4. **Bare numbers with dashes** beside cards ("1 ---", "6 ---", "--- 3"). They mean "made of 6 more" and "used in 3 more". I only know from the tooltip.
5. **The problem that I cause is invisible before I publish.** Sales academy looks fine on the drawing until I open the sheet.
6. **Confirmed next to Needs review.** Keynote Zurich is stamped CONFIRMED and the same bar says "1 NEEDS REVIEW". I stopped to work out which one to believe.

---

## 2. What I like

1. **The publish sheet.** "12 assets show v5 as soon as you publish. Keynote Zurich stays at v4. Mia Brandt holds it." Plain sentences, names, and it is honest about the 3 I may not open. It also works at 390 px. I would read this every time.
2. **The sentence in the toast.** One line that says what reached, who holds, what is stuck. This is the answer I want. It should not disappear.
3. **A problem inside a part is pulled up to my story.** Price list 2027 sits under Automation pricing in Mia's view, and "1 NEEDS REVIEW" shows on her bar. I never open a part of a part. This is the only way I would ever learn about it.
4. **Hold is the user's right, not the publisher's.** Mia holds v4 and Anna cannot force her. That is the reason I would dare to reference instead of copy.
5. **Grouped by person.** "Mia Brandt 2", "Joe Tanaka 3". If I own a shared scene, I know whom to message. People beat folder paths.
6. **"Use the original" tells me why.** "Anna Keller keeps it current, and 14 assets use it. The copy was made from v3 and is 2 versions behind." That is the real argument against the copy, in two sentences.

---

## 3. What I do not like or do not understand

Ranked by how much it would stop me using it.

1. **I cannot freeze my story for a meeting.** References follow the latest by default. Hold is one part at a time, behind an unlabelled pause icon, and only at the version shown right now. The night before a customer meeting I want one button for the whole story. Without it I will copy everything, which is the behaviour this feature exists to end.

2. **Nothing tells me what changed in my story.** The prototype shows Mia a difference only because she already holds. If I follow, the change has already landed. The before and after is two lines of text ("3 plans, billed monthly" / "4 plans, adds Automation"). ux.md 2f describes a change card that draws both versions as my story shows them. It is not built. It is the part I need most, and I could not test it.

3. **For my own story, the drawing gives me less than a list.** A story is an end product. The right third of Mia's screen is "Nobody uses this yet" with a "Use it in…" button I will never press on a keynote. What is left is four cards and five lines. The drawing earns its space for Anna, who owns a shared part. It does not for me.

4. **"Needs review" is a process state, not an answer.** Lena is seven weeks late. I can press Ask and get "Asked. Waits for Lena Fischer." She is already late, so that does not help me tonight. There is no deputy, no "last changed" date, no way to see whether the content actually moved since she last confirmed it.

5. **"Confirmed" and "Published" are never explained.** After Anna publishes, the stamp reads CONFIRMED, so publishing seems to confirm. In scene 2 the same v5 reads "published 2 hours ago". In the list, "Held" replaces the state, so I cannot see whether Keynote Zurich is confirmed or not. I do not know what Confirmed promises me.

6. **Too many version numbers.** v7, v12, v3, v9, v2, v5 on the left. As a user of a part I do not care that Platform overview is at v12. I care when it last changed and whether I show the newest. Numbers matter on the right side only, where v4 against v5 is the whole point.

7. **The result of a publication is not kept.** "12 of 14" lives in a toast for 10 seconds. "Take back" lives in the same toast. Replay exists as a button, but what I want to keep is the sentence, not the animation.

8. **Cards are four icons without words.** Centre, open, pause, speech bubble. I learned them by hovering. The one action I need in a hurry (hold) is the least obvious icon.

9. **The publisher can do nothing about what she broke.** Anna clicks Sales academy: "Joe Tanaka is told." Her only actions are "show lineage" and "open". No "see what breaks", no "message Joe". Same for Mia's hold: Anna cannot ask Mia to follow, and the hold has no reason and no end date.

10. **Things said twice or more.**
    - Title and owner: in the bar and again in the centre card, two fingers apart.
    - Kind: icon in the bar and "SCENE" above the centre card.
    - "14": in the bar mark, in the column heading and in the sheet.
    - "Held": a blue bar, a dashed blue line, a square, the word "held" and a blue "v4". Five signals for one fact.
    - In scene 2 the open card repeats the name and owner of the card it sits beside.

11. **Every copy is treated as a mistake.** See section 4, customer variants.

12. **The travel animation.** It is nice once. I cannot click anything while it runs. On the tenth publication I will want the sentence immediately. The replay button is a demo feature.

13. **Small wording.**
    - "Built from scratch." above an empty left side reads like a reproach, and it offers no action. That is the spot where I would accept "find something that exists".
    - "due 12 Nov" has no year. The card says "7 months ago" and "12 November" in one breath.
    - "3 more · you may not open them" counts toward "12 show it". I cannot check that, so I half believe it.
    - "+ 1 more": the fact that these are all fine is only in the tooltip.

---

## 4. Situations from my real work the design does not answer

1. **I present in 20 minutes and someone changed a scene.** Where do I see "changed since I last opened or presented this"? Can I go back to what I rehearsed with one click, for the whole story? In the prototype: no notice, no story-wide hold, and no way to pick an earlier version once I have followed (Undo is a 10-second toast).

2. **I inherit a colleague's stories.** The owner is the author. My colleague leaves or moves team. Who is the owner now? Who gets "Needs review"? Her stories have holds: I cannot see why she held or until when. There is no view of "everything I now own that needs me". Lineage is one asset at a time.

3. **A customer-specific variant.** Half my work is "the standard pricing scene, with this customer's numbers and logo". The design knows two things: a reference, and a copy that is "2 behind" and should be replaced. I need a third: a variant that keeps following the original except for what I changed, and says so. "Use the original" also does not tell me what I lose. If the assistant copied because I asked for customer changes, one click throws them away with no diff and no undo.

4. **Customer names leak through titles.** "Customer hub · Northwind" appears in Anna's "Used in". The hatched "3 more you may not open" covers restricted assets. Customer-named assets that are merely shared in the team still show every customer I work with to every part owner.

5. **I want the old version back.**
   - As a user: only "Hold at the version shown now". Nothing earlier.
   - As the publisher: "Take back" for 10 seconds. After that nothing. And 12 stories have already shown v5, maybe to a customer.

6. **300 assets use the price list.** Not in the prototype, so I cannot judge. From what I saw at 14: grouping by owner gives me 40 headings to scroll at 300. The publisher's question is "how many are held, how many are stuck, which are in front of a customer this week". I want problems first, then counts, then people. The list has no sort, no filter, no search, and problems sit in the middle of the rows.

7. **I am offline or presenting from a PDF or an exported file.** An export is a frozen copy that no lineage knows about. Nothing in the file says "built on 3 December from Price list v3, which then needed review". A customer keeps that PDF for a year. Also: the export I sent last week is a use that "Used in 14" never counts.

8. **"What did I show customer X on 14 October?"** I need the story as it was on a date, with the part versions. ux.md mentions "as of publication 3". Not built, and it is by publication, not by date.

9. **The assistant in my chat.** I use assistants daily and I never open a lineage view while I work with one. What I need is one sentence from the assistant: "I used Anna Keller's Automation pricing, confirmed three weeks ago, instead of drawing a new one." Scene 3 shows the aftermath from the copy's side, with "Assistant of Joe Tanaka" as the viewer. I could not tell who is supposed to be looking at that screen or when.

10. **A part is taken back after I presented it.** What does my story show now, and who tells me?

11. **The owner is on holiday.** "Needs review" on a part I cannot fix, owned by someone I cannot reach. Do I present it? The design gives me a state and no decision.

---

## 5. Would I use it

**What I would use, every time:** the publish sheet, and the words in the bar when something is wrong ("1 NEEDS REVIEW"). The sheet costs me nothing and stops me from breaking a colleague's keynote.

**What I would use sometimes:** the drawing, when I own a scene that many people use and I want to see who.

**What I would not use:** the drawing for my own stories. Nor the replay. Nor the list in its current form, because it drops the one part that matters and offers no actions.

**Honest verdict.** It does not slow me down, which is rare for governance. It also does not yet help me the night before a meeting. It helps the person who publishes a shared part. I am mostly the person who receives.

**The one change that would make me use it more.** Give my story one button: **"Hold everything until after my meeting"**, with a date, which then follows again by itself and tells me in one line what changed while it was held ("2 parts changed since Tuesday. See them."). That single thing makes "follow the latest" safe enough that I stop making copies. Everything else in this review is polish next to it.

---

## 6. Bugs and rough edges, with steps

Sizes are window widths. Screenshot names refer to `review/shots/`.

1. **A card covers the asset it belongs to.** Open scene 2 at 1280. The Automation pricing card opens on top of the Keynote Zurich centre card and hides it (`w1280-08-mia.png`, also in the author's own `s5-mia.png`). At 800 the same card moves up and covers the "USED IN 0" heading.
2. **A card covers or leaves the screen in scene 3.** At 1280 it hides the whole "Used in" column (`w1280-13-copy.png`). At 800 it is cut off at the left edge: "omation pricing", "s is the original" (`w800-13-copy.png`).
3. **A card blocks its neighbours.** Scene 1, click Sales academy · module 3, then try to click "Automation pricing (copy)". The card is in the way. I have to close it first.
4. **Phone width is broken.** At 390 the drawing is cut at the centre card, and the "Used in" column cannot be reached: the frame hides its overflow (626 px of content in 356 px). "Follow again" is cut to "Follo" (`w390-08-mia.png`). After one click the hidden area shifts and the bar and list are clipped on the left (`w390-07-anna-list.png`). The list's State column is off screen. ux.md says list only under 640 px. The prototype does not do that.
5. **The list loses the part that matters.** Scene 2, press List. Price list 2027 is missing, while the bar still says "1 NEEDS REVIEW" (`w1280-09-mia-list.png`). Scene 3, List: the original is missing. List rows cannot be opened and carry no actions.
6. **Replay destroys Take back.** Scene 1, publish, then press Space or the replay button within 10 seconds. The toast goes and "Take back" with it. It does not come back.
7. **Switching scene during the travel.** Scene 1, publish, click scene 2 after about a third of a second. Anna's toast with "Take back" appears on Mia's Keynote, the bar reads "3 ... 11", and a replay button shows on Mia's asset (`k-12-interrupt-scene-switch.png`).
8. **Resizing during the travel.** Publish, then narrow the window from 1280 to 1000. The lines stay where they were, detached from the cards, until the next click. At 1000 the "USED IN 14 · 5 PEOPLE" heading wraps into Ben Okafor's row (`k-15-resize-mid-travel.png`).
9. **Hold on a part does nothing visible.** Scene 1, click Price list 2027, press the pause icon. Toast: "Held at v3." The drawing does not change, the card still offers "Hold at v3", and there is no "Follow again" (`k-08-anna-holds-price.png`). The toast then stays on screen when I walk to another asset (`k-10-walk-platform.png`).
10. **Walking contradicts the drawing I came from.** Scene 1, click Platform overview, press the centre icon. Its card said 6 parts and it is used widely. The new view says "MADE OF 0 · Built from scratch" and "USED IN 2". Both right-hand cards show "v12". There is no Back, and no scene is marked in the strip any more.
11. **Names truncate before states.** At 1024 and 800, after publishing, the one asset that cannot follow reads "Sales …" or "Sal…" (`p-06-1024-anna-after.png`). In scene 2 at 1024 the worrying part has no name at all (`p-08-1024-mia-nocard.png`).
12. **"+ 1 more" forgets it was reached.** After the travel it reads "+ 1 MORE · V5" with a dark line. Click any card: the "· V5" is gone and the line is grey again, as is the line to the 3 restricted. It now looks as if those did not get v5 (`k-14-L-back.png`).
13. **"Use the original" changes nothing on screen.** Scene 3, press it. A toast appears. The copy is still in the centre, still "copy of v3", and there is no Undo (`w1280-14-copy-useorg.png`).
14. **A published story shows a draft.** Scene 3: Sales academy · module 3 is "published", its chip says "draft", its card says "Shows v0 of Automation pricing (copy)", the list says "v0". Also, in scene 1 that same story cannot follow the original, so "Use the original" would send it into that problem.
15. **"Use it in…" does not ask where.** Scene 4: it adds the chart straight to "Launch story". The chart is a draft, and the text above the button says "Publish it and others can build on it", yet the toast says "It follows your versions".
16. **Toasts cover list rows.** Scenes 3 and 4 in List view: the toast sits on the first columns of the only row (`w1280-15-copy-list.png`).
17. **Keyboard.** After publishing by Enter, focus drops to the page body. The hatched "3 more" block cannot be reached by Tab. The "+ 1 more" button is announced by its tooltip ("All of them follow and are fine"), not by its text.
18. **Mark spacing.** "1 NEEDS REVIEW" and the parts count "3" sit side by side with no separator.

Things that worked without trouble: dark and "another brand" themes changed every colour I could see; reduce motion gave the same end state; double click on Publish did not publish twice; Esc closed the sheet and gave focus back to "Publish v5"; no console errors in any run.

# Citations

- This topic: [experience design](2027-01-01-lineage-experience-design.md), [backend design](2027-01-01-lineage-backend-design.md), [performance design](2027-01-01-lineage-performance-design.md), [lineage concept](../outputs/2027-01-01-lineage-concept.md).
- Reviewed on 1 January 2027 against the first prototype; the second prototype is in `outputs/prototype/`. Paths such as `/home/claude/rs53/...` name the reviewer's scratch space and are not in the repository.
