// Colony by BigAnt Solutions - service worker
// Tries the network first so updates appear right away. On a weak signal it does not wait more than WAIT:
// the app opens from the saved copy, and the fresh copy is saved for the next opening when it arrives.
// Falls back to the saved copy when offline.
const CACHE = "colony-v13",
  WAIT = 2500;

self.addEventListener("install", () => { self.skipWaiting(); });

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    // carry the saved app over from the previous cache, so the first opening on a weak signal works too
    const neu = await caches.open(CACHE);
    for (const k of await caches.keys()) {
      if (k === CACHE || !k.startsWith("colony-")) continue;
      const old = await caches.open(k);
      for (const q of await old.keys()) {
        if (!(await neu.match(q))) {
          const r = await old.match(q);
          if (r) await neu.put(q, r).catch(() => {});
        }
      }
      await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

const save = (req, res) => {
  if (res && (res.ok || res.type === "opaque")) {
    const copy = res.clone();
    return caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
  }
  return Promise.resolve();
};
const saved = req =>
  caches.match(req, { ignoreSearch: true }).then(m =>
    m || (req.mode === "navigate"
      ? caches.match("./index.html").then(x => x || caches.match("./"))
      : undefined)
  );

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname.endsWith("supabase.co")) return; // never cache database/login calls
  if (url.pathname.endsWith("/version.json")) return; // always the real answer: it says whether an update exists

  // a library with its version number in the address never changes: the saved copy is used at once
  if (url.hostname === "cdn.jsdelivr.net" && /@\d/.test(url.pathname)) {
    e.respondWith(
      caches.match(req).then(m => m || fetch(req).then(res => { e.waitUntil(save(req, res)); return res; }))
    );
    return;
  }

  // the app page is saved under one address, whatever comes after "?" (an update opens ?v=111)
  const page = req.mode === "navigate",
    key = page ? url.origin + url.pathname : req,
    net = fetch(req, { cache: "no-store" }).then(res => { e.waitUntil(save(key, res)); return res; }),
    fall = () => saved(req).then(m => m || Response.error());
  // "Actualiser" (?v=…) asked for the new version: wait for it. The console page always waits too.
  if (!page || url.searchParams.has("v") || url.pathname.endsWith("/console.html")) {
    e.respondWith(net.catch(fall));
    return;
  }
  e.waitUntil(net.catch(() => {}));
  e.respondWith(
    Promise.race([
      net.catch(fall),
      new Promise(ok => setTimeout(ok, WAIT)).then(() => saved(req)).then(m => m || net.catch(fall))
    ])
  );
});
