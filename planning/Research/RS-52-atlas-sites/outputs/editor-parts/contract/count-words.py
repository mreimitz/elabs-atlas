# Counts on-screen strings that start with a word the editor vocabulary rules on (D81, D84, D85).
# A first pass by pattern: quoted text or element text that starts with the word. Tests are left out.
# Run from the repository's root: python3 planning/Research/RS-52-atlas-sites/outputs/editor-parts/contract/count-words.py
import re, pathlib, collections, json, sys
WORDS = ["Insert", "Add", "New", "Create", "Delete", "Remove", "Discard", "Done", "Close", "Finish", "Cancel", "Undo", "Redo", "Restore", "Revert", "Take back", "Withdraw", "Unpublish", "Publish", "Release", "Save"]
pat = re.compile(r"""(["'`>])\s*(""" + "|".join(WORDS) + r""")\b([^"'`<\n]{0,60})""")
by = collections.defaultdict(lambda: collections.Counter()); samples = collections.defaultdict(list); files = 0
for f in pathlib.Path("src").rglob("*.ts*"):
    s = str(f)
    if ".test." in s or "/tests/" in s or s.endswith(".d.ts") or "/fixtures/" in s: continue
    files += 1
    try: t = f.read_text()
    except Exception: continue
    area = f.parts[1] if len(f.parts) > 2 else "(root)"
    for ln, line in enumerate(t.splitlines(), 1):
        st = line.strip()
        if st.startswith(("//", "*", "/*", "import ")): continue
        for m in pat.finditer(line):
            q, w, rest = m.groups()
            # an on-screen string: quoted and starting with a capital word; skip identifiers and keys
            if q != ">" and re.match(r"^[A-Za-z]*[a-z][A-Z]", w + rest): continue
            if re.match(r"^\s*[:=(]", rest) and q != ">": continue
            by[w][area] += 1
            samples[w].append(f"{s}:{ln}: {w}{rest[:60].rstrip()}")
out = {w: {"total": sum(c.values()), "areas": dict(c.most_common(8))} for w, c in by.items()}
here = pathlib.Path(__file__).parent
KEEP = ["Insert", "New", "Create", "Remove", "Delete", "Discard", "Finish", "Cancel", "Close", "Withdraw", "Restore", "Save", "Release", "Take back"]
with open(here / "words.tsv", "w") as fh:
    fh.write("word\tfile\tline\ttext\n")
    for w in KEEP:
        for x in samples[w]:
            f, ln, text = x.split(":", 2)
            fh.write(f"{w}\t{f}\t{ln}\t{text.strip()}\n")
print(files)
for w in WORDS: print(f"{w:10} {out.get(w, {}).get('total', 0):4}  {out.get(w, {}).get('areas', {})}")
