-- rollback: add-only
-- Larger and photographic theme pictures (DG-551): the theme artwork store
-- (migration 094) held an SVG or a PNG of at most 512 KiB. It now also holds
-- a JPEG or a WebP, and a picture of up to 8 MiB, so a theme can name a
-- full-size background or photo. An SVG stays at 512 KiB. The upload checks
-- the picture's bytes first (asset-validation.mjs, catalog-core.mjs); which
-- kind of piece may use how many bytes is checked when the theme is saved
-- (theme-artwork-rules.mjs). Only the two CHECKs change, and both get wider:
-- every stored row satisfies them, no row is rewritten, and older code keeps
-- reading and writing what it knows. The immutable triggers, the primary key
-- and the hash CHECK stay. Checksums 001-139 are unchanged.
ALTER TABLE public.theme_artwork
  DROP CONSTRAINT theme_artwork_media_type_check,
  DROP CONSTRAINT theme_artwork_image_bytes_check,
  ADD CONSTRAINT theme_artwork_media_type_check
    CHECK (media_type IN ('image/svg+xml', 'image/png', 'image/jpeg', 'image/webp')),
  ADD CONSTRAINT theme_artwork_image_bytes_check
    CHECK (octet_length(image_bytes) BETWEEN 1 AND
      CASE WHEN media_type = 'image/svg+xml' THEN 524288 ELSE 8388608 END);
