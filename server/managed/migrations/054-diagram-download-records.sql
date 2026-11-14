-- Diagram download records (DG-58). A record row of public.exports (029) may
-- now also say that one person downloaded a diagram as a picture or as the
-- interactive page: format png (a PNG file, or Copy as PNG), svg or html. Such
-- a record names the exact revision or publication drawn, is internal and
-- lists no parts (export-records.mjs). This only widens the format check of
-- 029; every other check, trigger and existing row is unchanged, and
-- checksums 001-053 are unchanged.
ALTER TABLE public.exports
  DROP CONSTRAINT exports_format_check,
  ADD CONSTRAINT exports_format_check CHECK (format IN ('pdf', 'markdown', 'png', 'svg', 'html'));
