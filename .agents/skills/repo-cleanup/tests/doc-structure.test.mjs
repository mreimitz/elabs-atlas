/**
 * doc-structure.test.mjs — the three work-tracking-document detectors.
 *
 * Every case here is a defect class that a static doc audit misses and that a
 * real reorganisation surfaced. The noise rules have their own tests on purpose:
 * each one exists because a naive version of the detector fabricated findings.
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { DEFAULT_CONFIG } from '../scripts/config.mjs'
import {
  collectRepoMarkdown,
  findDistributedRegistries,
  findOrphanDocs,
  findRegistryDefects,
  findStalePromises,
  runDocHygiene,
} from '../scripts/doc-hygiene.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURE = join(HERE, 'fixtures', 'doc-structure')
const LINKS = join(FIXTURE, 'links')

/** @type {string[]} */
const temps = []
function temp(prefix = 'docs') {
  const d = mkdtempSync(join(tmpdir(), `repo-cleanup-${prefix}-`))
  temps.push(d)
  return d
}
afterEach(() => {
  while (temps.length) rmSync(temps.pop(), { recursive: true, force: true })
})

function write(root, rel, content) {
  const p = join(root, rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, content)
  return p
}

const fixtureDocs = () => collectRepoMarkdown(FIXTURE, { trackedFiles: null, config: DEFAULT_CONFIG })
const doc = (path, text) => ({ path, text })
const byPath = (entries, path) => entries.find((e) => e.path === path)

// =========================================================================
// collectRepoMarkdown
// =========================================================================

test('the corpus is the whole tracked markdown tree, not just instruction surfaces', () => {
  const docs = fixtureDocs()
  const paths = docs.map((d) => d.path)
  assert.ok(paths.includes('registry.md'))
  assert.ok(paths.includes('links/index.md'), 'nested docs must be collected')
  assert.ok(paths.includes('links/.claude/notes.md'), 'the walk must descend into dot directories')
  assert.ok(
    docs.every((d) => typeof d.text === 'string' && d.bytes > 0),
    'every entry carries its text and size',
  )
})

test('the tracked-file list is used verbatim when git is available', () => {
  const docs = collectRepoMarkdown(FIXTURE, {
    trackedFiles: ['registry.md', 'links/island.md', 'scripts/not-markdown.mjs'],
    config: DEFAULT_CONFIG,
  })
  assert.deepEqual(
    docs.map((d) => d.path).sort(),
    ['links/island.md', 'registry.md'],
    'non-markdown is dropped and untracked markdown is never read',
  )
})

test('config excludes apply to the corpus', () => {
  const docs = collectRepoMarkdown(FIXTURE, {
    trackedFiles: null,
    config: { ...DEFAULT_CONFIG, exclude: [...DEFAULT_CONFIG.exclude, 'links'] },
  })
  assert.ok(docs.length > 0)
  assert.ok(!docs.some((d) => d.path.startsWith('links/')), 'an excluded directory must not be scanned')
})

test('runDocHygiene honours the repo exclude config instead of discarding it', () => {
  // v1.0.0 called loadConfig(root) and threw the result away, so docs mode was
  // deaf to `.repo-cleanup.yml`. This is the pin.
  const root = temp('cfg')
  write(root, '.repo-cleanup.yml', 'version: 1\nexclude:\n  - archive\n')
  write(root, 'keep.md', '# keep\n\nThis note is temporary.\n')
  write(root, 'archive/old.md', '# old\n\nThis note is temporary too.\n')
  const r = runDocHygiene(root)
  const files = r.stalePromises.map((p) => p.path)
  assert.deepEqual(files, ['keep.md'], 'the excluded directory must not reach any detector')
})

// =========================================================================
// findRegistryDefects — detection
// =========================================================================

test('a file with three headings in one id family is a registry', () => {
  const entry = byPath(findRegistryDefects(fixtureDocs()), 'registry.md')
  assert.ok(entry, 'registry.md must be detected')
  assert.equal(entry.indexStyle, 'table')
  assert.ok(entry.indexBodyCoverage > 0.5)
})

