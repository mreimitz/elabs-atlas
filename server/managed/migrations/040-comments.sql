-- Comments core (DG-203, owner decisions 2026-10-24). Comment threads on an
-- asset (a document) and its parts, their entries, the people taking part,
-- and the pictures uploaded for entries. Additive: four new tables, one
-- nullable column on subjects (the author marker colour);
-- no earlier migration changes, so every earlier checksum is unchanged.
--
-- comment_threads: one per conversation. `anchor` is where the thread sits
-- (a JSON object whose `kind` names the anchor strategy; the server
-- validates its shape). `revision_id` is the revision it was made on;
-- `publication_id` the publication the author was reading (NULL on a
-- draft), which decides who sees the thread; `proposal_id` the proposal it
-- was made while reviewing. `patch` stays NULL until suggestions exist.
-- `resolved_revision_id` is the head revision at the moment of resolving.
-- `orphaned` marks a thread whose anchored element no longer exists in the
-- head revision written at `orphaned_revision_id`.
-- `published_anchor` and `published_anchor_label` are what readers of the
-- publication see (set on a publication thread only, NULL on a draft
-- thread): re-attaching follows the draft into `anchor`, and the reader copy
-- moves only to an anchor that exists in the current publication, so an
-- element or label that exists only in a draft never reaches a reader.
CREATE TABLE public.comment_threads (
  id uuid PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  anchor jsonb NOT NULL CHECK (jsonb_typeof(anchor) = 'object' AND anchor->>'kind' IN ('element','rect','story','text','block','chart','embed','entry') AND octet_length(anchor::text) <= 4096),
  anchor_label text NOT NULL DEFAULT '' CHECK (length(anchor_label) <= 200),
  revision_id uuid NOT NULL,
  publication_id uuid,
  proposal_id uuid REFERENCES public.proposals(id),
  mode text NOT NULL CHECK (mode IN ('comment','question','suggestion')),
  patch jsonb CHECK (patch IS NULL OR mode = 'suggestion'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  created_by uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_by uuid REFERENCES public.subjects(id),
  resolved_at timestamptz,
  resolved_note text CHECK (resolved_note IS NULL OR length(resolved_note) <= 4000),
  resolved_revision_id uuid,
  orphaned boolean NOT NULL DEFAULT false,
  orphaned_revision_id uuid,
  published_anchor jsonb CHECK (published_anchor IS NULL OR (jsonb_typeof(published_anchor) = 'object' AND published_anchor->>'kind' IN ('element','rect','story','text','block','chart','embed','entry') AND octet_length(published_anchor::text) <= 4096)),
  published_anchor_label text CHECK (published_anchor_label IS NULL OR length(published_anchor_label) <= 200),
  FOREIGN KEY (document_id, revision_id) REFERENCES public.revisions(document_id, id),
  FOREIGN KEY (document_id, publication_id) REFERENCES public.publications(document_id, id),
  FOREIGN KEY (document_id, resolved_revision_id) REFERENCES public.revisions(document_id, id),
  FOREIGN KEY (document_id, orphaned_revision_id) REFERENCES public.revisions(document_id, id),
  CHECK ((status = 'resolved') = (resolved_by IS NOT NULL)),
  CHECK ((resolved_by IS NULL) = (resolved_at IS NULL) AND (resolved_at IS NULL) = (resolved_revision_id IS NULL)),
  CHECK (status = 'resolved' OR resolved_note IS NULL),
  CHECK (orphaned = (orphaned_revision_id IS NOT NULL)),
  CHECK ((publication_id IS NULL) = (published_anchor IS NULL) AND (published_anchor IS NULL) = (published_anchor_label IS NULL))
);
CREATE INDEX comment_threads_document ON public.comment_threads(document_id, created_at DESC, id DESC);
CREATE INDEX comment_threads_creator ON public.comment_threads(created_by, created_at DESC);

-- Pictures uploaded for comment entries: the validated asset object (bytes
-- in the byte store), the document it was uploaded for and who uploaded it.
-- An entry may name only a picture its author uploaded for the same
-- document, and each picture at most once.
CREATE TABLE public.comment_pictures (
  asset_id uuid PRIMARY KEY REFERENCES public.asset_objects(id),
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX comment_pictures_document ON public.comment_pictures(document_id, uploaded_by);

-- comment_entries: the messages of a thread, first one included. `body` is
-- user data (a Markdown subset the server stores as text and never
-- interprets). `via` records the channel ('mcp') and is never shown.
CREATE TABLE public.comment_entries (
  id uuid PRIMARY KEY,
  thread_id uuid NOT NULL REFERENCES public.comment_threads(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.subjects(id),
  body text NOT NULL CHECK (length(body) <= 4000),
  mentions uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(mentions) <= 20),
  mention_groups text[] NOT NULL DEFAULT '{}' CHECK (mention_groups <@ ARRAY['administrators','owners']::text[]),
  picture_id uuid UNIQUE REFERENCES public.comment_pictures(asset_id),
  via text CHECK (via IS NULL OR via = 'mcp'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  edited_at timestamptz,
  deleted_at timestamptz,
  CHECK (deleted_at IS NULL OR (body = '' AND cardinality(mentions) = 0 AND picture_id IS NULL))
);
CREATE INDEX comment_entries_thread ON public.comment_entries(thread_id, created_at, id);

-- comment_participants: the people taking part in a thread (its author,
-- everyone who replied or was mentioned), with their read mark and mute.
CREATE TABLE public.comment_participants (
  thread_id uuid NOT NULL REFERENCES public.comment_threads(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  last_read_at timestamptz,
  muted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (thread_id, subject_id)
);
CREATE INDEX comment_participants_subject ON public.comment_participants(subject_id, thread_id);

-- The author marker colour (owner design 2026-10-24): 0..5, set once on a
-- person's first thread or entry to the next value of the rotation (the
-- number of people who already have one, modulo 6, under a transaction
-- advisory lock), never changed after; NULL for someone who never commented.
ALTER TABLE public.subjects
  ADD COLUMN marker_color smallint CHECK (marker_color BETWEEN 0 AND 5);

REVOKE ALL ON public.comment_threads FROM PUBLIC;
REVOKE ALL ON public.comment_pictures FROM PUBLIC;
REVOKE ALL ON public.comment_entries FROM PUBLIC;
REVOKE ALL ON public.comment_participants FROM PUBLIC;
