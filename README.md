# Residence-Diop-

Colony by BigAnt Solutions: the app (`index.html`) served by GitHub Pages, with Supabase for sign-in and sync.

## Releasing a new version

1. Raise `APPV` in `index.html` (it shows at the end of the grey status line, e.g. `v20`).
2. Set `"v"` in `version.json` to the same number, in the same commit.
3. Raise `"min"` in `version.json` only when older versions must stop being used (for example after a database rule change); those devices then show a required update that cannot be dismissed.

Open apps check `version.json` on opening, every 10 minutes and when brought back to the front, and offer **Actualiser**.

Database changes live in `supabase/migrations/`.
