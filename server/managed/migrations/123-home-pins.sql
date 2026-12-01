-- rollback: add-only
-- DG-493: Pins, a person's own shortcuts on Home. One row per person: the
-- ordered list of the folders and documents they pinned, at most eight, as
-- a JSON array of {"type": "folder"|"document", "id": uuid}. Only
-- PUT /api/v1/me/pins writes it, replacing the whole list (an upsert);
-- GET /api/v1/me/pins only selects it. A pin names its target by id with no
-- foreign key: a target may move to the Trash, be purged or stop being
-- readable, and the read then leaves it out; the next write drops it.
--
-- Additive: one new table. Every existing table and checksum is unchanged,
-- and an older release never reads it, so it keeps running on the migrated
-- database.
--
-- Rollback: deploy the previous release; then, as the migrator, DROP TABLE
-- public.home_pins and delete the schema_migrations row of the home-pins
-- migration. Every person's pins are lost by that.
CREATE TABLE public.home_pins (
  subject_id uuid PRIMARY KEY REFERENCES public.subjects(id),
  pins jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(pins) = 'array' AND jsonb_array_length(pins) <= 8),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON public.home_pins FROM PUBLIC;
