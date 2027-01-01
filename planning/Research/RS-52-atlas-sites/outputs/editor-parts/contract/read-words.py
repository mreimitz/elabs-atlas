# A ruling for every counted string, under the fourteen words (D81, D84, D85, D88).
# These are judgments from the string and the file it stands in; "looks like" marks the ones a person should confirm.
# Run from the repository's root after count-words.py: python3 planning/Research/RS-52-atlas-sites/outputs/editor-parts/contract/read-words.py
import csv, re, pathlib, collections
here = pathlib.Path(__file__).parent
rows = list(csv.DictReader(open(here / "words.tsv"), delimiter="\t"))
PART = r"New (route|row|section|slide|view|node)\b"
ASSET = r"New (announcement|asset|block|board|catalog folder|chart|component|design system|diagram|document|draft|folder|product|project|story|template|theme|\$\{[^}]*\}? draft)"
GOES = ["Remove step", "Remove the step", "Remove rule", "Remove choice", "Remove key", "Remove this column", "Remove column $", "Remove row $", "Remove ${called}", "Remove mark $", "Remove ${item}", "Remove everything", "Remove a detour", "Remove detour", "Remove guide", "Remove input"]
def rule(w, f, t):
    bare = re.fullmatch(re.escape(w) + r"[….:]*", t) is not None
    if w == "Insert":
        if "compat/" in f: return "becomes Add", "in a bridged package: change at the bridge"
        return "becomes Add", ""
    if w == "Withdraw": return "becomes Take back", "D85"
    if w == "Release": return "stays", "Atlas's own software releases, another meaning"
    if w == "Finish":
        if "design-edit-layer" in f: return "becomes Done", "leaves editing"
        return "stays", "ends a story walk or a setup, or stands in a sentence"
    if w == "Close":
        if t.startswith("Close without saving"): return "becomes Discard", "throws away what was not kept"
        return "stays", ""
    if w == "Cancel":
        if not bare: return "looks like another act", "stops something that is running"
        return "stays", "D84"
    if w == "Create":
        if any(x in f for x in ("release-notes.ts", "mcp-tab", "setup-model")) or t.startswith(("Create a shared folder in", "Create a folder in this Media")): return "stays", "a sentence, not a control"
        if "route-model" in f: return "becomes Add", "a route is a part of a story"
        if "chart-insert-dialog" in f: return "becomes Create and add", "makes a chart and adds it to the document"
        if "build-legend" in f: return "stays", "a kind of message in a sequence diagram"
        return "stays", "D88: makes a new asset or key, or names the right to"
    if w == "New":
        if re.match(PART, t): return "becomes Add", "a part put in a place"
        if bare:
            if any(x in f for x in ("browser-toolbar-controls", "menu-entries", "explorer-labels", "product-edit", "project-page")): return "stays", "the menu of new assets"
            return "stays", "an adjective (new, updated, unread), not an act"
        if re.match(ASSET, t) and not re.match(r"New document (in|“)", t): return "stays", "a new asset"
        return "stays", "an adjective or a sentence, not an act"
    if w == "Remove":
        if t.startswith("Remove unsupported"): return "stays", "a sentence, not a control"
        if "api-keys-section" in f: return "looks like Delete", "the key itself goes"
        if any(t.startswith(g) for g in GOES) or ("scene-steps" in f) or ("feedback/labels" in f and bare): return "looks like Delete", "the thing itself goes"
        if bare and "chart/" in f: return "not placed", "needs a look at the screen"
        return "stays", "out of a place, the thing stays" if not bare else "by its neighbours"
    return "stays", ""
out = []; tally = collections.defaultdict(collections.Counter)
for r in rows:
    ruling, why = rule(r["word"], r["file"], r["text"].strip())
    out.append({**r, "ruling": ruling, "why": why}); tally[r["word"]][ruling] += 1
with open(here / "words-read.tsv", "w", newline="") as fh:
    w = csv.DictWriter(fh, fieldnames=["word", "file", "line", "text", "ruling", "why"], delimiter="\t"); w.writeheader(); w.writerows(out)
for word, c in tally.items(): print(f"{word:10} {sum(c.values()):4}  " + "; ".join(f"{k}: {v}" for k, v in c.most_common()))
print("changes:", sum(v for c in tally.values() for k, v in c.items() if k.startswith("becomes")), "to confirm:", sum(v for c in tally.values() for k, v in c.items() if k.startswith(("looks", "not placed"))))
