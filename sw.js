// Colony by BigAnt Solutions - service worker
// Always tries the network first so updates appear right away.
// Falls back to the saved copy only when offline.
const CACHE = "colony-v12";

self.addEventListener("install", () => { self.skipWaiting(); });

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname.endsWith("supabase.co")) return; // never cache database/login calls
  e.respondWith(
    fetch(req, { cache: "no-store" })
      .then(res => {
        if (res && (res.ok || res.type === "opaque")) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then(m =>
          m || (req.mode === "navigate"
            ? caches.match("./index.html").then(x => x || caches.match("./"))
            : undefined)
        )
      )
  );
});
