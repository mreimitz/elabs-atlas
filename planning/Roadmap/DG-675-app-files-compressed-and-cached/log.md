# The app's own files are compressed and kept by the browser Update Log

## 2026-12-31

* **Where it stands in the code**: `server/managed/http.mjs` sends `no-store` by default and `serveAsset` in `server/managed/assets.mjs` sends files uncompressed.
* **First measurement** (DG-619's browser run on d9478158c): a built design page, 3 entry files and 8.7 MB in all, reaches its first view in about 260 to 280 ms from this machine with the server mocked. That holds no network time, so it does not show what compression or caching saves on a real connection.
* **Initialization**: Created roadmap item [item.md](item.md).
