-- Shared with me as each person's own tree (DG-300, slice D of the
-- 2026-11-01 free folder structure plan). Per-person state beside the
-- folder tree, never part of it: the folders a person makes in Shared with
-- me, and where they put each item shared with them. Nothing here grants,
-- widens or narrows access: the items shared with a person are still
-- decided by policy (the Shared listing's top-most readable folders); a
-- placement only says where the person sees one of them.
--
-- Private to its person: every key carries subject_id, so a parent folder
-- or a placement folder of another person is refused by the database
-- itself. The runtime reads and writes both tables (20-runtime-grants.sql).
-- The nightly backup role reads both (30-backup-role.sql, owner decision
-- 2026-11-01) and exports each person's arrangement; no audit row, event or
-- search entry names them, and no administrator route reads them.
--
-- Additive: no existing table changes, so migrations 001-058 keep their
-- checksums and no lock on content tables is needed.
CREATE TABLE public.shared_arrangement_folders (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  parent_id uuid,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100 AND name = btrim(name) AND name !~ '[[:cntrl:]]'),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (subject_id, id),
  CHECK (parent_id IS NULL OR parent_id <> id),
  FOREIGN KEY (subject_id, parent_id) REFERENCES public.shared_arrangement_folders(subject_id, id) ON DELETE CASCADE
);
CREATE INDEX shared_arrangement_folders_parent ON public.shared_arrangement_folders(subject_id, parent_id);

-- One row per placed item and person. No row means the default place: the
-- "Shared with everyone" group for an item shared with Everyone signed in,
-- else the top. `basis` holds the ids of the folder_grants rows on the item
-- that gave the person access when it was placed; the row counts only while
-- one of them still exists, so access withdrawn and granted again (a new
-- grant row) brings the item back loose at the top. item_kind 'document'
-- is for single shared assets (DG-301); item_id names no table for that
-- reason, and rows of items that no longer exist are never shown.
CREATE TABLE public.shared_placements (
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  item_kind text NOT NULL CHECK (item_kind IN ('folder','document')),
  item_id uuid NOT NULL,
  area text NOT NULL CHECK (area IN ('top','everyone','folder')),
  folder_id uuid,
  basis uuid[] NOT NULL CHECK (cardinality(basis) <= 10000),
  placed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (subject_id, item_kind, item_id),
  CHECK ((area = 'folder') = (folder_id IS NOT NULL)),
  FOREIGN KEY (subject_id, folder_id) REFERENCES public.shared_arrangement_folders(subject_id, id)
);
CREATE INDEX shared_placements_folder ON public.shared_placements(subject_id, folder_id) WHERE folder_id IS NOT NULL;

REVOKE ALL ON public.shared_arrangement_folders FROM PUBLIC;
REVOKE ALL ON public.shared_placements FROM PUBLIC;
