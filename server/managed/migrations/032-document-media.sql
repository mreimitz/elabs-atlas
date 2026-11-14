-- Document Media (DG-157 task 1, RS-13 design (a)): every Markdown document
-- has its own Media, a tree of folders holding its pictures. Two new tables
-- and a backfill, no change to any existing table, so migrations 001-031
-- keep their checksums.
--
-- document_folders holds the folders of one document's Media. `root` is
-- 'media' only; DG-165 widens it to 'blocks' for the document's Blocks. A
-- folder's parent is null at the top level, else another folder of the same
-- document and root: the composite foreign key on (document_id, root,
-- parent_id) keeps every parent inside its document. Names are trimmed, 1 to
-- 100 characters, and unique per parent ignoring case; the unique index
-- treats nulls as equal, so two top-level folders of the same name collide
-- as well. Nesting depth and cycles beyond a folder naming itself are the
-- Media services' checks.
--
-- document_media_items files one picture (an asset_objects row) into one
-- document's Media, at the top level (folder_id null) or in one of that
-- document's folders (the composite foreign key on (document_id, root,
-- folder_id)). The document text keeps referencing asset:<assetId>, never
-- the item, so renaming or moving an item never touches the text. A picture
-- is filed at most once per document. asset_id is ON DELETE RESTRICT, so no
-- cleanup can remove an object while a Media item files it. Names follow
-- the folder rule, unique per folder ignoring case, the top level included.
--
-- Both tables are mutable: rename, move and delete come with the Media
-- services, `version` is each row's optimistic-concurrency counter, and
-- neither table gets the immutable_record trigger. ON DELETE CASCADE from
-- documents only states that a Media tree never outlives its document;
-- documents are not deleted today (trash is a soft delete).
--
-- Backfill (owner decision 6, RS-13): every picture that the head revision
-- of a Markdown document (kind 'doc', trashed ones included) links in
-- revision_assets is filed into that document's Media top level, named
-- "Picture 1", "Picture 2" and so on in upload order. The upload time is
-- that of the picture's upload for this document (asset_uploads.created_at),
-- else the object's creation (asset_objects.created_at, for a picture this
-- document did not upload, as in a copy); ties go by asset id. Atlas never
-- kept original file names. created_by is that upload's uploader, else the
-- document owner, and created_at is the same upload time. Pictures linked
-- only by older revisions are not filed. Image documents (kind 'image') and
-- every other kind get no Media.
--
-- Exclude uploads (which insert asset_objects) and saves (which update
-- documents) until the backfill has read every head and the tables exist.
-- Both tables are locked in one statement, as in 027 and 030, and in this
-- order: an upload locks its document row (ROW SHARE, no conflict) before it
-- inserts its object, so it never waits on this migration while holding a
-- lock the migration needs.
LOCK TABLE public.asset_objects, public.documents IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.document_folders (
  id uuid PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  root text NOT NULL CHECK (root IN ('media')),
  parent_id uuid,
  name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 100),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (document_id, root, id),
  FOREIGN KEY (document_id, root, parent_id) REFERENCES public.document_folders(document_id, root, id),
  CHECK (parent_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX document_folders_name ON public.document_folders(document_id, root, parent_id, lower(name)) NULLS NOT DISTINCT;

CREATE TABLE public.document_media_items (
  id uuid PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  root text NOT NULL DEFAULT 'media' CHECK (root = 'media'),
  folder_id uuid,
  asset_id uuid NOT NULL REFERENCES public.asset_objects(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('picture')),
  name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 100),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (document_id, asset_id),
  FOREIGN KEY (document_id, root, folder_id) REFERENCES public.document_folders(document_id, root, id)
);
CREATE UNIQUE INDEX document_media_items_name ON public.document_media_items(document_id, folder_id, lower(name)) NULLS NOT DISTINCT;
CREATE INDEX document_media_items_asset ON public.document_media_items(asset_id);

INSERT INTO public.document_media_items(id, document_id, root, folder_id, asset_id, kind, name, created_by, created_at)
SELECT gen_random_uuid(), p.document_id, 'media', NULL, p.asset_id, 'picture',
       'Picture ' || row_number() OVER (PARTITION BY p.document_id ORDER BY p.uploaded_at, p.asset_id),
       p.created_by, p.uploaded_at
  FROM (SELECT d.id AS document_id, a.asset_id,
               COALESCE(u.created_at, o.created_at) AS uploaded_at,
               COALESCE(u.subject_id, d.owner_id) AS created_by
          FROM public.documents d
          JOIN public.revision_assets a ON a.revision_id = d.head_revision_id
          JOIN public.asset_objects o ON o.id = a.asset_id
          LEFT JOIN public.asset_uploads u ON u.asset_id = a.asset_id AND u.document_id = d.id
         WHERE d.kind = 'doc') p;

REVOKE ALL ON public.document_folders FROM PUBLIC;
REVOKE ALL ON public.document_media_items FROM PUBLIC;
