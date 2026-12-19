-- rollback: add-only
-- A whiteboard merged into another (DG-543). One row for every merge: the board
-- it takes content from (source), the board it adds that content to (target),
-- who started it, and how far it has come.
--
-- status: `running` while its stages are being done, `waiting` when the check
-- before the source's retirement found a blocker (a consumer that still names
-- the source, a held approval, a changed right), `done` once the source is in
-- the Trash, `abandoned` when the person stopped it (the imported content and
-- the rewritten consumers stay; the source stays alive).
-- stages: the stages done, each with the time and the request that did it
-- (`transfer`, `references`, `check`, `retire`), so a stage done once is
-- never done again when the merge is resumed.
-- id_map: every object, frame, layout and step ID of the source to its ID in
-- the target; area_map the same for area names. frame_id is the frame the
-- imported content stands in; offset_x and offset_y how far it moved.
-- With them an old link to the retired source lands on the same place in the
-- target, and a comment thread anchored on a source object moves to it.
-- blocker: the last check's reasons, shown while the merge waits.
-- consumers: the documents and stories the merge rewrote (their IDs), so a
-- resume rewrites none twice.
--
-- One unfinished merge per source at a time (whiteboard_merges_active). A done
-- merge is how a read of the retired source finds the target; the source's
-- publications that consumers still pin stay readable through it.
--
-- The permanent purge of either board removes the row. Nothing existing
-- changes: older code never reads the table.
CREATE TABLE public.whiteboard_merges (
  id uuid PRIMARY KEY,
  source_document_id uuid NOT NULL,
  target_document_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('running', 'waiting', 'done', 'abandoned')),
  stages jsonb NOT NULL DEFAULT '{}'::jsonb,
  id_map jsonb NOT NULL DEFAULT '{}'::jsonb,
  area_map jsonb NOT NULL DEFAULT '{}'::jsonb,
  frame_id text,
  offset_x double precision NOT NULL DEFAULT 0,
  offset_y double precision NOT NULL DEFAULT 0,
  blocker jsonb,
  consumers jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT whiteboard_merges_source_fk FOREIGN KEY (source_document_id) REFERENCES public.documents(id),
  CONSTRAINT whiteboard_merges_target_fk FOREIGN KEY (target_document_id) REFERENCES public.documents(id),
  CHECK (source_document_id <> target_document_id)
);
CREATE UNIQUE INDEX whiteboard_merges_active ON public.whiteboard_merges(source_document_id) WHERE status IN ('running', 'waiting');
CREATE INDEX whiteboard_merges_done ON public.whiteboard_merges(source_document_id) WHERE status = 'done';
CREATE INDEX whiteboard_merges_target ON public.whiteboard_merges(target_document_id);