test('a list-style index is detected as such', () => {
  const entry = byPath(findRegistryDefects(fixtureDocs()), 'ids.md')
  assert.ok(entry)
  assert.equal(entry.indexStyle, 'list')
})

test('fewer than three ids in a family is not a registry', () => {
  const defects = findRegistryDefects([doc('two.md', '# t\n\n## D-1\n\nbody\n\n## D-2\n\nbody\n')])
  assert.deepEqual(defects, [], 'two records is a document, not a registry')
})

// =========================================================================
// findRegistryDefects — the defects
// =========================================================================

test('two sections sharing one id are reported with both line numbers', () => {
  const entry = byPath(findRegistryDefects(fixtureDocs()), 'registry.md')
  const dup = entry.duplicateSections.find((d) => d.id === 'W13')
  assert.ok(dup, 'the duplicated id must be reported')
  assert.equal(dup.lines.length, 2)
  assert.ok(dup.lines[0] < dup.lines[1])
  assert.match(dup.note, /anchor.*only the first/i)
  assert.equal(entry.duplicateSections.length, 1, 'only the genuinely duplicated id')
})

test('a body section with no index row, and an index row with no body', () => {
  const entry = byPath(findRegistryDefects(fixtureDocs()), 'registry.md')
  assert.deepEqual(
    entry.bodyWithoutIndex.map((b) => b.id),
    ['W14'],
  )
  assert.deepEqual(
    entry.indexWithoutBody.map((b) => b.id),
    ['W15'],
  )
})

test('status drift is reported only on cross-class disagreement, with both excerpts', () => {
  const entry = byPath(findRegistryDefects(fixtureDocs()), 'registry.md')
  assert.deepEqual(
    entry.statusDrift.map((d) => d.id),
    ['W13'],
    'W12 resolved/done and W16 pending/open are same-class and must not drift',
  )
  const d = entry.statusDrift[0]
  assert.ok(d.indexExcerpt.length > 0 && d.bodyExcerpt.length > 0)
  assert.match(d.indexExcerpt, /open/)
  assert.match(d.bodyExcerpt, /RESOLVED/)
  assert.ok(!('authoritative' in d), 'the script reports disagreement, never which side is right')
})

test('a hyphenated compound is not a status word', () => {
  const entry = byPath(findRegistryDefects(fixtureDocs()), 'registry.md')
  assert.ok(
    !entry.statusDrift.some((d) => d.id === 'W17'),
    '`stub-complete` must not be read as the closed-class word `complete`',
  )
})

test('a state word buried in long prose is not a status', () => {
  const entry = byPath(findRegistryDefects(fixtureDocs()), 'registry.md')
  assert.ok(
    !entry.statusDrift.some((d) => d.id === 'W18'),
    'the fallback status region is the FIRST paragraph and only when it is short',
  )
})

// =========================================================================
// findRegistryDefects — the noise rules
// =========================================================================

test('a dotted ordinal and a letter suffix are distinct ids, never their parent', () => {
  const entry = byPath(findRegistryDefects(fixtureDocs()), 'ids.md')
  assert.deepEqual(entry.sectionIds, ['AR-1', 'AR-1.1', 'AR-2', 'AR-2-A'])
  assert.deepEqual(entry.duplicateSections, [], 'AR-1.1 must not collapse into AR-1')
  assert.deepEqual(entry.bodyWithoutIndex, [])
  assert.deepEqual(entry.indexWithoutBody, [])
})

test('an id embedded in a longer word is not an id', () => {
  const entry = byPath(findRegistryDefects(fixtureDocs()), 'ids.md')
  assert.ok(!entry.sectionIds.includes('AR-3'), '`AR-3-Notes on scope` is a heading, not a record')
})

