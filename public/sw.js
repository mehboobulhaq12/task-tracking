const CACHE_NAME = 'effect3-tracker-v3';
const APP_ROOT = new URL('./', self.location.href);
const APP_PATH = APP_ROOT.pathname.replace(/\/$/, '');
const ASSETS = ['', 'index.html', 'css/style.css', 'js/app.js', 'js/api.js', 'manifest.json']
  .map((asset) => new URL(asset || './', APP_ROOT).toString());

function withAppUrl(target = '') {
  return new URL(target || './', APP_ROOT).toString();
}

// Install
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

// Activate
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Fetch - Network first, fall back to cache
self.addEventListener('fetch', event => {
  const requestUrl = new URL(event.request.url);

  if (requestUrl.origin !== self.location.origin) {
    event.respondWith(fetch(event.request));
    return;
  }

  if (requestUrl.pathname.startsWith(`${APP_PATH}/api/`)) {
    // API calls: network only
    event.respondWith(fetch(event.request).catch(() => new Response(JSON.stringify({ error: 'Offline' }), {
      headers: { 'Content-Type': 'application/json' }
    })));
  } else {
    // Static assets: network first, cache fallback
    event.respondWith(
      fetch(event.request)
        .then(response => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
          return response;
        })
        .catch(() => caches.match(event.request))
    );
  }
});

// Push notifications
self.addEventListener('push', event => {
  const data = event.data ? event.data.json() : { title: 'Effect3 Reminder', body: 'Check your tasks!' };
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: withAppUrl('icons/icon-192.png'),
      badge: withAppUrl('icons/icon-192.png'),
      vibrate: [200, 100, 200],
      tag: 'effect3-reminder',
      actions: [
        { action: 'open', title: 'Open Tracker' },
        { action: 'dismiss', title: 'Dismiss' }
      ]
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  if (event.action === 'open' || !event.action) {
    event.waitUntil(clients.openWindow(withAppUrl('')));
  }
});
