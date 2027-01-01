// Copies the web app into www/ for the store apps. The web version (../index.html on GitHub Pages) is not changed.
// Only difference in the copy: scripts the web version loads from the internet (Supabase) are saved inside the
// app, so the app opens and works without a connection from the very first start.
import { mkdirSync, rmSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const www = join(here, "..", "www");

rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
for (const f of ["version.json", "manifest.json", "icon-192.png", "icon-512.png"]) copyFileSync(join(root, f), join(www, f));

let html = readFileSync(join(root, "index.html"), "utf8");
const SB = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js";
if (!html.includes(SB)) throw new Error("index.html no longer loads " + SB + ": update build-www.mjs and package.json");
copyFileSync(join(here, "..", "node_modules/@supabase/supabase-js/dist/umd/supabase.js"), join(www, "supabase.js"));
html = html.replace(SB, "supabase.js");
writeFileSync(join(www, "index.html"), html);

const v = JSON.parse(readFileSync(join(root, "version.json"), "utf8")).v;
console.log("www/ ready: Colony v" + v);