test('a bare prose mention in the index region suppresses the bodyWithoutIndex accusation', () => {
  const text = [
    '# Register',
    '',
    'Rows: [D-1](#d-1), [D-2](#d-2), [D-3](#d-3).',
    '',
    'D-4 is written up below but never got a row of its own.',
    '',
    '## D-1',
    '',
    'a',
    '',
    '## D-2',
    '',
    'b',
    '',
    '## D-3',
    '',
    'c',
    '',
    '## D-4',
    '',
    'd',
    '',
  ].join('\n')
  const entry = byPath(findRegistryDefects([doc('r.md', text)]), 'r.md')
  assert.deepEqual(entry.bodyWithoutIndex, [], 'generous toward suppression, strict toward accusation')
})

test('with no index at all, the finding says the index may live in another file', () => {
  const text = '# Notes\n\nProse with no rows at all.\n\n## Q-1\n\na\n\n## Q-2\n\nb\n\n## Q-3\n\nc\n'
  const entry = byPath(findRegistryDefects([doc('n.md', text)]), 'n.md')
  assert.equal(entry.indexStyle, 'none')
  assert.match(entry.notes.join(' '), /another file/)
})

test('indexWithoutBody needs majority coverage — a selective ledger keeps bodies elsewhere', () => {
  const rows = ['# Ledger', '', '| ID | Title |', '| --- | --- |']
  for (let i = 1; i <= 8; i++) rows.push(`| [X-${i}](#x-${i}) | row ${i} |`)
  rows.push('')
  for (const id of ['X-1', 'X-2', 'X-3']) rows.push(`## ${id}`, '', 'body', '')
  const entry = byPath(findRegistryDefects([doc('l.md', rows.join('\n'))]), 'l.md')
  assert.ok(entry.indexBodyCoverage < 0.5)
  assert.deepEqual(entry.indexWithoutBody, [], 'below majority coverage the bodies live elsewhere by design')
})

// =========================================================================
// findDistributedRegistries — index rows here, bodies in sibling files
// =========================================================================

/** A STATUS-style index: list rows, each linking to `ledger/<id>.md`. */
function distributed(rows, bodies) {
  const docs = [doc('STATUS.md', ['# Ledger', '', ...rows, ''].join('\n'))]
  for (const [id, text] of Object.entries(bodies)) docs.push(doc(`ledger/${id}.md`, text))
  return docs
}

test('an index of rows linking to sibling body files is a registry', () => {
  const entry = byPath(
    findDistributedRegistries(
      distributed(
        ['- [x] WP D-1 — a — status: done — [entry](ledger/D-1.md)', '- [ ] WP D-2 — b — [entry](ledger/D-2.md)', '- [ ] WP D-3 — c — [entry](ledger/D-3.md)'],
        { 'D-1': '# D-1\n\nstatus: done\n', 'D-2': '# D-2\n\nstatus: open\n', 'D-3': '# D-3\n\nstatus: open\n' },
      ),
    ),
    'STATUS.md',
  )
  assert.ok(entry, 'the shape findRegistryDefects cannot see must be seen here')
  assert.equal(entry.indexRows, 3)
  assert.equal(entry.bodiesRead, 3)
  assert.deepEqual(entry.statusDrift, [])
})

test('fewer than three linked rows is not a distributed registry', () => {
  const entries = findDistributedRegistries(
    distributed(['- WP D-1 — a — [entry](ledger/D-1.md)', '- WP D-2 — b — [entry](ledger/D-2.md)'], {
      'D-1': '# D-1\n\nstatus: open\n',
      'D-2': '# D-2\n\nstatus: open\n',
    }),
  )
  assert.deepEqual(entries, [], 'two records is a document, not a registry')
})

test('a row whose link is not named for its id is not that row body', () => {
  // Rows that link to the spec folder, the plan, or a neighbour must not be
  // mistaken for the entry's own record — that would compare unrelated statuses.
  const entries = findDistributedRegistries(
    distributed(
      ['- WP D-1 — a — [spec](phase-1/WP-D-1-a.md)', '- WP D-2 — b — [spec](phase-1/WP-D-2-b.md)', '- WP D-3 — c — [spec](phase-1/WP-D-3-c.md)'],
      {},
    ),
  )
  assert.deepEqual(entries, [])
})

