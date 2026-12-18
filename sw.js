const CACHE_VERSION = 'encuadra-v7';
const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './favicon.ico',
  './encuadra-32.png',
  './encuadra-180.png',
  './encuadra-192.png',
  './encuadra-512.png',
  './encuadra-maskable-192.png',
  './encuadra-maskable-512.png',
  './js/config.js',
  './js/cameraLenses.js',
  './js/tracker.js',
  './js/sceneScanner.js',
  './js/editor.js',
  './js/faceDetector.js',
  './js/analyzer.js',
  './js/scorer.js',
  './js/sensors.js',
  './js/audio.js',
  './js/overlay.js',
  './js/app.js',
  './assets/sample-portrait.jpg',
  './assets/sample-offcenter.jpg',
];

const CDN_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'storage.googleapis.com',
]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_VERSION)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (CDN_HOSTS.has(url.hostname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
  }
});
