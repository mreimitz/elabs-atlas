# Unit tests start Vite without sharing its cache

## Concepts

* [Unit tests start Vite without sharing its cache](item.md) - Every unit test that starts a Vite dev server gets its own dependency cache and no HMR port, through one shared test helper, so parallel test files no longer fail each other with ENOTEMPTY on node_modules/.vite/deps or 'Port 24678 is already in use'.