test('an index row and its sibling body disagreeing across classes is drift', () => {
  const entry = byPath(
    findDistributedRegistries(
      distributed(
        [
          '- [ ] WP D-1 — a — status: **merged, done 2026-01-01** — [entry](ledger/D-1.md)',
          '- [ ] WP D-2 — b — status: open — [entry](ledger/D-2.md)',
          '- [ ] WP D-3 — c — status: open — [entry](ledger/D-3.md)',
        ],
        { 'D-1': '# D-1\n\nEvidence.\n\n- WP D-1 — status: **open, spec written**\n', 'D-2': '# D-2\n\nstatus: open\n', 'D-3': '# D-3\n\nstatus: open\n' },
      ),
    ),
    'STATUS.md',
  )
  assert.equal(entry.statusDrift.length, 1)
  const d = entry.statusDrift[0]
  assert.equal(d.id, 'D-1')
  assert.equal(d.bodyPath, 'ledger/D-1.md')
  assert.ok(d.indexExcerpt.includes('done'), 'both sides ship so a human can decide')
  assert.ok(d.bodyExcerpt.includes('open'))
})

test('an open checkbox on a closed entry is NOT drift', () => {
  // The measured false positive: a box held `[ ]` on purpose because CI access
  // is still missing, on a WP whose work is merged. Reading the box as the
  // status reports this every run, forever, and it is not a defect.
  const entry = byPath(
    findDistributedRegistries(
      distributed(
        [
          '- [ ] WP D-1 — a — status: **merged, done, not tickable** — [entry](ledger/D-1.md)',
          '- [ ] WP D-2 — b — status: **done** — [entry](ledger/D-2.md)',
          '- [ ] WP D-3 — c — status: **done** — [entry](ledger/D-3.md)',
        ],
        { 'D-1': '# D-1\n\nstatus: done\n', 'D-2': '# D-2\n\nstatus: done\n', 'D-3': '# D-3\n\nstatus: done\n' },
      ),
    ),
    'STATUS.md',
  )
  assert.deepEqual(entry.statusDrift, [])
})

test('same-class wording is never drift', () => {
  const entry = byPath(
    findDistributedRegistries(
      distributed(
        ['- WP D-1 — status: pending — [entry](ledger/D-1.md)', '- WP D-2 — status: open — [entry](ledger/D-2.md)', '- WP D-3 — status: open — [entry](ledger/D-3.md)'],
        { 'D-1': '# D-1\n\nstatus: blocked\n', 'D-2': '# D-2\n\nstatus: open\n', 'D-3': '# D-3\n\nstatus: open\n' },
      ),
    ),
    'STATUS.md',
  )
  assert.deepEqual(entry.statusDrift, [], 'pending against blocked is two people describing one state')
})

test('a row pointing at a body file that does not exist is reported, not skipped', () => {
  const entry = byPath(
    findDistributedRegistries(
      distributed(
        ['- WP D-1 — status: open — [entry](ledger/D-1.md)', '- WP D-2 — status: open — [entry](ledger/D-2.md)', '- WP D-3 — status: open — [entry](ledger/D-3.md)'],
        { 'D-1': '# D-1\n\nstatus: open\n', 'D-2': '# D-2\n\nstatus: open\n' },
      ),
    ),
    'STATUS.md',
  )
  assert.deepEqual(
    entry.missingBody.map((m) => m.id),
    ['D-3'],
  )
  assert.equal(entry.bodiesRead, 2)
})

test('one id with two index rows is reported', () => {
  const entry = byPath(
    findDistributedRegistries(
      distributed(
        [
          '- WP D-1 — first — status: open — [entry](ledger/D-1.md)',
          '- WP D-1 — again — status: open — [entry](ledger/D-1.md)',
          '- WP D-2 — status: open — [entry](ledger/D-2.md)',
          '- WP D-3 — status: open — [entry](ledger/D-3.md)',
        ],
        { 'D-1': '# D-1\n\nstatus: open\n', 'D-2': '# D-2\n\nstatus: open\n', 'D-3': '# D-3\n\nstatus: open\n' },
      ),
    ),
    'STATUS.md',
  )
  assert.deepEqual(
    entry.duplicateRows.map((d) => d.id),
    ['D-1'],
  )
  assert.deepEqual(entry.duplicateRows[0].lines, [3, 4])
})

