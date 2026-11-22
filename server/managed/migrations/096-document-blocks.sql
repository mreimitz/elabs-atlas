-- Document Blocks (DG-165, storage design (a)): every Markdown document has
-- its own Blocks, a flat folder of blocks beside its Media (032). A block is
-- a chart, datatable, comparison, pricing table, diagram view or hero whose
-- YAML definition lives in its own revision log; the body references it as
-- ::block{ref="blk/<block id>"}, and each document revision pins the block
-- revision it shows. Three new tables, no change to any existing table and
-- no backfill (no stored text holds a blk/ reference yet; inline ::hero,
-- ::chart and ::datatable stay as they are), so migrations 001-095 keep their
-- checksums.
--
-- document_blocks: one row per block, filed in one document's Blocks, keyed
-- by (document_id, id): a block's id is unique within its document only, so a
-- publication or private copy into another document files the blocks its
-- revision pins into the target's own Blocks under the same ids and the body
-- text stays byte for byte the same (DG-165 part 5). Block revision ids stay
-- globally unique. `kind`
-- never changes. `title` is the block's name in the folder (trimmed, 1 to
-- 200 characters), unique among the document's live blocks ignoring case; a
-- rename changes only the title. `head_revision_id` is the block's current
-- revision, of this block (the composite foreign key, deferred so a block
-- and its first revision are inserted in one transaction). A delete is soft:
-- `deleted_at` and `deleted_by` are set together and the row and its
-- revisions stay, so a document revision that pinned the block keeps
-- showing it. `version` is the row's optimistic-concurrency counter. The row
-- is mutable (rename, update, delete) and gets no immutable_record trigger.
--
-- document_block_revisions: the block's revision log, append-only and
-- immutable. `number` counts from 1 per block of one document. `definition_yaml` is the
-- exact definition text (at most 1 MiB, the largest kind's limit in
-- block-kinds.mjs; each kind's own limit is the services' check) and
-- `content_hash` its SHA-256 over the UTF-8 bytes.
--
-- revision_block_pins: which block revision a document revision shows, one
-- row per distinct block its body references (DG-137's pins, kind 'block').
-- Rows are written only in the transaction that creates the document
-- revision (seal_revision_child, as revision_assets) and only for a block of
-- the same document (check_block_pin), and are immutable.
--
-- No foreign key cascades: documents and revisions are never deleted (trash
-- is a soft delete), and an immutable revision row must never be removed by
-- one.
--
-- Exclude saves (which update documents and insert revisions) until the
-- tables, triggers and checks exist, as 032 does.
LOCK TABLE public.documents, public.revisions IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.document_blocks (
  id uuid NOT NULL,
  document_id uuid NOT NULL REFERENCES public.documents(id),
  kind text NOT NULL CHECK (kind IN ('chart','datatable','comparison','pricing','diagram-view','hero')),
  title text NOT NULL CHECK (title = btrim(title) AND char_length(title) BETWEEN 1 AND 200),
  head_revision_id uuid NOT NULL,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.subjects(id),
  PRIMARY KEY (document_id, id),
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);
CREATE UNIQUE INDEX document_blocks_title ON public.document_blocks(document_id, lower(title)) WHERE deleted_at IS NULL;

CREATE TABLE public.document_block_revisions (
  id uuid PRIMARY KEY,
  document_id uuid NOT NULL,
  block_id uuid NOT NULL,
  number integer NOT NULL CHECK (number > 0),
  definition_yaml text NOT NULL CHECK (octet_length(definition_yaml) BETWEEN 1 AND 1048576),
  content_hash text NOT NULL CONSTRAINT document_block_revisions_content_hash CHECK (content_hash = 'sha256:' || encode(sha256(convert_to(definition_yaml, 'UTF8')), 'hex')),
  actor_id uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (document_id, block_id, number),
  UNIQUE (document_id, block_id, id),
  FOREIGN KEY (document_id, block_id) REFERENCES public.document_blocks(document_id, id)
);

ALTER TABLE public.document_blocks
  ADD CONSTRAINT document_blocks_head FOREIGN KEY (document_id, id, head_revision_id)
  REFERENCES public.document_block_revisions(document_id, block_id, id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE public.revision_block_pins (
  revision_id uuid NOT NULL REFERENCES public.revisions(id),
  document_id uuid NOT NULL,
  block_id uuid NOT NULL,
  block_revision_id uuid NOT NULL,
  PRIMARY KEY (revision_id, block_id),
  FOREIGN KEY (document_id, block_id, block_revision_id) REFERENCES public.document_block_revisions(document_id, block_id, id)
);
CREATE INDEX revision_block_pins_block ON public.revision_block_pins(block_id, revision_id);

-- A pin names a block of the pinning revision's own document.
CREATE FUNCTION public.check_block_pin() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM revisions r WHERE r.id=NEW.revision_id AND r.document_id=NEW.document_id) THEN RAISE EXCEPTION 'block pin of another document' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.check_block_pin() FROM PUBLIC;

CREATE TRIGGER sealed_block_pins BEFORE INSERT ON public.revision_block_pins FOR EACH ROW EXECUTE FUNCTION public.seal_revision_child();
CREATE TRIGGER block_pin_document BEFORE INSERT ON public.revision_block_pins FOR EACH ROW EXECUTE FUNCTION public.check_block_pin();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.document_block_revisions FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.document_block_revisions FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.revision_block_pins FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.revision_block_pins FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();

REVOKE ALL ON public.document_blocks FROM PUBLIC;
REVOKE ALL ON public.document_block_revisions FROM PUBLIC;
REVOKE ALL ON public.revision_block_pins FROM PUBLIC;
