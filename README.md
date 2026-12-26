# Residence-Diop-

Colony by BigAnt Solutions: the app (`index.html`) served by GitHub Pages, with Supabase for sign-in and sync.

## Releasing a new version

1. Raise `APPV` in `index.html` (it shows in the account menu, top right, under "Synchroniser maintenant", e.g. `v20`).
2. Set `"v"` in `version.json` to the same number, in the same commit.
3. Set `"min"` in `version.json` to the same number too (the owner's rule since v70: every release is required). Devices on an older version then show a required update that cannot be dismissed, so all devices stay on the same version.
4. Add a line at the top of `"notes"` in `version.json`: `{"v": N, "fr": "…", "en": "…"}`, one short sentence in each language saying what staff will notice. The new-version message shows it before updating, and each device shows it once after updating ("Nouveau dans Colony"). Leave out changes nobody sees (and Cigale-only changes while Cigale is off); a version without a note shows nothing. Keep about the 8 newest.
5. Run `node tests/check.js` (bookings, payments, closing a bill, every role, phone and tablet). Release only when it ends with "ALL OK".

Open apps check `version.json` on opening, every 10 minutes and when brought back to the front, and offer **Actualiser**.

Database changes live in `supabase/migrations/`.