// =========================================================================
// findStalePromises
// =========================================================================

test('lexical promise markers are reported as places to look', () => {
  const entry = byPath(findStalePromises(fixtureDocs()), 'promises.md')
  assert.ok(entry, 'promises.md must be reported')
  const markers = new Set(entry.matches.map((m) => m.marker))
  assert.ok(markers.has('temporary'))
  assert.ok(markers.has('until-lands'))
  assert.ok(markers.has('will be removed'))
  for (const m of entry.matches) {
    assert.ok(m.line > 0 && typeof m.excerpt === 'string' && m.excerpt.length > 0)
  }
})

test('a match inside a fenced code block is skipped but counted', () => {
  const entry = byPath(findStalePromises(fixtureDocs()), 'promises.md')
  assert.ok(entry.skippedInCodeFences >= 4, `example text is not a promise; got ${entry.skippedInCodeFences}`)
  assert.ok(!entry.matches.some((m) => /stopgap/.test(m.excerpt)), 'nothing from inside the fence is reported')
})

test('a match inside an inline code span is kept and labelled', () => {
  const entry = byPath(findStalePromises(fixtureDocs()), 'promises.md')
  const inSpan = entry.matches.filter((m) => m.inCodeSpan)
  assert.equal(inSpan.length, 1)
  assert.equal(inSpan[0].marker, 'placeholder')
})

test('an unterminated fence swallows the rest of the file, and says so', () => {
  const entry = byPath(findStalePromises(fixtureDocs()), 'unterminated.md')
  assert.equal(entry.unterminatedFence, true)
  assert.deepEqual(
    entry.matches.map((m) => m.marker),
    ['temporary'],
    'only the marker before the opening fence survives',
  )
  assert.ok(entry.skippedInCodeFences >= 2)
})

// =========================================================================
// findOrphanDocs
// =========================================================================

const linkDocs = () => collectRepoMarkdown(LINKS, { trackedFiles: null, config: DEFAULT_CONFIG })

test('an island is a doc with no inbound AND no outbound links', () => {
  const r = findOrphanDocs(linkDocs())
  assert.deepEqual(
    r.islands.map((i) => i.path),
    ['island.md'],
  )
})

test('an unlinked doc that links INTO the graph is context, not a finding', () => {
  const r = findOrphanDocs(linkDocs())
  assert.deepEqual(
    r.unlinkedHubs.map((h) => h.path),
    ['hub.md'],
  )
  assert.ok(r.unlinkedHubs[0].outbound >= 1)
})

test('reference-style definitions and #anchor suffixes are real edges', () => {
  const r = findOrphanDocs(linkDocs())
  const islands = r.islands.map((i) => i.path)
  assert.ok(!islands.includes('refonly.md'), 'a reference-style definition is a link')
  assert.ok(!islands.includes('anchored.md'), 'the #anchor suffix must be stripped before resolving')
})

test('conventional and tool-loaded files are excluded, with counts', () => {
  const r = findOrphanDocs(linkDocs())
  const islands = r.islands.map((i) => i.path)
  for (const p of ['README.md', 'CHANGELOG.md', 'SKILL.md', '.claude/notes.md']) {
    assert.ok(!islands.includes(p), `${p} is excluded by convention`)
  }
  assert.equal(r.excluded.readme, 1)
  assert.equal(r.excluded.rootConventional, 1)
  assert.equal(r.excluded.toolLoaded, 2, 'SKILL.md and everything under .claude/')
})

