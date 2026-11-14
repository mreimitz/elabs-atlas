-- DG-319: tags on every asset (GitHub issue 29, owner design "Tags
-- everywhere" 2026-11-07).
--
-- A tag is free text a person with edit rights puts on a document (a
-- diagram, Markdown document, image, presentation, project or product file,
-- any kind) or a folder (also a project or product folder). Tags are the
-- item's metadata, not its content: they are no part of any revision, so a
-- tag change writes no revision, advances no document or folder version and
-- never needs an If-Match. Each change is audited (`document.tags.set`,
-- `folder.tags.set`).
--
-- `label` is the tag as first written, normalised by the server
-- (server/managed/tag-text.mjs: trimmed, inner whitespace collapsed to one
-- space, 1 to 40 characters, no control characters). `tag_key`, generated
-- from it, is the case-insensitive identity: an item holds a tag at most
-- once however it is cased, and suggestions, the Explorer filter and the
-- `tag:` search term compare keys. `position` keeps the order the tags were
-- added in; an item holds at most 32 tags (the server's bound; the check
-- leaves room).
--
-- The rows go with their document or folder (ON DELETE CASCADE); a document
-- or folder in the Trash keeps its tags for a restore.
--
-- Both tables are read through their key indexes: a key's items for the
-- `tag:` term (`*_key`), and suggestions through the trigram index on the key
-- (pg_trgm, schema `extensions`, migration 044), so neither slows with the
-- number of documents.
CREATE TABLE public.document_tags (
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (label = btrim(label) AND char_length(label) BETWEEN 1 AND 40 AND label !~ '[[:cntrl:]]' AND label !~ '  '),
  tag_key text GENERATED ALWAYS AS (lower(label)) STORED,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 63),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (document_id, tag_key)
);
CREATE INDEX document_tags_key ON public.document_tags(tag_key, document_id);
CREATE INDEX document_tags_trgm ON public.document_tags USING gin (tag_key extensions.gin_trgm_ops) WITH (fastupdate = off);
REVOKE ALL ON public.document_tags FROM PUBLIC;

CREATE TABLE public.folder_tags (
  folder_id uuid NOT NULL REFERENCES public.folders(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (label = btrim(label) AND char_length(label) BETWEEN 1 AND 40 AND label !~ '[[:cntrl:]]' AND label !~ '  '),
  tag_key text GENERATED ALWAYS AS (lower(label)) STORED,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 63),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (folder_id, tag_key)
);
CREATE INDEX folder_tags_key ON public.folder_tags(tag_key, folder_id);
CREATE INDEX folder_tags_trgm ON public.folder_tags USING gin (tag_key extensions.gin_trgm_ops) WITH (fastupdate = off);
REVOKE ALL ON public.folder_tags FROM PUBLIC;

-- One tag concept for projects: the `tags` a project file (kind project)
-- held in its YAML become the project folder's tags. The server's startup
-- step (server/managed/tag-adoption.mjs) copies each live project file's
-- head `tags` onto its folder once and records the end here; afterwards the
-- project card, its Tag filter and project_set read and write the folder's
-- tags. The YAML stays as it was (revisions are immutable): nothing is lost.
CREATE TABLE public.tag_adoption_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  adopted_at timestamptz
);
INSERT INTO public.tag_adoption_state(singleton) VALUES (true);
REVOKE ALL ON public.tag_adoption_state FROM PUBLIC;
