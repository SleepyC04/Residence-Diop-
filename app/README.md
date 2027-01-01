# Colony for Android (Google Play)

Colony's screens (`../index.html`) are inside the app, in a [Capacitor](https://capacitorjs.com) shell: it opens without
a connection from the first start and uses the phone's own print screen, share menu and camera. Nothing in this folder
changes the web version.

## How it works

- `npm run www` copies `index.html`, `version.json`, the icons and the manifest into `www/`. The only change in the
  copy: Supabase's script is inside the app (`supabase.js`) instead of loaded from jsdelivr.
- Inside the app `NAT` is true (section 3 of `index.html`). Then:
  - **Imprimer** opens Android's print screen (`doPrint`, `@capgo/capacitor-printer`);
  - every PDF, Excel or CSV goes to the share menu (`natShare`);
  - WhatsApp and other links open in their own app (`openExt`);
  - the account menu has **Confidentialité** and **Supprimer mon compte** (`acDel`, server function
    `delete_my_account`, migration `20270101170000_delete_my_account.sql`), both asked by Google;
  - **nothing about buying**: the Abonnement page only shows the state of the subscription. Google does not let an app
    show another way to pay for it, nor a link to one. Keep prices, numbers and WhatsApp for payment behind `!NAT`;
  - Android's back button closes what is on top, then goes back to the first page, then puts the app behind.
- **Updates.** "Actualiser" (`natUpdate`) downloads the new `index.html` from the website into the app's storage and
  opens it from there: same data, same sign-in, no Google review. Only the screens can change that way. The icon, the
  name, the permissions and everything in `android/` need a new version on Google Play. If downloaded screens don't
  start three times in a row, the app goes back to the ones it was installed with (`MainActivity`, `ShellPlugin`).
- Data stays in the app's own storage, so the app and Chrome on the same phone don't share it. Both sync as usual.

App id: `com.bigantsolutions.colony.app`. It cannot change once the app is on Google Play. (`com.bigantsolutions.colony`
was used for the tablets' private app in December 2026.)

## Building

Node 24 or later, Java 21 and the Android SDK.

```
cd app
npm ci
npm run sync
cd android && ./gradlew bundleRelease -PcolonyV=<number in version.json>
```

Google Play takes the `.aab` (`android/app/build/outputs/bundle/release/`). It is signed outside GitHub: **never put the
key or its password in this repository, it is public.** Each file sent to Google needs a higher number than the last.

`.github/workflows/store-apps.yml` builds the app on every preview branch that changes it and runs `tests/smoke.mjs` on
an Android emulator.
