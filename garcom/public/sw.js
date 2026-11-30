/*
 * Service worker do Taaki Garçom (escopo /garcom/). Só para o app abrir sem internet:
 * - página (navegação): rede primeiro; sem rede, a última cópia guardada;
 * - /garcom/assets/* (JS e CSS com hash no nome): cache primeiro;
 * - ícones e manifest: a cópia guardada, atualizada por trás.
 * Nunca toca em /api (comandas, cardápio, envios e o Socket.IO vão sempre à rede; a fila do
 * garçom fica no IndexedDB, não aqui). Mudou a regra: trocar a VERSAO.
 */
const VERSAO = 'taaki-garcom-v1';
const ESCOPO = new URL(self.registration.scope).pathname; // "/garcom/"

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(VERSAO)
      .then((c) => c.addAll([ESCOPO, `${ESCOPO}manifest.webmanifest`, `${ESCOPO}icones/icone-512.png`]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      const chaves = await caches.keys();
      await Promise.all(chaves.filter((k) => k.startsWith('taaki-garcom-') && k !== VERSAO).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

/** A página manda os arquivos que carregou antes de o worker existir (primeira visita). */
self.addEventListener('message', (e) => {
  if (e.data?.tipo !== 'cachear' || !Array.isArray(e.data.urls)) return;
  const urls = e.data.urls.filter((u) => new URL(u, self.location.href).pathname.startsWith(`${ESCOPO}assets/`));
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(urls)).catch(() => {}));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(ESCOPO)) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      (async () => {
        try {
          const resp = await fetch(req);
          if (resp.ok) (await caches.open(VERSAO)).put(ESCOPO, resp.clone());
          return resp;
        } catch {
          return (await caches.match(ESCOPO)) ?? Response.error();
        }
      })(),
    );
    return;
  }

  if (url.pathname.startsWith(`${ESCOPO}assets/`)) {
    e.respondWith(
      (async () => {
        const guardada = await caches.match(req);
        if (guardada) return guardada;
        const resp = await fetch(req);
        if (resp.ok) (await caches.open(VERSAO)).put(req, resp.clone());
        return resp;
      })(),
    );
    return;
  }

  e.respondWith(
    (async () => {
      const guardada = await caches.match(req);
      const rede = fetch(req)
        .then(async (resp) => {
          if (resp.ok) (await caches.open(VERSAO)).put(req, resp.clone());
          return resp;
        })
        .catch(() => guardada ?? Response.error());
      return guardada ?? rede;
    })(),
  );
});
