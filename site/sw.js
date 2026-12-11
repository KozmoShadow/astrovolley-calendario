// Service worker del sito.
//
// Tiene una copia dell'interfaccia (pagine, stili, script) per aprire il sito
// anche senza rete, e lascia sempre freschi i dati delle partite: quelli si
// provano a prendere dalla rete a ogni richiesta e si usano dalla copia solo
// se la rete non risponde.
//
// Cambiare VERSIONE quando cambia FILE_GUSCIO: all'attivazione le cache con
// un'altra versione vengono buttate, altrimenti restano li' per sempre.

const VERSIONE = "v4";
const CACHE_GUSCIO = `astrovolley-guscio-${VERSIONE}`;
const CACHE_DATI = `astrovolley-dati-${VERSIONE}`;
const PAGINA_OFFLINE = "./offline.html";

// Tutto quello che serve a disegnare le pagine. I dati (site/data/) non sono
// qui di proposito: devono arrivare dalla rete.
const FILE_GUSCIO = [
  "./",
  "./index.html",
  "./styles.css",
  "./tema.css",
  "./app.js",
  "./comune.js",
  "./asi-live.js",
  "./fipav-live.js",
  "./manifest.json",
  "./offline.html",
  "./assets/favicon.png",
  "./assets/apple-touch-icon.png",
  "./assets/icona-192.png",
  "./assets/icona-512.png",
  "./assets/logo-tondo.png",
  "./dirigenza/",
  "./dirigenza/index.html",
  "./dirigenza/dirigenza.css",
  "./dirigenza/dirigenza.js",
  "./dirigenza/settimane.js",
  "./prenota/",
  "./prenota/index.html",
  "./prenota/prenota.css",
  "./prenota/prenota.js",
  "./prenota/config.js",
  "./prenota/nomi.js",
  "./prenota/palestre.js",
  "./prenota/fonti.js",
  "./prenota/fonts/bebas-neue-latin.woff2",
];

self.addEventListener("install", (evento) => {
  evento.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_GUSCIO);
      // addAll annulla tutto se un solo file manca: meglio salvare quel che si
      // riesce e restare installabili.
      await Promise.all(FILE_GUSCIO.map((file) => cache.add(file).catch(() => {})));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    (async () => {
      const nomi = await caches.keys();
      await Promise.all(
        nomi
          .filter((nome) => nome !== CACHE_GUSCIO && nome !== CACHE_DATI)
          .map((nome) => caches.delete(nome))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (evento) => {
  const richiesta = evento.request;
  if (richiesta.method !== "GET") return;

  const url = new URL(richiesta.url);
  // Font di Google, API live, Apps Script: fuori di qui, se ne occupa il browser.
  if (url.origin !== self.location.origin) return;

  if (richiesta.mode === "navigate") {
    evento.respondWith(pagina(richiesta, url));
  } else if (url.pathname.includes("/data/")) {
    evento.respondWith(dati(richiesta, url));
  } else {
    evento.respondWith(statici(url));
  }
});

async function pagina(richiesta, url) {
  const cache = await caches.open(CACHE_GUSCIO);
  const salvata = await cache.match(url.pathname);
  try {
    const risposta = await fetch(richiesta);
    // Una risposta di errore (proxy, captive portal, hosting giu') non e' il
    // sito: vale come assenza di rete e si torna alla copia salvata.
    if (risposta && risposta.ok) {
      await cache.put(url.pathname, risposta.clone());
      return risposta;
    }
  } catch {
    // rete assente: si prosegue con la copia
  }
  return (
    salvata ||
    (await cache.match(richiesta)) ||
    (await cache.match(PAGINA_OFFLINE)) ||
    Response.error()
  );
}

// Chiave senza query string: il sito chiede i dati con ?v=<timestamp> per
// bucare la cache HTTP, ma qui deve restare una copia sola per file.
async function dati(richiesta, url) {
  const cache = await caches.open(CACHE_DATI);
  try {
    const risposta = await fetch(richiesta);
    if (risposta && risposta.ok) {
      await cache.put(url.pathname, risposta.clone());
      return risposta;
    }
  } catch {
    // rete assente: si prosegue con la copia
  }
  return (await cache.match(url.pathname)) || Response.error();
}

async function statici(url) {
  const cache = await caches.open(CACHE_GUSCIO);
  const salvata = await cache.match(url.pathname);
  const rete = fetch(url.href)
    .then(async (risposta) => {
      if (risposta && risposta.ok) await cache.put(url.pathname, risposta.clone());
      return risposta;
    })
    .catch(() => null);
  return salvata || (await rete) || Response.error();
}
