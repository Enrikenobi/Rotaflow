// Service worker do Igarapé: abre o app sem sinal. Nunca guarda respostas da API.
const VERSION = "igarape-2.8.0";
const SHELL = [
  "/",
  "/index.html",
  "/contratante.html",
  "/offline.html",
  "/css/base.css",
  "/css/brand.css",
  "/js/app.js",
  "/js/contratante.js",
  "/vendor/leaflet/leaflet.css",
  "/vendor/leaflet/leaflet.js",
  "/vendor/qrcode/qrcode.js",
  "/vendor/googlemutant/Leaflet.GoogleMutant.js",
  "/js/gmaps.js",
  "/logo.svg",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/passageiro/index.html",
  "/passageiro/passageiro.css",
  "/passageiro/passageiro.js",
  "/passageiro/manifest.webmanifest",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Só arquivos do próprio site, só GET, nunca a API (dados sempre ao vivo).
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    // Página: tenta a rede primeiro; sem sinal, usa a cópia guardada.
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          if (res.ok) caches.open(VERSION).then((c) => c.put(req, copy));
          return res;
        })
        .catch(async () => (await caches.match(req, { ignoreSearch: true })) || caches.match("/offline.html")),
    );
    return;
  }

  // CSS, JS e imagens: responde do cache e atualiza em segundo plano.
  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => hit);
      return hit || net;
    }),
  );
});