test('a doc cited by bare path rather than a markdown link is reachable, and reported as context', () => {
  // Measured against the host repo: 30 of 70 "islands" were docs whose paths are
  // cited in backticks all over the roadmap. Unlinkable-by-click is a real thing
  // to fix; unreferenced-anywhere is a different and much worse thing.
  const r = findOrphanDocs([
    doc('README.md', 'The plan lives at `plans/deep/spec.md`. Also see notes.md somewhere.'),
    doc('plans/deep/spec.md', '# spec\n'),
    doc('notes.md', '# notes\n'),
  ])
  assert.deepEqual(
    r.islands.map((i) => i.path),
    ['notes.md'],
    'a bare basename carries no directory segment and is too loose to count as a citation',
  )
  assert.deepEqual(
    r.citedByPathOnly.map((i) => i.path),
    ['plans/deep/spec.md'],
  )
})

test('a path citation may abbreviate to the last two segments', () => {
  const r = findOrphanDocs([doc('README.md', 'see `phase-4/WP-1.md`'), doc('roadmap/phase-4/WP-1.md', '# wp\n')])
  assert.deepEqual(r.islands, [])
  assert.deepEqual(
    r.citedByPathOnly.map((i) => i.path),
    ['roadmap/phase-4/WP-1.md'],
  )
})

test('CLAUDE.md and AGENTS.md are tool-loaded surfaces, never islands', () => {
  // Found by running docs mode against the host repo: CLAUDE.md was reported as
  // an island. It is loaded by the harness on every request — being unlinked is
  // its normal state, exactly like SKILL.md and everything under `.claude/`.
  const r = findOrphanDocs([doc('CLAUDE.md', '# rules\n'), doc('AGENTS.md', '# rules\n'), doc('lonely.md', '# lonely\n')])
  assert.deepEqual(
    r.islands.map((i) => i.path),
    ['lonely.md'],
  )
  assert.equal(r.excluded.toolLoaded, 2)
})

test("an excluded file's outbound links still count", () => {
  const r = findOrphanDocs(linkDocs())
  const islands = r.islands.map((i) => i.path)
  assert.ok(!islands.includes('guide.md'), 'README.md is most repos index — dropping its edges fabricates islands')
  assert.ok(!islands.includes('index.md'), 'reached only from README.md')
})

// =========================================================================
// wiring into runDocHygiene
// =========================================================================

test('the three observations appear only when there is something to say', () => {
  const clean = temp('clean')
  write(clean, 'README.md', '# clean\n\nnothing to report.\n')
  const codes = runDocHygiene(clean).observations.map((o) => o.code)
  for (const c of ['DOC.registry-integrity', 'DOC.stale-promises', 'DOC.orphan-docs']) {
    assert.ok(!codes.includes(c), `${c} must not be pushed empty`)
  }

  const dirty = temp('dirty')
  write(dirty, 'notes.md', '# n\n\nThis is temporary.\n')
  write(dirty, 'island.md', '# i\n\nnothing links here.\n')
  write(dirty, 'reg.md', '# r\n\n| ID |\n| --- |\n| [K-9](#k-9) |\n\n## K-1\n\na\n\n## K-2\n\nb\n\n## K-3\n\nc\n')
  const dirtyCodes = runDocHygiene(dirty).observations.map((o) => o.code)
  for (const c of ['DOC.registry-integrity', 'DOC.stale-promises', 'DOC.orphan-docs']) {
    assert.ok(dirtyCodes.includes(c), `${c} must be pushed when non-empty`)
  }
})

test('the schema tag is unchanged — the new detectors are additive', () => {
  const root = temp('schema')
  write(root, 'README.md', '# r\n')
  assert.equal(runDocHygiene(root).schema, 'repo-cleanup/doc-hygiene@1')
})

test('the new measurement gaps are declared', () => {
  const root = temp('gaps')
  write(root, 'README.md', '# r\n')
  const gaps = runDocHygiene(root).measurementGaps.join(' | ')
  assert.match(gaps, /positional/i, 'index detection is positional')
  assert.match(gaps, /closed/i, 'the status vocabulary is closed')
  assert.match(gaps, /lexical/i, 'promise markers are lexical')
  assert.match(gaps, /markdown[- ]to[- ]markdown/i, 'the link graph is md-to-md only')
})
