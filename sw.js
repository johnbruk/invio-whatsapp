/* Invio WhatsApp — service worker.
   Serve solo a far aprire l'app anche senza internet.
   Con internet prende sempre i file nuovi; senza internet usa la copia salvata.
   Non tocca WhatsApp né altri siti: gestisce solo i file di questa app. */
'use strict';

// Cambia il numero quando aggiungi o togli un file dall'elenco qui sotto.
var VERSIONE = 'invio-wa-1';
var FILE = [
  './',
  'index.html',
  'style.css',
  'app.js',
  'manifest.json',
  'icon-192.png',
  'icon-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(VERSIONE).then(function (c) {
      return c.addAll(FILE.map(function (f) { return new Request(f, { cache: 'reload' }); }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (nomi) {
      return Promise.all(nomi.filter(function (n) { return n !== VERSIONE; })
        .map(function (n) { return caches.delete(n); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  e.respondWith(
    // Prima la rete (chiede al server se c'è una versione nuova)…
    fetch(req, { cache: 'no-cache' }).then(function (res) {
      if (res.ok) {
        var copia = res.clone();
        caches.open(VERSIONE).then(function (c) { c.put(req, copia); });
      }
      return res;
    }).catch(function () {
      // …e se manca internet, la copia salvata.
      return caches.match(req, { ignoreSearch: true }).then(function (r) {
        if (r) return r;
        if (req.mode === 'navigate') return caches.match('./').then(function (p) { return p || caches.match('index.html'); });
        return Response.error();
      });
    })
  );
});
