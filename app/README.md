# Colony store apps (iPhone/iPad and Android)

The web app (`../index.html`) inside a [Capacitor](https://capacitorjs.com) shell, so it installs from the App Store
and the Play Store. The web version on GitHub Pages is not changed by anything in this folder.

## How it works

- `npm run www` copies `index.html`, `version.json`, the icons and the manifest into `www/`. The only change in the
  copy: Supabase's script is saved inside the app (`supabase.js`) instead of loaded from jsdelivr, so the app opens
  without a connection from the first start.
- Inside the app `NAT` is true (section 3 of `index.html`). Then:
  - **Imprimer** uses the phone's print screen (`natPrint`, `@capgo/capacitor-printer` `printWebView`), with the same
    print layout as a browser;
  - every PDF, Excel or CSV goes to the share menu (`natShare`, `@capacitor/filesystem` + `@capacitor/share`);
  - WhatsApp and other outside links open in their own app (`openExt`, `@capacitor/app-launcher`);
  - the name button at the top opens **Mon compte**: sign out, or delete the account (`acctCard`, server function
    `delete_my_account`, migration `20261214100000_delete_my_account.sql`);
  - **Actualiser** downloads the new `index.html` from GitHub Pages into the app's storage and opens it from there
    (`natUpdate`, Capacitor's built-in `WebView.setServerBasePath`): same data, same sign-in. A new store version
    replaces the downloaded one;
  - Android's back button closes the print window, then goes back to the notes, then puts the app in the background.
- Data stays in the app's own storage (like a browser), so the store app and Safari/Chrome do not share receipts on
  the same device. Both sync with Supabase as usual.

## Building

Needs Node 24 or later.

```
cd app
npm ci
npm run sync          # www/ + copy into android/ and ios/
npx cap open android  # Android Studio
npx cap open ios      # Xcode (Mac only)
```

`.github/workflows/store-apps.yml` builds the Android test app (`app-debug.apk`, download it from the run's
"Artifacts") and checks that the iPhone/iPad app compiles, on every push to a branch other than `main`.

Icons and splash screens come from `assets/` (`npm run icons`). `assets/icon-only.png` is the 512 px web icon
enlarged to 1024 px: replace it with a real 1024 px icon before submitting.

App id: `com.bigantsolutions.colony` (in `capacitor.config.json`, `android/app/build.gradle` and the Xcode project).
It cannot change once the app is in a store.
